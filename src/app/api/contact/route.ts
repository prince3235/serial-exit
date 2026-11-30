import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDailyOutboundCap, isPreviewDryRun } from "@/lib/env";
import { checkRateLimit, consumeDailyCap } from "@/lib/rate-limit";
import { isFirestoreExplicitlyConfigured } from "@/lib/firestore";
import { clientIp, corsHeaders, hasJsonContentType, hashIp, isSameOrigin } from "@/lib/request";
import { stripControlChars } from "@/lib/sanitize";
import { verifyTurnstileToken } from "@/lib/turnstile";
import { normalizeEmail, normalizePhone } from "@/lib/comms/phone";
import { getPartnerDestinations } from "@/lib/comms/partners";
import {
  isResendSandboxSender,
  sendClientWelcomeEmail,
  sendPartnerAlertEmail,
} from "@/lib/comms/resend";
import { runLeadAutomation } from "@/lib/comms/orchestrator";
import {
  createCommunication,
  logAutomationEvent,
  upsertLead,
} from "@/lib/comms/store";
import type { LeadRecord } from "@/lib/comms/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 20_000;
const RATE_LIMIT_WINDOW_MS = 10 * 60_000;
const RATE_LIMIT_MAX_PER_IP = 5;

/**
 * In-memory duplicate guard (10 min window) for direct Email-First mode so
 * accidental double-clicks or refreshes don't send duplicate Resend emails.
 */
const recentSubmissions = new Map<string, { at: number; leadCode: string }>();
const DEDUPE_WINDOW_MS = 10 * 60_000;

function checkDuplicateSubmission(email: string, message: string): string | null {
  const now = Date.now();
  for (const [k, v] of recentSubmissions) {
    if (now - v.at > DEDUPE_WINDOW_MS) recentSubmissions.delete(k);
  }
  const key = createHash("sha256")
    .update(`${email.toLowerCase()}::${message.trim().toLowerCase()}`)
    .digest("hex");
  return recentSubmissions.get(key)?.leadCode ?? null;
}

function recordSubmission(email: string, message: string, leadCode: string) {
  const key = createHash("sha256")
    .update(`${email.toLowerCase()}::${message.trim().toLowerCase()}`)
    .digest("hex");
  recentSubmissions.set(key, { at: Date.now(), leadCode });
  if (recentSubmissions.size > 1000) {
    const oldest = recentSubmissions.keys().next().value;
    if (oldest) recentSubmissions.delete(oldest);
  }
}

function generateLeadCode(): string {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomBytes(2).toString("hex").toUpperCase();
  return `SE-${stamp}-${suffix}`;
}

function logSecurityEvent(event: string, meta: Record<string, string | number | boolean>) {
  process.stdout.write(`${JSON.stringify({ scope: "api.contact", event, ...meta })}\n`);
}

/** Strict schema rejecting unknown fields and normalizing/bounding all user inputs. */
const schema = z
  .object({
    tab: z.enum(["partner", "owner"]).catch("partner"),
    name: z
      .string()
      .transform((v) => stripControlChars(v, { singleLine: true }))
      .pipe(z.string().min(1, "Required").max(120, "Too long")),
    company: z
      .string()
      .transform((v) => stripControlChars(v, { singleLine: true }))
      .pipe(z.string().min(1, "Required").max(160, "Too long")),
    email: z
      .string()
      .transform((v) => stripControlChars(v, { singleLine: true }))
      .pipe(z.string().max(320).pipe(z.email("Invalid email"))),
    phone: z
      .string()
      .transform((v) => stripControlChars(v, { singleLine: true }))
      .pipe(
        z
          .string()
          .max(40, "Invalid phone number")
          .regex(/^[+\d\s().-]*$/, "Invalid phone format")
      )
      .optional()
      .default(""),
    role: z
      .string()
      .transform((v) => stripControlChars(v, { singleLine: true }))
      .pipe(z.string().min(1, "Required").max(100, "Too long")),
    message: z
      .string()
      .transform((v) => stripControlChars(v))
      .pipe(z.string().min(12, "Too short").max(5000, "Too long")),
    whatsappConsent: z.boolean().optional().default(false),
    website: z.string().max(200).optional().default(""), // honeypot
    turnstileToken: z.string().max(2048).optional(),
  })
  .strict();

