# CONTRIVE8 — Security remediation & production hardening report

Scope: the repository as delivered. Nothing here was run against your live Supabase / Vercel / AI-provider / GitHub accounts, so every item that depends on a dashboard setting is labelled **IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED** with exact steps in section E.

Status words used: **FIXED AND VERIFIED** (done and proven by a test I ran) · **IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED** · **PARTIALLY FIXED** · **NOT FIXED** · **NOT APPLICABLE / ALREADY CORRECT**.

## A. Phase 0 baseline (what the code really contained)

| Earlier claim | What the audit found |
|---|---|
| "4 tables have no RLS" | **Only `reserved_usernames` lacked RLS.** The three settings tables (`20260922110000_settings_and_privacy.sql`) enable RLS through a `format('%I')` loop and are correct. My earlier answer was wrong on this point. |
| Reserved usernames protected | Only enforced at sign-up. A signed-in user could rename to `admin` / `support`. |
| No security headers | Confirmed: `vercel.json` had only the SPA rewrite. |
| CORS `*` | Confirmed in `_shared/cors.ts`, `_shared/guard.ts` and 12 functions. |
| No admin MFA / CAPTCHA | Confirmed: no `mfa`/`captcha` code anywhere. |
| robots.txt allows everything | Confirmed (including `/dashboard`, `/admin`). |
| Hard-coded secrets | **None found.** Only the Supabase *anon* (publishable) key is in source, which is public by design (its role claim was decoded: `anon`). `.env` is git-ignored. |
| Default / seeded admin | **None.** New users get `student`; no migration inserts an admin; roles cannot be written from the browser. |
| Emergency AI stop, per-user/module/provider quotas, atomic limiter, fail-closed 503 | **Already correct** (registry platform switch with mandatory reason; advanced quotas; `rl_begin`). Not re-implemented. |
| Edge-function auth | All functions use in-code JWT verification (`getClaims`) — correct; admin functions additionally check `has_role`. |
| Source maps | Vite default is off; now pinned explicitly. |
| Console statements | 23 found; 19 unguarded ones printed raw error objects in production. |

## B. Per-issue status

