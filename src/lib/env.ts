import { SITE_URL } from "./site";

let warnedDefaultSalt = false;

/** Canonical site URL normalized without trailing slash. */
export function getCanonicalSiteUrl(): string {
  try {
    return new URL(SITE_URL).origin;
  } catch {
    return "https://serialexit.com";
  }
}

/** Canonical host (e.g. "serialexit.com"). */
export function getCanonicalHost(): string {
  return new URL(getCanonicalSiteUrl()).host;
}

/**
 * Returns true when running in Vercel Preview or explicit dry-run mode.
 * Prevents preview deployments or local tests from dispatching live emails/WhatsApp
 * or mutating the production Firestore database unless ALLOW_PREVIEW_COMMS=1.
 */
export function isPreviewDryRun(): boolean {
  if (process.env.DRY_RUN_COMMS === "1") return true;
  if (process.env.VERCEL_ENV === "preview" && process.env.ALLOW_PREVIEW_COMMS !== "1") {
    return true;
  }
  return false;
}

/** True when explicitly running on Vercel production. */
export function isVercelProduction(): boolean {
  return process.env.VERCEL_ENV === "production";
}

/** Global daily cap on outbound email/WhatsApp automation dispatches. */
export function getDailyOutboundCap(): number {
  const raw = Number(process.env.DAILY_OUTBOUND_EMAIL_CAP ?? 100);
  if (!Number.isFinite(raw) || raw < 1) return 100;
  return Math.min(Math.floor(raw), 10_000);
}

/** Salt used to one-way hash client IP addresses before logging/storage. */
export function getIpHashSalt(): string {
  const configured = process.env.IP_HASH_SALT?.trim();
  if (configured) return configured;
  if (isVercelProduction() && !warnedDefaultSalt) {
    warnedDefaultSalt = true;
    console.error("[security] IP_HASH_SALT is not configured; using fallback salt.");
  }
  return "serial-exit-default-salt";
}

export function getUpstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/+$/, "") || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || "";
  return { url, token, configured: Boolean(url && token) };
}

export function getTurnstileConfig() {
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim() || "";
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || "";
  return { secretKey, siteKey, enabled: Boolean(secretKey) };
}
