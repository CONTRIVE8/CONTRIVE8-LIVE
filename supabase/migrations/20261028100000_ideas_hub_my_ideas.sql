-- Ideas Hub + My Ideas: correct counters, secure engagement, real workspace progress, Hub <-> workspace link, server-side search, reports.
--
-- WHAT WAS WRONG (found by reading the migrations and the code, not guessed)
--   1. VOTES.  A trigger added +1 to ideas.votes_count on every idea_votes INSERT regardless of up/down, so a DOWNVOTE raised the number.
--      There was no UPDATE policy on idea_votes, so switching a vote silently failed; the trigger did not run on UPDATE either.
--   2. COMMENTS.  The comment counter trigger only knew 'post' and 'short'; ideas.comments_count never moved. comments.target_type did not
--      allow 'idea' in the original constraint.
--   3. LIKES.  Likes on ideas had no counter at all, and the notification for a like was INSERTed by the browser (any signed-in user could
--      send "liked your idea" to anyone) - posts/shorts were already moved into the database, ideas were not.
--   4. PROTECTED COLUMNS.  The owner UPDATE policy had no column limits: an owner could set votes_count, comments_count, is_published (undoing an
--      admin hide) or user_id from the browser. Owners could not even read their own unpublished ideas.
--   5. WORKSPACES.  progress_percent / health_score / stage were plain columns the browser could write and nothing ever computed (always 0%).
--      The roadmap read section names that do not exist ("problem", "audience"), so its milestones could never complete.
--      idea_notes and ai_conversations have no foreign key to the workspace: deleting a workspace left them behind.
--
-- Backward compatible and idempotent. Nothing is deleted except rows that are provably orphaned by a deletion that happens later.
-- Saved ideas (saved_posts.target_type = 'idea') are not touched. Counters are rebuilt from the real rows at the end.

-- ---------------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS upvotes_count   integer NOT NULL DEFAULT 0;
ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS downvotes_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS likes_count     integer NOT NULL DEFAULT 0;
ALTER TABLE public.ideas ADD COLUMN IF NOT EXISTS admin_hidden    boolean NOT NULL DEFAULT false;   -- set by the database when an ADMIN unpublishes; the owner cannot undo it
UPDATE public.ideas SET votes_count = 0 WHERE votes_count IS NULL;
UPDATE public.ideas SET comments_count = 0 WHERE comments_count IS NULL;
UPDATE public.ideas SET is_published = true WHERE is_published IS NULL;
CREATE INDEX IF NOT EXISTS ideas_feed_idx   ON public.ideas (is_published, created_at DESC);
CREATE INDEX IF NOT EXISTS ideas_domain_idx ON public.ideas (domain) WHERE is_published;
CREATE INDEX IF NOT EXISTS ideas_owner_idx  ON public.ideas (user_id, created_at DESC);

ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS source_idea_id    uuid REFERENCES public.ideas(id) ON DELETE SET NULL;   -- the Hub idea this workspace was started from
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS published_idea_id uuid REFERENCES public.ideas(id) ON DELETE SET NULL;   -- the Hub idea this workspace was shared as
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS progress_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS progress_percent integer NOT NULL DEFAULT 0;
ALTER TABLE public.idea_workspaces ADD COLUMN IF NOT EXISTS health_score integer;
ALTER TABLE public.idea_workspaces ALTER COLUMN health_score DROP NOT NULL;
ALTER TABLE public.idea_workspaces ALTER COLUMN health_score DROP DEFAULT;
-- one workspace per person per Hub idea, and one Hub idea per workspace share: duplicates are impossible, not just discouraged
CREATE UNIQUE INDEX IF NOT EXISTS idea_workspaces_source_once_idx    ON public.idea_workspaces (user_id, source_idea_id)  WHERE source_idea_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idea_workspaces_published_once_idx ON public.idea_workspaces (published_idea_id)          WHERE published_idea_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idea_workspaces_source_idx ON public.idea_workspaces (source_idea_id) WHERE source_idea_id IS NOT NULL;

-- ---------------------------------------------------------------------------------------------------
-- 2. Counters: always rebuilt from the real rows (never "+1 / -1"), under a row lock, so they cannot drift or race
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.idea_sync_counts(_idea uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _idea IS NULL THEN RETURN; END IF;
  -- statement 1 takes the lock; statement 2 then counts with a FRESH snapshot, so a vote committed while we waited is included
  PERFORM 1 FROM public.ideas WHERE id = _idea FOR NO KEY UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.idea_counts', '1', true);
  UPDATE public.ideas i SET
    upvotes_count   = c.up,
    downvotes_count = c.down,
    votes_count     = c.up - c.down,
    likes_count     = c.likes,
    comments_count  = c.comments
  FROM (SELECT
          (SELECT count(*)::int FROM public.idea_votes v WHERE v.idea_id = _idea AND v.vote_type = 'up')   AS up,
          (SELECT count(*)::int FROM public.idea_votes v WHERE v.idea_id = _idea AND v.vote_type = 'down') AS down,
          (SELECT count(*)::int FROM public.likes l WHERE l.target_type = 'idea' AND l.target_id = _idea)  AS likes,
          (SELECT count(*)::int FROM public.comments m WHERE m.target_type = 'idea' AND m.target_id = _idea) AS comments) c
  WHERE i.id = _idea
    AND (i.upvotes_count, i.downvotes_count, i.votes_count, i.likes_count, i.comments_count)
        IS DISTINCT FROM (c.up, c.down, c.up - c.down, c.likes, c.comments);
  PERFORM set_config('app.idea_counts', '', true);
END $$;
REVOKE ALL ON FUNCTION public.idea_sync_counts(uuid) FROM PUBLIC, anon, authenticated;

-- the old "+1 on every insert" trigger is replaced (same function name, so an old trigger left anywhere cannot double count)
CREATE OR REPLACE FUNCTION public.update_idea_votes_count() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') THEN PERFORM public.idea_sync_counts(NEW.idea_id); END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') AND (TG_OP = 'DELETE' OR OLD.idea_id IS DISTINCT FROM NEW.idea_id) THEN PERFORM public.idea_sync_counts(OLD.idea_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS update_idea_votes_count_trigger ON public.idea_votes;
DROP TRIGGER IF EXISTS trg_idea_votes_counts ON public.idea_votes;
CREATE TRIGGER trg_idea_votes_counts AFTER INSERT OR UPDATE OR DELETE ON public.idea_votes FOR EACH ROW EXECUTE FUNCTION public.update_idea_votes_count();

CREATE OR REPLACE FUNCTION public.idea_target_counts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.target_type = 'idea' THEN PERFORM public.idea_sync_counts(NEW.target_id); END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') AND OLD.target_type = 'idea' THEN PERFORM public.idea_sync_counts(OLD.target_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_idea_counts_likes ON public.likes;
CREATE TRIGGER trg_idea_counts_likes AFTER INSERT OR DELETE ON public.likes FOR EACH ROW EXECUTE FUNCTION public.idea_target_counts();
DROP TRIGGER IF EXISTS trg_idea_counts_comments ON public.comments;
CREATE TRIGGER trg_idea_counts_comments AFTER INSERT OR DELETE ON public.comments FOR EACH ROW EXECUTE FUNCTION public.idea_target_counts();

-- ---------------------------------------------------------------------------------------------------
-- 3. Allow 'idea' where the app already files it (comments never allowed it; likes and saves already do)
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['likes', 'comments'] LOOP
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = ('public.' || t)::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%target_type%'
    LOOP
      IF c.d NOT ILIKE '%''idea''%' THEN
        def := replace(c.d, 'ARRAY[', 'ARRAY[''idea''::text, ');
        IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''idea''))'); END IF;
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', t, c.conname, def);
      END IF;
    END LOOP;
  END LOOP;
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.content_reports'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%content_type%'
    LOOP
      IF c.d NOT ILIKE '%''idea''%' THEN
        def := replace(c.d, 'ARRAY[', 'ARRAY[''idea''::text, ');
        IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''idea''))'); END IF;
        EXECUTE format('ALTER TABLE public.content_reports DROP CONSTRAINT %I', c.conname);
        EXECUTE format('ALTER TABLE public.content_reports ADD CONSTRAINT %I %s', c.conname, def);
      END IF;
    END LOOP;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Protected columns on ideas
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_idea_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  counting boolean := coalesce(current_setting('app.idea_counts', true), '') = '1';
  via_rpc  boolean := coalesce(current_setting('app.idea_rpc', true), '') = '1';
  is_admin boolean;
