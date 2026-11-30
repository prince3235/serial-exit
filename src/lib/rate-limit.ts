import { getUpstashConfig } from "./env";

/**
 * Sliding-window rate limiter & daily outbound cap safeguard.
 *
 * - Primary store (when UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set):
 *   globally consistent Redis fixed/rolling counter via Upstash REST API.
 * - Fallback store (when Upstash is not configured): bounded in-memory sliding
 *   window per Node process. Note: on serverless platforms (Vercel), per-instance
 *   memory resets on cold starts and does not share across warm instances — set
 *   UPSTASH_REDIS_REST_* in production for strict global enforcement.
 */
type Bucket = number[];
const buckets = new Map<string, Bucket>();
const dailyCounters = new Map<string, number>();
const MAX_KEYS = 5000;

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);

  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfter: Math.ceil((windowMs - (now - hits[0])) / 1000) };
  }

  hits.push(now);
  buckets.set(key, hits);

  // Bound memory: drop the oldest key when the map grows too large.
  if (buckets.size > MAX_KEYS) {
    const oldest = buckets.keys().next().value;
    if (oldest !== undefined) buckets.delete(oldest);
  }
  return { ok: true, retryAfter: 0 };
}

async function upstashIncrement(key: string, ttlSeconds: number): Promise<number | null> {
  const { url, token, configured } = getUpstashConfig();
  if (!configured) return null;

  try {
    const res = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        ["INCR", key],
        ["EXPIRE", key, ttlSeconds, "NX"],
      ]),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Array<{ result?: number }> | null;
    const count = data?.[0]?.result;
    return typeof count === "number" ? count : null;
  } catch {
    return null;
  }
}

/**
 * Distributed-ready rate limit check (Upstash Redis if configured, else in-memory).
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<{ ok: boolean; retryAfter: number }> {
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const windowSlot = Math.floor(Date.now() / windowMs);
  const redisCount = await upstashIncrement(`rl:${key}:${windowSlot}`, windowSec);
  if (redisCount !== null) {
    if (redisCount > limit) {
      const elapsedMs = Date.now() % windowMs;
      return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - elapsedMs) / 1000)) };
    }
    return { ok: true, retryAfter: 0 };
  }
  return rateLimit(key, limit, windowMs);
}

/**
 * Enforces a daily outbound automation safeguard so bots cannot trigger
 * unbounded Resend emails or WhatsApp API calls.
 */
export async function consumeDailyCap(
  scopeKey: string,
  maxPerDay: number
): Promise<{ ok: boolean; count: number; limit: number }> {
  const day = new Date().toISOString().slice(0, 10);
  const fullKey = `cap:${scopeKey}:${day}`;

  const redisCount = await upstashIncrement(fullKey, 26 * 3600);
  if (redisCount !== null) {
    return { ok: redisCount <= maxPerDay, count: redisCount, limit: maxPerDay };
  }

  // Prune stale day buckets from in-memory map
  for (const k of dailyCounters.keys()) {
    if (!k.endsWith(`:${day}`)) dailyCounters.delete(k);
  }
  const next = (dailyCounters.get(fullKey) ?? 0) + 1;
  dailyCounters.set(fullKey, next);
  return { ok: next <= maxPerDay, count: next, limit: maxPerDay };
}

/** Test-only helper to clear in-memory buckets/caps between test cases. */
export function __resetRateLimitStateForTests() {
  buckets.clear();
  dailyCounters.clear();
}
