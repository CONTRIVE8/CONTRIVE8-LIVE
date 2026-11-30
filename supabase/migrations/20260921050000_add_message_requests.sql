-- Message requests: the smallest safe addition to the existing schema
-- rather than a parallel architecture. A new 1:1 conversation's recipient
-- starts with is_accepted = false (shows under "Requests" until they
-- accept); the sender's own row is always true (they intentionally
-- started it). Groups skip this - all group members are auto-accepted.
--
-- DEFAULT true means every existing conversation_participants row is
-- backfilled as accepted, so no pre-existing conversation is retroactively
-- moved into anyone's Requests tab.

ALTER TABLE public.conversation_participants
  ADD COLUMN IF NOT EXISTS is_accepted boolean NOT NULL DEFAULT true;

-- Users may already update their own participation row (last_read_at);
-- this reuses that same existing policy for is_accepted, no new policy
-- needed beyond what "Users can update their participation" already
-- allows (user_id = auth.uid()).
