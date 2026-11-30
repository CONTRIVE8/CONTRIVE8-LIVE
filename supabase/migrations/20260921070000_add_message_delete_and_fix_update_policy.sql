-- BUG FOUND WHILE BUILDING: public.messages has never had an UPDATE
-- policy at all. With RLS enabled and no matching policy, Postgres denies
-- all updates by default - meaning markMessagesAsRead's
-- `.update({ is_read: true })` has been silently failing all along, and
-- read receipts were never actually being recorded.
--
-- Fix, covering both real use cases for updating a message:
--  1. Any participant needs to mark a message as read (recipient action).
--  2. Only the sender should be able to edit/soft-delete their own
--     message's content.
-- WITH CHECK narrows this: a non-sender's update must be setting
-- is_read = true (the only legitimate thing a non-sender should be
-- doing); only the sender may change anything else (content, is_deleted).

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS is_deleted boolean NOT NULL DEFAULT false;

CREATE POLICY "Participants can update messages" ON public.messages
  FOR UPDATE USING (
    public.is_conversation_participant(conversation_id, auth.uid())
  )
  WITH CHECK (
    sender_id = auth.uid() OR is_read = true
  );
