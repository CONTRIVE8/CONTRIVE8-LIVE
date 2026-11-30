# Collaborative team workspaces (My Ideas)

My Ideas workspaces can now be shared with a team. It is the **same** workspace (`idea_workspaces`) and the same section tables - no copies, no separate system.
Existing individual workspaces keep working: the migration makes every current owner an admin member of their own workspace.

## Roles (enforced by the database, not the UI)
| | Admin | Editor | Viewer |
|---|---|---|---|
| Read everything shared | yes | yes | yes |
| Edit tasks, details, notes, documents, feedback, validation, pitch deck | yes | yes | no |
| Invite people | yes (any role) | only if "Editors can invite" is on (editor/viewer only) | no |
| Change roles, remove members, edit workspace details, archive/restore | yes | no | no |
| Transfer ownership, delete, share to Ideas Hub | owner only | no | no |

* The creator is the **owner** and an admin. Several admins are allowed (like WhatsApp). The owner cannot be demoted or removed; ownership only moves through *Transfer ownership* (type the workspace name).
* Anyone can leave. A removed member loses read access at once (RLS + storage policy); their work stays.
* Archived workspaces are read-only for everyone until an admin restores them.
* A platform admin can act as an admin where the old policy already allowed it.
* Private notes stay private to their author (the author can mark a note "shared with team"). The AI Mentor chat history stays per person.

## Data model (migration `20261031100000_collaborative_workspaces.sql`)
New: `workspace_members`, `workspace_invitations` (one pending per person), `workspace_activity` (append-only: no UPDATE/DELETE for anyone, enforced by grants + trigger), `workspace_deletion_log`, `idea_task_assignees`, `idea_task_comments`.
Extended (additive): `idea_workspaces` (archived_at/by, settings, version, updated_by, client_request_id), `idea_tasks` (completed_at/by, version, updated_by, client_request_id, status check), `idea_details`/`pitch_decks`/`idea_notes` (version, updated_by), `idea_notes.visibility`, `idea_documents.storage_path`.
All writes go through RLS; membership/ownership/archive/delete/invitations go through `SECURITY DEFINER` functions that re-check the caller. The client never sends a user id that the database trusts, and `workspace_id`/`user_id` of existing rows cannot be changed.

## Real time and conflicts
* Each open workspace subscribes to Supabase Realtime (`workspace_id=eq.<id>`) for 14 tables. Supabase applies each member's RLS to what it delivers. An event only invalidates the query; the data is always re-read from the database. After a lost connection everything is re-read.
* The header shows **Live / Connecting / Offline** and **Saving… / All changes saved / Couldn't save**.
* Every shared row has a `version`. A write that carries a version fails with SQLSTATE `40001` if someone saved first - nothing is overwritten. The UI then offers *Load their version* or *Overwrite with mine*.
* Duplicates: workspace and task creation use a `client_request_id` (double clicks and retries return the first row); one pending invitation and one membership per person.

## What to try with two accounts
1. A creates a workspace (invites B as editor, C as viewer). B and C see it under **Pending Invitations**, accept, and it appears in **Shared With Me**.
2. B completes a task - A sees it without refreshing; A gets a notification.
3. A and B edit the same Details section: the second saver gets the conflict banner.
4. C (viewer) has read-only fields and no add/delete buttons; direct API writes are refused too.
5. A removes B: B's open workspace shows "no access" and the realtime channel stops delivering.
6. A archives, restores, transfers ownership to B, then B deletes (typed name).

## Not included
* @mentions in comments.
* Presence ("who is typing"), and merging text edits character by character - conflicts are detected and resolved by choice, not merged.
* Only the owner can publish the workspace to Ideas Hub.

## Adding people from your connections (migration `20261031110000_workspace_connections_picker.sql`)
Team → **Your connections** lists the people you are connected with who are not in the team yet. Pick a role, then:
* **Invite** - they get an invitation to accept or decline (admins, and editors when "Editors can invite" is on);
* **Add now** - admins only: the person joins at once and is notified.
Only real connections can be picked this way; anyone else can still be invited by username or e-mail. Banned accounts, existing members and duplicate invitations are refused by the database.
