# Settings, privacy and account (Batch B)

## Edit Profile bug: root cause
The phone was saved with an **upsert** into `profile_private`. An upsert is `INSERT ... ON CONFLICT DO UPDATE SET id = ..., phone = ...`,
and that table only lets people update `phone` (never `id`), so Postgres answered `permission denied for table profile_private` on
**every** save (the form always sends the phone, even empty). The public columns were already written by then, and the screen showed a
generic message because the real error (a plain object, not an `Error`) was discarded.
Fix: `set_my_phone(text)` (security definer, validates, only ever touches the caller's own row) + the real error is shown.

## What is stored where
| Setting | Where | Enforced by |
|---|---|---|
| Notification preferences | `notification_preferences` | `notification_enabled()` + a BEFORE INSERT trigger on `notifications`: switched-off kinds are never stored |
| Profile visibility (Everyone / Connections / Only me) | `profiles.profile_visibility` = `public` / `private` / `only_me` | `can_view_profile_content`, `can_view_item`, RLS on posts/shorts, `get_profile` |
| Connection requests (Everyone / Mutual / Nobody) | `privacy_settings.connection_requests` | trigger on `connection_requests` |
| Messages (Everyone / Connections / Nobody) | `privacy_settings.message_policy` | triggers on `conversation_participants` (1:1 chats) and `messages` |
| Default post visibility | `privacy_settings.default_post_visibility` | trigger on `posts` / `shorts` (the app never sends a visibility) |
| Allow reposts | `privacy_settings.allow_reposts` | `repost_allowed_by_author()` -> `can_repost()` -> reposts RLS |
| Show connections / mutual connections | `privacy_settings.show_*` | `list_connections`, `list_mutual_connections` |
| Show online status | `privacy_settings.show_online_status` | **stored only**: the app has no online/presence feature yet |
| Theme, accent, density, animations | `appearance_settings` (+ a local copy for instant start-up) | applied by `AppearanceSync` / `appearanceBoot` |

All three tables: RLS on, owner-only read/insert/update, `user_id = auth.uid()` in the policies (a browser-supplied id is never trusted).

## Account
* **Change email** - Supabase Auth `updateUser({ email })`; the address changes only after the confirmation link. Password re-checked first.
* **Change password** - current password verified on a throw-away client (no session swap), then `updateUser({ password })`.
* **Delete account** - Edge Function `delete-account`: identifies the caller only from the access token, needs `{ confirm: "DELETE" }`, refuses admins,
  runs `prepare_account_deletion(uid)` (service role only) then `auth.admin.deleteUser`. The service-role key exists only as an Edge Function secret.