| # | Issue | Status | Evidence / note |
|---|---|---|---|
| 1 | Security headers (HSTS, nosniff, Referrer-Policy, Permissions-Policy, X-Frame-Options, COOP) | IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED | `vercel.json`; 10 static tests. Live response headers not observed. |
| 2 | Content-Security-Policy | IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED | Shipped as **Report-Only** (cannot break meetings/uploads/AI/auth while you observe). Switch to enforcing after one clean week (E.2). |
| 3 | RLS gap (`reserved_usernames`) | FIXED AND VERIFIED (on the test database) | Migration `20261122100000`; 18 DB assertions incl. anon/authenticated read/insert/update/delete denied and `is_username_available` still public. Run `verify_production.sql` on production. |
| 4 | Reserved usernames bypass on rename | FIXED AND VERIFIED | Trigger `profiles_reserved_username`; existing holders untouched. |
| 5 | AI provider spend protection | PARTIALLY FIXED | In-app limits/emergency stop already existed. **Provider-side hard cap and billing alerts can only be set in the provider dashboard** (E.4). |
| 6 | Git / secret audit | PARTIALLY FIXED | Working tree scanned (patterns for common key formats, private keys, JWTs): clean. The uploaded copy has **no Git history**, so history was **not** scanned. Run `gitleaks` on the real repo (E.5). |
| 7 | CAPTCHA | IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED | Turnstile widget on sign-in, sign-up, forgot-password; token passed to Supabase, which verifies it server-side. Dormant until `VITE_TURNSTILE_SITE_KEY` **and** the Supabase setting are both on (E.1). |
| 8 | Mandatory admin MFA | NOT ENABLED (switched off by owner decision; code kept dormant) | Gate not mounted; database flag `admin_mfa_enforced=false`; edge secret `ADMIN_MFA_REQUIRED` unset. Re-enable steps in `docs/security/ADMIN_MFA_OFF_ON.sql`. |
| 9 | MFA lockout safety | FIXED AND VERIFIED | Enrolment needs no admin right; break-glass switch + factor reset documented; admin privilege dialog no longer swaps the admin's session (it re-checks the password on a throw-away client). |
| 10 | Security event logging | PARTIALLY FIXED | `security_events` + `log_security_event` (whitelist, flood-capped, admin-read-only). No admin screen yet — read it with SQL. |
| 11 | Leaked-password protection | NOT FIXED in code — dashboard-only | Supabase setting (E.1). |
| 12 | Email verification | IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED | Sign-up screen now tells the person to check their email when confirmation is on; switch is a Supabase setting (E.1). |
| 13 | Per-function JWT/authz re-audit | PARTIALLY FIXED | Authentication is done in code in every function (earlier security review); the three admin-only functions and `requireRole` now also require MFA. A second full line-by-line re-audit of all 23 functions was not repeated in this pass. |
| 14 | CORS allowlist | IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED | `ALLOWED_ORIGINS` secret; no wildcard; no automatic Vercel previews; localhost allowed for dev; OPTIONS answered centrally. 4 tests. **You must set the secret before deploying** or production browser calls are blocked (E.3). Edge code was syntax-checked but cannot be type-checked here (no Deno). |
| 15 | API abuse protection / advanced AI quotas / emergency shutdown | NOT APPLICABLE — ALREADY CORRECT | Existing limiter, quotas and registry stop kept as is. |
| 16 | Dependency remediation | PARTIALLY FIXED | `npm audit fix` (no `--force`): 33 → 30 advisories. Remaining need breaking upgrades (E.6). |
| 17 | File-upload content validation | FIXED AND VERIFIED (client side) | `fileSniff.ts` checks magic bytes and blocks HTML/SVG/script/executables; wired into posts/shorts/avatars, profile images, message attachments, idea documents (+6 tests, existing upload tests updated to genuine headers). Buckets already enforce size/MIME on the server. Other upload hooks (mentor docs, hackathon docs, learning, resumes) still rely on bucket limits — **PARTIALLY FIXED**. |
| 18 | Token storage | NOT APPLICABLE | Supabase JS default (localStorage session). The strict CSP is the mitigation; moving to cookies would need a server layer. |
| 19 | Console logging | FIXED AND VERIFIED | Production strips `console.log/debug/info` and `debugger`; all error logging goes through `devError` (dev-only) → `reportError` hook. |
| 20 | Source maps | FIXED AND VERIFIED | `build.sourcemap:false`; build produced 0 `.map` files. |
| 21 | Search-engine indexing | IMPLEMENTED — PRODUCTION VERIFICATION REQUIRED | `robots.txt` disallows private areas; `X-Robots-Tag: noindex` headers on them. No sitemap/canonical (domain not final). |
| 22 | Privacy / terms / cookies | PARTIALLY FIXED | Pages exist (`/privacy`, `/terms`, `/cookies`, `/data-protection`, `/acceptable-use`). No tracking cookies are set by the app, so no consent banner was added. Legal wording needs your lawyer's review. |
| 23 | Sentry / uptime / alerts / incident response | PARTIALLY FIXED | Reporting hook, `MONITORING.md`, `INCIDENT_RESPONSE.md`. **Sentry SDK is not installed and no DSN exists** — 10-minute setup in `MONITORING.md`. |
| 24 | Accessibility / Lighthouse | NOT FIXED (not run) | Lighthouse needs a deployed URL; not run. MFA gate was built with labelled controls and `role="alert"`. |

## C. Coverage matrix (requirement → where)

Headers/CSP → `vercel.json`, `src/security/deployConfig.test.ts` · RLS/reserved names → migration `20261122100000`, `run_security_hardening_tests.sh` · MFA → migration `20261122110000`, `run_admin_mfa_tests.sh`, `src/lib/adminMfa.ts`, `AdminMfaGate.tsx`, `_shared/auth.ts` · CAPTCHA → `src/lib/captcha.ts`, `CaptchaWidget.tsx`, `AuthContext.tsx`, `Auth.tsx` · CORS → `_shared/cors.ts`, `_shared/guard.ts` + every function (12 static headers removed, 4 unwrapped handlers wrapped, the rest via `withTelemetry`) · Uploads → `src/lib/fileSniff.ts` · Logging → `src/lib/logger.ts`, `errorReporting.ts`, `vite.config.ts` · Runbooks → `docs/security/*`.

## D. Migration report

