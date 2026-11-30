# CONTRIVE8 Admin Dashboard

## Setup
1. Run `supabase/migrations/20260926100000_admin_platform.sql` in the Supabase SQL editor (safe to run twice; nothing is dropped or deleted).
2. Create your first admin (the browser can no longer grant roles): in the SQL editor run
   `select public.admin_bootstrap_first_admin('you@example.com');`
3. Deploy the changed edge functions with `supabase functions deploy <name> --use-api`:
   idea-validator, strategy-builder, ai-mentor, ai-chat, investor-matcher, match-engine, broadcast-send, hackradar-ingest.
4. Regenerate types: `npx supabase gen types typescript --project-id hgbuphpufacjkcjquupd > src/integrations/supabase/types.ts`.

## How it is protected
- Every admin screen calls a database function that re-checks "is this caller an admin" itself; hiding a button is never the protection.
- The browser can no longer write `user_roles`, `content_reports` status, `ai_settings`, `broadcast_messages` or verification/featuring columns.
- Every admin action is written to the append-only `admin_audit_log` (who, what, target, reason, before/after). Shown in Activity Log.
- Last-admin, self-demotion and duplicate-role cases are refused with a clear message. Bans and removals need a reason.
- Mentor is never self-assigned: new users who pick "Mentor" start as students and apply; an admin approves.

## Platform Settings
Saved in `platform_settings` (one row, versioned so two admins cannot overwrite each other silently). The screen shows "saved" only after the server confirms, with who/when.
- Registration off: a database trigger refuses new sign-ups; the sign-up form shows a notice.
- Mentor applications off: refused by a trigger.
- Maintenance mode: non-admins see a maintenance page (sign-in stays open for admins); the database also refuses new content from non-admins. Reading is not blocked.
- Public API off: signed-out callers of the public post/short functions get nothing.
- Email notifications: the preference is stored only. No email sender exists in the project, so it changes nothing yet.

## AI Control
Validation weights are saved and used by `idea-validator` (divided by their total). Module switches (validation, strategy, chat, match) are enforced in the edge functions, which answer 503 `module_disabled`. If settings cannot be read, defaults apply and nothing is locked.

## Known limits
- Ban stops new actions at once; an already-issued access token works until it expires.
- Mentor revocation is not implemented.
- Some older AI tools are not covered by the four switches.
- Edge functions and the sign-up trigger are tested in SQL/unit form only, not against a live deployment.

## Rollback
Rollback notes are at the bottom of the migration file.
