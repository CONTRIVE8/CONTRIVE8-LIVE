-- Three separate channels: My Network (connection requests), the bell (mentions and other
-- social activity) and Messages (unread conversations). Plus the security gaps found while
-- separating them. Additive and safe to re-run.

-- ---------------------------------------------------------------------
-- 1. A short text preview for a notification ("Great discussion about AI...")
-- ---------------------------------------------------------------------
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS snippet text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_snippet_length_check') THEN
    ALTER TABLE public.notifications ADD CONSTRAINT notifications_snippet_length_check
      CHECK (snippet IS NULL OR char_length(snippet) <= 200) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. Nobody can create a notification in someone else's name
-- ---------------------------------------------------------------------
-- The insert policy was WITH CHECK (true): any signed-in user could insert a
-- notification for anyone with any actor, e.g. a fake "X mentioned you". Now the
-- actor must be the person inserting. (Every client insert already sets
-- actor_id to the signed-in user; notifications made by the database itself
-- - connection requests, mentions - run as the table owner and are unaffected.)
DROP POLICY IF EXISTS "System can create notifications" ON public.notifications;
DROP POLICY IF EXISTS "Users create notifications as themselves" ON public.notifications;
CREATE POLICY "Users create notifications as themselves" ON public.notifications
  FOR INSERT WITH CHECK (actor_id = auth.uid());

-- ---------------------------------------------------------------------
-- 3. The only thing you can change on a notification is whether you've read it
-- ---------------------------------------------------------------------
-- The update policy had no WITH CHECK, so a recipient could also rewrite the
-- notification's user_id (planting it in another inbox) or its text.
DROP POLICY IF EXISTS "Users can update own notifications" ON public.notifications;
CREATE POLICY "Users can update own notifications" ON public.notifications
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.guard_notification_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.type IS DISTINCT FROM OLD.type OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.message IS DISTINCT FROM OLD.message OR NEW.snippet IS DISTINCT FROM OLD.snippet
     OR NEW.target_type IS DISTINCT FROM OLD.target_type OR NEW.target_id IS DISTINCT FROM OLD.target_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only the read state of a notification can be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_notification_update ON public.notifications;
CREATE TRIGGER trg_guard_notification_update
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.guard_notification_update();