| File | Does | Rollback |
|---|---|---|
| `20261122100000_security_hardening.sql` | RLS + revoke on `reserved_usernames`; `is_reserved_username()`; trigger on `profiles` | block at the bottom of the file |
| `20261122110000_admin_mfa_and_security_events.sql` | `security_settings`, new `has_role()` (admin needs AAL2 for end-user sessions), `security_events`, `log_security_event()` | block at the bottom (re-create original `has_role` from migration `20260118053854`) |

Both are idempotent (each was applied twice in tests), additive, drop nothing, touch no user data. **Apply order matters for people:** after `…110000`, every existing admin sees the enrolment screen at next sign-in until they enrol. Enrol your own account **first**, in a second browser tab, before telling other admins.

## E. Manual production checklist

### E.1 Supabase dashboard
1. SQL editor: run the two migrations in order; then `docs/security/verify_production.sql` (all rows OK).
2. Authentication → Attack Protection → **Enable CAPTCHA**, provider Cloudflare Turnstile, paste the **secret** key.
3. Authentication → Attack Protection → **Leaked password protection** on; minimum password length 8+ (12 recommended).
4. Authentication → Sign In / Providers → Email → **Confirm email** on.
5. Authentication → Multi-Factor → TOTP: enrol & verify **enabled**.
6. Authentication → URL configuration: Site URL and redirect allow-list contain only your real domains.
7. Edge Functions → Secrets: add `ALLOWED_ORIGINS=https://<your-domain>,https://www.<your-domain>`; redeploy all functions (`supabase functions deploy <name>` for each, or the loop in the steps I give you).
8. Settings → API: confirm the service-role key is not in any frontend env var.
9. Storage: confirm buckets that must be private are private.
10. Billing/usage alerts on.

### E.2 Vercel
1. Env: `VITE_TURNSTILE_SITE_KEY` (Production + Preview). Redeploy.
2. After deploying, check `curl -sI https://<domain>/ | grep -i "strict-transport\|content-security\|x-frame\|nosniff\|referrer\|permissions"`.
3. Use the app for a week (sign-in, upload, a meeting, AI chat) with DevTools Console open; fix any CSP violations; then in `vercel.json` rename `Content-Security-Policy-Report-Only` to `Content-Security-Policy` and redeploy.
4. Enable Vercel deployment protection for preview URLs.

### E.3 CORS test
`curl -si -X OPTIONS https://hgbuphpufacjkcjquupd.supabase.co/functions/v1/ai-chat -H "Origin: https://evil.example" -H "Access-Control-Request-Method: POST"` → no `access-control-allow-origin`; repeat with your real origin → echoed back.

### E.4 AI provider
Set a monthly hard cap, alerts at 50/80/100 %, and one key per environment. Keep the in-app emergency stop (Admin → AI Control) as the first lever.

### E.5 GitHub
Branch protection on `main` (PR + review), secret scanning + push protection on, Dependabot alerts on, run `gitleaks detect --redact` on the full history; rotate anything it finds.

### E.6 Dependencies (needs your decision — each is a major upgrade)
Remaining after the safe fix: `vitest`/`tinypool` (critical, dev-only), `vite`/`esbuild` (dev server only), `zod` (high; used at runtime — upgrade to 4.x needs a test pass), `pptxgenjs`/`image-size` (high; pptx export), `react-router-dom` (moderate). None is exploitable from the public site's own pages without those code paths, but upgrade zod and pptxgenjs first; do each in its own PR.

### E.7 Sentry
See `docs/security/MONITORING.md`.

## F. Readiness verdict

**CONDITIONALLY READY — MANUAL PRODUCTION VERIFICATION REQUIRED.** (Admin MFA is currently switched off; admin accounts are protected by password only.)

The code-level controls are in and tested. It is not honest to say "ready" until: both migrations are applied and verified, your own admin account is enrolled in MFA, `ALLOWED_ORIGINS` is set before the edge functions are redeployed, Supabase CAPTCHA / leaked-password / email-verification settings are on, the CSP has run clean in report-only for a week, the provider spend cap is set, and gitleaks has been run on the real Git history.


---
Phase 2 (secrets, email confirmation, AI spend caps, Sentry, secure uploads): see `docs/security/REMEDIATION_PHASE2.md`, `SECRETS.md`, `UPLOADS.md`, `MONITORING.md`.
