import type { NextConfig } from "next";

/**
 * Production config.
 *
 *  - `output: "standalone"` → self-contained server bundle.
 *  - Nonce-based strict `Content-Security-Policy` for page routes is emitted per-request
 *    by `src/proxy.ts` so every HTML response carries a unique cryptographic nonce.
 *  - Common security headers (HSTS, X-Frame-Options, nosniff, Referrer-Policy,
 *    Permissions-Policy, COOP) apply globally to all routes via `headers()`.
 */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  compress: true,
  images: {
    formats: ["image/avif", "image/webp"],
    qualities: [75, 95],
    deviceSizes: [640, 828, 1080, 1280, 1536, 1920, 2560],
    minimumCacheTTL: 60 * 60 * 24 * 365,
    remotePatterns: [],
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'" }],
      },
      // Static media in /public: long-lived immutable cache.
      {
        source: "/(fonts|images|icons)/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      // Dynamic nonce-protected HTML routes must never be cached across users at an edge CDN.
      {
        source:
          "/((?!api|_next/static|_next/image|fonts|images|icons|sw.js|favicon.ico|robots.txt|sitemap.xml|manifest.webmanifest|icon.png|apple-icon.png|opengraph-image).*)",
        headers: [{ key: "Cache-Control", value: "private, no-cache, no-store, max-age=0, must-revalidate" }],
      },
      // Service worker must always revalidate so updates roll out immediately.
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
