import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { getCanonicalSiteUrl, getIpHashSalt, isVercelProduction } from "./env";

/**
 * Extract the best-effort client IP from trusted proxy headers.
 * Prefers Vercel/Cloudflare single-client headers before falling back to X-Forwarded-For.
 */
export function clientIp(req: NextRequest): string {
  const candidates = [
    req.headers.get("x-vercel-forwarded-for")?.split(",")[0],
    req.headers.get("cf-connecting-ip"),
    req.headers.get("x-real-ip"),
    req.headers.get("x-forwarded-for")?.split(",")[0],
  ];
  for (const raw of candidates) {
    const cleaned = raw?.trim();
    if (cleaned && cleaned.length <= 64) return cleaned;
  }
  return "unknown";
}

/** One-way hash so we can correlate abuse without storing raw IPs (personal data). */
export function hashIp(ip: string): string {
  const salt = getIpHashSalt();
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 32);
}

/** Strict JSON content-type check for API POST endpoints. */
export function hasJsonContentType(req: NextRequest): boolean {
  const ct = req.headers.get("content-type")?.toLowerCase() || "";
  return ct.includes("application/json");
}

/**
 * Compute the set of trusted origins allowed for state-changing browser requests and CORS.
 * - Production on Vercel: strictly the canonical SITE_URL (+ exact apex/www alias if needed).
 * - Preview on Vercel: includes VERCEL_URL / VERCEL_BRANCH_URL.
 * - Local dev / Playwright testing (VERCEL_ENV !== "production"): allows localhost / 127.0.0.1
 *   when the request itself arrived on localhost / 127.0.0.1.
 */
export function getAllowedOrigins(req?: NextRequest): Set<string> {
  const allowed = new Set<string>();
  const canonicalOrigin = getCanonicalSiteUrl();
  allowed.add(canonicalOrigin);

  try {
    const u = new URL(canonicalOrigin);
    if (u.hostname.startsWith("www.")) {
      allowed.add(`${u.protocol}//${u.hostname.slice(4)}${u.port ? `:${u.port}` : ""}`);
    } else if (!u.hostname.includes("localhost") && u.hostname !== "127.0.0.1") {
      allowed.add(`${u.protocol}//www.${u.hostname}${u.port ? `:${u.port}` : ""}`);
    }
  } catch {
    // ignore invalid canonical URL
  }

  if (process.env.VERCEL_ENV === "preview") {
    for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
      const h = host?.trim();
      if (h) allowed.add(`https://${h}`);
    }
  }

  if (!isVercelProduction() && req) {
    const reqHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").trim();
    if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(reqHost)) {
      const proto = req.headers.get("x-forwarded-proto")?.trim() === "https" ? "https" : "http";
      allowed.add(`${proto}://${reqHost}`);
    }
  }

  return allowed;
}

/** Build strict CORS headers locked to allowed origins (never `*`). */
export function corsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin")?.trim();
  if (!origin) return { Vary: "Origin" };

  let normalizedOrigin: string;
  try {
    normalizedOrigin = new URL(origin).origin;
  } catch {
    return { Vary: "Origin" };
  }

  if (!getAllowedOrigins(req).has(normalizedOrigin)) {
    return { Vary: "Origin" };
  }

  return {
    "Access-Control-Allow-Origin": normalizedOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

/**
 * CSRF & CORS defence for state-changing JSON POST endpoints:
 *  - Blocks browser `sec-fetch-site: cross-site`.
 *  - When `Origin` is present, it MUST match an explicitly allowed origin.
 *  - When `Origin` is omitted, validates `Referer` origin if present; server-to-server
 *    calls without `Origin`/`Referer` and without `sec-fetch-site: cross-site` remain allowed
 *    because they cannot carry victim browser cookies.
 */
export function isSameOrigin(req: NextRequest): boolean {
  const fetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") return false;

  const allowed = getAllowedOrigins(req);
  const origin = req.headers.get("origin")?.trim();
  if (origin) {
    try {
      return allowed.has(new URL(origin).origin);
    } catch {
      return false;
    }
  }

  const referer = req.headers.get("referer")?.trim();
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }

  return true;
}
