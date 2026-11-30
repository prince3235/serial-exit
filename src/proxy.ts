import { NextResponse, type NextRequest } from "next/server";

const DEFAULT_SITE_URL = "https://serialexit.com";

function parseCanonicalOrigin(): { origin: string; hostname: string } {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim() || DEFAULT_SITE_URL;
  try {
    const u = new URL(raw);
    return { origin: u.origin, hostname: u.hostname.toLowerCase() };
  } catch {
    return { origin: DEFAULT_SITE_URL, hostname: "serialexit.com" };
  }
}

function buildCsp(nonce: string, isDev: boolean): string {
  const posthogHost =
    process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() ||
    (process.env.NEXT_PUBLIC_POSTHOG_KEY ? "https://us.i.posthog.com" : "");
  const posthogAssets = posthogHost ? posthogHost.replace("i.posthog", "assets.i.posthog") : "";
  const scriptPosthog = posthogHost ? ` ${posthogAssets} ${posthogHost}` : "";
  const connectPosthog = posthogHost ? ` ${posthogHost}` : "";
  const turnstileScript = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
    ? " https://challenges.cloudflare.com"
    : "";
  const turnstileFrame = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
    ? " https://challenges.cloudflare.com"
    : "";

  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}${scriptPosthog}${turnstileScript}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${connectPosthog}${turnstileFrame}${isDev ? " ws: wss:" : ""}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    `frame-src${turnstileFrame ? turnstileFrame : " 'none'"}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/**
 * Next.js 16 Proxy:
 *  1. Canonical HTTPS + www -> apex 301 redirect in production.
 *  2. Per-request cryptographic CSP nonce propagated via `x-nonce` & `Content-Security-Policy`.
 */
export function proxy(request: NextRequest) {
  const { origin: canonicalOrigin, hostname: canonicalHost } = parseCanonicalOrigin();
  const reqHostRaw = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").trim();
  const reqHostname = reqHostRaw.split(":")[0].toLowerCase();
  const reqProto = (request.headers.get("x-forwarded-proto") || "").trim().toLowerCase();
  const isLocalHost = reqHostname === "localhost" || reqHostname === "127.0.0.1";

  // Canonical host + HTTPS enforcement (avoid redirect loops on local/preview domains)
  if (!isLocalHost && reqHostname) {
    const isWwwMismatch =
      (!canonicalHost.startsWith("www.") && reqHostname === `www.${canonicalHost}`) ||
      (canonicalHost.startsWith("www.") && reqHostname === canonicalHost.slice(4));
    const isHttpOnCanonical = reqHostname === canonicalHost && reqProto === "http";

    if (isWwwMismatch || isHttpOnCanonical) {
      const target = new URL(`${request.nextUrl.pathname}${request.nextUrl.search}`, canonicalOrigin);
      return NextResponse.redirect(target, 301);
    }
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV !== "production";
  const cspHeaderValue = buildCsp(nonce, isDev);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeaderValue);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set("Content-Security-Policy", cspHeaderValue);
  return response;
}

export const config = {
  matcher: [
    {
      source:
        "/((?!api|_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|sw.js|icon.png|apple-icon.png|opengraph-image).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
