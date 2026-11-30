-- BUG FIX: .insert({...}).select().single() from the client doesn't just
-- insert a conversation - it reads the row back via RETURNING, and that
-- read-back is subject to the conversations table's own SELECT policy
-- ("Participants can view conversations"), which requires the caller to
-- already be a participant. At the exact moment a new conversation is
-- created, the creator is NOT a participant yet - that's a separate,
-- subsequent insert into conversation_participants - so the RETURNING
-- read failed, and Postgres reported the whole operation as a row-level
-- security violation (42501), even though the INSERT's own WITH CHECK
-- passed fine. This broke starting ANY new conversation (1:1 or group).
--
-- Fix: let the creator see their own conversation immediately, even
-- before any participant rows exist for it.

DROP POLICY IF EXISTS "Participants can view conversations" ON public.conversations;

CREATE POLICY "Participants or creator can view conversations" ON public.conversations
  FOR SELECT USING (
    created_by = auth.uid()
    OR public.is_conversation_participant(id, auth.uid())
  );
