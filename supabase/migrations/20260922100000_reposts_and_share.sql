-- REPOSTS and SHARE-TO-CONNECTION, done securely. Additive and safe to re-run.
--
-- Repost model: a repost is a row pointing at the ORIGINAL post / SeedShort (never a copy), with optional commentary
-- (the existing `caption` column). Removing a repost deletes only that row. The original is never touched.
--
-- What was wrong before
--   * reposts could be read by anyone (USING true), so a repost leaked who interacted with a private post
--   * anyone could repost anything, including private / connections-only posts, and could repost the same post many times
--   * "Share to connection" inserted a conversation without created_by, so the row-level security check
--     ("new row violates row-level security policy for table conversations") rejected it every time
-- Now
--   * reposts are visible only to people who may see BOTH the reposter's profile content AND the original
--   * only public posts by public profiles (that allow reposting, and that are not yours) can be reposted; the DATABASE enforces it
--   * one repost per person per post (unique), commentary max 500 chars
--   * share_to_connection() creates or reuses the 1:1 conversation and sends the message in one call, only between connections

-- ---------------------------------------------------------------------
-- 0. Hooks the Settings batch fills in later (until then: everything allowed)
-- ---------------------------------------------------------------------
-- repost_allowed_by_author: the author's "allow others to repost my public posts" privacy setting
-- notification_enabled:     the recipient's notification preference for a kind of notification
CREATE OR REPLACE FUNCTION public.repost_allowed_by_author(_author uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.notification_enabled(_user uuid, _kind text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT true $$;

-- ---------------------------------------------------------------------
-- 1. Shape of the reposts table
-- ---------------------------------------------------------------------
-- remove accidental duplicates first (keep the oldest), then forbid new ones
DELETE FROM public.reposts a USING public.reposts b
 WHERE a.ctid > b.ctid AND a.user_id = b.user_id AND a.original_post_id IS NOT NULL AND a.original_post_id = b.original_post_id;
DELETE FROM public.reposts a USING public.reposts b
 WHERE a.ctid > b.ctid AND a.user_id = b.user_id AND a.original_short_id IS NOT NULL AND a.original_short_id = b.original_short_id;
CREATE UNIQUE INDEX IF NOT EXISTS reposts_user_post_unique  ON public.reposts (user_id, original_post_id)  WHERE original_post_id  IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS reposts_user_short_unique ON public.reposts (user_id, original_short_id) WHERE original_short_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reposts_post_idx  ON public.reposts (original_post_id,  created_at DESC) WHERE original_post_id  IS NOT NULL;
CREATE INDEX IF NOT EXISTS reposts_short_idx ON public.reposts (original_short_id, created_at DESC) WHERE original_short_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reposts_user_idx  ON public.reposts (user_id, created_at DESC);

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.reposts'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ~ 'original_post_id IS NOT NULL OR'
  LOOP EXECUTE format('ALTER TABLE public.reposts DROP CONSTRAINT %I', c.conname); END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reposts_exactly_one_target') THEN
    ALTER TABLE public.reposts ADD CONSTRAINT reposts_exactly_one_target
      CHECK ((original_post_id IS NOT NULL) <> (original_short_id IS NOT NULL)) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reposts_caption_length') THEN
    ALTER TABLE public.reposts ADD CONSTRAINT reposts_caption_length
      CHECK (caption IS NULL OR char_length(caption) <= 500) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. Who may see / make a repost
-- ---------------------------------------------------------------------
-- Can `_viewer` see the original post / SeedShort? (the same rule the posts and shorts policies use)
CREATE OR REPLACE FUNCTION public.repost_target_visible(_post uuid, _short uuid, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _post IS NOT NULL THEN EXISTS (
      SELECT 1 FROM public.posts p WHERE p.id = _post
        AND (p.user_id = _viewer OR (p.is_published AND public.can_view_item(p.user_id, p.visibility, _viewer))))
    WHEN _short IS NOT NULL THEN EXISTS (
      SELECT 1 FROM public.shorts s WHERE s.id = _short
        AND (s.creator_id = _viewer OR (s.is_published AND public.can_view_item(s.creator_id, s.visibility, _viewer))))
    ELSE false END
$$;

-- A repost is visible to `_viewer` only if they may see the reposter's content AND the original.
CREATE OR REPLACE FUNCTION public.repost_visible(_reposter uuid, _post uuid, _short uuid, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.can_view_profile_content(_reposter, _viewer)
     AND public.repost_target_visible(_post, _short, _viewer)
     AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _reposter AND is_banned)
$$;

-- May `_user` repost this? Only PUBLIC items of PUBLIC profiles, that are published, not their own, and whose author allows it.
CREATE OR REPLACE FUNCTION public.can_repost(_post uuid, _short uuid, _user uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE o uuid; vis text; pub boolean;
BEGIN
  IF _user IS NULL OR ((_post IS NULL) = (_short IS NULL)) THEN RETURN false; END IF;
  IF _post IS NOT NULL THEN SELECT user_id, visibility, is_published INTO o, vis, pub FROM public.posts  WHERE id = _post;
  ELSE                      SELECT creator_id, visibility, is_published INTO o, vis, pub FROM public.shorts WHERE id = _short;
  END IF;
  IF NOT FOUND OR o IS NULL THEN RETURN false; END IF;
  RETURN o <> _user AND coalesce(pub, false) AND vis = 'public'
     AND coalesce((SELECT profile_visibility FROM public.profiles WHERE id = o), 'public') = 'public'
     AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = o AND is_banned)
     AND public.repost_allowed_by_author(o);
END $$;

DROP POLICY IF EXISTS "Anyone can view reposts" ON public.reposts;
DROP POLICY IF EXISTS "Reposts visible with their original" ON public.reposts;
CREATE POLICY "Reposts visible with their original" ON public.reposts FOR SELECT
  USING (public.repost_visible(user_id, original_post_id, original_short_id, auth.uid()));

DROP POLICY IF EXISTS "Authenticated users can create reposts" ON public.reposts;
DROP POLICY IF EXISTS "Users repost what they are allowed to" ON public.reposts;
CREATE POLICY "Users repost what they are allowed to" ON public.reposts FOR INSERT
  WITH CHECK (user_id = auth.uid() AND public.can_repost(original_post_id, original_short_id, auth.uid()));

-- delete policy ("Users can delete their reposts": user_id = auth.uid()) is already correct. There is deliberately no UPDATE policy.

-- ---------------------------------------------------------------------
-- 3. Counts, "who reposted", and the list: computed from the real rows, for what THIS viewer may see
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.repost_summary(_kind text, _ids uuid[])
RETURNS TABLE (target_id uuid, repost_count bigint, reposted_by_me boolean, last_repost_at timestamptz, recent jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH ids AS (SELECT DISTINCT unnest(_ids[1:200]) AS tid),
  v AS (
    SELECT r.user_id, r.caption, r.created_at,
           CASE WHEN _kind = 'short' THEN r.original_short_id ELSE r.original_post_id END AS tid
    FROM public.reposts r
    WHERE (CASE WHEN _kind = 'short' THEN r.original_short_id ELSE r.original_post_id END) IN (SELECT tid FROM ids)
      AND auth.uid() IS NOT NULL
      AND public.repost_visible(r.user_id, r.original_post_id, r.original_short_id, auth.uid())
  )
  SELECT g.tid, g.n, g.mine, g.last_at,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.user_id, 'full_name', x.full_name, 'username', x.username,
                  'avatar_url', x.avatar_url, 'caption', x.caption, 'created_at', x.created_at) ORDER BY x.created_at DESC), '[]'::jsonb)
          FROM (SELECT v2.user_id, p.full_name, p.username, p.avatar_url, v2.caption, v2.created_at
                FROM v v2 JOIN public.profiles p ON p.id = v2.user_id
                WHERE v2.tid = g.tid ORDER BY v2.created_at DESC LIMIT 3) x)
  FROM (SELECT tid, count(*) AS n, bool_or(user_id = auth.uid()) AS mine, max(created_at) AS last_at FROM v GROUP BY tid) g
