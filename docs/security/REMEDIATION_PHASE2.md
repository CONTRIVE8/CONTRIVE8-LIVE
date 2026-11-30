# Security hardening - phase 2 report

Status words: **FIXED AND VERIFIED** (ran, with evidence) · **IMPLEMENTED — AWAITING CONFIGURATION** (code done and tested; needs a switch, key or deploy from you) · **PARTIALLY IMPLEMENTED** · **NOT IMPLEMENTED** · **FAILED TEST** (none).

## 1. Gaps identified → status

| # | Gap | Status |
|---|---|---|
| 1a | Secrets in the current code | **FIXED AND VERIFIED** — scanner finds nothing in 1,089 files; a planted dummy key is detected (positive control) |
| 1b | Secrets in Git history | **NOT IMPLEMENTED (could not be run)** — the supplied copy has an empty repository (0 commits). Run `node scripts/secret-scan.mjs --history` / gitleaks on your real clone. Nothing here says your history is clean |
| 1c | Secret scanning in CI, pre-commit, `.gitignore`, `.env.example`, rotation docs | **IMPLEMENTED — AWAITING CONFIGURATION** (push the workflow; run `git config core.hooksPath .githooks`; the CI job has not run on GitHub) |
| 2A | Leaked-password protection | **IMPLEMENTED — AWAITING CONFIGURATION** — friendly errors (never reveal breach lookups) tested; the protection itself is a Supabase Auth setting (Pro plan) |
| 2B | Email confirmation | **IMPLEMENTED — AWAITING CONFIGURATION** — verification-pending screen, resend with cooldown + server limits, expired-link handling, OAuth untouched, all tested; enforcement comes from the Supabase "Confirm email" switch. There is no row-level-security check of `email_confirmed_at`, so if the switch is off, only the screen stops unverified users |
| 2C | AI provider spending cap | **FIXED AND VERIFIED** for estimated cost — atomic server-side gate (advisory lock), per-provider / global / daily / monthly caps, warning alerts, emergency shutdown, admin restore, independent from per-user quotas; 41 database tests. Costs are **estimates** from recorded tokens × stored prices (labelled; fallback price labelled separately), not provider invoices. Embedding and HackRadar calls that report no tokens are unpriced |
| 3 | Sentry | **IMPLEMENTED — AWAITING CONFIGURATION** — SDK installed, frontend + edge integration, scrubbing tested. **Not active**: no DSN and no real event received |
| 4 | Upload validation | **PARTIALLY IMPLEMENTED** — see section 3 |

## 2. Fixes implemented (what changed)
* **Secrets**: `scripts/secret-scan.mjs`, `.gitleaks.toml`, `.githooks/pre-commit`, `.github/workflows/security.yml`, `.gitignore`, `.env.example`, `docs/security/SECRETS.md`.
* **Auth**: `src/lib/authErrors.ts`, `src/hooks/useResendVerification.ts`, `src/components/auth/VerifyEmailPending.tsx`, `ProtectedRoute.tsx`, `Auth.tsx`, `AuthContext.tsx`, `settingsRules.ts`.
* **AI spend**: migration `20261123100000_ai_spend_caps.sql`, `_shared/guard.ts` (gate on every guarded AI function), `hackradar-ingest`, `AISpendCaps.tsx` (admin → Rate limiting → "AI Spending"), `src/lib/aiSpend.ts`, `useAiSpend.ts`.
* **Sentry**: `src/lib/sentry.ts`, `sentryScrub.ts`, `main.tsx`, `vite.config.ts` (hidden source maps, uploaded privately only when auth variables exist), `_shared/sentry.ts`, `vercel.json` (CSP hosts), `docs/security/MONITORING.md`.
* **Uploads**: `src/lib/uploadPolicy.ts`, `_shared/uploadVerify.ts`, `functions/verify-upload`, migration `20261124100000_secure_uploads.sql`, hooks `useMentorApplicationDocs`, `useMentorPlatform`, `useOrganizer`, `useLearning`, `useResume`, `useGroup`, `useIdeaWorkspace` (earlier: posts, profile images, message attachments), `docs/security/UPLOADS.md`.

## 3. Uploads in detail
| Requirement | Status |
|---|---|
| Name rules: traversal, hidden files, control chars, double / blocked extensions | **FIXED AND VERIFIED** (database trigger; 63 database tests + 85 unit tests) |
| Extension allow-list per bucket, size, declared MIME, hourly rate limit | **FIXED AND VERIFIED** in the test database (trigger) |
| Real file signature (magic bytes) | Browser: **FIXED AND VERIFIED**. Server (`verify-upload`): **IMPLEMENTED — AWAITING CONFIGURATION** — logic is unit-tested (spoofed MIME, wrong signature, executable renamed, empty, oversized) but the function itself has **not been run** (no Deno here; syntax-checked only). Deploy and try one upload |
| Private buckets for resumes / mentor documents | **FIXED AND VERIFIED** (migration forces `public=false`; signed links only) |
| Storage RLS | Existing policies kept (not rewritten); cross-user checks existed in earlier suites and still pass |
| Audit log of uploads / downloads / deletes / rejects | **FIXED AND VERIFIED** (database) — refusals raised by the trigger itself cannot be logged by it (documented) |
| Short signed links | Resume 60 s, mentor docs/resources 120 s, hackathon/idea 300 s. **Learning media 1 h** (video playback) |
| Quarantine before publication | **NOT IMPLEMENTED** as a separate bucket; the app links an upload only after `verify-upload` passes, which deletes failures |
| Malware scanning | **NOT IMPLEMENTED — needs your infrastructure**; the hook (`MALWARE_SCAN_URL`) is built and documented |
| Real Supabase Storage behaviour of the trigger | **Not tested on a live project.** The test database mimics `storage.objects`. Some Storage versions fill size / MIME in a second step; the trigger handles both, but please upload one file of each kind after deploying |

