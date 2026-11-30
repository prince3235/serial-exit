import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import {
  escapeHtml,
  maskEmail,
  maskPhone,
  neutralizeFormulaCell,
  sanitizeHeader,
  stripControlChars,
} from "@/lib/sanitize";
import {
  __resetRateLimitStateForTests,
  checkRateLimit,
  consumeDailyCap,
  rateLimit,
} from "@/lib/rate-limit";
import {
  getDailyOutboundCap,
  getIpHashSalt,
  isPreviewDryRun,
} from "@/lib/env";
import {
  clientIp,
  corsHeaders,
  hasJsonContentType,
  hashIp,
  isSameOrigin,
} from "@/lib/request";

describe("sanitize utilities", () => {
  it("escapes HTML metacharacters to prevent XSS in emails", () => {
    const dirty = `<script>alert("xss")</script> & 'quoted'`;
    const clean = escapeHtml(dirty);
    assert.equal(clean.includes("<script>"), false);
    assert.equal(clean, "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;quoted&#39;");
  });

  it("strips CRLF and control characters from email headers", () => {
    const header = "Subject\r\nBcc: attacker@evil.com\nX-Injected: yes\u0000";
    assert.equal(sanitizeHeader(header), "Subject Bcc: attacker@evil.com X-Injected: yes");
  });

  it("strips control characters while optionally preserving newlines", () => {
    assert.equal(stripControlChars("Line1\r\nLine2\u0007"), "Line1\nLine2");
    assert.equal(stripControlChars("Line1\r\nLine2\u0007", { singleLine: true }), "Line1 Line2");
  });

  it("neutralizes CSV/Excel/Google Sheets formula injection prefixes", () => {
    for (const prefix of ["=CMD()", "+SUM(A1)", "-1+1", "@IMPORTXML()", "\t123"]) {
      const out = neutralizeFormulaCell(prefix);
      assert.ok(out.startsWith("'"), `Expected formula prefix to be escaped for: ${prefix}`);
    }
    assert.equal(neutralizeFormulaCell("Meridian Capital"), "Meridian Capital");
  });

  it("masks email and phone PII for logs", () => {
    assert.equal(maskEmail("founder@serialexit.com"), "f***@serialexit.com");
    assert.equal(maskEmail(null), "[redacted-email]");
    assert.equal(maskPhone("919876543210"), "***3210");
  });
});

describe("rate-limit & daily cap", () => {
  beforeEach(() => {
    __resetRateLimitStateForTests();
  });

  it("enforces sliding-window limits and returns positive retryAfter", () => {
    assert.equal(rateLimit("ip:1", 2, 60_000).ok, true);
    assert.equal(rateLimit("ip:1", 2, 60_000).ok, true);
    const blocked = rateLimit("ip:1", 2, 60_000);
    assert.equal(blocked.ok, false);
    assert.ok(blocked.retryAfter >= 1);
  });

  it("supports async checkRateLimit fallback when Upstash is unconfigured", async () => {
    const r1 = await checkRateLimit("ip:2", 1, 60_000);
    const r2 = await checkRateLimit("ip:2", 1, 60_000);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, false);
  });

  it("enforces daily outbound automation cap", async () => {
    assert.equal((await consumeDailyCap("outbound", 2)).ok, true);
    assert.equal((await consumeDailyCap("outbound", 2)).ok, true);
    const over = await consumeDailyCap("outbound", 2);
    assert.equal(over.ok, false);
    assert.equal(over.count, 3);
  });
});

describe("env & request security helpers", () => {
  it("enables safe dry-run in Vercel preview unless explicitly overridden", () => {
    const prevVercel = process.env.VERCEL_ENV;
    const prevDry = process.env.DRY_RUN_COMMS;
    const prevAllow = process.env.ALLOW_PREVIEW_COMMS;

    try {
      process.env.VERCEL_ENV = "preview";
      delete process.env.DRY_RUN_COMMS;
      delete process.env.ALLOW_PREVIEW_COMMS;
      assert.equal(isPreviewDryRun(), true);

      process.env.ALLOW_PREVIEW_COMMS = "1";
      assert.equal(isPreviewDryRun(), false);

      delete process.env.ALLOW_PREVIEW_COMMS;
      process.env.VERCEL_ENV = "production";
      process.env.DRY_RUN_COMMS = "1";
      assert.equal(isPreviewDryRun(), true);
    } finally {
      if (prevVercel === undefined) delete process.env.VERCEL_ENV;
      else process.env.VERCEL_ENV = prevVercel;
      if (prevDry === undefined) delete process.env.DRY_RUN_COMMS;
      else process.env.DRY_RUN_COMMS = prevDry;
      if (prevAllow === undefined) delete process.env.ALLOW_PREVIEW_COMMS;
      else process.env.ALLOW_PREVIEW_COMMS = prevAllow;
    }
  });

  it("parses daily outbound cap and non-empty IP hash salt", () => {
    assert.ok(getDailyOutboundCap() >= 1);
    assert.ok(getIpHashSalt().length > 0);
    const h1 = hashIp("203.0.113.10");
    const h2 = hashIp("203.0.113.11");
    assert.equal(h1.length, 32);
    assert.notEqual(h1, h2);
  });

  it("prioritizes trusted Vercel/CF IP headers", () => {
    const req = new NextRequest("https://serialexit.com/api/contact", {
      headers: {
        "x-vercel-forwarded-for": "198.51.100.5",
        "x-forwarded-for": "203.0.113.99",
      },
    });
    assert.equal(clientIp(req), "198.51.100.5");
  });

  it("validates strict JSON content-type, same-origin, sec-fetch-site, and CORS", () => {
    const good = new NextRequest("https://serialexit.com/api/contact", {
      method: "POST",
      headers: {
        origin: "https://serialexit.com",
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(isSameOrigin(good), true);
    assert.equal(hasJsonContentType(good), true);
    assert.equal(corsHeaders(good)["Access-Control-Allow-Origin"], "https://serialexit.com");

    const cross = new NextRequest("https://serialexit.com/api/contact", {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        "content-type": "text/plain",
        "sec-fetch-site": "cross-site",
      },
    });
    assert.equal(isSameOrigin(cross), false);
    assert.equal(hasJsonContentType(cross), false);
    assert.equal(corsHeaders(cross)["Access-Control-Allow-Origin"], undefined);
  });
});
