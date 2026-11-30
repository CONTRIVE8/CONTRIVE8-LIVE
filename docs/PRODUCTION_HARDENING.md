# Batch C - production hardening

Everything here is **non-destructive**: no table, column or row is dropped.

## HackRadar - active and unchanged
HackRadar was never meant to be removed. Nav (user + admin), dashboard card/stat/quick action, search, routes, settings toggle, onboarding/help text and the `hackradar-ingest` function are all back exactly as in the original code. Tables, rows and RLS are the original ones.

`20260922130000_restore_hackradar_access.sql` is a safe, idempotent restore: if a database was ever locked by the earlier "admin only" policy, it removes only that policy and re-creates the original policies (each only if missing). It never drops a table or deletes a row, and does nothing on a database that was never locked.

Original access model: events are public read (discovery surface); creating an event requires being signed in as yourself; edit/delete is the creator or an admin; admins manage everything; registrations/saves are private to their owner (and the event creator for registrations).

Known gap that existed before: the `hackradar` notification switch is stored and shown, but no database trigger creates HackRadar notifications.

## Talent
* Fields now: Title, Bio, Skills, Years of experience, Availability, Preferred work type, Portfolio URL, Resume (PDF).
* `expected_salary_min/max` and the legacy `resume_url`: **column privileges revoked** for `anon` and `authenticated` - no API response can contain them, `select *` on `talents` now fails by design (all queries name their columns - see `TALENT_COLUMNS`). The values stay in the table.
* Reading: signed-in only. A row is visible to its owner, an admin, or someone who may see the owner's profile (public, or connection for private; never "only me"), if the owner is not `not_available` and not banned.
* Writing: no INSERT/UPDATE policy exists. `save_my_talent()` (validated, uses `auth.uid()`) is the only writer; `admin_set_talent_featured()` is admin-only.

## Resume
* Private bucket `talent-resumes`: `public=false`, 10 MB, `application/pdf` only (enforced by the bucket itself).
* One fixed path per person, `{user id}/resume.pdf`; every storage policy pins the full path to `auth.uid()`.
* Read policy: owner, admin, or `can_view_resume()` (same rule as the Talent row + a resume exists). Viewing = 60-second signed URL; the path is never stored or shown.
* `set_my_resume()` checks the file really exists; `clear_my_resume()` forgets it. Removing the Talent profile or the account removes the file.
* Limit to know about: Storage checks the *declared* content type and size, not the file's bytes. The browser also checks the `%PDF-` signature, but a determined user calling the API directly could store a non-PDF under a PDF content type in their own folder. It is only ever served as a download/view of *their* file to people allowed to see it.

## Privilege flags
`is_verified`, `is_mentor`, `is_banned`, `ban_reason`: trigger `protect_profile_privileges` rejects changes (and pre-set values on insert) from any request running as `authenticated`/`anon`, unless the caller is an admin. Server code (service role, SQL editor, `admin_ban_user`, signup trigger) is unaffected.

## Connections privacy
`connection_count()` returns NULL to everyone but the owner when "Show my connections" is off; `profile_counts()` follows, and the profile header hides the Connections number (not "0"). The `connections` table itself only ever returned a person's own rows.

## Posts
* `usePostActions` (Like / Save / Share; Repost shares its cache via `useRepostActions`): needs sign-in, ignores clicks while the same action runs, optimistic with rollback + message, refreshes feeds. Used by `PostCard` and `ShortPlayer`.
* Shared links are `/post/:id` and `/short/:id`. `get_public_post()` / `get_public_short()` (callable by `anon`) return a row only if the caller may see it; otherwise "isn't available" (deleted, private, connections-only and banned authors look identical). No email/phone is ever returned.
* Like and comment notifications are created by database triggers (once, never for yourself, honouring settings); the browser no longer inserts like notifications.

## Subscriptions
Table kept, public read/insert removed; owner can read/delete their own rows, `anon` has nothing. Nothing in the app uses it (a test guards that).

## Deployment order
1. Run `supabase/migrations/20260922120000_production_hardening.sql` in the SQL Editor.
2. Run `supabase/migrations/20260922130000_restore_hackradar_access.sql` (safe to run any number of times).
3. Redeploy the frontend immediately after (the new code saves Talent profiles through `save_my_talent`; the *old* Talents page would error on `select *` between steps 1 and 2).
4. Deploy edge functions: `delete-account`, `hackradar-ingest`.
5. Regenerate types.
