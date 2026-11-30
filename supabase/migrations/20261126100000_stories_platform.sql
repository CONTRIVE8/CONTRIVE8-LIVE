-- =====================================================================================================
-- Mentor Stories & Experiences platform.  Extends the EXISTING public.mentor_stories (+ the shared likes / comments tables, the
-- notifications table, the moderation columns and content_reports) instead of adding a second blogging system.
-- Non-destructive and safe to run twice. Nothing existing is dropped; old stories keep working (they are read as plain text).
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Categories (the 12 agreed ones; an admin can add / rename / hide them with the table policy below)
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.story_categories (
  slug       text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 60),
  label      text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 2 AND 60),
  sort_order integer NOT NULL DEFAULT 100,
  active     boolean NOT NULL DEFAULT true
);
ALTER TABLE public.story_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Anyone signed in reads story categories" ON public.story_categories;
CREATE POLICY "Anyone signed in reads story categories" ON public.story_categories FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Admins manage story categories" ON public.story_categories;
CREATE POLICY "Admins manage story categories" ON public.story_categories FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.story_categories FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.story_categories TO authenticated;

INSERT INTO public.story_categories (slug, label, sort_order) VALUES
  ('startup-journey', 'Startup Journey', 10), ('entrepreneurship', 'Entrepreneurship', 20), ('career-guidance', 'Career Guidance', 30),
  ('technology-development', 'Technology & Development', 40), ('product-building', 'Product Building', 50),
  ('leadership-management', 'Leadership & Management', 60), ('funding-investment', 'Funding & Investment', 70),
  ('personal-experiences', 'Personal Experiences', 80), ('lessons-from-failure', 'Lessons from Failure', 90),
  ('industry-insights', 'Industry Insights', 100), ('innovation-research', 'Innovation & Research', 110), ('other', 'Other', 999)
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------
-- 2. mentor_stories: the new columns (all optional for old rows)
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.mentor_stories
  ADD COLUMN IF NOT EXISTS subtitle        text,
  ADD COLUMN IF NOT EXISTS cover_url       text,
  ADD COLUMN IF NOT EXISTS category        text REFERENCES public.story_categories(slug) ON UPDATE CASCADE,
  ADD COLUMN IF NOT EXISTS tags            text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS source_links    jsonb  NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS content_format  text   NOT NULL DEFAULT 'plain',
  ADD COLUMN IF NOT EXISTS reading_minutes integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS status          text,
  ADD COLUMN IF NOT EXISTS published_at    timestamptz,
  ADD COLUMN IF NOT EXISTS views_count     integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS shares_count    integer NOT NULL DEFAULT 0,
  -- normally added by the moderation migration (20261105100000); repeated here so this file also stands on its own
  ADD COLUMN IF NOT EXISTS moderation_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS moderation_reason text,
  ADD COLUMN IF NOT EXISTS moderated_at timestamptz;

UPDATE public.mentor_stories SET status = CASE WHEN is_published THEN 'published' ELSE 'draft' END WHERE status IS NULL;
UPDATE public.mentor_stories SET published_at = created_at WHERE status = 'published' AND published_at IS NULL;
UPDATE public.mentor_stories SET category = CASE story_type WHEN 'success' THEN 'startup-journey' WHEN 'failure' THEN 'lessons-from-failure'
  WHEN 'insight' THEN 'industry-insights' WHEN 'learning' THEN 'career-guidance' ELSE 'personal-experiences' END WHERE category IS NULL;
UPDATE public.mentor_stories SET reading_minutes = greatest(1, round(array_length(regexp_split_to_array(btrim(content), '\s+'), 1) / 220.0)::int)
  WHERE reading_minutes = 1 AND char_length(content) > 400;
ALTER TABLE public.mentor_stories ALTER COLUMN status SET NOT NULL;
ALTER TABLE public.mentor_stories DROP CONSTRAINT IF EXISTS mentor_stories_status_check;
ALTER TABLE public.mentor_stories ADD CONSTRAINT mentor_stories_status_check CHECK (status IN ('draft', 'published', 'archived'));
ALTER TABLE public.mentor_stories DROP CONSTRAINT IF EXISTS mentor_stories_format_check;
ALTER TABLE public.mentor_stories ADD CONSTRAINT mentor_stories_format_check CHECK (content_format IN ('plain', 'markdown'));

