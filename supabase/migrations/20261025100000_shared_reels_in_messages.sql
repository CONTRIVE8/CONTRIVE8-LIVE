-- Rich shared SeedShorts in Messages.
-- Before: Share -> Connection stored the text "📎 Shared: https://.../post/<id>" and the chat showed a bare link.
-- Now: the message REFERENCES the original SeedShort (or video post) by id. The chat renders a reel card from the live record,
-- so nothing is copied, a deleted / private reel degrades to "unavailable", and old text messages are left exactly as they are.
-- Backward compatible and idempotent.

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS shared_kind     text,
  ADD COLUMN IF NOT EXISTS shared_short_id uuid REFERENCES public.shorts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS shared_post_id  uuid REFERENCES public.posts(id)  ON DELETE SET NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_shared_ref_check') THEN
    -- A shared message has a kind and at most the one matching id (the id becomes NULL if the original is deleted: "unavailable").
    ALTER TABLE public.messages ADD CONSTRAINT messages_shared_ref_check CHECK (
      (shared_kind IS NULL AND shared_short_id IS NULL AND shared_post_id IS NULL)
      OR (shared_kind = 'short' AND shared_post_id IS NULL)
      OR (shared_kind = 'post'  AND shared_short_id IS NULL));
  END IF;
END $$;

-- Whoever sends a shared message (through share_to_connection OR a direct insert) must be able to see the original themselves,
-- so a message can never be used to point at content its sender has no access to. Applied to new rows only.
CREATE OR REPLACE FUNCTION public.validate_shared_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.shared_kind IS NULL THEN RETURN NEW; END IF;
  IF NOT public.repost_target_visible(NEW.shared_post_id, NEW.shared_short_id, NEW.sender_id) THEN
    RAISE EXCEPTION 'You can''t share something you can''t see' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_validate_shared_message ON public.messages;
CREATE TRIGGER trg_validate_shared_message BEFORE INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.validate_shared_message();

-- The reel cards in a conversation, resolved in ONE call. Returns a row only for items the CALLER may see (same rule as the
-- SeedShort / post page), so a deleted, unpublished or private original simply has no row and the chat shows "unavailable".
-- Only what a card needs is returned: no video URL (the card is a poster; playing happens on the real page).
CREATE OR REPLACE FUNCTION public.resolve_shared_reels(_shorts uuid[] DEFAULT NULL, _posts uuid[] DEFAULT NULL)
RETURNS TABLE (kind text, id uuid, title text, thumbnail_url text, creator_id uuid, creator_name text, creator_username text, creator_avatar text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
    SELECT 'short'::text, s.id, s.title, s.thumbnail_url, s.creator_id, p.full_name, p.username, p.avatar_url
    FROM public.shorts s JOIN public.profiles p ON p.id = s.creator_id
    WHERE s.id = ANY ((coalesce(_shorts, '{}'::uuid[]))[1:100])
      AND public.repost_target_visible(NULL, s.id, me);
  RETURN QUERY
    SELECT 'post'::text, po.id, coalesce(nullif(po.caption, ''), 'Video'), po.thumbnail_url, po.user_id, p.full_name, p.username, p.avatar_url
    FROM public.posts po JOIN public.profiles p ON p.id = po.user_id
    WHERE po.id = ANY ((coalesce(_posts, '{}'::uuid[]))[1:100]) AND po.content_type = 'video'
      AND public.repost_target_visible(po.id, NULL, me);
END $$;
REVOKE ALL ON FUNCTION public.resolve_shared_reels(uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_shared_reels(uuid[], uuid[]) TO authenticated;

-- Same signature as before (the app calls it unchanged). A SeedShort / video post now becomes a structured message; any other post
-- keeps the old text-with-link format.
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

  SELECT c.id INTO conv
  FROM public.conversations c
  WHERE NOT coalesce(c.is_group, false)
    AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id = c.id AND p.user_id = me)
    AND EXISTS (SELECT 1 FROM public.conversation_participants p WHERE p.conversation_id = c.id AND p.user_id = _recipient)
    AND (SELECT count(*) FROM public.conversation_participants p WHERE p.conversation_id = c.id) = 2
  ORDER BY c.created_at LIMIT 1;

  IF conv IS NULL THEN
    INSERT INTO public.conversations (created_by, is_group) VALUES (me, false) RETURNING id INTO conv;
    INSERT INTO public.conversation_participants (conversation_id, user_id, is_accepted)
    VALUES (conv, me, true), (conv, _recipient, true);   -- connections: no message-request step
  END IF;

  IF kind IS NOT NULL THEN
    -- the text is the sender's own note (or a plain label, which is also what the conversation list and notifications show)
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
