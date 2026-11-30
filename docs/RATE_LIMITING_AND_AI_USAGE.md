# Rate limiting and AI usage monitoring

Admin pages: **AI & Platform Usage** → Rate Limiting, AI Usage, Request Logs, Usage Policies (`/admin/usage/...`).
Migration: `supabase/migrations/20261112100000_rate_limiting_ai_monitoring.sql`. Shared code: `supabase/functions/_shared/guard.ts` (+ `usage.ts`).

## How a request is handled
1. The edge function authenticates the caller (a signed-out caller is allowed only on `ai-mentor`, and is limited per network address).
2. `rl_begin` runs **in the database**. It resolves the policy, checks every counter (burst, window, daily, monthly, plus the extra `ai-chat:<module>` feature) and, only if all have room, consumes them and writes one `request_events` row. A refusal consumes nothing and is recorded as `rate_limited`.
3. Refused → `429` with `Retry-After`. If the limiter itself cannot answer → `503` (it **fails closed**: a broken limiter never means free AI).
4. The handler runs. Each provider call is saved to `ai_provider_calls` with the tokens the provider reported. `rl_finish` closes the request once (first terminal status wins).

## Algorithm and storage
Fixed window counters in `rate_limit_windows`, one `INSERT … ON CONFLICT DO UPDATE … WHERE count < max` per counter, so concurrent requests cannot overshoot (tested with 40 parallel connections → exactly the limit allowed). A short burst limit covers the fixed-window edge. Expired counters and requests stuck in `started` > 30 min are cleaned up opportunistically.

## Policies
Table `rate_limit_policies`: feature, scope (user/ip), max, window, burst, daily, monthly, role, enabled. Resolution: role-specific enabled policy → general enabled policy → built-in fallback (`rl_builtin`, so an empty or disabled table is still safe). IP scope is tightened to a third. Every change is written to the append-only `rate_limit_policy_audit` (who, when, before/after, reason); loosening a limit a lot or disabling one asks for confirmation. Default limits are seeded for 24 features (e.g. `ai-chat` 90/h, burst 12, 500/day; `delete-account` 3/h).

## Covered endpoints
ai-chat, ai-mentor, idea-explorer, idea-generator, idea-validator, idea-evolution, pitch-deck-generator, pitch-feedback, pitch-regenerator, strategy-builder, role-intelligence, admin-intelligence, investor-matcher, lesson-verifier, match-engine, mentor-meeting, delete-account.
**Not covered:** `hackradar-ingest`, `email-dispatch`, `broadcast-send` (schedule/admin only, no AI); Supabase Auth sign-in/sign-up limits (set in the Supabase dashboard, not in code); mentor applications and bookings that the browser writes straight to the database.

## Telemetry
- Tokens: stored exactly as the provider reported (`token_source = provider`). ai-chat asks the gateway for stream usage; if the gateway does not send it, an estimate is stored and labelled `estimated`. No usage at all → NULL (unknown), never 0.
- Failed, cancelled and interrupted streams are recorded. Retries inside one request are separate provider calls under one request, so nothing is counted twice.
- Not stored: prompts, answers, API keys, headers, raw IP addresses (a salted hash is used for the network key). Free-form metadata keys that look sensitive are dropped.
- Cache hits in ai-chat count as requests with no tokens.

## Cost
Cost is computed only from `ai_model_pricing` (provider, model, input/output/cached price per 1M tokens, currency, effective dates, source, verified-at), using the price in force when the call happened, and only from provider-reported tokens. **No prices are seeded.** Until an admin records a verified price, cost shows as *unavailable*, not 0. Partly priced requests are flagged; mixed currencies are not summed.

## Retention
Usage Policies → Retention purges request events older than N days (7–3650); provider calls follow. The purge is audited.

## Configuration (optional secrets)
- `RATE_LIMIT_IP_SALT`: salt for hashing network addresses (set a random value).
- `RATE_LIMIT_IP_HEADER`: header holding the client address (default `cf-connecting-ip`; `X-Forwarded-For` is deliberately not trusted).

## Tests
- `bash supabase/tests/messaging/run_ratelimit_tests.sh` (also in `run_all.sh`): limits, concurrency, burst/quotas, expiry, safe defaults, permissions, validation, audit, telemetry, cost, dashboards, retention.
- `npx vitest run src/lib/rateLimitCoverage.test.ts src/lib/platformUsage.test.ts src/lib/rateLimit.test.ts src/pages/admin/UsagePages.test.tsx`.