BEGIN
  IF uid IS NULL THEN RETURN NEW; END IF;                       -- SQL editor / service role / migrations
  IF counting AND TG_OP = 'UPDATE' THEN                          -- our own counter rebuild: counters only, and it is not an "edit"
    NEW.updated_at := OLD.updated_at;
    RETURN NEW;
  END IF;
  is_admin := public.has_role(uid, 'admin');
  IF TG_OP = 'INSERT' THEN
    IF NOT is_admin AND NOT via_rpc THEN
      NEW.votes_count := 0; NEW.upvotes_count := 0; NEW.downvotes_count := 0; NEW.likes_count := 0; NEW.comments_count := 0;
      NEW.admin_hidden := false;
    END IF;
  ELSIF NOT is_admin AND NOT via_rpc THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN RAISE EXCEPTION 'The owner of an idea cannot be changed' USING ERRCODE = '42501'; END IF;
    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'The creation date cannot be changed' USING ERRCODE = '42501'; END IF;
    IF NEW.is_ai_generated IS DISTINCT FROM OLD.is_ai_generated THEN RAISE EXCEPTION 'The AI label cannot be changed' USING ERRCODE = '42501'; END IF;
    IF (NEW.votes_count, NEW.upvotes_count, NEW.downvotes_count, NEW.likes_count, NEW.comments_count)
       IS DISTINCT FROM (OLD.votes_count, OLD.upvotes_count, OLD.downvotes_count, OLD.likes_count, OLD.comments_count) THEN
      RAISE EXCEPTION 'Vote, like and comment counts are maintained by the system' USING ERRCODE = '42501';
    END IF;
    IF NEW.admin_hidden IS DISTINCT FROM OLD.admin_hidden THEN RAISE EXCEPTION 'Only moderators can change moderation state' USING ERRCODE = '42501'; END IF;
    IF NEW.is_published IS DISTINCT FROM OLD.is_published THEN RAISE EXCEPTION 'Use Share / Unpublish to change whether an idea is public' USING ERRCODE = '42501'; END IF;
  END IF;
  -- an ADMIN hiding someone else's idea is remembered, so the owner cannot simply publish it again
  IF TG_OP = 'UPDATE' AND is_admin AND uid <> OLD.user_id AND NEW.is_published IS DISTINCT FROM OLD.is_published THEN
    NEW.admin_hidden := NOT coalesce(NEW.is_published, false);
  END IF;
  -- content limits are checked whenever the text is written (existing rows are not re-validated until someone edits them)
  IF TG_OP = 'INSERT' OR NEW.title IS DISTINCT FROM OLD.title OR NEW.description IS DISTINCT FROM OLD.description THEN
    IF char_length(btrim(coalesce(NEW.title, ''))) NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'The title must be 3 to 120 characters' USING ERRCODE = '23514'; END IF;
    IF char_length(btrim(coalesce(NEW.description, ''))) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'The description must be 10 to 4000 characters' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_idea_write() FROM PUBLIC, anon, authenticated;
-- named to run LAST among BEFORE triggers (after update_ideas_updated_at), so it can undo that trigger's updated_at bump for counter rebuilds
DROP TRIGGER IF EXISTS zz_guard_idea_write ON public.ideas;
CREATE TRIGGER zz_guard_idea_write BEFORE INSERT OR UPDATE ON public.ideas FOR EACH ROW EXECUTE FUNCTION public.guard_idea_write();

-- owners can read their own ideas (drafts and moderated ones included); everybody reads published ones (unchanged)
DROP POLICY IF EXISTS "Owners can view own ideas" ON public.ideas;
CREATE POLICY "Owners can view own ideas" ON public.ideas FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Users can update their ideas" ON public.ideas;
CREATE POLICY "Users can update their ideas" ON public.ideas FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- deleting an idea removes what hung off it (likes, comments, saves) so nothing is left pointing at nothing
CREATE OR REPLACE FUNCTION public.idea_deleted_cleanup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.likes WHERE target_type = 'idea' AND target_id = OLD.id;
  DELETE FROM public.comments WHERE target_type = 'idea' AND target_id = OLD.id;
  DELETE FROM public.saved_posts WHERE target_type = 'idea' AND target_id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.idea_deleted_cleanup() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_idea_deleted_cleanup ON public.ideas;
CREATE TRIGGER trg_idea_deleted_cleanup AFTER DELETE ON public.ideas FOR EACH ROW EXECUTE FUNCTION public.idea_deleted_cleanup();

-- ---------------------------------------------------------------------------------------------------
-- 5. Voting: one vote per person, switching and removing work, writes only through the function
-- ---------------------------------------------------------------------------------------------------
-- A vote says "this idea is good / not good" (quality). A like (heart) says "I appreciate this". They are separate rows and separate counters.
DROP POLICY IF EXISTS "Anyone can view idea votes" ON public.idea_votes;
DROP POLICY IF EXISTS "Authenticated users can vote" ON public.idea_votes;
DROP POLICY IF EXISTS "Users can remove their vote" ON public.idea_votes;
DROP POLICY IF EXISTS "Users read their own votes" ON public.idea_votes;
CREATE POLICY "Users read their own votes" ON public.idea_votes FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE ON public.idea_votes FROM anon, authenticated;
REVOKE ALL ON public.idea_votes FROM anon;

CREATE OR REPLACE FUNCTION public.set_idea_vote(_idea uuid, _vote text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); owner uuid; pub boolean; hid boolean; mine text; r record;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to vote' USING ERRCODE = '28000'; END IF;
  IF _vote IS NOT NULL AND _vote NOT IN ('up', 'down') THEN RAISE EXCEPTION 'A vote is up or down' USING ERRCODE = '22023'; END IF;
  SELECT user_id, is_published, admin_hidden INTO owner, pub, hid FROM public.ideas WHERE id = _idea;
  IF owner IS NULL OR NOT coalesce(pub, false) OR coalesce(hid, false) THEN RAISE EXCEPTION 'This idea is not available' USING ERRCODE = 'P0002'; END IF;
  IF owner = uid THEN RAISE EXCEPTION 'You cannot vote on your own idea' USING ERRCODE = '42501'; END IF;
  IF _vote IS NULL THEN
    DELETE FROM public.idea_votes WHERE idea_id = _idea AND user_id = uid;
  ELSE
    INSERT INTO public.idea_votes (idea_id, user_id, vote_type) VALUES (_idea, uid, _vote)
    ON CONFLICT (idea_id, user_id) DO UPDATE SET vote_type = EXCLUDED.vote_type;
  END IF;
  SELECT votes_count, upvotes_count, downvotes_count INTO r FROM public.ideas WHERE id = _idea;
  SELECT vote_type INTO mine FROM public.idea_votes WHERE idea_id = _idea AND user_id = uid;
  RETURN jsonb_build_object('idea_id', _idea, 'my_vote', mine, 'votes_count', r.votes_count, 'upvotes_count', r.upvotes_count, 'downvotes_count', r.downvotes_count);
