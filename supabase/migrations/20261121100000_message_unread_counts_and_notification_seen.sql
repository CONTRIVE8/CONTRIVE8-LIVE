-- Messages badge counts MESSAGES (not conversations), the read cursor can only move forward to what was actually seen,
-- and the bell can mark exactly the notifications that were seen. Backward compatible; safe to run twice.
--
-- Messages keep their existing persistent state: conversation_participants.last_read_at is each person's own read cursor per
-- conversation (direct and group). Nothing new is stored; these are the queries and the safer write on top of it.

-- 1. How many unread MESSAGES I have, from the database. SECURITY INVOKER on purpose: row-level security decides which messages I may
--    see, so a message deleted for everyone, hidden by "delete for me" or removed by "clear chat" is not counted. My own messages never
--    count; muted conversations are left out; one cursor per person, so another member reading a group never changes my count.
CREATE OR REPLACE FUNCTION public.unread_message_count()
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT count(*)::integer
  FROM public.conversation_participants cp
  JOIN public.messages m ON m.conversation_id = cp.conversation_id
  WHERE cp.user_id = auth.uid()
    AND m.sender_id <> auth.uid()
    AND NOT m.is_deleted
    AND (cp.last_read_at IS NULL OR m.created_at > cp.last_read_at)
    AND NOT EXISTS (
      SELECT 1 FROM public.conversation_member_prefs p
      WHERE p.conversation_id = cp.conversation_id AND p.user_id = cp.user_id
        AND p.muted_until IS NOT NULL AND p.muted_until > now()
    )
$$;
REVOKE ALL ON FUNCTION public.unread_message_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unread_message_count() TO authenticated;

-- 2. Advance MY read cursor. With _up_to (the time of the newest message the person was actually shown) it moves exactly that far, so a
--    message that arrives while the call is in flight stays unread; without it, it moves to the server's now() as before. It never moves
--    backwards (two tabs or devices racing cannot un-read anything), never past now(), and only touches the caller's own row (the caller
--    comes from the verified session, never from an argument).
DROP FUNCTION IF EXISTS public.mark_conversation_read(uuid);
CREATE OR REPLACE FUNCTION public.mark_conversation_read(_conversation_id uuid, _up_to timestamptz DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  UPDATE public.conversation_participants cp
  SET last_read_at = t.target
  FROM (SELECT least(coalesce(_up_to, now()), now()) AS target) t
  WHERE cp.conversation_id = _conversation_id
    AND cp.user_id = auth.uid()
    AND (cp.last_read_at IS NULL OR cp.last_read_at < t.target);
$$;
REVOKE ALL ON FUNCTION public.mark_conversation_read(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid, timestamptz) TO authenticated;

-- 3. The bell: mark the notifications the person actually saw, in one atomic call. Only the caller's own bell notifications are touched
--    (never messages or connection requests, which belong to other badges); already-read rows are left alone; it is idempotent.
--    Rows are kept (read = archived), never deleted. Returns how many it changed.
CREATE OR REPLACE FUNCTION public.mark_notifications_seen(_ids uuid[])
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF coalesce(array_length(_ids, 1), 0) > 100 THEN RAISE EXCEPTION 'Too many at once' USING ERRCODE = '22023'; END IF;
  UPDATE public.notifications
  SET is_read = true
  WHERE id = ANY(_ids)
    AND user_id = auth.uid()
    AND NOT is_read
    AND type NOT IN ('message', 'connection_request', 'connection_accepted', 'follow');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_notifications_seen(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_seen(uuid[]) TO authenticated;

-- 4. Separation guard: a "new message" never becomes a bell notification (messages live on the Messages badge). Nothing creates these
--    any more; this makes it impossible for an older client to.
CREATE OR REPLACE FUNCTION public.block_message_bell_notifications()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.type = 'message' THEN RETURN NULL; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_block_message_bell_notifications ON public.notifications;
CREATE TRIGGER trg_block_message_bell_notifications
  BEFORE INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.block_message_bell_notifications();

-- 5. Index for the newest-first unread feed with a stable tie-break (the partial unread index from 20260922040000 already serves the count).
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread_keyset ON public.notifications (user_id, created_at DESC, id DESC) WHERE NOT is_read;

-- 6. Realtime: muting / unmuting / clearing a chat changes what the badge counts, so a person's other tabs and devices hear about it
--    (they only receive their own rows: the table's row-level security still applies to realtime).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.conversation_member_prefs;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- ROLLBACK:
--   DROP FUNCTION public.unread_message_count(); DROP FUNCTION public.mark_notifications_seen(uuid[]);
--   DROP TRIGGER trg_block_message_bell_notifications ON public.notifications; DROP FUNCTION public.block_message_bell_notifications();
--   DROP INDEX public.idx_notifications_user_unread_keyset;
--   DROP FUNCTION public.mark_conversation_read(uuid, timestamptz);
--   CREATE FUNCTION public.mark_conversation_read(_conversation_id uuid) RETURNS void LANGUAGE sql AS $$ UPDATE public.conversation_participants SET last_read_at = now() WHERE conversation_id = _conversation_id AND user_id = auth.uid(); $$;
--   GRANT EXECUTE ON FUNCTION public.mark_conversation_read(uuid) TO authenticated;
