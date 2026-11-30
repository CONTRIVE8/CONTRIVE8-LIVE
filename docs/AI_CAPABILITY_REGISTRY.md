# AI capability registry (Admin → AI Control → Feature registry)

Phase 1 of the AI Control & Governance Center. It extends the existing AI Control page; it does not replace anything.

## What it is
`ai_capabilities` holds a tree: **AI system → module → sub-module → feature**. Each feature row names the request-gate feature it guards (`limiter_feature`), the same names the rate limiter already uses (`idea-generator`, `ai-chat:market`, `pitch-evaluate` ...). Only capabilities that exist in the code are registered; a test fails if a function is added without a row.

## Enforcement (backend only)
Every AI function goes through `beginRequest()` (`supabase/functions/_shared/guard.ts`). It now calls `ai_capability_check()` first, before the rate limiter and before any AI call:
1. AI system on? 2. module on? 3. sub-module on? 4. feature on? 5. the person's role allowed at every level that names roles?
Any switch that is off at any level blocks. Role limits stack; admins are exempt from role limits only (never from an off switch). A registry that cannot answer refuses the request (fail closed). A refusal returns HTTP 503 (`capability_disabled`) or 403 (`capability_role`) with a short friendly message; the level or switch that blocked is never shown. An AI request the registry does not know is allowed only while the AI system is on, so the emergency stop also covers a newly added function. Non-AI requests (account deletion, meetings) are never affected.

Re-enabling a parent restores the children's own settings, because a child's setting is never changed by its parent.

## Admin
Tab "Feature registry": switches per module/feature, role access, history, search, 24h usage per feature, and an **Emergency stop** (reason required). Writes go through `admin_ai_capability_set` (admin checked in the database, optimistic version check, immutable history in `ai_capability_audit`, also in the admin activity log).

## The older module switches
`ai_settings.modules_enabled` (validation, strategy, chat, match, ideas_hub) and the registry rows with those keys are kept in step in both directions (a trigger one way, the setter the other). There is one truth, not two.

## Pitch Studio and CIOS
Pitch Studio appears here for **availability and access only**. The registry migration touches no benchmark table, no CIOS table and no existing record, and the benchmark engine does not reference the registry. Switching Pitch Studio off and on again changes nothing in its benchmarks.

## Not built yet (later phases)
Per-minute, token and concurrency quotas; user overrides; user-facing "x of y used"; prompt, model and provider management; usage analytics beyond the 24h counters; splitting the Ideas Hub generator into generate / budget switches (one function serves both); hiding entry points in the student UI for a disabled feature (the server already refuses; the student sees the friendly message); counting refused-by-registry requests in request logs.

## Migration
`20261117100000_ai_capability_registry.sql` (idempotent, additive). Apply it **before** redeploying the functions: the gate fails closed if the registry is missing. Rollback: `DROP TABLE public.ai_capability_audit, public.ai_capabilities CASCADE; DROP TRIGGER ai_settings_sync_registry ON public.ai_settings;`
