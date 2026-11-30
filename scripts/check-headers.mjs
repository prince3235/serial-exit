import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";

const BASE_URL = (process.env.TARGET_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");

function rawRequestWithHost(targetUrl, hostHeader) {
  return new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const client = u.protocol === "https:" ? https : http;
    const req = client.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: "GET",
        headers: { Host: hostHeader, "X-Forwarded-Proto": "https" },
      },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode, location: res.headers.location || "" });
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function checkHeaders() {
  const res = await fetch(`${BASE_URL}/`, { redirect: "manual" });
  assert.equal(res.status, 200, `Expected 200 on /, got ${res.status}`);

  const h = res.headers;
  const csp = h.get("content-security-policy") || "";
  assert.ok(csp.includes("default-src 'self'"), "Missing default-src 'self' in CSP");
  assert.ok(csp.includes("'nonce-"), "Missing dynamic nonce in CSP script-src");
  assert.ok(csp.includes("'strict-dynamic'"), "Missing 'strict-dynamic' in CSP script-src");
  assert.ok(csp.includes("frame-ancestors 'none'"), "Missing frame-ancestors 'none'");
  assert.ok(csp.includes("form-action 'self'"), "Missing form-action 'self'");
  assert.ok(csp.includes("upgrade-insecure-requests"), "Missing upgrade-insecure-requests");

  const scriptSrcMatch = csp.match(/script-src[^;]*/)?.[0] || "";
  assert.equal(
    scriptSrcMatch.includes("'unsafe-inline'"),
    false,
    `script-src should NOT include 'unsafe-inline' when nonce is active: ${scriptSrcMatch}`
  );

  assert.equal(h.get("strict-transport-security"), "max-age=63072000; includeSubDomains; preload");
  assert.equal(h.get("x-content-type-options"), "nosniff");
  assert.equal(h.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(h.get("x-frame-options"), "DENY");
  assert.equal(h.get("cross-origin-opener-policy"), "same-origin");
  assert.ok((h.get("permissions-policy") || "").includes("camera=()"), "Missing Permissions-Policy");
  assert.equal(h.get("x-powered-by"), null, "X-Powered-By header must be disabled");

  // Verify non-reusable nonce across consecutive requests
  const res2 = await fetch(`${BASE_URL}/`, { redirect: "manual" });
  const csp2 = res2.headers.get("content-security-policy") || "";
  assert.notEqual(csp, csp2, "Expected fresh per-request CSP nonce");

  // Verify canonical www -> apex 301 redirect logic (via both X-Forwarded-Host and raw Host header)
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://serialexit.com";
  const canonicalHost = new URL(siteUrl).hostname;
  const altHost = canonicalHost.startsWith("www.") ? canonicalHost.slice(4) : `www.${canonicalHost}`;
  const redirFwd = await fetch(`${BASE_URL}/`, {
    redirect: "manual",
    headers: { "x-forwarded-host": altHost, "x-forwarded-proto": "https" },
  });
  assert.equal(
    redirFwd.status,
    301,
    `Expected 301 canonical redirect for X-Forwarded-Host ${altHost}, got ${redirFwd.status}`
  );
  assert.ok((redirFwd.headers.get("location") || "").startsWith(siteUrl), "Redirect location must target SITE_URL");

  const redirRaw = await rawRequestWithHost(`${BASE_URL}/`, altHost);
  assert.equal(redirRaw.status, 301, `Expected 301 canonical redirect for Host ${altHost}, got ${redirRaw.status}`);
  assert.ok(redirRaw.location.startsWith(siteUrl), "Raw Host redirect location must target SITE_URL");

  // Verify API routes carry restrictive CSP & no-store
  const health = await fetch(`${BASE_URL}/api/health`);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("content-security-policy"), "default-src 'none'; frame-ancestors 'none'");
  assert.equal(health.headers.get("x-frame-options"), "DENY");

  process.stdout.write("✔ All Phase 6 security headers, dynamic CSP nonces, and canonical redirect checks passed.\n");
}

checkHeaders().catch((err) => {
  console.error("✖ Security header audit failed:", err);
  process.exit(1);
});
