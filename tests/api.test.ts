import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { __resetRateLimitStateForTests } from "@/lib/rate-limit";
import { GET as getContact, OPTIONS as optionsContact, POST as postContact } from "@/app/api/contact/route";
import { GET as getPortal, POST as postPortal } from "@/app/api/portal/route";
import { GET as getPortalLeads } from "@/app/api/portal/leads/route";
import { GET as getPortalExport } from "@/app/api/portal/export/route";
import { POST as postRetry } from "@/app/api/automation/retry/route";
import { GET as getWaWebhook, POST as postWaWebhook } from "@/app/api/webhooks/whatsapp/route";

function buildContactRequest(
  body: string | Record<string, unknown>,
  opts?: {
    origin?: string;
    contentType?: string;
    contentLength?: string;
    ip?: string;
    secFetchSite?: string;
  }
) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const headers = new Headers();
  if (opts?.contentType !== undefined) {
    if (opts.contentType) headers.set("content-type", opts.contentType);
  } else {
    headers.set("content-type", "application/json");
  }
  if (opts?.origin !== undefined) {
    if (opts.origin) headers.set("origin", opts.origin);
  } else {
    headers.set("origin", "https://serialexit.com");
  }
  if (opts?.contentLength) headers.set("content-length", opts.contentLength);
  if (opts?.ip) headers.set("x-vercel-forwarded-for", opts.ip);
  if (opts?.secFetchSite) headers.set("sec-fetch-site", opts.secFetchSite);

  return new NextRequest("https://serialexit.com/api/contact", {
    method: "POST",
    headers,
    body: raw,
  });
}

const VALID_PAYLOAD = {
  tab: "partner",
  name: "Aarav Mehta",
  company: "Meridian Partners",
  email: "aarav@meridianpartners.in",
  phone: "+91 98200 11223",
  role: "Private Equity Firm",
  message: "Looking to explore verified industrial manufacturing mandates in Western India.",
  website: "",
};

describe("POST /api/contact security & contract", () => {
  beforeEach(() => {
    __resetRateLimitStateForTests();
    process.env.DRY_RUN_COMMS = "1";
  });

  it("handles happy path cleanly in dry-run preview/test mode", async () => {
    const res = await postContact(buildContactRequest(VALID_PAYLOAD, { ip: "198.51.100.1" }));
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.dryRun, true);
    assert.match(data.leadCode, /^SE-\d{8}-[A-F0-9]{4}$/);
    assert.equal(res.headers.get("access-control-allow-origin"), "https://serialexit.com");
  });

  it("rejects invalid payloads and unknown fields with 422", async () => {
    const res = await postContact(
      buildContactRequest({ ...VALID_PAYLOAD, email: "bad-email", extraAdminFlag: true }, { ip: "198.51.100.2" })
    );
    assert.equal(res.status, 422);
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.ok(data.errors.email);
    assert.ok(data.errors.extraAdminFlag);
  });

  it("rejects wrong Content-Type with 415", async () => {
    const res = await postContact(
      buildContactRequest(VALID_PAYLOAD, { contentType: "text/plain", ip: "198.51.100.3" })
    );
    assert.equal(res.status, 415);
  });

  it("rejects oversized payload with 413", async () => {
    const res = await postContact(
      buildContactRequest(
        { ...VALID_PAYLOAD, message: "a".repeat(25_000) },
        { ip: "198.51.100.4" }
      )
    );
    assert.equal(res.status, 413);
  });

  it("rejects cross-origin POST and OPTIONS preflight with 403", async () => {
    const res = await postContact(
      buildContactRequest(VALID_PAYLOAD, { origin: "https://evil.example", ip: "198.51.100.5" })
    );
    assert.equal(res.status, 403);

    const optRes = await optionsContact(
      new NextRequest("https://serialexit.com/api/contact", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      })
    );
    assert.equal(optRes.status, 403);
  });

  it("accepts honeypot silently without invoking outbound email", async () => {
    delete process.env.DRY_RUN_COMMS;
    const res = await postContact(
      buildContactRequest({ ...VALID_PAYLOAD, website: "https://spam.invalid" }, { ip: "198.51.100.6" })
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.leadCode, undefined);
  });

  it("enforces per-IP rate limit with 429 + Retry-After", async () => {
    for (let i = 0; i < 5; i++) {
      const okRes = await postContact(buildContactRequest(VALID_PAYLOAD, { ip: "198.51.100.7" }));
      assert.equal(okRes.status, 200);
    }
    const blocked = await postContact(buildContactRequest(VALID_PAYLOAD, { ip: "198.51.100.7" }));
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  });

  it("enforces daily outbound cap when limit reached", async () => {
    const prevCap = process.env.DAILY_OUTBOUND_EMAIL_CAP;
    const prevDry = process.env.DRY_RUN_COMMS;
    try {
      delete process.env.DRY_RUN_COMMS;
      process.env.DAILY_OUTBOUND_EMAIL_CAP = "1";
      // 1st attempt hits daily cap slot 1 (then fails 500 cleanly without RESEND_API_KEY, returning generic msg)
      await postContact(buildContactRequest(VALID_PAYLOAD, { ip: "198.51.100.8" }));
      // 2nd attempt exceeds daily cap = 1
      const capped = await postContact(buildContactRequest(VALID_PAYLOAD, { ip: "198.51.100.9" }));
      assert.equal(capped.status, 429);
    } finally {
      if (prevCap === undefined) delete process.env.DAILY_OUTBOUND_EMAIL_CAP;
      else process.env.DAILY_OUTBOUND_EMAIL_CAP = prevCap;
      if (prevDry === undefined) delete process.env.DRY_RUN_COMMS;
      else process.env.DRY_RUN_COMMS = prevDry;
    }
  });

  it("rejects GET /api/contact with 405", async () => {
    const res = await getContact(new NextRequest("https://serialexit.com/api/contact", { method: "GET" }));
    assert.equal(res.status, 405);
  });
});

describe("Dormant admin/export/sync endpoints stay strictly inaccessible", () => {
  it("returns 404 for every dormant Phase 2 endpoint", async () => {
    const responses = await Promise.all([
      getPortal(),
      postPortal(),
      getPortalLeads(),
      getPortalExport(),
      postRetry(),
      getWaWebhook(),
      postWaWebhook(),
    ]);
    for (const r of responses) {
      assert.equal(r.status, 404);
    }
  });
});
