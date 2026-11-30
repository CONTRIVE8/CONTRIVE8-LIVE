# Messages: one direct conversation per pair of people

Migration: `supabase/migrations/20261030100000_one_conversation_per_pair.sql` (additive, safe to re-run).

## What was wrong

The same person showed up twice in `/dashboard/messages`: one row "No messages yet", one "Shared a SeedShort". Two chats existed in the database for the same two people.

Three code paths could create a direct chat, and none of them coordinated:

1. **The app's open / compose flow** (`createConversation`) always inserted a new conversation. It never looked for an existing one. A double click, or the route-state effect firing twice, made two.
2. **`share_to_connection`** (Share → connection) looked for an existing chat but took no lock, and chose the *oldest* one (often the empty request) rather than the one in use.
3. **The investor "Message" button** inserted a bare conversation on every click.

The database had no rule that a pair of people has one direct chat, so a race between any two of these left two rows.

## The fix

- `conversations.dm_key` = the two people's ids, sorted. A partial UNIQUE index (`uq_conversations_dm_key`) makes a second direct chat for a pair impossible.
- `get_or_create_direct_conversation(other)`: the one way to open a chat. Per-pair advisory lock, so simultaneous callers get the same conversation. Privacy ("not accepting messages"), bans and sign-in are checked in the database.
- `share_to_connection` uses the same helper, so a share goes into the chat that already exists. A connection skips the message-request step.
- A trigger keeps `dm_key` right for older clients that insert participants directly: a second chat for a pair is refused ("A conversation with this person already exists"), not created. Only the database can write `dm_key` (members cannot plant or clear keys).
- Someone who deleted (left) a chat and is messaged again is put back into the same conversation with the old history hidden from them, as "clear chat" does.
- The app: the list is ordered by each chat's latest message, previews come from real activity ("No messages yet" only for a chat with nothing; "Sent a message" when a message has nothing to show), one tidy realtime subscription (coalesced refresh, cleaned up on unmount), the open-chat request is shared between double taps, and the list has a retry state.

## Existing duplicates

The migration merges them, only when both conversations are verifiably the same two people (not a group, exactly two different participants).

- Survivor: the chat with the most messages (then the oldest).
- Moved to the survivor: messages (ids, order, timestamps, attachments, shared SeedShorts), reactions and replies (they follow the message), acceptance (kept if either side accepted), mute, and "hidden for me" choices (carried over message by message, so nothing hidden is revealed).
- Read state: nothing that was unread becomes read. The cursor sits just before each person's earliest unread message.
- Only the emptied duplicate is removed, and only once it holds no messages. Groups, one-person chats and anything not verifiable are left alone.
- Every merge is written to `conversation_merge_log` (admin-readable): kept id, removed id, messages moved.

## Applying it

Run the migration in the Supabase SQL Editor, then deploy the app. Safe to run twice. Until the app is deployed, the old app still works (a duplicate attempt is refused rather than created).

## Rollback

`DROP INDEX uq_conversations_dm_key; DROP TRIGGER trg_set_dm_key_on_join ON conversation_participants; DROP TRIGGER trg_guard_dm_key ON conversations;` restore `share_to_connection` from `20261025100000`, drop `get_or_create_direct_conversation`, `dm_ensure_conversation`, `conversation_merge_log` and `conversations.dm_key`. Merged conversations stay merged.
