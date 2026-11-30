-- One direct conversation per pair of people.
--
-- ROOT CAUSE of "the same profile appears twice in Messages":
--   * a direct (1:1) conversation could be created by THREE uncoordinated paths: the app's open/compose flow (never looked for an
--     existing chat), the share_to_connection function (looked, but with no lock, and it preferred the OLDEST chat, even an empty one),
--     and the investor "Message" button (a bare insert on every click);
--   * nothing in the database said "a pair of people has at most one direct chat", so a double click, a second tab or a share racing
--     the compose flow left two conversations for the same two people: one empty ("No messages yet"), one holding the SeedShort.
--
-- FIX (additive, safe to re-run):
--   1. conversations.dm_key = the two people's ids, sorted. A partial UNIQUE index makes a second direct chat for a pair impossible.
--   2. get_or_create_direct_conversation(other): the one server-side way to open a chat. Takes a per-pair advisory lock, so concurrent
--      callers get the same conversation. share_to_connection uses the same helper.
--   3. A trigger keeps dm_key right for older clients that still insert participants directly (a second chat is refused, not created).
--   4. Existing duplicates are MERGED, only when both conversations are verifiably the same two people: messages, their order,
--      timestamps, attachments, shared SeedShorts, reactions, read / unread state, "hidden for me" choices and mute settings all move to
--      the surviving conversation; only the emptied duplicate shell is removed. Every merge is written to conversation_merge_log.

-- ---------------------------------------------------------------------
-- 1. The pair key
-- ---------------------------------------------------------------------
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS dm_key text;

CREATE OR REPLACE FUNCTION public.dm_pair_key(_a uuid, _b uuid) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN _a < _b THEN _a::text || ':' || _b::text ELSE _b::text || ':' || _a::text END
$$;

CREATE TABLE IF NOT EXISTS public.conversation_merge_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kept_conversation uuid NOT NULL,
  removed_conversation uuid NOT NULL,
  dm_key text NOT NULL,
  messages_moved integer NOT NULL DEFAULT 0,
  merged_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.conversation_merge_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read the conversation merge log" ON public.conversation_merge_log;
CREATE POLICY "Admins read the conversation merge log" ON public.conversation_merge_log
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ---------------------------------------------------------------------
-- 2. Merge the duplicates that already exist
-- ---------------------------------------------------------------------
DO $$
DECLARE
  k record; keep uuid; dup uuid; moved integer; merged integer := 0; u record; cur timestamptz;