END $$;
REVOKE ALL ON FUNCTION public.set_idea_vote(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_idea_vote(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 6. Likes / comments on ideas: validated, and announced by the database (once, to the real owner)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.validate_idea_interaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.target_type = 'idea' THEN
    IF NOT EXISTS (SELECT 1 FROM public.ideas i WHERE i.id = NEW.target_id AND ((i.is_published AND NOT i.admin_hidden) OR i.user_id = NEW.user_id)) THEN
      RAISE EXCEPTION 'This idea is not available' USING ERRCODE = 'P0002';
    END IF;
    IF TG_TABLE_NAME = 'comments' THEN       -- (likes has no content column, so it is read through to_jsonb, not NEW.content)
      IF char_length(btrim(coalesce(to_jsonb(NEW) ->> 'content', ''))) NOT BETWEEN 1 AND 2000 THEN
        RAISE EXCEPTION 'A comment must be 1 to 2000 characters' USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_idea_interaction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_validate_idea_like ON public.likes;
CREATE TRIGGER trg_validate_idea_like BEFORE INSERT ON public.likes FOR EACH ROW EXECUTE FUNCTION public.validate_idea_interaction();
DROP TRIGGER IF EXISTS trg_validate_idea_comment ON public.comments;
CREATE TRIGGER trg_validate_idea_comment BEFORE INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.validate_idea_interaction();

CREATE OR REPLACE FUNCTION public.notify_like() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; snip text; what text;
BEGIN
  BEGIN
    IF NEW.target_type = 'post' THEN
      SELECT user_id, coalesce(nullif(btrim(caption), ''), nullif(btrim(description), '')) INTO owner, snip FROM public.posts WHERE id = NEW.target_id;
      what := 'post';
    ELSIF NEW.target_type = 'short' THEN
      SELECT creator_id, title INTO owner, snip FROM public.shorts WHERE id = NEW.target_id;
      what := 'short';
    ELSIF NEW.target_type = 'idea' THEN
      SELECT user_id, title INTO owner, snip FROM public.ideas WHERE id = NEW.target_id AND is_published AND NOT admin_hidden;
      what := 'idea';
    ELSE
      RETURN NEW;                                   -- likes on comments are not announced
    END IF;
    IF owner IS NULL OR owner = NEW.user_id THEN RETURN NEW; END IF;
    -- like -> unlike -> like must not stack up notifications
    IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = owner AND n.actor_id = NEW.user_id
                 AND n.type = 'like' AND n.target_type = what AND n.target_id = NEW.target_id) THEN
      RETURN NEW;
    END IF;
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    VALUES (owner, NEW.user_id, 'like', 'New like', 'liked your ' || what,
            nullif(left(regexp_replace(coalesce(snip, ''), '\s+', ' ', 'g'), 100), ''), what, NEW.target_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_like: could not create the notification: %', SQLERRM;   -- never block the like itself
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_like ON public.likes;
CREATE TRIGGER trg_notify_like AFTER INSERT ON public.likes FOR EACH ROW EXECUTE FUNCTION public.notify_like();

CREATE OR REPLACE FUNCTION public.notify_comment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; parent_author uuid; what text; snip text;
BEGIN
  BEGIN
    IF NEW.target_type = 'post' THEN
      SELECT user_id INTO owner FROM public.posts WHERE id = NEW.target_id; what := 'post';
    ELSIF NEW.target_type = 'short' THEN
      SELECT creator_id INTO owner FROM public.shorts WHERE id = NEW.target_id; what := 'short';
    ELSIF NEW.target_type = 'idea' THEN
      SELECT user_id INTO owner FROM public.ideas WHERE id = NEW.target_id; what := 'idea';
    ELSE
      RETURN NEW;
    END IF;
    snip := nullif(left(regexp_replace(coalesce(NEW.content, ''), '\s+', ' ', 'g'), 100), '');
    IF NEW.parent_id IS NOT NULL THEN
      SELECT user_id INTO parent_author FROM public.comments WHERE id = NEW.parent_id;
      IF parent_author IS NOT NULL AND parent_author <> NEW.user_id THEN
        INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
        VALUES (parent_author, NEW.user_id, 'comment', 'New reply', 'replied to your comment', snip, what, NEW.target_id);
      END IF;
    END IF;
    IF owner IS NOT NULL AND owner <> NEW.user_id AND owner IS DISTINCT FROM parent_author THEN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
      VALUES (owner, NEW.user_id, 'comment', 'New comment', 'commented on your ' || what, snip, what, NEW.target_id);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'notify_comment: could not create the notification: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_comment ON public.comments;
CREATE TRIGGER trg_notify_comment AFTER INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.notify_comment();

-- A browser can no longer write a "like" notification (the database does it). Everything else behaves exactly as before.
DROP POLICY IF EXISTS "Users create notifications as themselves" ON public.notifications;
CREATE POLICY "Users create notifications as themselves" ON public.notifications
  FOR INSERT WITH CHECK (actor_id = auth.uid() AND type NOT IN ('feedback_reply', 'admin_notice', 'broadcast', 'like'));

-- ---------------------------------------------------------------------------------------------------
-- 7. Publishing: one function creates a Hub idea (manual, AI-assisted or from a workspace); limits and duplicate checks live here
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.idea_check_text(_title text, _description text, _domain text) RETURNS void
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF char_length(btrim(coalesce(_title, ''))) NOT BETWEEN 3 AND 120 THEN RAISE EXCEPTION 'The title must be 3 to 120 characters' USING ERRCODE = '23514'; END IF;
  IF char_length(btrim(coalesce(_description, ''))) NOT BETWEEN 10 AND 4000 THEN RAISE EXCEPTION 'The description must be 10 to 4000 characters' USING ERRCODE = '23514'; END IF;
  IF char_length(btrim(coalesce(_domain, ''))) NOT BETWEEN 2 AND 60 THEN RAISE EXCEPTION 'Choose a domain' USING ERRCODE = '23514'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.idea_check_text(text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.publish_idea(_title text, _description text, _domain text, _target_market text DEFAULT NULL,
                                               _problem text DEFAULT NULL, _solution text DEFAULT NULL, _is_ai boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); new_id uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to post an idea' USING ERRCODE = '28000'; END IF;
  PERFORM public.idea_check_text(_title, _description, _domain);
  IF EXISTS (SELECT 1 FROM public.ideas WHERE user_id = uid AND lower(btrim(title)) = lower(btrim(_title))) THEN
    RAISE EXCEPTION 'You already posted an idea with this title' USING ERRCODE = '23505';
  END IF;
  IF (SELECT count(*) FROM public.ideas WHERE user_id = uid AND created_at > now() - interval '24 hours') >= 10 THEN
    RAISE EXCEPTION 'You can post up to 10 ideas a day. Try again tomorrow.' USING ERRCODE = '54000';
  END IF;
  PERFORM set_config('app.idea_rpc', '1', true);
  INSERT INTO public.ideas (user_id, title, description, domain, target_market, problem_statement, solution, is_ai_generated, is_published)
  VALUES (uid, btrim(_title), btrim(_description), btrim(_domain), nullif(btrim(coalesce(_target_market, '')), ''),
          nullif(btrim(coalesce(_problem, '')), ''), nullif(btrim(coalesce(_solution, '')), ''), coalesce(_is_ai, false), true)
  RETURNING id INTO new_id;
  PERFORM set_config('app.idea_rpc', '', true);
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.publish_idea(text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_idea(text, text, text, text, text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_idea_published(_idea uuid, _published boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); i public.ideas;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  IF _published IS NULL THEN RAISE EXCEPTION 'Say whether to publish or unpublish' USING ERRCODE = '22023'; END IF;
  SELECT * INTO i FROM public.ideas WHERE id = _idea AND user_id = uid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Idea not found' USING ERRCODE = 'P0002'; END IF;
  IF _published AND i.admin_hidden THEN RAISE EXCEPTION 'A moderator hid this idea, so it cannot be published again' USING ERRCODE = '42501'; END IF;
  PERFORM set_config('app.idea_rpc', '1', true);
  UPDATE public.ideas SET is_published = _published WHERE id = _idea;
  PERFORM set_config('app.idea_rpc', '', true);
  RETURN jsonb_build_object('id', _idea, 'is_published', _published);
END $$;
REVOKE ALL ON FUNCTION public.set_idea_published(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_idea_published(uuid, boolean) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 8. Workspace progress, stage and health: ONE definition, computed from the real rows
-- ---------------------------------------------------------------------------------------------------
-- PROGRESS (0-100) = Details 25 + Validation 20 + Tasks 25 + Roadmap 30
--   Details    25 x (filled fields / 16)            the 16 fields of the four Details tabs (Problem & Solution 4, Audience 5, Business 4, Competitors 3)
--   Validation 20 x (latest AI validation score / 100)   0 until the idea has been validated
--   Tasks      25 x (done tasks / max(total tasks, 3))   plan at least three tasks; an empty task list earns 0
--   Roadmap    30 = 5 x milestones reached: idea defined, audience, validated (score > 50), strategy (competitors AND business model started),
--              pitch deck created, pitch shared with an investor
-- STAGE (first rule that holds): launch = pitch shared AND validated | pitch = a pitch deck exists | mvp = validated AND strategy started |
--   validation = problem AND solution written | idea otherwise.
-- HEALTH (0-100, or NULL when there is nothing to judge yet) = share of the AVAILABLE signals earned:
--   momentum 40 (activity within 14 days 40, within 30 days 20, older 0) + task health 30 (only if tasks exist: on-time share of open tasks)
--   + validation 30 (only if validated: score x 30/100).
CREATE OR REPLACE FUNCTION public.idea_filled_fields(_data jsonb, _keys text[]) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN _data IS NULL OR jsonb_typeof(_data) <> 'object' THEN 0
              ELSE (SELECT count(*)::int FROM unnest(_keys) k WHERE btrim(coalesce(_data ->> k, '')) <> '') END
$$;

CREATE OR REPLACE FUNCTION public.workspace_progress_calc(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d_ps jsonb; d_ta jsonb; d_bm jsonb; d_co jsonb;
  f_ps int; f_ta int; f_bm int; f_co int; filled int;
  v_score int; t_total int; t_done int; t_open int; t_over int;
  has_deck boolean; has_share boolean;
  m_idea boolean; m_aud boolean; m_val boolean; m_strat boolean;
  p_det int; p_val int; p_task int; p_road int; progress int;
  stage text; reason text;
  last_act timestamptz; days numeric; h_mom int; h_task int; h_val int; h_avail int; h_earn int; health int; any_data boolean;
BEGIN
  SELECT data INTO d_ps FROM public.idea_details WHERE workspace_id = _ws AND section = 'problem_solution';
  SELECT data INTO d_ta FROM public.idea_details WHERE workspace_id = _ws AND section = 'target_audience';
  SELECT data INTO d_bm FROM public.idea_details WHERE workspace_id = _ws AND section = 'business_model';
  SELECT data INTO d_co FROM public.idea_details WHERE workspace_id = _ws AND section = 'competitors';
  f_ps := public.idea_filled_fields(d_ps, ARRAY['problem', 'solution', 'severity', 'why_now']);
  f_ta := public.idea_filled_fields(d_ta, ARRAY['primary_users', 'secondary_users', 'geography', 'paying_customer', 'pain_points']);
  f_bm := public.idea_filled_fields(d_bm, ARRAY['revenue_model', 'pricing_strategy', 'value_proposition', 'scalability']);
  f_co := public.idea_filled_fields(d_co, ARRAY['direct_competitors', 'indirect_competitors', 'usp']);
  filled := f_ps + f_ta + f_bm + f_co;
  p_det := round(25.0 * filled / 16)::int;

  SELECT overall_score INTO v_score FROM public.idea_validations WHERE workspace_id = _ws ORDER BY created_at DESC LIMIT 1;
  p_val := CASE WHEN v_score IS NULL THEN 0 ELSE round(20.0 * least(greatest(v_score, 0), 100) / 100)::int END;

  SELECT count(*)::int, count(*) FILTER (WHERE status = 'done')::int,
         count(*) FILTER (WHERE status <> 'done')::int,
         count(*) FILTER (WHERE status <> 'done' AND due_date IS NOT NULL AND due_date < now())::int
    INTO t_total, t_done, t_open, t_over FROM public.idea_tasks WHERE workspace_id = _ws;
  p_task := CASE WHEN t_total = 0 THEN 0 ELSE round(25.0 * least(t_done, greatest(t_total, 3)) / greatest(t_total, 3))::int END;

  SELECT EXISTS (SELECT 1 FROM public.pitch_decks WHERE workspace_id = _ws) INTO has_deck;
  SELECT EXISTS (SELECT 1 FROM public.pitch_shares WHERE workspace_id = _ws) INTO has_share;
  m_idea  := btrim(coalesce(d_ps ->> 'problem', '')) <> '' AND btrim(coalesce(d_ps ->> 'solution', '')) <> '';
  m_aud   := btrim(coalesce(d_ta ->> 'primary_users', '')) <> '';
  m_val   := coalesce(v_score, 0) > 50;
  m_strat := f_co > 0 AND f_bm > 0;
  p_road := 5 * ((m_idea)::int + (m_aud)::int + (m_val)::int + (m_strat)::int + (has_deck)::int + (has_share)::int);

  progress := least(100, p_det + p_val + p_task + p_road);

  IF has_share AND m_val THEN stage := 'launch'; reason := 'Your pitch has been shared with an investor and the idea is validated';
  ELSIF has_deck THEN stage := 'pitch'; reason := 'A pitch deck exists';
  ELSIF m_val AND m_strat THEN stage := 'mvp'; reason := 'The idea is validated and the strategy is started';
  ELSIF m_idea THEN stage := 'validation'; reason := 'The problem and the solution are written down';
  ELSE stage := 'idea'; reason := 'Write the problem and the solution to move on'; END IF;

  SELECT greatest(
           (SELECT max(updated_at) FROM public.idea_tasks WHERE workspace_id = _ws),
           (SELECT max(updated_at) FROM public.idea_details WHERE workspace_id = _ws),
           (SELECT max(created_at) FROM public.idea_validations WHERE workspace_id = _ws),
           (SELECT max(created_at) FROM public.pitch_decks WHERE workspace_id = _ws)) INTO last_act;
  any_data := filled > 0 OR t_total > 0 OR v_score IS NOT NULL OR has_deck OR has_share;
  IF NOT any_data THEN
    health := NULL; days := NULL; h_mom := NULL; h_task := NULL; h_val := NULL;
  ELSE
    days := CASE WHEN last_act IS NULL THEN NULL ELSE extract(epoch FROM (now() - last_act)) / 86400.0 END;
    h_mom := CASE WHEN days IS NULL THEN 0 WHEN days <= 14 THEN 40 WHEN days <= 30 THEN 20 ELSE 0 END;
    h_avail := 40; h_earn := h_mom;
    IF t_total > 0 THEN
      h_task := CASE WHEN t_open = 0 THEN 30 ELSE round(30.0 * (t_open - t_over) / t_open)::int END;
      h_avail := h_avail + 30; h_earn := h_earn + h_task;
    END IF;
    IF v_score IS NOT NULL THEN
      h_val := round(30.0 * least(greatest(v_score, 0), 100) / 100)::int;
      h_avail := h_avail + 30; h_earn := h_earn + h_val;
    END IF;
    health := round(100.0 * h_earn / h_avail)::int;
  END IF;

  RETURN jsonb_build_object(
    'progress', progress, 'stage', stage, 'stage_reason', reason, 'health', health,
    'details',    jsonb_build_object('earned', p_det,  'max', 25, 'filled', filled, 'total', 16),
    'validation', jsonb_build_object('earned', p_val,  'max', 20, 'score', v_score),
    'tasks',      jsonb_build_object('earned', p_task, 'max', 25, 'done', t_done, 'total', t_total, 'open', t_open, 'overdue', t_over),
    'roadmap',    jsonb_build_object('earned', p_road, 'max', 30, 'milestones', jsonb_build_array(
                    jsonb_build_object('id', 'idea',      'label', 'Idea defined',        'done', m_idea),
                    jsonb_build_object('id', 'audience',  'label', 'Audience identified', 'done', m_aud),
                    jsonb_build_object('id', 'validated', 'label', 'Idea validated',      'done', m_val),
                    jsonb_build_object('id', 'strategy',  'label', 'Strategy started',    'done', m_strat),
                    jsonb_build_object('id', 'pitch',     'label', 'Pitch deck created',  'done', has_deck),
                    jsonb_build_object('id', 'investor',  'label', 'Pitch shared',        'done', has_share))),
    'health_parts', jsonb_build_object('momentum', h_mom, 'tasks', h_task, 'validation', h_val, 'days_since_activity', CASE WHEN days IS NULL THEN NULL ELSE round(days, 1) END));
END $$;
REVOKE ALL ON FUNCTION public.workspace_progress_calc(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.workspace_recompute(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE calc jsonb;
BEGIN
  IF _ws IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.idea_workspaces WHERE id = _ws FOR NO KEY UPDATE;      -- lock first, then compute with a fresh snapshot
  IF NOT FOUND THEN RETURN NULL; END IF;
  calc := public.workspace_progress_calc(_ws);
  UPDATE public.idea_workspaces w SET
    progress_percent = (calc ->> 'progress')::int,
    stage = calc ->> 'stage',
    health_score = (calc ->> 'health')::int,
    progress_breakdown = calc - 'progress' - 'stage' - 'health'
  WHERE w.id = _ws
    AND (w.progress_percent, w.stage, w.health_score, w.progress_breakdown)
        IS DISTINCT FROM ((calc ->> 'progress')::int, calc ->> 'stage', (calc ->> 'health')::int, calc - 'progress' - 'stage' - 'health');
  RETURN calc;
END $$;
REVOKE ALL ON FUNCTION public.workspace_recompute(uuid) FROM PUBLIC, anon, authenticated;

-- the owner's screen asks for a fresh figure when it opens (health depends on today's date, not only on edits)
CREATE OR REPLACE FUNCTION public.refresh_workspace_progress(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.idea_workspaces WHERE id = _ws AND user_id = auth.uid()) THEN
    RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.workspace_recompute(_ws);
END $$;
REVOKE ALL ON FUNCTION public.refresh_workspace_progress(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.refresh_workspace_progress(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_workspace_recompute() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ws uuid;
BEGIN
  ws := coalesce(to_jsonb(NEW) ->> 'workspace_id', to_jsonb(OLD) ->> 'workspace_id')::uuid;
  IF ws IS NOT NULL AND EXISTS (SELECT 1 FROM public.idea_workspaces WHERE id = ws) THEN    -- skipped while the workspace itself is being deleted
    PERFORM public.workspace_recompute(ws);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.trg_workspace_recompute() FROM PUBLIC, anon, authenticated;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idea_tasks', 'idea_details', 'idea_validations', 'pitch_decks', 'pitch_shares'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_workspace_recompute ON public.%I', t);
      EXECUTE format('CREATE TRIGGER trg_workspace_recompute AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.trg_workspace_recompute()', t);
    END IF;
  END LOOP;
END $$;

-- Workspace tables only checked "user_id = me", never "the workspace is mine": anyone could plant tasks / validations / pitch rows inside SOMEONE ELSE'S
-- workspace (invisible to them, but it would now move that person's progress). A RESTRICTIVE policy is ANDed with the existing ones, so nothing else changes.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['idea_tasks', 'idea_documents', 'idea_validations', 'idea_notes', 'pitch_decks', 'pitch_shares'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "own workspace only (insert)" ON public.%I', t);
      EXECUTE format('CREATE POLICY "own workspace only (insert)" ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = workspace_id AND w.user_id = auth.uid()))', t);
      EXECUTE format('DROP POLICY IF EXISTS "own workspace only (update)" ON public.%I', t);
      EXECUTE format('CREATE POLICY "own workspace only (update)" ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (true) WITH CHECK (EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = workspace_id AND w.user_id = auth.uid()))', t);
    END IF;
  END LOOP;
END $$;

-- the browser may rename a workspace; it can no longer set progress, stage, health or the Hub links
DO $$
BEGIN
  REVOKE INSERT, UPDATE ON public.idea_workspaces FROM anon, authenticated;
  GRANT INSERT (user_id, idea_name, one_liner, domain) ON public.idea_workspaces TO authenticated;
  GRANT UPDATE (idea_name, one_liner, domain) ON public.idea_workspaces TO authenticated;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 9. Hub idea -> workspace, workspace -> Hub idea
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_workspace_from_idea(_idea uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); i public.ideas; ws uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to start a workspace' USING ERRCODE = '28000'; END IF;
  SELECT * INTO i FROM public.ideas WHERE id = _idea;
  IF NOT FOUND OR NOT ((i.is_published AND NOT i.admin_hidden) OR i.user_id = uid) THEN
    RAISE EXCEPTION 'This idea is not available' USING ERRCODE = 'P0002';
  END IF;
  -- already have one for this idea (started from it, or it is the idea you shared from a workspace)?  open that one.
  SELECT id INTO ws FROM public.idea_workspaces WHERE user_id = uid AND (source_idea_id = _idea OR published_idea_id = _idea) ORDER BY created_at LIMIT 1;
  IF ws IS NOT NULL THEN RETURN jsonb_build_object('workspace_id', ws, 'created', false); END IF;

  INSERT INTO public.idea_workspaces (user_id, idea_name, one_liner, domain, source_idea_id)
  VALUES (uid, left(i.title, 120), left(i.description, 200), coalesce(nullif(btrim(i.domain), ''), 'General'), _idea)
  ON CONFLICT (user_id, source_idea_id) WHERE source_idea_id IS NOT NULL DO NOTHING
  RETURNING id INTO ws;
  IF ws IS NULL THEN       -- a parallel click created it first
    SELECT id INTO ws FROM public.idea_workspaces WHERE user_id = uid AND source_idea_id = _idea;
    RETURN jsonb_build_object('workspace_id', ws, 'created', false);
  END IF;
  -- carry over only what the Hub idea already says in public
  IF nullif(btrim(coalesce(i.problem_statement, '')), '') IS NOT NULL OR nullif(btrim(coalesce(i.solution, '')), '') IS NOT NULL THEN
    INSERT INTO public.idea_details (workspace_id, section, data)
    VALUES (ws, 'problem_solution', jsonb_strip_nulls(jsonb_build_object('problem', nullif(btrim(coalesce(i.problem_statement, '')), ''), 'solution', nullif(btrim(coalesce(i.solution, '')), ''))));
  END IF;
  IF nullif(btrim(coalesce(i.target_market, '')), '') IS NOT NULL THEN
    INSERT INTO public.idea_details (workspace_id, section, data) VALUES (ws, 'target_audience', jsonb_build_object('primary_users', btrim(i.target_market)));
  END IF;
  PERFORM public.workspace_recompute(ws);
  RETURN jsonb_build_object('workspace_id', ws, 'created', true);
END $$;
REVOKE ALL ON FUNCTION public.start_workspace_from_idea(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_workspace_from_idea(uuid) TO authenticated;

-- The owner reviews a preview in the browser and confirms; ONLY the fields passed here are published. Notes, documents, tasks, validations,
-- feedback and pitch decks of the workspace are never read by this function.
CREATE OR REPLACE FUNCTION public.share_workspace_to_hub(_ws uuid, _title text, _description text, _domain text, _target_market text,
                                                         _problem text, _solution text, _publish boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); w public.idea_workspaces; idea_id uuid; hidden boolean; pub boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws AND user_id = uid FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.idea_check_text(_title, _description, _domain);
  pub := coalesce(_publish, true);
  idea_id := w.published_idea_id;
  IF idea_id IS NULL AND w.source_idea_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.ideas WHERE id = w.source_idea_id AND user_id = uid) THEN
    idea_id := w.source_idea_id;       -- this workspace was started from your own Hub idea: update that one instead of posting a duplicate
  END IF;
  PERFORM set_config('app.idea_rpc', '1', true);
  IF idea_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.ideas WHERE user_id = uid AND lower(btrim(title)) = lower(btrim(_title))) THEN
      RAISE EXCEPTION 'You already posted an idea with this title' USING ERRCODE = '23505';
    END IF;
    IF (SELECT count(*) FROM public.ideas WHERE user_id = uid AND created_at > now() - interval '24 hours') >= 10 THEN
      RAISE EXCEPTION 'You can post up to 10 ideas a day. Try again tomorrow.' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.ideas (user_id, title, description, domain, target_market, problem_statement, solution, is_ai_generated, is_published)
    VALUES (uid, btrim(_title), btrim(_description), btrim(_domain), nullif(btrim(coalesce(_target_market, '')), ''),
            nullif(btrim(coalesce(_problem, '')), ''), nullif(btrim(coalesce(_solution, '')), ''), false, pub)
    RETURNING id INTO idea_id;
  ELSE
    SELECT admin_hidden INTO hidden FROM public.ideas WHERE id = idea_id AND user_id = uid FOR NO KEY UPDATE;
    IF hidden IS NULL THEN RAISE EXCEPTION 'The linked Hub idea no longer exists' USING ERRCODE = 'P0002'; END IF;
    IF hidden AND pub THEN RAISE EXCEPTION 'A moderator hid this idea, so it cannot be published again' USING ERRCODE = '42501'; END IF;
    UPDATE public.ideas SET title = btrim(_title), description = btrim(_description), domain = btrim(_domain),
           target_market = nullif(btrim(coalesce(_target_market, '')), ''), problem_statement = nullif(btrim(coalesce(_problem, '')), ''),
           solution = nullif(btrim(coalesce(_solution, '')), ''), is_published = CASE WHEN hidden THEN false ELSE pub END
    WHERE id = idea_id AND user_id = uid;
  END IF;
  UPDATE public.idea_workspaces SET published_idea_id = idea_id WHERE id = _ws;
  PERFORM set_config('app.idea_rpc', '', true);
  RETURN jsonb_build_object('idea_id', idea_id, 'is_published', pub);
END $$;
REVOKE ALL ON FUNCTION public.share_workspace_to_hub(uuid, text, text, text, text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.share_workspace_to_hub(uuid, text, text, text, text, text, text, boolean) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 10. Deleting a workspace
-- ---------------------------------------------------------------------------------------------------
-- idea_notes and ai_conversations never had a foreign key to the workspace, so they were left behind. The database now handles them
-- whichever way a workspace disappears: notes go with it (they belong to it); AI chats are KEPT but detached (history is not ours to destroy).
-- A Hub idea that was shared from the workspace stays on the Hub (other people voted and commented on it); it is simply unlinked.
CREATE OR REPLACE FUNCTION public.idea_workspace_deleted() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF to_regclass('public.idea_notes') IS NOT NULL THEN DELETE FROM public.idea_notes WHERE workspace_id = OLD.id; END IF;
  IF to_regclass('public.ai_conversations') IS NOT NULL THEN UPDATE public.ai_conversations SET workspace_id = NULL WHERE workspace_id = OLD.id; END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.idea_workspace_deleted() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_idea_workspace_deleted ON public.idea_workspaces;
CREATE TRIGGER trg_idea_workspace_deleted AFTER DELETE ON public.idea_workspaces FOR EACH ROW EXECUTE FUNCTION public.idea_workspace_deleted();

CREATE OR REPLACE FUNCTION public.workspace_deletion_summary(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); w public.idea_workspaces; n_notes int := 0; n_chats int := 0; n_docs int := 0; n_decks int := 0; n_shares int := 0; n_fb int := 0; pub public.ideas;
BEGIN
  SELECT * INTO w FROM public.idea_workspaces WHERE id = _ws AND user_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Workspace not found' USING ERRCODE = 'P0002'; END IF;
  IF to_regclass('public.idea_notes') IS NOT NULL THEN SELECT count(*) INTO n_notes FROM public.idea_notes WHERE workspace_id = _ws; END IF;
  IF to_regclass('public.ai_conversations') IS NOT NULL THEN SELECT count(*) INTO n_chats FROM public.ai_conversations WHERE workspace_id = _ws; END IF;
  SELECT count(*) INTO n_docs FROM public.idea_documents WHERE workspace_id = _ws;
  SELECT count(*) INTO n_decks FROM public.pitch_decks WHERE workspace_id = _ws;
  SELECT count(*) INTO n_shares FROM public.pitch_shares WHERE workspace_id = _ws;
  SELECT count(*) INTO n_fb FROM public.idea_feedback WHERE workspace_id = _ws;
  SELECT * INTO pub FROM public.ideas WHERE id = w.published_idea_id;
  RETURN jsonb_build_object(
    'name', w.idea_name,
    'tasks', (SELECT count(*) FROM public.idea_tasks WHERE workspace_id = _ws),
    'documents', n_docs, 'notes', n_notes, 'pitch_decks', n_decks, 'pitch_shares', n_shares, 'feedback', n_fb,
    'validations', (SELECT count(*) FROM public.idea_validations WHERE workspace_id = _ws),
    'ai_chats_kept', n_chats,
    'published_idea', CASE WHEN pub.id IS NULL THEN NULL ELSE jsonb_build_object('id', pub.id, 'title', pub.title, 'is_published', pub.is_published) END,
    'storage_prefix', w.user_id::text || '/' || _ws::text);
END $$;
REVOKE ALL ON FUNCTION public.workspace_deletion_summary(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.workspace_deletion_summary(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_idea_workspace(_ws uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); summary jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  summary := public.workspace_deletion_summary(_ws);      -- also proves ownership
  PERFORM 1 FROM public.idea_workspaces WHERE id = _ws AND user_id = uid FOR NO KEY UPDATE;
  DELETE FROM public.idea_workspaces WHERE id = _ws AND user_id = uid;     -- one statement = one transaction; the children follow by foreign key / trigger
  RETURN summary;
END $$;
REVOKE ALL ON FUNCTION public.delete_idea_workspace(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_idea_workspace(uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 11. Server-side search, filters and sorting
-- ---------------------------------------------------------------------------------------------------
-- Searches EVERY matching published idea (not just the page already loaded): title, description, domain, target market, problem, solution and
-- the author's name. Every word must match (in any of those fields). Sorting: trending (votes + likes + comments, decayed by age), newest, top.
CREATE OR REPLACE FUNCTION public.search_ideas(_query text DEFAULT NULL, _domain text DEFAULT NULL, _author uuid DEFAULT NULL, _mine boolean DEFAULT false,
                                               _sort text DEFAULT 'trending', _limit integer DEFAULT 12, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); q text := nullif(btrim(coalesce(_query, '')), ''); pats text[]; lim int; off int; srt text; mine boolean := coalesce(_mine, false); res jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to browse ideas' USING ERRCODE = '28000'; END IF;
  lim := least(greatest(coalesce(_limit, 12), 1), 50);
  off := greatest(coalesce(_offset, 0), 0);
  srt := CASE WHEN _sort IN ('trending', 'newest', 'top') THEN _sort ELSE 'trending' END;
  IF q IS NOT NULL THEN
    SELECT array_agg('%' || replace(replace(replace(t, '\', '\\'), '%', '\%'), '_', '\_') || '%') INTO pats
    FROM (SELECT t FROM regexp_split_to_table(lower(left(q, 100)), '\s+') AS t WHERE t <> '' LIMIT 6) s;
  END IF;
  WITH base AS (
    SELECT i.*, p.full_name AS a_name, p.avatar_url AS a_avatar,
           (i.votes_count + 2.0 * i.likes_count + 3.0 * i.comments_count + 1.0)
             / power(extract(epoch FROM (now() - i.created_at)) / 3600.0 + 2.0, 1.4) AS trend
    FROM public.ideas i LEFT JOIN public.profiles p ON p.id = i.user_id
    WHERE (CASE WHEN mine THEN i.user_id = uid
                ELSE i.is_published AND NOT i.admin_hidden AND NOT coalesce(p.is_banned, false) END)
      AND (nullif(btrim(coalesce(_domain, '')), '') IS NULL OR _domain = 'all' OR i.domain = _domain)
      AND (_author IS NULL OR mine OR i.user_id = _author)
      AND (pats IS NULL OR lower(concat_ws(' ', i.title, i.description, i.domain, i.target_market, i.problem_statement, i.solution, p.full_name)) ILIKE ALL (pats))
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM base),
    'items', coalesce((SELECT jsonb_agg(row_to_json(x)::jsonb ORDER BY x.ord) FROM (
        SELECT row_number() OVER (ORDER BY
                 (CASE WHEN srt = 'trending' THEN b.trend END) DESC NULLS LAST,
                 (CASE WHEN srt = 'top' THEN b.votes_count END) DESC NULLS LAST,
                 (CASE WHEN srt = 'top' THEN b.likes_count END) DESC NULLS LAST,
                 b.created_at DESC, b.id DESC) AS ord,
               b.id, b.user_id, b.title, b.description, b.domain, b.target_market, b.problem_statement, b.solution,
               b.is_ai_generated, b.is_published, b.admin_hidden,
               b.votes_count, b.upvotes_count, b.downvotes_count, b.likes_count, b.comments_count, b.created_at, b.updated_at,
               jsonb_build_object('id', b.user_id, 'full_name', b.a_name, 'avatar_url', b.a_avatar) AS author,
               (SELECT v.vote_type FROM public.idea_votes v WHERE v.idea_id = b.id AND v.user_id = uid) AS my_vote,
               EXISTS (SELECT 1 FROM public.likes l WHERE l.user_id = uid AND l.target_type = 'idea' AND l.target_id = b.id) AS liked,
               EXISTS (SELECT 1 FROM public.saved_posts s WHERE s.user_id = uid AND s.target_type = 'idea' AND s.target_id = b.id) AS saved,
               (SELECT w.id FROM public.idea_workspaces w WHERE w.user_id = uid AND (w.source_idea_id = b.id OR w.published_idea_id = b.id) ORDER BY w.created_at LIMIT 1) AS my_workspace_id
        FROM base b
        ORDER BY ord
        LIMIT lim OFFSET off) x), '[]'::jsonb))
  INTO res;
  RETURN res;
END $$;
REVOKE ALL ON FUNCTION public.search_ideas(text, text, uuid, boolean, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_ideas(text, text, uuid, boolean, text, integer, integer) TO authenticated;

-- one idea, in the same shape as a search result (deep links from notifications and from "View in Ideas Hub")
CREATE OR REPLACE FUNCTION public.get_hub_idea(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); res jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to browse ideas' USING ERRCODE = '28000'; END IF;
  SELECT jsonb_build_object(
      'id', i.id, 'user_id', i.user_id, 'title', i.title, 'description', i.description, 'domain', i.domain, 'target_market', i.target_market,
      'problem_statement', i.problem_statement, 'solution', i.solution, 'is_ai_generated', i.is_ai_generated, 'is_published', i.is_published,
      'admin_hidden', i.admin_hidden, 'votes_count', i.votes_count, 'upvotes_count', i.upvotes_count, 'downvotes_count', i.downvotes_count,
      'likes_count', i.likes_count, 'comments_count', i.comments_count, 'created_at', i.created_at, 'updated_at', i.updated_at,
      'author', jsonb_build_object('id', i.user_id, 'full_name', p.full_name, 'avatar_url', p.avatar_url),
      'my_vote', (SELECT v.vote_type FROM public.idea_votes v WHERE v.idea_id = i.id AND v.user_id = uid),
      'liked', EXISTS (SELECT 1 FROM public.likes l WHERE l.user_id = uid AND l.target_type = 'idea' AND l.target_id = i.id),
      'saved', EXISTS (SELECT 1 FROM public.saved_posts s WHERE s.user_id = uid AND s.target_type = 'idea' AND s.target_id = i.id),
      'my_workspace_id', (SELECT w.id FROM public.idea_workspaces w WHERE w.user_id = uid AND (w.source_idea_id = i.id OR w.published_idea_id = i.id) ORDER BY w.created_at LIMIT 1))
    INTO res
  FROM public.ideas i LEFT JOIN public.profiles p ON p.id = i.user_id
  WHERE i.id = _id AND (i.user_id = uid OR (i.is_published AND NOT i.admin_hidden AND NOT coalesce(p.is_banned, false)));
  RETURN res;      -- NULL when it does not exist or is not visible to this person
END $$;
REVOKE ALL ON FUNCTION public.get_hub_idea(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hub_idea(uuid) TO authenticated;

-- domains and authors that actually have published ideas, for the filter menus
CREATE OR REPLACE FUNCTION public.ideas_hub_facets() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to browse ideas' USING ERRCODE = '28000'; END IF;
  RETURN jsonb_build_object(
    'domains', coalesce((SELECT jsonb_agg(jsonb_build_object('domain', d.domain, 'count', d.n) ORDER BY d.n DESC, d.domain)
                         FROM (SELECT i.domain, count(*)::int AS n FROM public.ideas i LEFT JOIN public.profiles p ON p.id = i.user_id
                               WHERE i.is_published AND NOT i.admin_hidden AND NOT coalesce(p.is_banned, false) GROUP BY i.domain ORDER BY n DESC LIMIT 30) d), '[]'::jsonb),
    'authors', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'full_name', a.full_name, 'count', a.n) ORDER BY a.n DESC, a.full_name)
                         FROM (SELECT p.id, p.full_name, count(*)::int AS n FROM public.ideas i JOIN public.profiles p ON p.id = i.user_id
                               WHERE i.is_published AND NOT i.admin_hidden AND NOT coalesce(p.is_banned, false) GROUP BY p.id, p.full_name ORDER BY n DESC LIMIT 40) a), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.ideas_hub_facets() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ideas_hub_facets() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 12. Reporting an idea (admins already review content_reports in Fraud & Quality)
-- ---------------------------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS content_reports_idea_once_idx ON public.content_reports (reporter_id, content_id) WHERE content_type = 'idea';

CREATE OR REPLACE FUNCTION public.validate_idea_report() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid;
BEGIN
  IF NEW.content_type = 'idea' AND auth.uid() IS NOT NULL THEN
    SELECT user_id INTO owner FROM public.ideas WHERE id = NEW.content_id AND is_published;
    IF owner IS NULL THEN RAISE EXCEPTION 'This idea is not available' USING ERRCODE = 'P0002'; END IF;
    IF owner = NEW.reporter_id THEN RAISE EXCEPTION 'You cannot report your own idea' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_idea_report() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_validate_idea_report ON public.content_reports;
CREATE TRIGGER trg_validate_idea_report BEFORE INSERT ON public.content_reports FOR EACH ROW EXECUTE FUNCTION public.validate_idea_report();

CREATE OR REPLACE FUNCTION public.report_idea(_idea uuid, _reason text, _details text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); label text; rid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to report an idea' USING ERRCODE = '28000'; END IF;
  label := CASE _reason WHEN 'spam' THEN 'Spam or advertising' WHEN 'inappropriate' THEN 'Inappropriate or offensive'
                        WHEN 'misleading' THEN 'Misleading or false' WHEN 'plagiarism' THEN 'Copied from someone else'
                        WHEN 'harassment' THEN 'Harassment or hate' WHEN 'other' THEN 'Something else' END;
  IF label IS NULL THEN RAISE EXCEPTION 'Choose a reason for the report' USING ERRCODE = '22023'; END IF;
  IF _reason = 'other' AND char_length(btrim(coalesce(_details, ''))) < 10 THEN RAISE EXCEPTION 'Please tell us a little more (at least 10 characters)' USING ERRCODE = '22023'; END IF;
  IF char_length(coalesce(_details, '')) > 500 THEN RAISE EXCEPTION 'Keep the details under 500 characters' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.content_reports WHERE reporter_id = uid AND content_type = 'idea' AND content_id = _idea) THEN
    RAISE EXCEPTION 'You have already reported this idea' USING ERRCODE = '23505';
  END IF;
  IF (SELECT count(*) FROM public.content_reports WHERE reporter_id = uid AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'You have sent many reports in the last hour. Please try again later.' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.content_reports (reporter_id, content_type, content_id, reason, description)
  VALUES (uid, 'idea', _idea, label, nullif(btrim(coalesce(_details, '')), '')) RETURNING id INTO rid;
  RETURN jsonb_build_object('id', rid);
END $$;
REVOKE ALL ON FUNCTION public.report_idea(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_idea(uuid, text, text) TO authenticated;

-- the admin queue shows a preview of what was reported: ideas now have one (same list as before, plus 'idea')
CREATE OR REPLACE FUNCTION public.admin_i_report_preview(_type text, _id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v text; tbl text; expr text;
BEGIN
  SELECT t, e INTO tbl, expr FROM (VALUES ('post', 'posts', 'coalesce(caption, description)'), ('short', 'shorts', 'title'), ('comment', 'comments', 'content'),
        ('story', 'mentor_stories', 'title'), ('job', 'jobs', 'title'), ('startup', 'startups', 'name'), ('mentor_review', 'mentor_reviews', 'body'),
        ('idea', 'ideas', 'title')) AS m(k, t, e) WHERE m.k = _type;
  IF tbl IS NULL OR to_regclass('public.' || tbl) IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT left(%s, 160) FROM public.%I WHERE id = $1', expr, tbl) INTO v USING _id;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_report_preview(text, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 13. AI usage: a per-person hourly allowance, enforced by the database (the edge function calls this before it spends AI credits)
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.idea_ai_usage (
  id         bigserial PRIMARY KEY,
  user_id    uuid NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('generate', 'estimate')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idea_ai_usage_user_idx ON public.idea_ai_usage (user_id, kind, created_at DESC);
ALTER TABLE public.idea_ai_usage ENABLE ROW LEVEL SECURITY;           -- no policies: nobody reads or writes it directly
REVOKE ALL ON public.idea_ai_usage FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_idea_ai_call(_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); cap int; used int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to use AI ideas' USING ERRCODE = '28000'; END IF;
  IF _kind NOT IN ('generate', 'estimate') THEN RAISE EXCEPTION 'Unknown AI request' USING ERRCODE = '22023'; END IF;
  cap := CASE _kind WHEN 'generate' THEN 12 ELSE 30 END;
  PERFORM pg_advisory_xact_lock(hashtextextended('idea_ai:' || uid::text, 0));       -- two parallel requests cannot both take the last slot
  DELETE FROM public.idea_ai_usage WHERE user_id = uid AND created_at < now() - interval '2 days';
  SELECT count(*)::int INTO used FROM public.idea_ai_usage WHERE user_id = uid AND kind = _kind AND created_at > now() - interval '1 hour';
  IF used >= cap THEN RAISE EXCEPTION 'You have used your AI idea requests for this hour. Please try again later.' USING ERRCODE = '54000'; END IF;
  INSERT INTO public.idea_ai_usage (user_id, kind) VALUES (uid, _kind);
  RETURN jsonb_build_object('used', used + 1, 'cap', cap);
END $$;
REVOKE ALL ON FUNCTION public.claim_idea_ai_call(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_idea_ai_call(text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 14. Repair existing data from the real rows (idempotent). Nothing is deleted.
-- ---------------------------------------------------------------------------------------------------
UPDATE public.ideas i SET
  upvotes_count   = c.up, downvotes_count = c.down, votes_count = c.up - c.down, likes_count = c.likes, comments_count = c.comments
FROM (SELECT x.id,
        (SELECT count(*)::int FROM public.idea_votes v WHERE v.idea_id = x.id AND v.vote_type = 'up')   AS up,
        (SELECT count(*)::int FROM public.idea_votes v WHERE v.idea_id = x.id AND v.vote_type = 'down') AS down,
        (SELECT count(*)::int FROM public.likes l WHERE l.target_type = 'idea' AND l.target_id = x.id)  AS likes,
        (SELECT count(*)::int FROM public.comments m WHERE m.target_type = 'idea' AND m.target_id = x.id) AS comments
      FROM public.ideas x) c
WHERE i.id = c.id
  AND (i.upvotes_count, i.downvotes_count, i.votes_count, i.likes_count, i.comments_count) IS DISTINCT FROM (c.up, c.down, c.up - c.down, c.likes, c.comments);

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM public.idea_workspaces LOOP PERFORM public.workspace_recompute(r.id); END LOOP;
END $$;
