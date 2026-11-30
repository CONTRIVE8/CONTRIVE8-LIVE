# Monitoring and alerts (Sentry, uptime, security events)

**Status: the code is integrated; Sentry is NOT active until you add a DSN and see a real test event arrive.** Nothing is sent, and the SDK is not even downloaded by visitors, while `VITE_SENTRY_DSN` is empty.

## What is in the code
| Piece | Where |
|---|---|
| Frontend SDK (`@sentry/react`, loaded on demand) | `src/lib/sentry.ts`, started from `src/main.tsx` |
| Data scrubbing (browser) | `src/lib/sentryScrub.ts` (tests: `src/lib/sentryScrub.test.ts`) |
| Every caught error already flows in | `devError()` in `src/lib/logger.ts` → `reportError()` → Sentry |
| Backend / edge functions (fetch-based, no SDK) | `supabase/functions/_shared/sentry.ts`, called from `guard.ts` |
| Private source maps | `vite.config.ts` (`@sentry/vite-plugin`, only when `SENTRY_AUTH_TOKEN` is set) |
| Security events (MFA, etc.) | `public.security_events` |

Captured: unhandled exceptions and promise rejections (SDK global handlers), anything reported through `devError` (API/database failures, auth errors, AI failures in the chat hooks), edge-function crashes, AI-provider failures (network errors, timeouts, 5xx), and rate-limiter / spending-gate outages. Performance: browser tracing at 10 % in production (100 % elsewhere), no trace headers sent to third parties.

## Privacy: what is never sent
Passwords, auth tokens, JWTs, API keys, e-mail addresses, cookies, request headers, request/response bodies, query strings, the signed-in person (no user object, no IP), form input, console output, message text, AI prompts/replies, documents, database rows and local variables.
Enforced twice: the SDK is told not to collect them (`dataCollection` in `src/lib/sentry.ts`), and `beforeSend` / `beforeSendTransaction` / `beforeBreadcrumb` scrub whatever is left. The edge events are built from scratch (error type, redacted message, file:line frames, function name, status) so there is nothing else to leak. The unit tests plant fake secrets and check none survive.

## Set it up (about 15 minutes, needs your Sentry account)
1. Sentry → create **two projects**: `contrive8-web` (platform React) and `contrive8-edge` (platform JavaScript/Node). Copy each project's **DSN**.
2. **Frontend** — Vercel → Settings → Environment Variables (Production, and Preview if you want):
   - `VITE_SENTRY_DSN` = the web project's DSN (public; it can only send events)
   - `VITE_APP_ENV` = `production`
3. **Backend** — set the edge secret and redeploy the functions:
   ```powershell
   supabase secrets set SENTRY_DSN="<edge project DSN>" SENTRY_ENVIRONMENT="production"
   supabase functions deploy ai-chat   # and the others (see the deploy loop in the report)
   ```
4. **Source maps (optional but recommended)** — Sentry → Settings → Developer Settings → Internal Integration (or an org auth token) with `project:releases` and `org:read`. In Vercel add, **not prefixed with VITE_** (build-time only, never reaches the browser): `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` (org slug), `SENTRY_PROJECT` (web project slug). On build the maps are generated hidden, uploaded to Sentry, and **deleted from `dist/`**; the site never serves them. Without these three variables the build ships no maps at all (current behaviour).
5. CSP: `vercel.json` already allows `*.ingest.sentry.io`, `*.ingest.us.sentry.io`, `*.ingest.de.sentry.io` in `connect-src`. If your DSN host differs, add it.
6. Redeploy Vercel.

## Prove it works (do not skip — "configured" is not "working")
- **Frontend:** open the deployed site, DevTools console, run `__sentryTest()`. It prints `sent - check Sentry in a minute`. The event "CONTRIVE8 Sentry test error (frontend)" must appear in the web project.
- **Backend:** invoke any function with a payload that makes it throw, or temporarily call a function with an invalid provider key; the event `Error` tagged `runtime=supabase-edge` must appear in the edge project. (A quick way: in the Supabase dashboard → Edge Functions → pick a function → *Test* with an empty body for one that requires fields; unhandled errors are reported, normal 4xx are not.)
- **Scrubbing:** open the event; check there is no user, no request headers/body and no e-mail/token text.
- **Alerts:** Sentry → Alerts → create: "new issue", "error spike" (> 1 % of sessions), notify email + phone.

## Uptime
Any external monitor (UptimeRobot / Better Stack): `https://<domain>/` every 1–5 min, and `https://hgbuphpufacjkcjquupd.supabase.co/auth/v1/health` with the anon `apikey` header. Alert by email + phone.

## Supabase
Dashboard → Reports (API errors, DB CPU, connections), Logs → Auth (failed sign-ins), and billing/usage alerts.

## In-product signals
`select * from public.security_events order by id desc limit 50;` · Admin → AI usage / Request logs / **AI Spending** alerts (warning and cap-reached). Suggested thresholds: 5+ `mfa_failed` in 10 min from one user; AI spend > 80 % of the monthly cap (the spending screen raises this itself).