-- feed + dashboard indexes
CREATE INDEX IF NOT EXISTS mentor_stories_feed_idx   ON public.mentor_stories (published_at DESC, id DESC) WHERE status = 'published' AND moderation_status = 'none';
CREATE INDEX IF NOT EXISTS mentor_stories_mentor_idx ON public.mentor_stories (mentor_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS mentor_stories_cat_idx    ON public.mentor_stories (category, published_at DESC) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS mentor_stories_tags_idx   ON public.mentor_stories USING gin (tags);

-- ---------------------------------------------------------------------------------------------------
-- 3. One BEFORE trigger is the single gatekeeper for every write (the browser, the SQL editor, any RPC)
--    - is_published and status can never disagree (the old column keeps working)
--    - only the story's own, APPROVED mentor can publish; a moderated story cannot be re-published by its author
--    - validation of what is published, reading time, published_at
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_story_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE priv boolean := (auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated')) OR public.has_role(auth.uid(), 'admin');
        l jsonb; t text; words integer;
BEGIN
  -- the server-kept counters (likes, comments, shares, views) are updated by other triggers: nothing to check when only they change
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'likes_count' - 'comments_count' - 'shares_count' - 'views_count' - 'updated_at')
                       = (to_jsonb(OLD) - 'likes_count' - 'comments_count' - 'shares_count' - 'views_count' - 'updated_at') THEN
    RETURN NEW;
  END IF;
  -- keep the legacy flag and the new status in step, whichever one the caller changed
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NULL THEN NEW.status := CASE WHEN NEW.is_published THEN 'published' ELSE 'draft' END; END IF;
  ELSIF NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.is_published IS DISTINCT FROM OLD.is_published THEN
    NEW.status := CASE WHEN NEW.is_published THEN 'published' ELSE 'draft' END;
  END IF;
  NEW.is_published := (NEW.status = 'published');

  NEW.title := btrim(coalesce(NEW.title, ''));
  NEW.subtitle := nullif(btrim(coalesce(NEW.subtitle, '')), '');
  IF char_length(NEW.title) NOT BETWEEN 1 AND 140 THEN RAISE EXCEPTION 'The title must be 1 to 140 characters' USING ERRCODE = '23514'; END IF;
  IF NEW.subtitle IS NOT NULL AND char_length(NEW.subtitle) > 240 THEN RAISE EXCEPTION 'The subtitle must be under 240 characters' USING ERRCODE = '23514'; END IF;
  IF char_length(coalesce(NEW.content, '')) > 60000 THEN RAISE EXCEPTION 'The story is too long (60,000 characters at most)' USING ERRCODE = '23514'; END IF;
  IF NEW.cover_url IS NOT NULL AND (NEW.cover_url !~ '^https://[^\s<>"'']+$' OR char_length(NEW.cover_url) > 1000) THEN RAISE EXCEPTION 'The cover image must be a secure (https) link' USING ERRCODE = '23514'; END IF;
  IF NEW.media_url IS NOT NULL AND (NEW.media_url !~ '^https://[^\s<>"'']+$' OR char_length(NEW.media_url) > 1000) THEN RAISE EXCEPTION 'The image link must be a secure (https) link' USING ERRCODE = '23514'; END IF;

  -- tags: trimmed, lower-cased, unique, at most 8 of at most 30 characters
  NEW.tags := coalesce((SELECT array_agg(x ORDER BY o) FROM (SELECT x, min(o) AS o FROM (
                 SELECT left(lower(btrim(regexp_replace(v, '[^[:alnum:] _+#&.-]', '', 'g'))), 30) AS x, o FROM unnest(coalesce(NEW.tags, '{}')) WITH ORDINALITY u(v, o)) q
               WHERE x <> '' GROUP BY x ORDER BY min(o) LIMIT 8) z), '{}');

  -- external references: at most 10, each {title, url} with an https url
  IF jsonb_typeof(coalesce(NEW.source_links, '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(NEW.source_links, '[]'::jsonb)) > 10 THEN
    RAISE EXCEPTION 'Add at most 10 references' USING ERRCODE = '23514';
  END IF;
  FOR l IN SELECT * FROM jsonb_array_elements(coalesce(NEW.source_links, '[]'::jsonb)) LOOP
    IF jsonb_typeof(l) <> 'object' OR coalesce(l ->> 'url', '') !~ '^https://[^\s<>"'']+$' OR char_length(l ->> 'url') > 500 OR char_length(coalesce(l ->> 'title', '')) > 120 THEN
      RAISE EXCEPTION 'Each reference needs a secure (https) link and a short title' USING ERRCODE = '23514';
    END IF;
  END LOOP;

  words := coalesce(array_length(regexp_split_to_array(btrim(coalesce(NEW.content, '')), '\s+'), 1), 0);
  NEW.reading_minutes := greatest(1, least(120, round(words / 220.0)::integer));
  IF NEW.category IS NULL THEN NEW.category := 'other'; END IF;

  IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published' OR NOT priv) THEN
    -- who: the story's own mentor, approved. The database decides; the screen's role check is only a convenience.
    IF NOT priv AND NOT EXISTS (SELECT 1 FROM public.mentors m JOIN public.profiles p ON p.id = m.user_id
                                WHERE m.id = NEW.mentor_id AND m.user_id = auth.uid() AND m.is_verified AND NOT coalesce(p.is_banned, false)) THEN
      RAISE EXCEPTION 'Only an approved mentor can publish a story' USING ERRCODE = '42501';
    END IF;
    IF NEW.moderation_status <> 'none' AND NOT priv THEN RAISE EXCEPTION 'This story was taken down by the moderators and cannot be published again' USING ERRCODE = '42501'; END IF;
    IF char_length(NEW.title) < 5 THEN RAISE EXCEPTION 'Give the story a title of at least 5 characters' USING ERRCODE = '23514'; END IF;
    -- the screens ask for 50; the database floor is lower so stories published before this migration (and their tests) keep working
    IF char_length(btrim(coalesce(NEW.content, ''))) < 30 THEN RAISE EXCEPTION 'Tell a little more: a published story needs at least 30 characters' USING ERRCODE = '23514'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.story_categories c WHERE c.slug = NEW.category AND (c.active OR (TG_OP = 'UPDATE' AND OLD.category = NEW.category))) THEN
      RAISE EXCEPTION 'Choose a category' USING ERRCODE = '23514';
    END IF;
    IF NEW.published_at IS NULL THEN NEW.published_at := now(); END IF;
    -- a story that comes back from archive / draft keeps its first publication date
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.mentor_story_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_mentor_story_guard ON public.mentor_stories;
CREATE TRIGGER trg_mentor_story_guard BEFORE INSERT OR UPDATE ON public.mentor_stories FOR EACH ROW EXECUTE FUNCTION public.mentor_story_guard();

-- deleting a story takes its likes and comments with it (those two tables point at stories by type + id, so there is no foreign key to do it)
CREATE OR REPLACE FUNCTION public.mentor_story_cleanup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.comments WHERE target_type = 'story' AND target_id = OLD.id;
  DELETE FROM public.likes WHERE target_type = 'story' AND target_id = OLD.id;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.mentor_story_cleanup() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_mentor_story_cleanup ON public.mentor_stories;
CREATE TRIGGER trg_mentor_story_cleanup AFTER DELETE ON public.mentor_stories FOR EACH ROW EXECUTE FUNCTION public.mentor_story_cleanup();
REVOKE INSERT, UPDATE, DELETE ON public.mentor_stories FROM anon;

-- visibility: a published story of an approved mentor (moderation is a separate RESTRICTIVE policy that already exists)
DROP POLICY IF EXISTS "Anyone can view published stories" ON public.mentor_stories;
CREATE POLICY "Anyone can view published stories" ON public.mentor_stories FOR SELECT
  USING (status = 'published' AND EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = mentor_stories.mentor_id AND m.is_verified));

-- column grants: the new content columns are writable by the author (RLS limits it to their own rows); counters stay server-kept
GRANT INSERT (mentor_id, title, content, story_type, media_url, is_published, subtitle, cover_url, category, tags, source_links, content_format, status) ON public.mentor_stories TO authenticated;
GRANT UPDATE (title, content, story_type, media_url, is_published, subtitle, cover_url, category, tags, source_links, content_format, status) ON public.mentor_stories TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. Per-person impressions / opens (lightweight history that powers "fresh, not repeated"), and shares
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.story_views (
  story_id   uuid NOT NULL REFERENCES public.mentor_stories(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now(),
  seen_count integer NOT NULL DEFAULT 1,
  opened_at  timestamptz,
  PRIMARY KEY (story_id, user_id)
);
CREATE INDEX IF NOT EXISTS story_views_user_idx ON public.story_views (user_id, last_seen DESC);
ALTER TABLE public.story_views ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "People read their own story history" ON public.story_views;
CREATE POLICY "People read their own story history" ON public.story_views FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.story_views FROM anon, authenticated;
GRANT SELECT ON public.story_views TO authenticated;       -- writes only through the functions below

CREATE TABLE IF NOT EXISTS public.story_shares (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  story_id   uuid NOT NULL REFERENCES public.mentor_stories(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  channel    text NOT NULL CHECK (channel IN ('copy', 'native', 'message', 'other')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (story_id, user_id, channel)
);
ALTER TABLE public.story_shares ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "People read their own shares" ON public.story_shares;
CREATE POLICY "People read their own shares" ON public.story_shares FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.story_shares FROM anon, authenticated;
GRANT SELECT ON public.story_shares TO authenticated;

CREATE OR REPLACE FUNCTION public.story_shares_counter() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN UPDATE public.mentor_stories SET shares_count = shares_count + 1 WHERE id = NEW.story_id; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.story_shares_counter() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_story_shares_counter ON public.story_shares;
CREATE TRIGGER trg_story_shares_counter AFTER INSERT ON public.story_shares FOR EACH ROW EXECUTE FUNCTION public.story_shares_counter();

-- ---------------------------------------------------------------------------------------------------
-- 5. Likes and comments on stories: validated by the database (published, not moderated; one level of replies; 1-2000 characters)
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS edited_at timestamptz;

CREATE OR REPLACE FUNCTION public.story_i_visible(_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id JOIN public.profiles p ON p.id = m.user_id
                 WHERE s.id = _id AND s.status = 'published' AND s.moderation_status = 'none' AND m.is_verified AND NOT coalesce(p.is_banned, false))
$$;
REVOKE ALL ON FUNCTION public.story_i_visible(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_i_visible(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.validate_story_interaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE par record;
BEGIN
  IF NEW.target_type <> 'story' THEN RETURN NEW; END IF;
  IF NOT public.story_i_visible(NEW.target_id) THEN RAISE EXCEPTION 'This story is not available' USING ERRCODE = 'P0002'; END IF;
  IF TG_TABLE_NAME = 'comments' THEN
    IF char_length(btrim(coalesce(NEW.content, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'A comment must be 1 to 2000 characters' USING ERRCODE = '23514'; END IF;
    NEW.content := btrim(NEW.content);
    IF NEW.parent_id IS NOT NULL THEN
      SELECT c.target_type, c.target_id, c.parent_id INTO par FROM public.comments c WHERE c.id = NEW.parent_id;
      IF NOT FOUND OR par.target_type <> 'story' OR par.target_id <> NEW.target_id THEN RAISE EXCEPTION 'That comment is not on this story' USING ERRCODE = '23514'; END IF;
      IF par.parent_id IS NOT NULL THEN RAISE EXCEPTION 'Reply to the main comment instead' USING ERRCODE = '23514'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_story_interaction() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_validate_story_like ON public.likes;
CREATE TRIGGER trg_validate_story_like BEFORE INSERT ON public.likes FOR EACH ROW EXECUTE FUNCTION public.validate_story_interaction();
DROP TRIGGER IF EXISTS trg_validate_story_comment ON public.comments;
CREATE TRIGGER trg_validate_story_comment BEFORE INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.validate_story_interaction();

-- edit your own story comment (text only)
CREATE OR REPLACE FUNCTION public.story_comment_edit_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.target_type <> 'story' OR (auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated')) THEN RETURN NEW; END IF;
  IF NEW.content IS DISTINCT FROM OLD.content THEN
    IF OLD.user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'You can only edit your own comment' USING ERRCODE = '42501'; END IF;
    IF char_length(btrim(coalesce(NEW.content, ''))) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'A comment must be 1 to 2000 characters' USING ERRCODE = '23514'; END IF;
    NEW.content := btrim(NEW.content); NEW.edited_at := now();
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.target_id IS DISTINCT FROM OLD.target_id OR NEW.target_type IS DISTINCT FROM OLD.target_type
     OR NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.likes_count IS DISTINCT FROM OLD.likes_count THEN
    RAISE EXCEPTION 'Only the text of a comment can be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.story_comment_edit_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_story_comment_edit_guard ON public.comments;
CREATE TRIGGER trg_story_comment_edit_guard BEFORE UPDATE ON public.comments FOR EACH ROW EXECUTE FUNCTION public.story_comment_edit_guard();
DROP POLICY IF EXISTS "Authors edit their own story comments" ON public.comments;
CREATE POLICY "Authors edit their own story comments" ON public.comments FOR UPDATE TO authenticated
  USING (target_type = 'story' AND user_id = auth.uid()) WITH CHECK (target_type = 'story' AND user_id = auth.uid());
GRANT UPDATE (content) ON public.comments TO authenticated;

-- notifications through the EXISTING notifications table / realtime channel (once per person and story; a reply tells the comment's author)
CREATE OR REPLACE FUNCTION public.notify_story_like() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; ttl text;
BEGIN
  IF NEW.target_type <> 'story' THEN RETURN NEW; END IF;
  BEGIN
    SELECT m.user_id, s.title INTO owner, ttl FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id WHERE s.id = NEW.target_id;
    IF owner IS NULL OR owner = NEW.user_id THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = owner AND n.actor_id = NEW.user_id AND n.type = 'like' AND n.target_type = 'story' AND n.target_id = NEW.target_id) THEN RETURN NEW; END IF;
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    VALUES (owner, NEW.user_id, 'like', 'New like', 'liked your story', left(coalesce(ttl, ''), 100), 'story', NEW.target_id);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'notify_story_like: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_story_like() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_story_like ON public.likes;
CREATE TRIGGER trg_notify_story_like AFTER INSERT ON public.likes FOR EACH ROW EXECUTE FUNCTION public.notify_story_like();

CREATE OR REPLACE FUNCTION public.notify_story_comment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; parent_author uuid; snip text;
BEGIN
  IF NEW.target_type <> 'story' THEN RETURN NEW; END IF;
  BEGIN
    SELECT m.user_id INTO owner FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id WHERE s.id = NEW.target_id;
    snip := nullif(left(regexp_replace(coalesce(NEW.content, ''), '\s+', ' ', 'g'), 100), '');
    IF NEW.parent_id IS NOT NULL THEN
      SELECT user_id INTO parent_author FROM public.comments WHERE id = NEW.parent_id;
      IF parent_author IS NOT NULL AND parent_author <> NEW.user_id THEN
        INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
        VALUES (parent_author, NEW.user_id, 'comment', 'New reply', 'replied to your comment', snip, 'story', NEW.target_id);
      END IF;
    END IF;
    IF owner IS NOT NULL AND owner <> NEW.user_id AND owner IS DISTINCT FROM parent_author THEN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
      VALUES (owner, NEW.user_id, 'comment', CASE WHEN NEW.parent_id IS NULL THEN 'New comment' ELSE 'New reply' END,
              CASE WHEN NEW.parent_id IS NULL THEN 'commented on your story' ELSE 'replied in a discussion on your story' END, snip, 'story', NEW.target_id);
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'notify_story_comment: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_story_comment() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_story_comment ON public.comments;
CREATE TRIGGER trg_notify_story_comment AFTER INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.notify_story_comment();

-- ---------------------------------------------------------------------------------------------------
-- 6. Reading functions
-- ---------------------------------------------------------------------------------------------------
-- one story as the feed / article shows it (no body: the list stays light)
CREATE OR REPLACE FUNCTION public.story_i_card(s public.mentor_stories, _uid uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', s.id, 'mentor_id', s.mentor_id, 'author_user_id', m.user_id,
    'author', jsonb_build_object('name', coalesce(nullif(btrim(p.full_name), ''), 'Mentor'), 'username', p.username, 'avatar_url', p.avatar_url,
                                 'headline', coalesce(nullif(btrim(p.headline), ''), nullif(btrim(m.specialization), ''), m.expertise[1]), 'verified', m.is_verified),
    'title', s.title, 'subtitle', s.subtitle,
    'excerpt', coalesce(s.subtitle, left(regexp_replace(regexp_replace(s.content, '[#>*_`!\[\]()-]+', ' ', 'g'), '\s+', ' ', 'g'), 220)),
    'cover_url', coalesce(s.cover_url, s.media_url), 'category', s.category, 'category_label', c.label, 'tags', s.tags,
    'status', s.status, 'moderation_status', s.moderation_status, 'moderation_reason', CASE WHEN m.user_id = _uid THEN s.moderation_reason END,
    'published_at', coalesce(s.published_at, s.created_at), 'created_at', s.created_at, 'updated_at', s.updated_at, 'reading_minutes', s.reading_minutes,
    'likes_count', s.likes_count, 'comments_count', s.comments_count, 'shares_count', s.shares_count, 'views_count', s.views_count,
    'is_liked', EXISTS (SELECT 1 FROM public.likes l WHERE l.user_id = _uid AND l.target_type = 'story' AND l.target_id = s.id),
    'is_mine', m.user_id = _uid)
  FROM public.mentors m JOIN public.profiles p ON p.id = m.user_id LEFT JOIN public.story_categories c ON c.slug = s.category WHERE m.id = s.mentor_id
$$;
REVOKE ALL ON FUNCTION public.story_i_card(public.mentor_stories, uuid) FROM PUBLIC, anon, authenticated;

-- THE FEED. Keyset ("cursor") pagination over a score that is fixed for one visit (_as_of): recent stories rank high, stories you have not met
-- get a boost, ones you have already opened sink (but never disappear), your interests help, and each extra story from the same mentor is
-- pushed down so one person cannot fill the top. Opening the page again sends a new _as_of, so the order is fresh every visit.
CREATE OR REPLACE FUNCTION public.story_feed(_limit integer DEFAULT 12, _cursor jsonb DEFAULT NULL, _as_of timestamptz DEFAULT NULL,
                                              _category text DEFAULT NULL, _q text DEFAULT NULL, _mentor uuid DEFAULT NULL, _tag text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); lim integer := least(greatest(coalesce(_limit, 12), 1), 30); asof timestamptz := least(coalesce(_as_of, now()), now());
        pat text := CASE WHEN nullif(btrim(coalesce(_q, '')), '') IS NULL THEN NULL ELSE '%' || replace(replace(replace(btrim(_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' END;
        cs numeric := NULL; cp timestamptz := NULL; ci uuid := NULL; rows jsonb; n integer; nxt jsonb := NULL;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  IF _cursor IS NOT NULL AND _cursor ? 's' THEN cs := (_cursor ->> 's')::numeric; cp := (_cursor ->> 'p')::timestamptz; ci := (_cursor ->> 'i')::uuid; END IF;
  WITH pool AS (
    SELECT s.*, m.user_id AS author_uid, coalesce(s.published_at, s.created_at) AS pub
    FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id JOIN public.profiles p ON p.id = m.user_id
    WHERE s.status = 'published' AND s.moderation_status = 'none' AND m.is_verified AND NOT coalesce(p.is_banned, false)
      AND coalesce(s.published_at, s.created_at) <= asof
      AND (_category IS NULL OR _category = 'all' OR s.category = _category) AND (_mentor IS NULL OR s.mentor_id = _mentor)
      AND (_tag IS NULL OR lower(_tag) = ANY (s.tags))
      AND (pat IS NULL OR s.title ILIKE pat OR s.subtitle ILIKE pat OR s.content ILIKE pat OR p.full_name ILIKE pat OR EXISTS (SELECT 1 FROM unnest(s.tags) t WHERE t ILIKE pat))
    ORDER BY coalesce(s.published_at, s.created_at) DESC LIMIT 400
  ), mine AS (            -- the categories this person reacts to (before this visit, so the order cannot move while they scroll)
    SELECT category, count(*) AS w FROM (
      SELECT s.category FROM public.likes l JOIN public.mentor_stories s ON s.id = l.target_id WHERE l.user_id = uid AND l.target_type = 'story' AND l.created_at < asof
      UNION ALL
      SELECT s.category FROM public.story_views v JOIN public.mentor_stories s ON s.id = v.story_id WHERE v.user_id = uid AND v.opened_at < asof) x
    WHERE category IS NOT NULL GROUP BY category
  ), scored AS (
    SELECT pool.*,
      60 * power(0.5, extract(epoch FROM (asof - pool.pub)) / 86400.0 / 10.0)
      + CASE WHEN v.story_id IS NULL OR v.last_seen >= asof THEN 40               -- never met (or only met during this visit)
             WHEN v.opened_at IS NOT NULL AND v.opened_at < asof THEN -6 * least(v.seen_count, 3)   -- read already: sinks a little, stays reachable
             ELSE 10 - 3 * least(v.seen_count, 3) END                           -- shown before but not opened
      + least(coalesce(mine.w, 0), 3) * 5
      + CASE WHEN pool.author_uid = uid THEN -8 ELSE 0 END AS pre
    FROM pool LEFT JOIN public.story_views v ON v.story_id = pool.id AND v.user_id = uid LEFT JOIN mine ON mine.category = pool.category
  ), ranked AS (
    SELECT scored.*, round((pre - 12 * (row_number() OVER (PARTITION BY mentor_id ORDER BY pre DESC, pub DESC, id DESC) - 1))::numeric, 4) AS score FROM scored
  ), page AS (
    SELECT * FROM ranked WHERE cs IS NULL OR (score, pub, id) < (cs, cp, ci) ORDER BY score DESC, pub DESC, id DESC LIMIT lim + 1
  )
  SELECT count(*), coalesce(jsonb_agg(public.story_i_card(ms, uid) || jsonb_build_object('_s', pg.score, '_p', pg.pub, '_i', pg.id) ORDER BY pg.score DESC, pg.pub DESC, pg.id DESC)
                   FILTER (WHERE pg.rn <= lim), '[]'::jsonb)
    INTO n, rows
  FROM (SELECT page.id, page.score, page.pub, row_number() OVER (ORDER BY page.score DESC, page.pub DESC, page.id DESC) AS rn FROM page) pg
  JOIN public.mentor_stories ms ON ms.id = pg.id;
  IF n > lim THEN
    nxt := jsonb_build_object('s', rows -> (lim - 1) -> '_s', 'p', rows -> (lim - 1) -> '_p', 'i', rows -> (lim - 1) -> '_i');
  END IF;
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(e - '_s' - '_p' - '_i'), '[]'::jsonb) FROM jsonb_array_elements(rows) e), 'next_cursor', nxt, 'as_of', asof);
END $$;
REVOKE ALL ON FUNCTION public.story_feed(integer, jsonb, timestamptz, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_feed(integer, jsonb, timestamptz, text, text, uuid, text) TO authenticated;

-- one story with its body: the public one, or your own in any state (drafts are never shown to anyone else; admins can read for moderation)
CREATE OR REPLACE FUNCTION public.story_get(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); s public.mentor_stories; own boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  SELECT * INTO s FROM public.mentor_stories WHERE id = _id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  own := EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = s.mentor_id AND m.user_id = uid);
  IF NOT (public.story_i_visible(_id) OR (own AND s.moderation_status <> 'removed') OR public.has_role(uid, 'admin')) THEN RETURN NULL; END IF;
  RETURN public.story_i_card(s, uid) || jsonb_build_object('content', s.content, 'content_format', s.content_format, 'source_links', s.source_links,
                                                           'story_type', s.story_type);
END $$;
REVOKE ALL ON FUNCTION public.story_get(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_get(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.story_related(_id uuid, _limit integer DEFAULT 4) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); cur public.mentor_stories;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  SELECT * INTO cur FROM public.mentor_stories WHERE id = _id;
  IF NOT FOUND THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.story_i_card(ms, uid) ORDER BY r.rk DESC, r.pub DESC) FROM (
    SELECT s.id, coalesce(s.published_at, s.created_at) AS pub,
           (CASE WHEN s.category = cur.category THEN 2 ELSE 0 END) + (SELECT count(*) FROM unnest(s.tags) t WHERE t = ANY (cur.tags))
           + (CASE WHEN s.mentor_id = cur.mentor_id THEN 1 ELSE 0 END) AS rk
    FROM public.mentor_stories s WHERE s.id <> _id AND public.story_i_visible(s.id)
    ORDER BY rk DESC, coalesce(s.published_at, s.created_at) DESC LIMIT least(greatest(coalesce(_limit, 4), 1), 12)) r
    JOIN public.mentor_stories ms ON ms.id = r.id), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.story_related(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_related(uuid, integer) TO authenticated;

-- the mentor's own workspace: every story of theirs (any state) with its numbers, and the overview
CREATE OR REPLACE FUNCTION public.story_my_list(_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.story_i_card(s, uid) ORDER BY s.updated_at DESC)
                   FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id
                   WHERE m.user_id = uid AND (_status IS NULL OR _status = 'all' OR s.status = _status) AND s.moderation_status <> 'removed'), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.story_my_list(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_my_list(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.story_my_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); r jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  SELECT jsonb_build_object(
    'published', count(*) FILTER (WHERE s.status = 'published'), 'drafts', count(*) FILTER (WHERE s.status = 'draft'), 'archived', count(*) FILTER (WHERE s.status = 'archived'),
    'views', coalesce(sum(s.views_count) FILTER (WHERE s.status = 'published'), 0), 'likes', coalesce(sum(s.likes_count) FILTER (WHERE s.status = 'published'), 0),
    'comments', coalesce(sum(s.comments_count) FILTER (WHERE s.status = 'published'), 0), 'shares', coalesce(sum(s.shares_count) FILTER (WHERE s.status = 'published'), 0))
    INTO r FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id WHERE m.user_id = uid AND s.moderation_status <> 'removed';
  RETURN coalesce(r, '{}'::jsonb) || jsonb_build_object('recent', coalesce((SELECT jsonb_agg(public.story_i_card(ms, uid) ORDER BY s.pub DESC) FROM (
      SELECT x.id, coalesce(x.published_at, x.created_at) AS pub FROM public.mentor_stories x JOIN public.mentors m ON m.id = x.mentor_id
      WHERE m.user_id = uid AND x.status = 'published' AND x.moderation_status = 'none' ORDER BY coalesce(x.published_at, x.created_at) DESC LIMIT 3) s
      JOIN public.mentor_stories ms ON ms.id = s.id), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.story_my_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_my_overview() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 7. Recording what a person has met / opened / shared (the caller only ever writes their own rows)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.story_record_impressions(_ids uuid[]) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  INSERT INTO public.story_views (story_id, user_id)
  SELECT DISTINCT i, uid FROM unnest((SELECT coalesce(_ids[1:40], '{}')) ) i WHERE public.story_i_visible(i)
  ON CONFLICT (story_id, user_id) DO UPDATE SET last_seen = now(), seen_count = public.story_views.seen_count + 1;
END $$;
REVOKE ALL ON FUNCTION public.story_record_impressions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_record_impressions(uuid[]) TO authenticated;

-- opening an article counts one reader once (the author's own opens are not counted)
CREATE OR REPLACE FUNCTION public.story_record_open(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); first_open boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  IF NOT public.story_i_visible(_id) THEN RETURN; END IF;
  INSERT INTO public.story_views (story_id, user_id) VALUES (_id, uid)
  ON CONFLICT (story_id, user_id) DO UPDATE SET last_seen = now();
  UPDATE public.story_views SET opened_at = now() WHERE story_id = _id AND user_id = uid AND opened_at IS NULL RETURNING true INTO first_open;   -- atomic: counted once
  IF coalesce(first_open, false) AND NOT EXISTS (SELECT 1 FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id WHERE s.id = _id AND m.user_id = uid) THEN
    UPDATE public.mentor_stories SET views_count = views_count + 1 WHERE id = _id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.story_record_open(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_record_open(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.story_record_share(_id uuid, _channel text DEFAULT 'copy') RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  IF NOT public.story_i_visible(_id) THEN RAISE EXCEPTION 'This story is not available' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.story_shares (story_id, user_id, channel) VALUES (_id, uid, CASE WHEN _channel IN ('copy', 'native', 'message') THEN _channel ELSE 'other' END)
  ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.story_record_share(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_record_share(uuid, text) TO authenticated;

-- send a story to one of your connections in Messages (the existing share_to_connection only knows posts and SeedShorts)
CREATE OR REPLACE FUNCTION public.story_share_to_connection(_story uuid, _recipient uuid, _message text, _link text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); conv uuid; ttl text; body text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Sign in to share' USING ERRCODE = '42501'; END IF;
  IF _recipient IS NULL OR _recipient = me THEN RAISE EXCEPTION 'Choose someone to send this to' USING ERRCODE = '22023'; END IF;
  IF NOT public.are_connected(me, _recipient) THEN RAISE EXCEPTION 'You can only send this to your connections' USING ERRCODE = '42501'; END IF;
  IF NOT public.story_i_visible(_story) THEN RAISE EXCEPTION 'You can''t share something you can''t see' USING ERRCODE = '42501'; END IF;
  IF coalesce(_link, '') !~ '^https://[^\s<>"'']+$' OR char_length(_link) > 500 OR position(_story::text IN _link) = 0 THEN RAISE EXCEPTION 'That link is not valid' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = _recipient AND is_banned) THEN RAISE EXCEPTION 'That person is not available' USING ERRCODE = '42501'; END IF;
  SELECT title INTO ttl FROM public.mentor_stories WHERE id = _story;
  conv := public.dm_ensure_conversation(me, _recipient, true);
  body := CASE WHEN nullif(btrim(coalesce(_message, '')), '') IS NULL THEN '' ELSE left(btrim(_message), 800) || E'\n\n' END || '📖 ' || left(ttl, 140) || E'\n' || _link;
  INSERT INTO public.messages (conversation_id, sender_id, content) VALUES (conv, me, body);
  UPDATE public.conversations SET updated_at = now() WHERE id = conv;
  INSERT INTO public.story_shares (story_id, user_id, channel) VALUES (_story, me, 'message') ON CONFLICT DO NOTHING;
  RETURN conv;
END $$;
REVOKE ALL ON FUNCTION public.story_share_to_connection(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_share_to_connection(uuid, uuid, text, text) TO authenticated;

-- comments: one page of main comments (oldest first, keyset), each with its reply count and whether it is yours
CREATE OR REPLACE FUNCTION public.story_comments(_story uuid, _parent uuid DEFAULT NULL, _limit integer DEFAULT 10, _after timestamptz DEFAULT NULL, _after_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); lim integer := least(greatest(coalesce(_limit, 10), 1), 50); rows jsonb; n integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '28000'; END IF;
  IF NOT (public.story_i_visible(_story) OR public.has_role(uid, 'admin')
          OR EXISTS (SELECT 1 FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id WHERE s.id = _story AND m.user_id = uid)) THEN
    RETURN jsonb_build_object('items', '[]'::jsonb, 'has_more', false);
  END IF;
  WITH c AS (
    SELECT c.*, row_number() OVER (ORDER BY c.created_at, c.id) AS rn FROM public.comments c
    WHERE c.target_type = 'story' AND c.target_id = _story AND c.parent_id IS NOT DISTINCT FROM _parent
      AND (_after IS NULL OR (c.created_at, c.id) > (_after, _after_id)) ORDER BY c.created_at, c.id LIMIT lim + 1)
  SELECT count(*), coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'user_id', c.user_id, 'parent_id', c.parent_id, 'content', c.content, 'created_at', c.created_at,
      'edited_at', c.edited_at, 'is_mine', c.user_id = uid,
      'reply_count', (SELECT count(*) FROM public.comments r WHERE r.parent_id = c.id),
      'author', jsonb_build_object('name', coalesce(nullif(btrim(p.full_name), ''), 'Member'), 'username', p.username, 'avatar_url', p.avatar_url),
      'is_story_author', EXISTS (SELECT 1 FROM public.mentor_stories s JOIN public.mentors m ON m.id = s.mentor_id WHERE s.id = _story AND m.user_id = c.user_id)
    ) ORDER BY c.created_at, c.id) FILTER (WHERE c.rn <= lim), '[]'::jsonb)
  INTO n, rows FROM c JOIN public.profiles p ON p.id = c.user_id;
  RETURN jsonb_build_object('items', rows, 'has_more', n > lim);
END $$;
REVOKE ALL ON FUNCTION public.story_comments(uuid, uuid, integer, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.story_comments(uuid, uuid, integer, timestamptz, uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 8. Cover / inline images: only into your own folder, images only (the same upload guard that protects every other bucket)
-- ---------------------------------------------------------------------------------------------------
DO $$ BEGIN IF to_regclass('public.upload_policies') IS NOT NULL THEN
UPDATE public.upload_policies SET extensions = ARRAY['png', 'jpg', 'jpeg', 'webp', 'gif'], max_bytes = 5242880,
       allowed_mime = ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif'], updated_at = now()
 WHERE bucket_id = 'mentor-stories' AND extensions IS NULL;
END IF; END $$;
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Mentors can upload story media" ON storage.objects;
    DROP POLICY IF EXISTS "Approved mentors upload story media to their folder" ON storage.objects;
    CREATE POLICY "Approved mentors upload story media to their folder" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'mentor-stories' AND auth.uid()::text = (storage.foldername(name))[1]
                  AND EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = auth.uid() AND m.is_verified));
  END IF;
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'story media policy not changed here: %', SQLERRM;
END $$;

-- =====================================================================================================
-- Rollback notes (nothing here deletes stories):
--   DROP TRIGGER trg_mentor_story_guard ON public.mentor_stories;  DROP TRIGGER trg_validate_story_like ON public.likes;  DROP TRIGGER trg_validate_story_comment ON public.comments;
--   DROP TRIGGER trg_notify_story_like ON public.likes;  DROP TRIGGER trg_notify_story_comment ON public.comments;  DROP TRIGGER trg_story_comment_edit_guard ON public.comments;
--   The new columns / tables can stay; the old screens only read the old columns.
-- =====================================================================================================
