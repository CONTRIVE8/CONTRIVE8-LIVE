# Bell panel and Messages badge

Two separate systems, never mixed. Messages never go into the bell; the bell never counts messages.

## Messages badge (sidebar "Messages", student / innovator / mentor)
- Count = unread **messages** (not conversations) from `unread_message_count()`: other people's messages, not unsent, newer than MY read cursor
  (`conversation_participants.last_read_at`, one per person per conversation, so groups work per member), muted chats left out,
  RLS decides what I may see. Persistent in the database; identical on every tab and device.
- Realtime only says "something changed"; the number is always re-read (never incremented in the browser), so replays, two tabs and
  reconnects cannot double count. Bursts are coalesced into one request. Every (re)subscribe reconciles. My own messages trigger nothing.
- `mark_conversation_read(conversation, up_to)` moves only my cursor, only forward, never past `now()`, up to the newest message actually shown.
- A conversation is read only when it is open, the tab is visible and the person is at the newest messages; returning to the tab needs a real
  interaction first. Opening the Messages page, or another chat, reads nothing.
- Collapsed sidebar shows the number on the icon; expanded shows the pill. 1, N, and 99+.
- Messages page: per-conversation unread count pill, newest activity first (existing sort), preview updates live (existing realtime).

## Bell panel
- Fixed header (title + unread count) and footer link; the list in between scrolls on its own; never taller than the screen.
- 20 at a time (keyset paging, infinite scroll + Load more). Loading / empty / error (with retry) states.
- A notification is marked read only after >= 75% of it was inside the list for 1.2 s with the tab visible (batched). Opening the panel
  reads nothing; closing early keeps the rest. After the save succeeds it leaves the list; failure restores it and the badge.
- Read = `is_read = true` in the database (kept, never deleted), via `mark_notifications_seen(ids)` (own, bell types only, idempotent, max 100).
  The Notifications page still shows the full history.
- A trigger drops any `message` notification insert, so older clients cannot put messages in the bell.

Migration: `20261121100000_message_unread_counts_and_notification_seen.sql` (safe to re-run). DB tests: `run_message_unread_tests.sh` (51).