BEGIN
  DROP TABLE IF EXISTS _dm_pairs;
  DROP TABLE IF EXISTS _dm_cursor;
  -- Identity is verified: not a group, and exactly two different people.
  CREATE TEMP TABLE _dm_pairs ON COMMIT DROP AS
  SELECT c.id AS conversation_id, c.created_at,
         public.dm_pair_key((array_agg(p.user_id ORDER BY p.user_id))[1], (array_agg(p.user_id ORDER BY p.user_id))[2]) AS key,
         (SELECT count(*) FROM public.messages m WHERE m.conversation_id = c.id) AS msg_count
  FROM public.conversations c
  JOIN public.conversation_participants p ON p.conversation_id = c.id
  WHERE NOT coalesce(c.is_group, false)
  GROUP BY c.id, c.created_at
  HAVING count(*) = 2 AND count(DISTINCT p.user_id) = 2;

  -- Read state first, while each conversation still has its own cursor: nothing that was unread becomes read. One cursor per person,
  -- set just before their earliest unread message in ANY of the duplicates (or, if everything was read, their latest read time).
  CREATE TEMP TABLE _dm_cursor ON COMMIT DROP AS
  SELECT pr.key, p.user_id,
         COALESCE(
           (SELECT min(m.created_at) - interval '1 microsecond'
              FROM _dm_pairs pr2
              JOIN public.conversation_participants p2 ON p2.conversation_id = pr2.conversation_id AND p2.user_id = p.user_id
              JOIN public.messages m ON m.conversation_id = pr2.conversation_id
             WHERE pr2.key = pr.key AND m.sender_id <> p.user_id AND NOT m.is_deleted
               AND (p2.last_read_at IS NULL OR m.created_at > p2.last_read_at)),
           (SELECT max(p3.last_read_at)
              FROM _dm_pairs pr3
              JOIN public.conversation_participants p3 ON p3.conversation_id = pr3.conversation_id AND p3.user_id = p.user_id
             WHERE pr3.key = pr.key)
         ) AS cursor_at
  FROM _dm_pairs pr
  JOIN public.conversation_participants p ON p.conversation_id = pr.conversation_id
  WHERE pr.key IN (SELECT key FROM _dm_pairs GROUP BY key HAVING count(*) > 1)
  GROUP BY pr.key, p.user_id;

  FOR k IN SELECT key FROM _dm_pairs GROUP BY key HAVING count(*) > 1 LOOP
    -- survivor: the one with the most messages, then the oldest
    SELECT conversation_id INTO keep FROM _dm_pairs WHERE key = k.key
    ORDER BY msg_count DESC, created_at ASC, conversation_id ASC LIMIT 1;

    -- "hidden for me" (clear chat) becomes per-message, so moving messages can neither reveal nor hide the wrong ones
    INSERT INTO public.message_user_deletions (message_id, user_id)
    SELECT m.id, mp.user_id
    FROM public.conversation_member_prefs mp
    JOIN public.messages m ON m.conversation_id = mp.conversation_id AND m.created_at <= mp.cleared_at
    WHERE mp.cleared_at IS NOT NULL AND mp.conversation_id IN (SELECT conversation_id FROM _dm_pairs WHERE key = k.key)
    ON CONFLICT DO NOTHING;

    FOR dup IN SELECT conversation_id FROM _dm_pairs WHERE key = k.key AND conversation_id <> keep LOOP
      UPDATE public.messages SET conversation_id = keep WHERE conversation_id = dup;
      GET DIAGNOSTICS moved = ROW_COUNT;

      -- acceptance is kept if either side had accepted
      UPDATE public.conversation_participants kp
      SET is_accepted = kp.is_accepted OR coalesce(dp.is_accepted, false)
      FROM public.conversation_participants dp
      WHERE kp.conversation_id = keep AND dp.conversation_id = dup AND dp.user_id = kp.user_id;

      -- a mute is kept if either side had muted
      INSERT INTO public.conversation_member_prefs (conversation_id, user_id, muted_until)
      SELECT keep, mp.user_id, mp.muted_until
      FROM public.conversation_member_prefs mp
      WHERE mp.conversation_id = dup AND mp.muted_until IS NOT NULL
      ON CONFLICT (conversation_id, user_id) DO UPDATE
        SET muted_until = CASE WHEN public.conversation_member_prefs.muted_until IS NULL THEN EXCLUDED.muted_until
                               ELSE greatest(public.conversation_member_prefs.muted_until, EXCLUDED.muted_until) END;

      INSERT INTO public.conversation_merge_log (kept_conversation, removed_conversation, dm_key, messages_moved)
      VALUES (keep, dup, k.key, moved);
    END LOOP;

    -- the clears were carried over message by message above
    UPDATE public.conversation_member_prefs SET cleared_at = NULL WHERE conversation_id = keep AND cleared_at IS NOT NULL;

    FOR u IN SELECT user_id, cursor_at FROM _dm_cursor WHERE key = k.key LOOP
      UPDATE public.conversation_participants SET last_read_at = u.cursor_at WHERE conversation_id = keep AND user_id = u.user_id;
    END LOOP;

    UPDATE public.conversations SET updated_at = greatest(
        updated_at, coalesce((SELECT max(created_at) FROM public.messages WHERE conversation_id = keep), updated_at))
    WHERE id = keep;

    -- remove the duplicate shells, but ONLY once nothing is left in them
    FOR dup IN SELECT conversation_id FROM _dm_pairs WHERE key = k.key AND conversation_id <> keep LOOP
      IF NOT EXISTS (SELECT 1 FROM public.messages WHERE conversation_id = dup) THEN
        DELETE FROM public.conversations WHERE id = dup;
        merged := merged + 1;
      END IF;
    END LOOP;
  END LOOP;

  -- every verified direct conversation now has its pair key
  UPDATE public.conversations c SET dm_key = pr.key
  FROM _dm_pairs pr
  WHERE pr.conversation_id = c.id AND c.dm_key IS DISTINCT FROM pr.key;

  RAISE NOTICE 'one_conversation_per_pair: merged % duplicate direct conversation(s)', merged;
