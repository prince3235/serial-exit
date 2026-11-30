# Serial Exit — Production Deployment & Operations Runbook

## 1. Architecture Summary
- **Framework:** Next.js 16 App Router (`output: "standalone"`), React 19, TypeScript, Tailwind CSS 4.
- **Public Surface:** Unauthenticated institutional landing page (`/`), `/privacy`, `/terms`. No public partner-portal gate or dashboard is mounted in Phase 1 (all `/api/portal*`, `/api/automation/retry`, and `/api/webhooks/whatsapp` routes fail closed with `404`).
- **Enquiry Pipeline (`POST /api/contact`):**
  - **Phase 1 (Active):** Direct Resend email delivery (`PARTNER_1_EMAIL`, `PARTNER_2_EMAIL`, plus client acknowledgement once `CONTACT_FROM_EMAIL` domain DNS is verified).
  - **Phase 2 (Optional / Deferred):** Firestore Admin SDK persistence (`GOOGLE_SERVICE_ACCOUNT_JSON` or `FIREBASE_*`), WhatsApp Cloud API, and Google Sheets synchronization.
- **Security Layer:**
  - `src/proxy.ts` enforces HTTPS/canonical host `301` redirect and generates per-request cryptographic CSP nonces (`'strict-dynamic'`, `frame-ancestors 'none'`, `form-action 'self'`, `upgrade-insecure-requests`).
  - `next.config.ts` disables `X-Powered-By` and browser source maps, restricts `images.remotePatterns: []`, and enforces HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `Cross-Origin-Opener-Policy: same-origin`.
  - `firestore.rules` enforces default-deny (`allow read, write: if false;`); server access uses Admin SDK only.

---

## 2. Environment Variables (Production vs. Preview)

> **Critical:** Vercel Preview deployments automatically activate dry-run mode (`VERCEL_ENV === "preview"`) unless `ALLOW_PREVIEW_COMMS=1` is explicitly set. Never assign production Firestore, Resend, or WhatsApp keys to Preview environments if you want strict isolation.

| Variable | Purpose | Scope | Where to Obtain | Production Example | Preview Example |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_SITE_URL` | Canonical URL, metadata, sitemap, CORS, redirects | Client + Build | Custom domain | `https://serialexit.com` | Leave unset or preview URL |
| `RESEND_API_KEY` | Resend API auth for enquiry alerts & auto-reply | Server | Resend Dashboard → API Keys | `re_prod_placeholder` | Leave unset or test key |
| `CONTACT_FROM_EMAIL` | Verified sender address | Server | Resend Dashboard → Domains | `Serial Exit <noreply@serialexit.com>` | `Serial Exit <onboarding@resend.dev>` |
| `CONTACT_NOTIFY_EMAIL` | Fallback alert inbox if `PARTNER_1_EMAIL` unset | Server | Founder inbox | `team@serialexit.com` | Founder test inbox |
| `PARTNER_1_NAME` / `PARTNER_2_NAME` | Partner names in alert emails | Server | Internal | `Brijesh Patel` / `Sunil Sen` | Same |
| `PARTNER_1_EMAIL` / `PARTNER_2_EMAIL` | Principal partner alert recipients | Server | Internal | `partner1@serialexit.com` | Founder test inbox |
| `IP_HASH_SALT` | Random salt for IP hashing (`openssl rand -hex 32`) | Server | Generated CLI secret | `<64-char-random-hex>` | `<separate-preview-hex>` |
| `DAILY_OUTBOUND_EMAIL_CAP` | Daily outbound email cap safeguard | Server | Policy setting | `100` | `20` |
| `DRY_RUN_COMMS` | Force no-op email/DB simulation (`1` = dry run) | Server | Operational toggle | `0` (or unset) | `1` (automatic on `VERCEL_ENV=preview`) |
| `UPSTASH_REDIS_REST_URL` | Distributed rate limit & daily cap store (recommended) | Server | Upstash Console → Redis REST | `https://<db>.upstash.io` | Separate test DB or unset |
| `UPSTASH_REDIS_REST_TOKEN` | Auth token for Upstash REST API | Server | Upstash Console | `<upstash-token>` | Separate test token or unset |
| `TURNSTILE_SECRET_KEY` | Optional Cloudflare Turnstile bot check secret | Server | Cloudflare Dashboard → Turnstile | `<turnstile-secret>` | Cloudflare test key or unset |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Optional Turnstile public site key | Client | Cloudflare Dashboard → Turnstile | `<turnstile-site-key>` | Cloudflare test sitekey or unset |
| `FIREBASE_PROJECT_ID` | Firestore project ID (Phase 2) | Server | Firebase Console → Project Settings | `<prod-project-id>` | Leave unset (or staging project) |
| `FIREBASE_CLIENT_EMAIL` | Least-privilege IAM service account email (Phase 2) | Server | GCP IAM → Service Accounts | `sa@<project>.iam.gserviceaccount.com` | Leave unset |
| `FIREBASE_PRIVATE_KEY` | Service account private key (Phase 2) | Server | GCP IAM JSON key | `"-----BEGIN PRIVATE KEY-----\n..."` | Leave unset |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Alternative full/base64 service account JSON | Server | GCP IAM | `<base64-or-json>` | Leave unset |
| `PORTAL_ACCESS_KEY` | Dormant Partner Portal key (keep unset in Phase 1) | Server | Generated secret | Leave unset in Phase 1 | Leave unset |
| `CRON_SECRET` | Dormant retry scheduler secret | Server | Generated secret | `<64-char-random-hex>` | Leave unset |
| `NEXT_PUBLIC_POSTHOG_KEY` | Optional cookieless analytics key | Client | PostHog Project Settings | `<phc_key>` or unset | Unset |
| `NEXT_PUBLIC_POSTHOG_HOST` | PostHog ingestion host | Client | PostHog | `https://us.i.posthog.com` | Unset |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | Google Search Console TXT/meta token | Client | Google Search Console | `<token>` | Unset |