## 4. Database migrations (run in this order, SQL editor)
1. `20261123100000_ai_spend_caps.sql`
2. `20261124100000_secure_uploads.sql` (safe to repeat; if it prints a WARNING about triggers on `storage.objects`, see `docs/security/UPLOADS.md`)

## 5. Supabase configuration changes (dashboard)
* Authentication → Sign In / Providers → Email → **Confirm email: ON**
* Authentication → Attack Protection → **Prevent use of leaked passwords: ON** (Pro plan or higher)
* Authentication → Attack Protection → **CAPTCHA (Turnstile)** with your secret key (optional but recommended)
* Authentication → URL Configuration: Site URL and redirect URL `https://<your-domain>/auth`
* Provider consoles (Google AI / OpenAI / gateway): set their own **billing hard cap** — the in-app cap is an estimate

## 6. Environment variables
| Where | Name | Purpose |
|---|---|---|
| Vercel (public) | `VITE_SENTRY_DSN`, `VITE_APP_ENV` | frontend Sentry |
| Vercel (build only) | `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | private source-map upload |
| Vercel (public) | `VITE_TURNSTILE_SITE_KEY` | CAPTCHA widget |
| Vercel (public) | `VITE_UPLOAD_VERIFY_STRICT=true` | after `verify-upload` is deployed |
| Function secrets | `SENTRY_DSN`, `ALLOWED_ORIGINS` | edge Sentry / CORS |
| Function secrets (optional) | `MALWARE_SCAN_URL`, `MALWARE_SCAN_TOKEN`, `MALWARE_SCAN_REQUIRED` | malware scan |

## 7. External integrations
Sentry (needs project + DSN) · Cloudflare Turnstile (needs keys) · GitHub Actions + Gitleaks (needs push) · malware scanner (needs your service). **None of these is confirmed working from here.**

## 8–9. Tests run and results (this session, in the working copy)
| Check | Result |
|---|---|
| Full unit test suite (`vitest`) | 3,351 passed, **2 failed** — the same 2 known `contactPrivacy` failures that existed before (generated Supabase types); no new failures |
| TypeScript (`tsc`) | 148 errors — identical to the baseline before this work (0 new) |
| Production build (`vite build`) | succeeds |
| Database suites (`run_all.sh`, local Postgres) | 5,558 PASS lines, **0 FAIL** (includes 41 AI-spend and 63 upload checks) |
| Secret scan, current tree | clean; positive control detected |
| Secret scan, Git history | **not run — no history** |
| Auth: compromised password / expired link / resend limit / unverified gate | unit-tested (`authErrors`, `ProtectedRoute.verify`, resend hook). **Not tested against a live Supabase Auth** |
| AI spend: provider / daily / monthly caps, concurrency, shutdown, per-user quotas intact | database-tested |
| Sentry: scrubbing | unit-tested. **Event delivery: not tested (no DSN)** |
| Uploads: valid, spoofed MIME, bad signature, oversize, traversal, double extension, empty, rate limit, audit, cross-user audit access | database + unit tests. Unauthorised cross-user download relies on the unchanged storage policies |

## 10. Remaining manual configuration
Everything in sections 4–6; deploy `verify-upload`; `supabase functions deploy` for functions changed by the AI-spend gate (`guard.ts` is shared: redeploy all AI functions); run the history scan on the real repository; send one Sentry test event (MONITORING.md); upload one file of each kind on the live site.

## 11. Remaining risks
* Git history unscanned — treat any key that ever lived in the repo as exposed until you scan or rotate.
* AI cost figures are estimates; a provider-side cap is the real backstop. Embedding / HackRadar usage without token counts is not priced.
* No malware scanning until you provide a scanner; no separate quarantine bucket.
* `verify-upload` unexecuted; the storage trigger untested on live Storage.
* Email confirmation relies on the Supabase setting (no row-level email check).
* Learning-media links last 1 hour.
* Sentry and CAPTCHA are inactive until configured.
* Admin two-step verification is off at your request (documented in `ADMIN_MFA_OFF_ON.sql`).

## 12. Production checklist
1. Unzip over the project, `npm install`.
2. Run both migrations; check `docs/security/verify_production.sql`.
3. Set Vercel and function secrets (section 6); redeploy the site.
4. `supabase functions deploy verify-upload` and the AI functions; set `VITE_UPLOAD_VERIFY_STRICT=true`; redeploy.
5. Dashboard toggles (section 5); provider billing caps.
6. `git config core.hooksPath .githooks`; push; confirm the "Security" workflow passes; run the history scan locally.
7. Send a Sentry test event (frontend + function); confirm it arrives scrubbed.
8. Upload a resume, a mentor document, a hackathon PDF, a learning video; confirm each opens by short signed link only.
9. Admin → Rate limiting → AI Spending: set limits, test the emergency shutdown and restore.