END $$;

-- the guarantee itself
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_dm_key ON public.conversations (dm_key) WHERE dm_key IS NOT NULL;

-- ---------------------------------------------------------------------
-- 3. Only the database itself may write the pair key; older clients that insert participants directly cannot create a second chat
-- ---------------------------------------------------------------------
-- Without this, a member could set dm_key on a conversation of their own to the key of two OTHER people and so block them from
-- ever chatting, or clear a key to dodge the guarantee. current_user is the function owner inside the functions below.
CREATE OR REPLACE FUNCTION public.guard_dm_key() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' AND NEW.dm_key IS NOT NULL THEN
      RAISE EXCEPTION 'The conversation key is managed by the database' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND NEW.dm_key IS DISTINCT FROM OLD.dm_key THEN
      RAISE EXCEPTION 'The conversation key is managed by the database' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_guard_dm_key ON public.conversations;
CREATE TRIGGER trg_guard_dm_key BEFORE INSERT OR UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.guard_dm_key();

CREATE OR REPLACE FUNCTION public.set_dm_key_on_join() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; n integer; a uuid; b uuid;
BEGIN
  SELECT is_group, dm_key INTO c FROM public.conversations WHERE id = NEW.conversation_id;
  IF NOT FOUND OR coalesce(c.is_group, false) THEN RETURN NEW; END IF;
  SELECT count(DISTINCT user_id), min(user_id::text)::uuid, max(user_id::text)::uuid INTO n, a, b
  FROM public.conversation_participants WHERE conversation_id = NEW.conversation_id;
  IF n = 2 THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('dm:' || public.dm_pair_key(a, b), 0));
    IF c.dm_key IS DISTINCT FROM public.dm_pair_key(a, b) THEN
      UPDATE public.conversations SET dm_key = public.dm_pair_key(a, b) WHERE id = NEW.conversation_id;
    END IF;
  ELSIF n > 2 AND c.dm_key IS NOT NULL THEN
    UPDATE public.conversations SET dm_key = NULL WHERE id = NEW.conversation_id;   -- no longer a pair
  END IF;
  RETURN NEW;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'A conversation with this person already exists' USING ERRCODE = '23505';
END $$;
DROP TRIGGER IF EXISTS trg_set_dm_key_on_join ON public.conversation_participants;
CREATE TRIGGER trg_set_dm_key_on_join AFTER INSERT ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.set_dm_key_on_join();

-- ---------------------------------------------------------------------
-- 4. The one way to open a direct conversation
-- ---------------------------------------------------------------------
-- Internal: finds or creates the pair's conversation under a per-pair lock. A person who had left it is put back with the old
-- history hidden from them (the same effect as "clear chat"), so leaving never resurrects what they removed.
CREATE OR REPLACE FUNCTION public.dm_ensure_conversation(_me uuid, _other uuid, _accept_recipient boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE key text := public.dm_pair_key(_me, _other); conv uuid; uid uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('dm:' || key, 0));
  SELECT id INTO conv FROM public.conversations WHERE dm_key = key;

  IF conv IS NULL THEN
    IF NOT public.message_allowed(_me, _other) THEN
      RAISE EXCEPTION 'This person is not accepting messages from you' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.conversations (created_by, is_group, dm_key) VALUES (_me, false, key) RETURNING id INTO conv;
    INSERT INTO public.conversation_participants (conversation_id, user_id, is_accepted)
    VALUES (conv, _me, true), (conv, _other, _accept_recipient);
    RETURN conv;
  END IF;

  FOREACH uid IN ARRAY ARRAY[_me, _other] LOOP
    IF NOT EXISTS (SELECT 1 FROM public.conversation_participants WHERE conversation_id = conv AND user_id = uid) THEN
      IF uid = _other AND NOT public.message_allowed(_me, _other) THEN
        RAISE EXCEPTION 'This person is not accepting messages from you' USING ERRCODE = '42501';
      END IF;
      INSERT INTO public.conversation_participants (conversation_id, user_id, is_accepted, last_read_at)
      VALUES (conv, uid, (uid = _me) OR _accept_recipient, now());
      INSERT INTO public.conversation_member_prefs (conversation_id, user_id, cleared_at)
      VALUES (conv, uid, now())
      ON CONFLICT (conversation_id, user_id) DO UPDATE SET cleared_at = now(), updated_at = now();
    END IF;
  END LOOP;

  IF _accept_recipient THEN   -- connections have no message-request step
    PERFORM set_config('app.group_internal', 'on', true);   -- the existing switch that lets trusted functions change another member's row
    UPDATE public.conversation_participants SET is_accepted = true
    WHERE conversation_id = conv AND user_id = _other AND NOT is_accepted;
    PERFORM set_config('app.group_internal', 'off', true);
  END IF;
  RETURN conv;