$$;

CREATE OR REPLACE FUNCTION public.list_reposters(_kind text, _id uuid, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (user_id uuid, full_name text, username text, avatar_url text, headline text, caption text, created_at timestamptz, total_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.user_id, p.full_name, p.username, p.avatar_url, p.headline, r.caption, r.created_at, count(*) OVER () AS total_count
  FROM public.reposts r JOIN public.profiles p ON p.id = r.user_id
  WHERE auth.uid() IS NOT NULL
    AND (CASE WHEN _kind = 'short' THEN r.original_short_id ELSE r.original_post_id END) = _id
    AND public.repost_visible(r.user_id, r.original_post_id, r.original_short_id, auth.uid())
  ORDER BY r.created_at DESC, r.user_id
  LIMIT least(greatest(coalesce(_limit, 50), 1), 100) OFFSET greatest(coalesce(_offset, 0), 0)
$$;

-- ---------------------------------------------------------------------
-- 4. Notify the author ("X reposted your post", "... with thoughts")
-- ---------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
  LOOP EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname); END LOOP;
  ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK (type IN (
    'like', 'comment', 'follow', 'mention', 'message', 'subscribe',
    'connection_request', 'connection_accepted',
    'mentor_approved', 'mentor_rejected', 'investor_interest', 'job_application',
    'repost'
  ));
END $$;

CREATE OR REPLACE FUNCTION public.notify_repost()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; what text; tt text; tid uuid; snip text;
BEGIN
  BEGIN
    IF NEW.original_post_id IS NOT NULL THEN
      SELECT user_id, coalesce(nullif(btrim(caption), ''), nullif(btrim(description), '')) INTO owner, snip FROM public.posts WHERE id = NEW.original_post_id;
      what := 'post'; tt := 'post'; tid := NEW.original_post_id;
    ELSE
      SELECT creator_id, title INTO owner, snip FROM public.shorts WHERE id = NEW.original_short_id;
      what := 'SeedShort'; tt := 'short'; tid := NEW.original_short_id;
    END IF;
    IF owner IS NULL OR owner = NEW.user_id THEN RETURN NEW; END IF;
    IF NOT public.notification_enabled(owner, 'repost') THEN RETURN NEW; END IF;
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    VALUES (owner, NEW.user_id, 'repost', 'New repost',
            CASE WHEN nullif(btrim(coalesce(NEW.caption, '')), '') IS NULL
                 THEN 'reposted your ' || what ELSE 'reposted your ' || what || ' with thoughts' END,
            nullif(left(regexp_replace(coalesce(snip, ''), '\s+', ' ', 'g'), 100), ''), tt, tid);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_repost: could not create the notification: %', SQLERRM;  -- never block the repost itself
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_repost ON public.reposts;
CREATE TRIGGER trg_notify_repost AFTER INSERT ON public.reposts FOR EACH ROW EXECUTE FUNCTION public.notify_repost();

-- ---------------------------------------------------------------------
-- 5. Share a post / SeedShort to a connection (create or reuse the 1:1 chat, then send)
-- ---------------------------------------------------------------------
-- The browser used to create the conversation itself and was refused by row-level security. This does the whole thing
-- as one checked step, as the signed-in user: they must be connected to the recipient, and must be able to see what they share.
CREATE OR REPLACE FUNCTION public.share_to_connection(_recipient uuid, _message text, _link text, _post uuid DEFAULT NULL, _short uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); conv uuid; body text;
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

  -- reuse the existing one-to-one conversation between exactly these two people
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

  body := CASE WHEN nullif(btrim(coalesce(_message, '')), '') IS NULL THEN '📎 Shared: ' || left(coalesce(_link, ''), 500)
               ELSE left(btrim(_message), 1000) || E'\n\n📎 ' || left(coalesce(_link, ''), 500) END;
  INSERT INTO public.messages (conversation_id, sender_id, content) VALUES (conv, me, body);
  UPDATE public.conversations SET updated_at = now() WHERE id = conv;
  RETURN conv;
END $$;

-- ---------------------------------------------------------------------
-- 6. Who may call what
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.repost_summary(text, uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_reposters(text, uuid, integer, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.share_to_connection(uuid, text, text, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.repost_summary(text, uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_reposters(text, uuid, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.share_to_connection(uuid, text, text, uuid, uuid) TO authenticated;
