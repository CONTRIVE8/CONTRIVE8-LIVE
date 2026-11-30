# Realtime Monitor and Match Engine Control

## Deploy order
1. Run `supabase/migrations/20261106100000_realtime_monitor_match_engine.sql` in the Supabase SQL Editor (safe to run twice).
   **This also repairs saving match weights**, which the earlier `20261105100000_admin_improvements.sql` had broken (it required an "investor" group).
2. `supabase functions deploy match-engine` (the function now reads the new `match_version` column and has a preview mode).
3. Optional, recommended: schedule the retention job (daily), for example in the SQL Editor:
   `select cron.schedule('monitor-prune', '17 3 * * *', $$select public.monitor_prune_events()$$);`
4. Deploy the frontend.

## Realtime Monitor
* **Source of events:** database triggers write to `platform_events` (append-only). There is no browser write path, so events cannot be forged.
  Sources: registrations, profile edits (one per person per hour), ideas, mentor applications / requests / sessions, workspaces, reports, learning, failed emails,
  and **every admin audit entry** (mirrored unconditionally: critical events are never sampled or collapsed).
* **Privacy:** events carry a kind, a category and non-sensitive facts only (no message text, idea text, emails, reporter identity, before/after values). `detail` is capped at 2 KB.
* **Access:** only admins can read (`admin_monitor_events`, `admin_monitor_summary`, and a row-security policy that also protects the realtime stream).
* **Load:** the page subscribes to INSERTs on `platform_events` only, batches rows (1.5 s), filters them locally with the same rules as the database, and removes the channel on leave.
  If realtime drops it retries with back-off and reloads on reconnect; while disconnected it polls every 30 s.
* **Retention:** info/notice 30 days, warning 90, critical 1 year (`monitor_prune_events`, service role only). Admin audit rows are never touched.
* **Not measured (shown as "Unavailable", never 0):** active sessions, background jobs, API errors, AI failures. "Signed in" comes from the auth system's last sign-in time.
  Numbers before "Recorded since" only reflect what was recorded after the migration.

## Match Engine Control
* **One configuration:** `ai_settings.match_weights` stays the single active store. The edge function reads it on every run; every change is versioned (`match_version`) and
  recorded in `match_config_history` (append-only), including saves from the older AI Control path.
* **Criteria (only those the algorithm uses):** skills, interests/domain, mentor experience, availability (default 0, so existing results are unchanged) and the idea similarity threshold.
  Weights are 0–100 whole numbers and are normalized by their total. Validated in the browser and again in the database (`match_i_validate`).
* **Eligibility:** only approved mentors, not suspended, not marked unavailable, never the member themselves; ideas must be published and not hidden/removed. Suspended members get no recommendations.
* **Preview:** `match-engine` with `mode: "preview"` (admin only) ranks real candidates with the active and an optional draft config, in memory. It writes nothing and notifies nobody.
* **Publishing:** review step with diff and required reason → `admin_publish_match_config` (compare-and-set on the version, row lock, one atomic update, critical audit entry).
  Rollback re-publishes an older version as a new version. Two admins at once: the second gets "Another admin changed the match settings…".
* Stored matches record `config_version`, so the page shows how many were made with older settings.

## Tests
* `supabase/tests/messaging/run_monitor_match_tests.sh` (136 checks, run by `run_all.sh`).
* `src/lib/matchScoring.test.ts`, `matchUi.test.ts`, `monitorUi.test.ts`, `src/hooks/useMonitorLive.test.tsx`, `src/pages/admin/RealtimeMonitor.test.tsx`, `MatchEngineControl.test.tsx`.
