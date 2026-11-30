# HackRadar - operations guide

## What runs, and when
| Job (pg_cron) | Schedule | What it does |
|---|---|---|
| `hackradar-ingest` | `0 */6 * * *` | Calls the `hackradar-ingest` edge function (via pg_net) with the cron secret from Vault |
| `hackradar-maintenance` | `*/30 * * * *` | Lifecycle (status from dates, stale/archived), popularity recalculation |
| `hackradar-alerts` | `5 * * * *` | Deadline / start reminders for saved hackathons (each sent once per window) |
| `hackradar-digest` | `30 3 * * 1` | In-app weekly digest, only for people who turned it on |

Admin -> HackRadar Ingestion shows the schedule, next run, per-source last success/failure, hackathon health counts and the top trending scores. "Run now" works for admins at any time and returns a per-source result.

## One-time setup
1. Run the migration `20260923100000_hackradar_complete.sql` (SQL Editor or `supabase db push`).
2. Choose a long random secret and store it in **both** places:
   ```sql
   select vault.create_secret('<random>', 'hackradar_cron_secret');
   select vault.create_secret('https://hgbuphpufacjkcjquupd.supabase.co', 'hackradar_project_url');
   ```
   ```powershell
   npx supabase secrets set HACKRADAR_CRON_SECRET=<same random>
   ```
   Without the Vault secrets the schedule does nothing and writes the reason to `hackradar_job_log` (visible in the admin panel).
3. Deploy: `npx supabase functions deploy hackradar-ingest`
4. Optional: `LOVABLE_API_KEY` (AI classification; without it keyword rules are used), `FIRECRAWL_API_KEY` (fallback scraping).
5. Set `VITE_APP_URL` to the production URL so shared links are canonical (`https://n-contriver.vercel.app/hackradar/<id>`).
6. Regenerate types: `npx supabase gen types typescript --project-id hgbuphpufacjkcjquupd > src/integrations/supabase/types.ts`

## Access to the ingest function
`verify_jwt` is off; the function authenticates itself and fails closed: either a matching `x-cron-secret` (constant-time compare) or an admin's JWT checked server-side. Anything else gets 401/403.

## Classification priority
source-provided value > structured field > AI > keyword rules. AI failures/timeouts fall back to keywords and never fail a run. Results are cached by input hash and capped per run.

## Popularity
`popularity_score` = log-scaled, normalised saves 30 / views 20 / register-clicks 20 / shares 15 / recency 10 / team activity 5, time-decayed, plus a modest deadline boost. Only signed-in, non-creator, once-per-user-per-day events count. All writes go through `record_hackathon_event()`; the browser cannot write counters or scores.

## Stale handling
A listing missing from its source is `source_missing` -> `stale` (after 2 separate misses) -> `archived` (after 4). Nothing is deleted. A run that returns <30% of known listings is treated as a bad scrape and ignored; at most one miss is counted per 3 hours.

## Dashboard "Upcoming Hackathons" and why it used to be empty
The student/innovator dashboard card reads the same `hackathons` table as HackRadar (`useUpcomingHackathons`): not archived, not completed, event not yet over, nearest open registration deadline first (start date once a deadline has passed). It refreshes every 5 minutes and on window focus. A query error shows "couldn't load" with a retry, never "No upcoming hackathons".

Root causes of the empty card, in the order to check them:
1. **No data was arriving.** Nothing reaches the table until the one-time setup above is done (Vault secrets, function secret, deployed function). Without it the 6-hourly job only writes the reason to `hackradar_job_log`. Check Admin -> HackRadar Ingestion.
2. **Dates were invented.** The HackerEarth adapter set every event to "starts now, ends in 30 days" (its list page has no dates), and other adapters fell back to "now" when a date could not be read. Those rows looked upcoming until they expired. Adapters no longer invent dates: a listing with no readable start date is skipped (counted in the run notes), and the HackerEarth source returns nothing until a dated feed exists. Migration `20261023110000_archive_fabricated_hackathon_dates.sql` archives the old fake rows (saves and registrations are kept).
3. **The card swallowed errors** and filtered only on `start_date > now`, so an event that had already started but not ended, and any query failure, both showed as "No upcoming hackathons".

Daily refresh: the existing `hackradar-ingest` job already runs every 6 hours, which includes a daily refresh. Re-runs are idempotent (upsert on `source_slug, external_id`); a failed run never deletes anything (listings missing from a source only become `stale`, then `archived`, after repeated misses).

If no provider returns events for you: an admin can add and verify events by hand (Admin -> HackRadar, `is_verified`), and they appear on the dashboard the same way. Provider variables: `FIRECRAWL_API_KEY` (fallback scraping, only where the site permits it) and `LOVABLE_API_KEY` (classification). Devfolio, Unstop, Devpost and Reskilll are read without a key. Their terms of use and robots rules are yours to confirm before enabling a source.

## Known limitations
- Weekly digest is in-app only (no email infrastructure).
- Scores can be influenced by many fake accounts (only per-user/day de-duplication).
- Anonymous views are not counted. Share events only prove the action was started, not delivered.
- Public URLs use hackathon ids, not slugs.
- Stale/archive thresholds are heuristics.
- HackerEarth currently contributes no events (its listing page has no dates; dates are never invented).
- `hackathon_sources.config` is publicly readable (pre-existing).
- The admin `HackathonManagement` page still uses mock data (pre-existing).