END $$;
REVOKE ALL ON FUNCTION public.dm_ensure_conversation(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_or_create_direct_conversation(_other uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in to send messages' USING ERRCODE = '42501'; END IF;
  IF _other IS NULL OR _other = me THEN RAISE EXCEPTION 'Choose someone to message' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _other) THEN
    RAISE EXCEPTION 'That person was not found' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _other AND is_banned) THEN
    RAISE EXCEPTION 'That person is not available' USING ERRCODE = '42501';
  END IF;
  RETURN public.dm_ensure_conversation(me, _other, false);   -- a stranger's first message is still a request
END $$;
REVOKE ALL ON FUNCTION public.get_or_create_direct_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_direct_conversation(uuid) TO authenticated;

-- share_to_connection: same signature and behaviour, but it now reuses the pair's conversation under the same lock.
CREATE OR REPLACE FUNCTION public.share_to_connection(_recipient uuid, _message text, _link text, _post uuid DEFAULT NULL, _short uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); conv uuid; body text; kind text := NULL; is_video boolean := false;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in to share' USING ERRCODE = '42501'; END IF;
  IF _recipient IS NULL OR _recipient = me THEN RAISE EXCEPTION 'Choose someone to send this to' USING ERRCODE = '22023'; END IF;
  IF NOT public.are_connected(me, _recipient) THEN
    RAISE EXCEPTION 'You can only send this to your connections' USING ERRCODE = '42501';
  END IF;
  IF (_post IS NULL) = (_short IS NULL) THEN RAISE EXCEPTION 'Nothing to share' USING ERRCODE = '22023'; END IF;
  IF NOT public.repost_target_visible(_post, _short, me) THEN
    RAISE EXCEPTION 'You can''t share something you can''t see' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _recipient AND is_banned) THEN
    RAISE EXCEPTION 'That person is not available' USING ERRCODE = '42501';
  END IF;

  IF _short IS NOT NULL THEN kind := 'short';
  ELSIF _post IS NOT NULL THEN
    SELECT (content_type = 'video') INTO is_video FROM public.posts WHERE id = _post;
    IF coalesce(is_video, false) THEN kind := 'post'; END IF;
  END IF;

  conv := public.dm_ensure_conversation(me, _recipient, true);   -- connections: no message-request step

  IF kind IS NOT NULL THEN
    body := coalesce(nullif(left(btrim(coalesce(_message, '')), 1000), ''), '🎬 Shared a SeedShort');
    INSERT INTO public.messages (conversation_id, sender_id, content, shared_kind, shared_short_id, shared_post_id)
    VALUES (conv, me, body, kind, CASE WHEN kind = 'short' THEN _short END, CASE WHEN kind = 'post' THEN _post END);
  ELSE
    body := CASE WHEN nullif(btrim(coalesce(_message, '')), '') IS NULL THEN '📎 Shared: ' || left(coalesce(_link, ''), 500)
                 ELSE left(btrim(_message), 1000) || E'\n\n📎 ' || left(coalesce(_link, ''), 500) END;
    INSERT INTO public.messages (conversation_id, sender_id, content) VALUES (conv, me, body);
  END IF;
  UPDATE public.conversations SET updated_at = now() WHERE id = conv;
  RETURN conv;
END $$;
REVOKE ALL ON FUNCTION public.share_to_connection(uuid, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_to_connection(uuid, text, text, uuid, uuid) TO authenticated;

-- Rollback: DROP INDEX uq_conversations_dm_key; DROP TRIGGER trg_set_dm_key_on_join ON conversation_participants; restore share_to_connection
-- from 20261025100000; drop the two new functions, conversation_merge_log and conversations.dm_key. Merged conversations stay merged
-- (conversation_merge_log lists each removed id and how many messages moved).
