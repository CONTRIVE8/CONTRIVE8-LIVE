-- Batch 3H: per-person read receipts, pagination support, realtime.

-- ---------------------------------------------------------------------
-- 1. Read receipts: one read cursor PER PARTICIPANT
-- ---------------------------------------------------------------------
-- messages.is_read is a single shared flag. In a group chat that is wrong:
-- when ONE member opens the chat it marks every message "read" for everyone,
-- so other members' unread counts drop to zero without them seeing anything,
-- and the sender can't tell who has actually read a message.
--
-- conversation_participants.last_read_at already exists (one row per person
-- per conversation). Treat it as a read cursor: a participant has read every
-- message in the conversation with created_at <= their last_read_at. From
-- that, read state is exact per person:
--   * unread count  = messages from others newer than MY cursor
--   * "seen by X"   = X's cursor is at or past the message's timestamp
-- No new table is needed. messages.is_read is left in place, unused.

-- Preserve what existing data implies: where a participant already has read
-- messages (is_read = true on messages from others), start their cursor at the
-- newest such message. Participants with none stay NULL (= nothing read yet).
UPDATE public.conversation_participants cp
SET last_read_at = sub.newest_read
FROM (
  SELECT cp2.id AS cp_id, max(m.created_at) AS newest_read
  FROM public.conversation_participants cp2
  JOIN public.messages m
    ON m.conversation_id = cp2.conversation_id
   AND m.sender_id <> cp2.user_id
   AND m.is_read
  GROUP BY cp2.id
) sub
WHERE cp.id = sub.cp_id
  AND (cp.last_read_at IS NULL OR cp.last_read_at < sub.newest_read);

-- The only way the client advances the cursor. It uses the SERVER clock (the
-- same clock that stamps messages.created_at) so cursor and message times are
-- comparable, and it can only ever touch the caller's own row.
CREATE OR REPLACE FUNCTION public.mark_conversation_read(_conversation_id uuid)
RETURNS void
LANGUAGE sql
AS $$
  UPDATE public.conversation_participants
  SET last_read_at = now()
  WHERE conversation_id = _conversation_id
    AND user_id = auth.uid();
$$;

GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated;

-- ---------------------------------------------------------------------
-- 2. Pagination: composite index for (conversation, newest-first, tie-break)
-- ---------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created_id
  ON public.messages (conversation_id, created_at DESC, id DESC);

-- ---------------------------------------------------------------------
-- 3. Realtime
-- ---------------------------------------------------------------------
-- Earlier batches subscribed to changes on these tables, but no migration ever
-- added them to the realtime publication (some may have been enabled by hand in
-- the dashboard, some - e.g. message_reactions - may never have been). Adding a
-- table that is already published raises duplicate_object, which is ignored.
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['messages', 'message_reactions', 'conversation_participants', 'conversations']
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;
