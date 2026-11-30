import { getTurnstileConfig } from "./env";

export type TurnstileResult = {
  ok: boolean;
  skipped?: boolean;
  error?: string;
};

/**
 * Optional Cloudflare Turnstile verification hook.
 * - When TURNSTILE_SECRET_KEY is unset, passes cleanly (`skipped: true`).
 * - When configured, fails closed if token is missing or rejected by Cloudflare.
 */
export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string
): Promise<TurnstileResult> {
  const { secretKey, enabled } = getTurnstileConfig();
  if (!enabled) return { ok: true, skipped: true };

  if (!token || !token.trim()) {
    return { ok: false, error: "Security verification challenge is required." };
  }

  try {
    const body = new URLSearchParams({
      secret: secretKey,
      response: token.trim(),
      ...(remoteIp && remoteIp !== "unknown" ? { remoteip: remoteIp } : {}),
    });

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      return { ok: false, error: "Security verification unavailable. Please try again." };
    }

    const data = (await res.json().catch(() => ({}))) as { success?: boolean };
    if (!data.success) {
      return { ok: false, error: "Security verification failed. Please retry." };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: "Security verification timed out. Please retry." };
  }
}
