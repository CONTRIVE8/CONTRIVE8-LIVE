# HackRadar: Find Teammates

All writes go through database functions (`create_teammate_post`, `update_teammate_post`, `close/reopen/delete_teammate_post`, `respond_to_teammate_post`, `apply_to_team`, `invite_to_team`, `save_teammate_alert`, ...). The browser can no longer insert into `hackathon_teammate_posts` directly.

- **Limits**: headline 5-120 chars, message <= 1000, <= 15 skills, <= 6 roles, 3 open posts per person per hackathon; team posts only by the team owner. Re-checked in the database.
- **Closure**: a post closes itself when the hackathon ends or registration closes, when a team post's team is full / closed / deleted, when an individual joins a team, and after 60 days untouched (`teammate_maintenance()` via `hackradar_maintenance`). An owner joining their own team does not close their team post.
- **Match %**: skills are normalised (case/spacing/aliases); percent = matched required skills / required skills, computed in `list_teammate_posts`. No skills or signed out = no percentage, never a made-up one.
- **Links privacy**: `privacy_settings.teammate_links_visibility` (`public` / `signed_in` / `private`, default `signed_in`), enforced inside `list_teammate_posts`.
- **Alerts**: `teammate_alerts`, in-app notification (type `hackradar`, target `teammate`), one per person per post, rate-limited; email is only queued.
- **Registration**: `hackathon_team_readiness(hackathon)` reports whether the caller's team fits the hackathon's size limits; `register_for_hackathon` re-validates.
- Tests: `supabase/tests/messaging/run_find_teammates_tests.sh` (290 checks).
