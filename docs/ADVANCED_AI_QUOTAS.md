# Advanced AI quotas

Admin → AI & Platform Usage → Rate Limiting → **Advanced Quotas**. This **extends** the existing rate limiter (`rate_limit_policies`, `rate_limit_windows`, `request_events`, `rl_begin`). There is no second limiter and no second usage ledger. Migration: `supabase/migrations/20261118100000_advanced_ai_quotas.sql`. Phase 3 (prompts, models, providers) is **not** part of this.

## What is limited
Every limit is independent; **empty = off**.

| Group | Limits |
|---|---|
| Requests | per window (default 1 hour, as before), per minute, per day, per month |
| Tokens | per hour, per day, per month (counted from `request_events`) |
| Per request | max input, max output, max total tokens |
| Concurrency | per person, and everyone together |

## Where a limit comes from (precedence)
`Global defaults → Role limit → Individual override`, per module.
* **Global** = the policy for the reserved feature `all-ai`. Every signed-in AI request is counted against it **in addition to** the module's own policy. No `all-ai` policy = no global limit (today's behaviour).
* **Module** = the policy of that function (`idea-generator`, `ai-chat`, `ai-chat:mentor`, `pitch-evaluate`, …). Names come from the AI capability registry, so there are no duplicate module ids.
* **Role** = a policy with a `role_scope`. It replaces the module's everyone-limit for people with that role (existing behaviour of `rl_resolve`).
* **Individual override** = `rate_limit_user_overrides`. It wins over role and module values, can raise **or** lower a limit, can be for one module or all modules, can start and end at set times, and can pause AI access. It never applies to the `all-ai` global policy, and it can never bypass the registry's switches (those are checked first).
* Changing a role or module policy **never touches** a person's override. The People tab shows, for every limit, the effective value and where it comes from (Personal override / Role limit / Module limit / Global limit / Built-in default / Off).
* **The strictest enabled counter wins**: a request must have room in the global counter, the module counter and any extra counter it is charged to.

Existing production limits are unchanged: the migration only adds nullable columns, and the new gate treats `NULL` as "not limited".

## Enforcement (server side)
`supabase/functions/_shared/guard.ts` → `beginRequest()` → registry check (`ai_capability_check`) → `rl_begin` (one atomic database call):
1. Is this person paused? (override) → refuse, nothing counted.
2. Take a per-person advisory lock, so two simultaneous starts cannot both pass the concurrency count.
3. For the module, then the global policy: concurrency (person, everyone) → token quotas (what is recorded so far this hour/day/month) → burst → per minute → window → day → month. The counters move inside a sub-transaction; if any one is full, **every** increment is undone, so a refused request costs nothing.
4. Reserve: the `request_events` row with status `started` **is** the reservation (written in the same transaction as the checks).
5. The function runs; `rl_finish` records the outcome and releases the reservation on success, failure, timeout or cancel. A `started` row older than 10 minutes stops counting (crash recovery); the existing housekeeping marks it abandoned after 30 minutes.
6. Provider-reported tokens are recorded by the existing `rl_provider_call` path; estimates are stored with `token_source = 'estimated'` and shown separately.

Per-request caps (`max_input/output/total_tokens`, the strictest across policies) are returned to the gate. `gatewayFetch` and the streamed ai-chat call refuse a request whose **estimated** input (≈4 characters per token) is over the cap — **before** the provider is called — and pass `max_tokens` (the output cap, or the room left under the total cap) to the provider.

A refusal is a structured body: `code` (`rate_limited` | `quota_exceeded` | `concurrency_limit` | `ai_access_paused` | `quota_request_too_large`), `reason` (minute, hour, day, month, tokens_*, concurrent, suspended, …), `scope` (`all`/`feature`), `limit`, `used`, `reset_at`, `retry_after_seconds`. The sentence never names the feature id, policy, role or any admin setting, and no keys or prompts are in it.

Time rules: minute and hour windows are fixed UTC windows; **day and month are UTC calendar day and month** (as in the existing limiter). The member notice shows the reset time in their own time zone.

## Member experience
`AiQuotaNotice` (shown in the AI chat composer) reads `my_ai_quota()` — the caller's own request counts only. Silent below 80%; at 80% "80 of 100 daily AI requests used."; at the limit "You have reached your daily AI request limit (100/100). Your quota resets at 12:00 AM." No tokens, cost, policy or role is shown. Conversations are never deleted by a refusal, and a module that is under its own limit stays available. A refusal in one module does not consume another's allowance.

## Audit
Every admin change writes an immutable row to `rate_limit_quota_audit` (who, target, before/after, reason, time) and to the platform `admin_audit_log`. Rejected requests are in `request_events` with `metadata.dimension` (the reason) — that is the quota-exceeded and concurrency-failure record. Pauses and restores are their own audit actions. Only admins can read or change any of this (checked inside each `admin_quota_*` function; the tables have RLS on and no member grants).

## Admin screens
Overview (requests/tokens today, running now, utilization, people approaching or at a limit, rejections by reason, heaviest users, recent changes) · Global · Roles (add, edit, duplicate to another role, switch off) · Modules (searchable) · People (search by name/username/id, usage, effective limits with origin, overrides, pause/restore, reset counters) · Usage (24h / 7d / 30d / custom UTC-day range; requests vs rejections, tokens provider-reported vs estimated, rejections by reason, by feature).

## Known limits
* **Token quotas are checked before a request, using what has been recorded so far.** Requests already in flight can carry a person slightly past a token quota once; the per-request caps bound that overshoot. Failed and cancelled requests that used tokens count.
* **Estimated input size is an approximation** (~4 characters per token) and is used only to refuse a request that is clearly over a cap. Real usage is always the provider's report; where a provider reports nothing, counts stay unknown (not zero) and are marked estimated.
* **"Role profiles"** are role-scoped limits per module (and for all AI): you can create, edit, duplicate to another role and switch off, but there are no separately named profile objects to assign to several roles.
* "Approaching / at a limit" covers the daily counter and the current hour's request counter; token and monthly counters are enforced but not in that tile.
* Peak concurrency over time is not stored, so the Usage tab shows rejections for concurrency, not a concurrency history.
* System-initiated AI calls (`hackradar-ingest`, scheduled/admin-only) are not per-person and are exempt by design; they are listed in the coverage test.
* Edge functions and the migration have been exercised by the database test scripts and static checks; they have not been run against a live Supabase project.