---

## 3. Pre-Launch Checklist
- [ ] All PR checks green on GitHub Actions (`npm run verify`, `npm audit --audit-level=high`, secret scan, smoke test, Firestore rules emulator suite).
- [ ] Custom domain added in Vercel (`serialexit.com` and `www.serialexit.com`); DNS A/CNAME records configured at registrar.
- [ ] `NEXT_PUBLIC_SITE_URL=https://serialexit.com` set in Vercel **Production** environment (trigger a fresh production rebuild so `NEXT_PUBLIC_*` inlines into metadata, JSON-LD, sitemap, and robots).
- [ ] Resend domain verification (SPF, DKIM, DMARC) completed for `serialexit.com`, and `CONTACT_FROM_EMAIL` set to `Serial Exit <noreply@serialexit.com>`.
- [ ] `IP_HASH_SALT` set to a fresh `openssl rand -hex 32` value in Vercel Production.
- [ ] (Recommended) `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` configured in Vercel Production for global cross-instance rate limiting & daily cap tracking.
- [ ] Verify Privacy Policy and Terms of Service pages (`/privacy`, `/terms`) have legal sign-off (remove `"STATUS: DRAFT FOR LEGAL REVIEW"` banner when approved).
- [ ] If Phase 2 Firestore is enabled: deploy `firestore.rules` (`firebase deploy --only firestore:rules`), confirm default-deny (`allow read, write: if false;`), and scope IAM service account to `roles/datastore.user` only.

---

## 4. Step-by-Step Go-Live
1. Merge the reviewed `release/prod-hardening` PR into `main` on GitHub.
2. Confirm Vercel Production environment variables from Section 2 are saved cleanly (**Production** scope only for production keys).
3. Promote or trigger a fresh Vercel Production deployment of `main` (rebuilds `NEXT_PUBLIC_SITE_URL`).
4. Verify TLS certificate status is active for both `serialexit.com` and `www.serialexit.com`.
5. Run Post-Launch Verification (Section 5).

---

## 5. Post-Launch Verification Checklist
1. **Canonical & HTTPS Redirects:**
   - `curl -I https://www.serialexit.com/` → returns `301` with `Location: https://serialexit.com/`.
   - `curl -I http://serialexit.com/` → redirects to `https://serialexit.com/`.
2. **Security Headers & Nonce CSP:**
   - Run `TARGET_URL=https://serialexit.com node scripts/check-headers.mjs` → verifies unique CSP nonces per request, `'strict-dynamic'`, zero `'unsafe-inline'` in `script-src`, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP, and disabled `X-Powered-By`.
3. **Dormant Endpoints Return 404:**
   - Confirm `/api/portal`, `/api/portal/leads`, `/api/portal/export`, `/api/automation/retry`, and `/api/webhooks/whatsapp` all return `404`.
4. **Live Form & Resend Delivery:**
   - Submit one real test enquiry on `https://serialexit.com/#contact`.
   - Confirm partner alert email arrives in `PARTNER_1_EMAIL` / `PARTNER_2_EMAIL` with `Reply-To` set to the test sender, and auto-acknowledgement arrives from `noreply@serialexit.com`.
5. **SEO Endpoints:**
   - Verify `https://serialexit.com/robots.txt`, `https://serialexit.com/sitemap.xml`, and `https://serialexit.com/manifest.webmanifest` return `200` referencing `https://serialexit.com`.

---

## 6. Rollback Procedure
1. **Instant Deployment Rollback (Vercel Dashboard):**
   - Go to Vercel Project → **Deployments** → find the previous verified Production deployment → click `...` → **Instant Rollback**.
2. **Git Revert (Code Rollback):**
   - Run `git revert -m 1 <merge-commit-sha>` on `main` and push to trigger a clean rebuild.
3. **Emergency Outbound Email / Form Kill-Switch (No Deploy Needed):**
   - Set `DRY_RUN_COMMS=1` (or `DAILY_OUTBOUND_EMAIL_CAP=1`) in Vercel Production env vars and redeploy, or revoke `RESEND_API_KEY` in Resend Dashboard.

---

## 7. Incident Response & Rotate-Keys Playbook
If any secret is suspected exposed or compromised:
1. **Contain immediately:** Enable `DRY_RUN_COMMS=1` on Vercel Production if active abuse is occurring.
2. **Rotate keys at provider consoles (never reuse):**
   - **Resend:** Revoke the compromised `RESEND_API_KEY` → issue a new key → update Vercel Production.
   - **Upstash Redis:** Reset REST token in Upstash Console → update `UPSTASH_REDIS_REST_TOKEN`.
   - **Firebase / GCP IAM (if configured):** Create a new key for the service account, update `FIREBASE_PRIVATE_KEY` / `GOOGLE_SERVICE_ACCOUNT_JSON` in Vercel, then **delete the old key ID** in GCP IAM.
   - **Turnstile / WhatsApp / Portal / Cron / Salt:** Regenerate secrets (`openssl rand -hex 32` for `IP_HASH_SALT` / `CRON_SECRET` / `PORTAL_ACCESS_KEY`) and update Vercel env vars.
3. **Redeploy** Vercel Production so serverless functions pick up rotated values immediately.
4. **Audit:** Check Resend activity logs, Vercel Function logs, and GCP Audit Logs / Firestore `automation_logs` for unauthorized dispatches.