function makeJson(req: NextRequest) {
  const baseCors = corsHeaders(req);
  return (body: unknown, status = 200, headers?: Record<string, string>) =>
    NextResponse.json(body, {
      status,
      headers: {
        "Cache-Control": "no-store",
        ...baseCors,
        ...headers,
      },
    });
}

export async function OPTIONS(req: NextRequest) {
  if (!isSameOrigin(req)) {
    return NextResponse.json(
      { ok: false, error: "Forbidden" },
      { status: 403, headers: { "Cache-Control": "no-store", Vary: "Origin" } }
    );
  }
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
      ...corsHeaders(req),
    },
  });
}

export async function POST(req: NextRequest) {
  const json = makeJson(req);
  const ip = clientIp(req);
  const ipHash = hashIp(ip);

  if (!isSameOrigin(req)) {
    logSecurityEvent("origin_rejected", { ipHash });
    return json({ ok: false, error: "Forbidden" }, 403);
  }

  if (!hasJsonContentType(req)) {
    return json({ ok: false, error: "Unsupported Media Type" }, 415);
  }

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return json({ ok: false, error: "Payload too large" }, 413);
  }

  const limited = await checkRateLimit(`contact:${ipHash}`, RATE_LIMIT_MAX_PER_IP, RATE_LIMIT_WINDOW_MS);
  if (!limited.ok) {
    logSecurityEvent("rate_limit_exceeded", { ipHash });
    return json(
      { ok: false, error: "Too many requests. Please try again in a few minutes." },
      429,
      { "Retry-After": String(limited.retryAfter) }
    );
  }

  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    return json({ ok: false, error: "Payload too large" }, 413);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: "Invalid JSON" }, 400);
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      if (issue.code === "unrecognized_keys" && "keys" in issue && Array.isArray(issue.keys)) {
        for (const k of issue.keys) {
          errors[String(k)] ??= "Unexpected field submitted.";
        }
        continue;
      }
      const field = issue.path.length ? String(issue.path[0]) : "message";
      errors[field] ??= issue.message;
    }
    return json({ ok: false, errors }, 422);
  }

  const data = parsed.data;

  // Honeypot — pretend success, store nothing, send nothing.
  if (data.website) {
    logSecurityEvent("honeypot_triggered", { ipHash });
    return json({ ok: true });
  }

  // Optional Cloudflare Turnstile verification (active only when TURNSTILE_SECRET_KEY is set).
  const turnstile = await verifyTurnstileToken(data.turnstileToken, ip);
  if (!turnstile.ok) {
    logSecurityEvent("turnstile_rejected", { ipHash });
    return json({ ok: false, error: turnstile.error || "Verification failed." }, 403);
  }

  const normalizedEmail = normalizeEmail(data.email) || data.email.trim().toLowerCase();
  const normalizedPhone = normalizePhone(data.phone);
  const whatsappConsent = Boolean(data.whatsappConsent && normalizedPhone);

  // Preview / dry-run safeguard: never send real emails/WhatsApp or write to prod Firestore in previews.
  if (isPreviewDryRun()) {
    const leadCode = generateLeadCode();
    logSecurityEvent("preview_dry_run_accepted", { ipHash, leadCode, tab: data.tab });
    return json({ ok: true, dryRun: true, leadCode });
  }

  // Global daily outbound safeguard against distributed spam swarms.
  const cap = await consumeDailyCap("contact_outbound", getDailyOutboundCap());
  if (!cap.ok) {
    logSecurityEvent("daily_outbound_cap_reached", { ipHash, count: cap.count, limit: cap.limit });
    return json(
      { ok: false, error: "Our enquiry desk is temporarily busy. Please try again later." },
      429,
      { "Retry-After": "3600" }
    );
  }

  // Phase 2 path: only run Firestore pipeline when explicitly configured.
  if (isFirestoreExplicitlyConfigured()) {
    try {
      const { lead, isNew, isDuplicateSubmission } = await upsertLead({
        name: data.name,
        company: data.company,
        email: normalizedEmail,
        phone: data.phone,
        tab: data.tab,
        role: data.role,
        message: data.message,
        source: "website",
        whatsappConsent,
        consentSource: whatsappConsent ? "website_checkbox" : "none",
        ipHash,
      });

      if (isDuplicateSubmission) {
        await logAutomationEvent({
          leadId: lead.id,
          leadCode: lead.leadCode,
          event: "enquiry.duplicate_suppressed",
          status: "skipped",
          detail: "Duplicate website submission within 10-minute window suppressed.",
        });
        return json({ ok: true, duplicate: true, leadCode: lead.leadCode });
      }

      await createCommunication({
        leadId: lead.id,
        leadCode: lead.leadCode,
        leadName: lead.name,
        channel: "email",
        direction: "inbound",
        recipientType: "client",
        recipient: lead.email || normalizedEmail,
        templateOrSubject: `Website Enquiry (${data.role})`,
        content: data.message,
        status: "delivered",
        attempts: 1,
      });

      await logAutomationEvent({
        leadId: lead.id,
        leadCode: lead.leadCode,
        event: isNew ? "enquiry.captured" : "enquiry.merged_existing",
        status: "ok",
        detail: `${isNew ? "Created" : "Merged"} website lead ${lead.leadCode}`,
      });

      await runLeadAutomation(lead, { isNewLead: isNew });
      logSecurityEvent("enquiry_processed", { ipHash, leadCode: lead.leadCode, mode: "firestore" });
      return json({ ok: true, leadCode: lead.leadCode });
    } catch {
      logSecurityEvent("firestore_fallback", { ipHash });
    }
  }

  // Phase 1 default: Direct Email-First pipeline via Resend (no DB required)
  const existingCode = checkDuplicateSubmission(normalizedEmail, data.message);
  if (existingCode) {
    logSecurityEvent("duplicate_suppressed", { ipHash, leadCode: existingCode });
    return json({ ok: true, duplicate: true, leadCode: existingCode });
  }

  const now = new Date().toISOString();
  const leadCode = generateLeadCode();
  const directLead: LeadRecord = {
    id: "direct",
    leadCode,
    name: data.name,
    company: data.company,
    email: normalizedEmail,
    phone: normalizedPhone,
    tab: data.tab,
    role: data.role,
    latestMessage: data.message,
    latestMessageHash: "",
    source: "website",
    whatsappConsent: false,
    consentSource: "none",
    consentTimestamp: null,
    status: "new",
    enquiryCount: 1,
    lastContactAt: now,
    lastInboundWhatsappAt: null,
    createdAt: now,
    updatedAt: now,
    ipHash,
    syncStatus: { sheets: "unconfigured", lastSyncedAt: null, error: null },
    deliverySummary: {
      clientEmail: "queued",
      clientWhatsapp: "skipped_unconfigured",
      partner1Email: "queued",
      partner1Whatsapp: "skipped_unconfigured",
      partner2Email: "queued",
      partner2Whatsapp: "skipped_unconfigured",
    },
  };

  const partnerDestinations = getPartnerDestinations().filter((p) => Boolean(p.email));
  const partnerResults = await Promise.all(
    partnerDestinations.map((p) => sendPartnerAlertEmail(directLead, p))
  );
  const partnerEmailed = partnerResults.some((r) => r.ok);

  let clientAckSent = false;
  if (!isResendSandboxSender() || partnerDestinations.some((p) => p.email === normalizedEmail)) {
    const clientRes = await sendClientWelcomeEmail(directLead);
    clientAckSent = clientRes.ok;
  }

  if (!partnerEmailed && !clientAckSent) {
    logSecurityEvent("email_delivery_failed", { ipHash, leadCode });
    return json(
      { ok: false, error: "We couldn't submit your enquiry right now. Please try again shortly." },
      500
    );
  }

  recordSubmission(normalizedEmail, data.message, leadCode);
  logSecurityEvent("enquiry_processed", { ipHash, leadCode, mode: "resend" });
  return json({ ok: true, leadCode });
}

export async function GET(req: NextRequest) {
  return makeJson(req)({ ok: false, error: "Method not allowed" }, 405, { Allow: "POST, OPTIONS" });
}