-- ---------------------------------------------------------------------
-- 3b. The mentions table itself
-- ---------------------------------------------------------------------
-- It was meant to be created by 20260921010000_add_mentions.sql, but that never took
-- effect on the live database, so @mentions silently never worked (the app records them
-- best-effort and ignores failures). Created here, identically, if it is missing.
-- Safe if it already exists.
CREATE TABLE IF NOT EXISTS public.mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('post', 'comment')),
  source_id UUID NOT NULL,
  mentioning_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  mentioned_user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mentions_source ON public.mentions(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_mentions_mentioned_user ON public.mentions(mentioned_user_id);
ALTER TABLE public.mentions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Anyone can view mentions" ON public.mentions;
CREATE POLICY "Anyone can view mentions" ON public.mentions FOR SELECT USING (true);
-- only the author of the post/comment can record a mention from it (never a client-supplied user id)
DROP POLICY IF EXISTS "Users can create their own mentions" ON public.mentions;
CREATE POLICY "Users can create their own mentions" ON public.mentions FOR INSERT WITH CHECK (auth.uid() = mentioning_user_id);
DROP POLICY IF EXISTS "Users can delete their own mentions" ON public.mentions;
CREATE POLICY "Users can delete their own mentions" ON public.mentions FOR DELETE USING (auth.uid() = mentioning_user_id);

-- ---------------------------------------------------------------------
-- 4. Mention notifications are created by the database, from the mention itself
-- ---------------------------------------------------------------------
-- They used to be inserted by the browser. Now a mention row (which the policy already
-- restricts to "mentioning_user_id = you") produces the notification, and ONLY if the
-- mentioned person is actually allowed to see what they were mentioned in - otherwise
-- the preview text of a private post would leak to them.
CREATE OR REPLACE FUNCTION public.notify_mention()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  raw text; snip text; post_row record; parent_type text; parent_id uuid; visible boolean := false;
BEGIN
  BEGIN
    IF NEW.mentioned_user_id = NEW.mentioning_user_id THEN RETURN NEW; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.mentioned_user_id AND NOT is_banned) THEN RETURN NEW; END IF;

    IF NEW.source_type = 'post' THEN
      SELECT user_id, visibility, is_published, coalesce(nullif(btrim(caption), ''), nullif(btrim(description), ''))
        INTO post_row FROM public.posts WHERE id = NEW.source_id;
      IF FOUND AND post_row.is_published THEN
        visible := public.can_view_item(post_row.user_id, post_row.visibility, NEW.mentioned_user_id);
        raw := post_row.coalesce;
      END IF;
    ELSIF NEW.source_type = 'comment' THEN
      SELECT content, target_type, target_id INTO raw, parent_type, parent_id FROM public.comments WHERE id = NEW.source_id;
      IF FOUND THEN
        IF parent_type = 'post' THEN
          SELECT user_id, visibility, is_published INTO post_row FROM public.posts WHERE id = parent_id;
          visible := FOUND AND post_row.is_published AND public.can_view_item(post_row.user_id, post_row.visibility, NEW.mentioned_user_id);
        ELSE
          visible := true;
        END IF;
      END IF;
    END IF;

    IF NOT visible THEN RETURN NEW; END IF;

    snip := left(regexp_replace(coalesce(raw, ''), '\s+', ' ', 'g'), 100);
    IF snip = '' THEN snip := NULL; END IF;

    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    SELECT NEW.mentioned_user_id, NEW.mentioning_user_id, 'mention', 'You were mentioned',
           CASE NEW.source_type WHEN 'post' THEN 'mentioned you in a post' ELSE 'mentioned you in a comment' END,
           snip, NEW.source_type, NEW.source_id
    WHERE NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.user_id = NEW.mentioned_user_id AND n.actor_id = NEW.mentioning_user_id AND n.type = 'mention'
        AND n.target_type = NEW.source_type AND n.target_id = NEW.source_id
    );
  EXCEPTION WHEN OTHERS THEN
    -- a notification problem must never block the post or comment that caused it
    RAISE WARNING 'notify_mention: could not create the notification: %', SQLERRM;
  END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_notify_mention ON public.mentions;
CREATE TRIGGER trg_notify_mention
  AFTER INSERT ON public.mentions
  FOR EACH ROW EXECUTE FUNCTION public.notify_mention();

-- ---------------------------------------------------------------------
-- 5. Messages: how many conversations have something I haven't read
-- ---------------------------------------------------------------------
-- This is the Messages badge. It is separate from the bell. SECURITY INVOKER on
-- purpose: row-level security decides which messages count, so a message that was
-- deleted for everyone, hidden by "delete for me", or removed by "clear chat" is
-- not counted. Muted conversations are left out. My own messages never count.
CREATE OR REPLACE FUNCTION public.unread_message_conversations()
RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT count(*)::integer
  FROM public.conversation_participants cp
  WHERE cp.user_id = auth.uid()
    AND NOT EXISTS (
      SELECT 1 FROM public.conversation_member_prefs p
      WHERE p.conversation_id = cp.conversation_id AND p.user_id = cp.user_id
        AND p.muted_until IS NOT NULL AND p.muted_until > now()
    )
    AND EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.conversation_id = cp.conversation_id
        AND m.sender_id <> auth.uid()
        AND NOT m.is_deleted
        AND (cp.last_read_at IS NULL OR m.created_at > cp.last_read_at)
    )
$$;
GRANT EXECUTE ON FUNCTION public.unread_message_conversations() TO authenticated;

-- ---------------------------------------------------------------------
-- 6. Realtime and indexes for the three badges
-- ---------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['notifications', 'connection_requests', 'connections'] LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END;
    END LOOP;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON public.notifications (user_id, created_at DESC) WHERE NOT is_read;
CREATE INDEX IF NOT EXISTS idx_connection_requests_receiver_pending ON public.connection_requests (receiver_id) WHERE status = 'pending';
