-- =====================================================================================================
-- CONTRIVER Learning platform
--
--   1.  helpers                 : who may create content, who is an admin
--   2.  categories              : admin-managed (seeded once, editable, never hard-coded in the app)
--   3.  learning_content        : ONE table for every type (video, short video, PDF, image, article, quiz, test,
--                                 assignment, project, link, course, learning path); counters / moderation fields
--                                 can only be changed by the server
--   4.  courses & paths         : learning_links (ordered children)
--   5.  quizzes & tests         : questions are readable by their author only; ANSWERS live in a separate table;
--                                 grading happens in the database, so a score can't be faked from the browser
--   6.  progress / history / saves / views
--   7.  likes & comments        : the EXISTING social tables are extended with the 'learning' target type
--   8.  projects                : submissions + mentor review
--   9.  certificates
--   10. moderation              : mentors publish directly; admins unpublish / remove with a reason (soft delete)
--   11. read APIs               : list, search, home, recommendations, detail  (public content works signed-out)
--   12. storage                 : private media bucket + public thumbnails bucket
--   13. retire the old mock "tracks" (their tables stay; nobody can write points into them any more)
--
-- Safe to run more than once. Nothing is dropped or deleted.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_is_admin(_u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _u IS NOT NULL AND coalesce(public.has_role(_u, 'admin'), false)
$$;

-- A mentor (granted by an admin through Mentor Approvals) or an admin. The flag is protected from self-editing.
CREATE OR REPLACE FUNCTION public.learning_is_creator(_u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _u IS NOT NULL AND (
    public.learning_is_admin(_u)
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _u AND coalesce(p.is_mentor, false) AND NOT coalesce(p.is_banned, false))
  )
$$;

-- ---------------------------------------------------------------------------------------------------
-- 2. Categories
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 60),
  description text,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.learning_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning categories readable" ON public.learning_categories;
DROP POLICY IF EXISTS "learning categories admin write" ON public.learning_categories;
CREATE POLICY "learning categories readable" ON public.learning_categories FOR SELECT TO anon, authenticated
  USING (is_active OR public.learning_is_admin(auth.uid()));
CREATE POLICY "learning categories admin write" ON public.learning_categories FOR ALL TO authenticated
  USING (public.learning_is_admin(auth.uid())) WITH CHECK (public.learning_is_admin(auth.uid()));
GRANT SELECT ON public.learning_categories TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.learning_categories TO authenticated;

-- the starting set; admins can rename, reorder, disable or add to it. (Configuration, not sample content.)
INSERT INTO public.learning_categories (slug, name, sort_order) VALUES
  ('technology', 'Technology', 10), ('ai-data-science', 'AI & Data Science', 20), ('programming', 'Programming', 30),
  ('product-development', 'Product Development', 40), ('entrepreneurship', 'Entrepreneurship', 50),
  ('startup-building', 'Startup Building', 60), ('business', 'Business', 70), ('design', 'Design', 80),
  ('marketing', 'Marketing', 90), ('finance', 'Finance', 100), ('leadership', 'Leadership', 110),
  ('career', 'Career', 120), ('innovation', 'Innovation', 130), ('communication', 'Communication', 140),
  ('research', 'Research', 150)
ON CONFLICT (slug) DO NOTHING;

-- ---------------------------------------------------------------------------------------------------
-- 3. Content
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('video','short_video','pdf','image','article','quiz','test','assignment','project','link','course','path')),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 5000),
  category_id uuid REFERENCES public.learning_categories(id) ON DELETE SET NULL,
  topics text[] NOT NULL DEFAULT '{}',
  skills text[] NOT NULL DEFAULT '{}',
  difficulty text CHECK (difficulty IN ('beginner','intermediate','advanced')),
  duration_minutes integer CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 0 AND 100000),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','unpublished','archived','deleted')),
  visibility text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','unlisted')),
  allow_comments boolean NOT NULL DEFAULT true,
  allow_download boolean NOT NULL DEFAULT false,
  -- the content itself (what applies depends on type)
  thumbnail_path text,            -- learning-thumbnails bucket
  media_path text,                -- learning-media bucket: video / pdf / image file
  captions_path text,             -- learning-media bucket: .vtt
  transcript text,
  page_count integer,
  external_url text CHECK (external_url IS NULL OR external_url ~* '^https?://\S+$'),
  body text,                      -- article (markdown) / project description
  data jsonb NOT NULL DEFAULT '{}'::jsonb,   -- project / assignment: problem, objective, prerequisites, steps, expected_output, evaluation
  -- quiz / test settings
  time_limit_minutes integer CHECK (time_limit_minutes IS NULL OR time_limit_minutes BETWEEN 1 AND 600),
  passing_percent integer NOT NULL DEFAULT 60 CHECK (passing_percent BETWEEN 0 AND 100),
  max_attempts integer CHECK (max_attempts IS NULL OR max_attempts BETWEEN 1 AND 100),
  -- server-managed
  views_count integer NOT NULL DEFAULT 0,
  likes_count integer NOT NULL DEFAULT 0,
  comments_count integer NOT NULL DEFAULT 0,
  saves_count integer NOT NULL DEFAULT 0,
  completions_count integer NOT NULL DEFAULT 0,
  is_featured boolean NOT NULL DEFAULT false,
  is_pinned boolean NOT NULL DEFAULT false,
  moderation_status text NOT NULL DEFAULT 'none' CHECK (moderation_status IN ('none','unpublished','removed')),
  moderation_reason text,
  moderated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  moderated_at timestamptz,
  published_at timestamptz,
  deleted_at timestamptz,
  search_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_content_pub_idx ON public.learning_content (published_at DESC) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS learning_content_creator_idx ON public.learning_content (creator_id, status);
CREATE INDEX IF NOT EXISTS learning_content_type_idx ON public.learning_content (type) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS learning_content_cat_idx ON public.learning_content (category_id) WHERE status = 'published';

-- a content row is "visible to students" when it is published
CREATE OR REPLACE FUNCTION public.learning_can_view(_id uuid, _uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.learning_content c
    WHERE c.id = _id
      AND ((c.status = 'published') OR c.creator_id = _uid OR public.learning_is_admin(_uid))
  )
$$;

-- what must be true before something can be published
CREATE OR REPLACE FUNCTION public.learning_assert_publishable(c public.learning_content) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF char_length(btrim(coalesce(c.title, ''))) < 3 THEN RAISE EXCEPTION 'Add a title before publishing'; END IF;
  IF c.type IN ('video','short_video','pdf','image') AND coalesce(c.media_path, '') = '' THEN
    RAISE EXCEPTION 'Upload the file before publishing';
  ELSIF c.type = 'article' AND char_length(btrim(coalesce(c.body, ''))) < 50 THEN
    RAISE EXCEPTION 'Write the article (at least a few sentences) before publishing';
  ELSIF c.type = 'link' AND coalesce(c.external_url, '') = '' THEN
    RAISE EXCEPTION 'Add the link before publishing';
  ELSIF c.type IN ('quiz','test') THEN
    SELECT count(*) INTO n FROM public.learning_questions q JOIN public.learning_question_keys k ON k.question_id = q.id WHERE q.content_id = c.id;
    IF n < 1 THEN RAISE EXCEPTION 'Add at least one question with its correct answer before publishing'; END IF;
  ELSIF c.type IN ('course','path') THEN
    SELECT count(*) INTO n FROM public.learning_links WHERE parent_id = c.id;
    IF n < 1 THEN RAISE EXCEPTION 'Add at least one item before publishing'; END IF;
  ELSIF c.type IN ('project','assignment') AND char_length(btrim(coalesce(c.body, ''))) < 10 AND coalesce(c.data->>'objective', '') = '' THEN
    RAISE EXCEPTION 'Describe the task (objective or instructions) before publishing';
  END IF;
END $$;

-- Guard: who may change what. SECURITY INVOKER on purpose, so current_user is the role the request runs as; the
-- server's own functions (which run as the owner) are exempt, which is how counters and moderation are written.
CREATE OR REPLACE FUNCTION public.learning_content_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE admin boolean;
BEGIN
  NEW.updated_at := now();
  NEW.topics := coalesce(NEW.topics, '{}');
  NEW.skills := coalesce(NEW.skills, '{}');
  NEW.search_text := lower(coalesce(NEW.title, '') || ' ' || coalesce(NEW.description, '') || ' ' ||
                           array_to_string(NEW.topics, ' ') || ' ' || array_to_string(NEW.skills, ' '));
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;

  admin := public.learning_is_admin(auth.uid());
  IF TG_OP = 'INSERT' THEN
    IF NOT public.learning_is_creator(auth.uid()) THEN RAISE EXCEPTION 'Only mentors can create learning content'; END IF;
    NEW.creator_id := auth.uid();
    NEW.status := 'draft'; NEW.views_count := 0; NEW.likes_count := 0; NEW.comments_count := 0; NEW.saves_count := 0;
    NEW.completions_count := 0; NEW.is_featured := false; NEW.is_pinned := false; NEW.moderation_status := 'none';
    NEW.moderation_reason := NULL; NEW.moderated_by := NULL; NEW.moderated_at := NULL; NEW.published_at := NULL; NEW.deleted_at := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE: these never change from the browser
  NEW.creator_id := OLD.creator_id; NEW.type := OLD.type;
  NEW.views_count := OLD.views_count; NEW.likes_count := OLD.likes_count; NEW.comments_count := OLD.comments_count;
  NEW.saves_count := OLD.saves_count; NEW.completions_count := OLD.completions_count;
  NEW.is_featured := OLD.is_featured; NEW.is_pinned := OLD.is_pinned;
  NEW.moderated_by := OLD.moderated_by; NEW.moderated_at := OLD.moderated_at; NEW.deleted_at := OLD.deleted_at;
  NEW.published_at := OLD.published_at;
  NEW.moderation_status := OLD.moderation_status; NEW.moderation_reason := OLD.moderation_reason;

  IF admin AND auth.uid() IS DISTINCT FROM OLD.creator_id THEN
    NEW.status := OLD.status;               -- admins change status through learning_moderate (it needs a reason)
    RETURN NEW;
  END IF;

  IF OLD.status = 'deleted' OR OLD.moderation_status = 'removed' THEN
    RAISE EXCEPTION 'This content was removed by a moderator and can no longer be edited';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status NOT IN ('draft','published','unpublished','archived') THEN RAISE EXCEPTION 'That status can''t be set here'; END IF;
    IF NEW.status = 'published' THEN
      PERFORM public.learning_assert_publishable(NEW);
      NEW.published_at := coalesce(OLD.published_at, now());
      NEW.moderation_status := 'none';       -- the mentor fixed the problem and republished
      NEW.moderation_reason := NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_learning_content_guard ON public.learning_content;
CREATE TRIGGER trg_learning_content_guard BEFORE INSERT OR UPDATE ON public.learning_content
  FOR EACH ROW EXECUTE FUNCTION public.learning_content_guard();

ALTER TABLE public.learning_content ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning content readable" ON public.learning_content;
DROP POLICY IF EXISTS "learning content insert" ON public.learning_content;
DROP POLICY IF EXISTS "learning content update" ON public.learning_content;
DROP POLICY IF EXISTS "learning content delete drafts" ON public.learning_content;
CREATE POLICY "learning content readable" ON public.learning_content FOR SELECT TO anon, authenticated
  USING (status = 'published' OR creator_id = auth.uid() OR public.learning_is_admin(auth.uid()));
CREATE POLICY "learning content insert" ON public.learning_content FOR INSERT TO authenticated
  WITH CHECK (creator_id = auth.uid() AND public.learning_is_creator(auth.uid()));
CREATE POLICY "learning content update" ON public.learning_content FOR UPDATE TO authenticated
  USING (creator_id = auth.uid() OR public.learning_is_admin(auth.uid()))
  WITH CHECK (creator_id = auth.uid() OR public.learning_is_admin(auth.uid()));
CREATE POLICY "learning content delete drafts" ON public.learning_content FOR DELETE TO authenticated
  USING (creator_id = auth.uid() AND status = 'draft');
GRANT SELECT ON public.learning_content TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.learning_content TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. Courses and paths: ordered children
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_links (
  parent_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  child_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  section text,
  is_required boolean NOT NULL DEFAULT true,
  PRIMARY KEY (parent_id, child_id)
);
CREATE INDEX IF NOT EXISTS learning_links_child_idx ON public.learning_links (child_id);

CREATE OR REPLACE FUNCTION public.learning_links_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pt text; ct text; pc uuid; cstatus text; cc uuid;
BEGIN
  SELECT type, creator_id INTO pt, pc FROM public.learning_content WHERE id = NEW.parent_id;
  SELECT type, status, creator_id INTO ct, cstatus, cc FROM public.learning_content WHERE id = NEW.child_id;
  IF pt IS NULL OR ct IS NULL THEN RAISE EXCEPTION 'That content doesn''t exist'; END IF;
  IF pt NOT IN ('course','path') THEN RAISE EXCEPTION 'Only a course or a learning path can contain items'; END IF;
  IF NEW.parent_id = NEW.child_id THEN RAISE EXCEPTION 'A course can''t contain itself'; END IF;
  IF pt = 'course' AND ct IN ('course','path') THEN RAISE EXCEPTION 'A course contains lessons, quizzes, tests and projects, not other courses (use a learning path)'; END IF;
  IF pt = 'path' AND ct = 'path' THEN RAISE EXCEPTION 'A learning path can''t contain another path'; END IF;
  -- you may include your own content, or anyone's published content
  IF cc IS DISTINCT FROM pc AND cstatus <> 'published' THEN RAISE EXCEPTION 'You can only add published content from other mentors'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_learning_links_guard ON public.learning_links;
CREATE TRIGGER trg_learning_links_guard BEFORE INSERT OR UPDATE ON public.learning_links
  FOR EACH ROW EXECUTE FUNCTION public.learning_links_guard();

ALTER TABLE public.learning_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning links readable" ON public.learning_links;
DROP POLICY IF EXISTS "learning links author write" ON public.learning_links;
CREATE POLICY "learning links readable" ON public.learning_links FOR SELECT TO anon, authenticated
  USING (public.learning_can_view(parent_id, auth.uid()));
CREATE POLICY "learning links author write" ON public.learning_links FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.learning_content p WHERE p.id = parent_id AND p.creator_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.learning_content p WHERE p.id = parent_id AND p.creator_id = auth.uid()));
GRANT SELECT ON public.learning_links TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.learning_links TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 5. Quizzes and tests
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  section text,
  position integer NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('single','multiple','true_false','short')),
  prompt text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 1 AND 2000),
  options jsonb NOT NULL DEFAULT '[]'::jsonb,       -- [{"id":"a","text":"..."}]  (no answers here)
  points integer NOT NULL DEFAULT 1 CHECK (points BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_questions_content_idx ON public.learning_questions (content_id, position);

-- the answers: never readable by students
CREATE TABLE IF NOT EXISTS public.learning_question_keys (
  question_id uuid PRIMARY KEY REFERENCES public.learning_questions(id) ON DELETE CASCADE,
  correct jsonb NOT NULL DEFAULT 'null'::jsonb,     -- single/true_false: "a" · multiple: ["a","c"] · short: unused
  accepted text[] NOT NULL DEFAULT '{}',            -- short answers that count as correct (case-insensitive)
  explanation text
);

ALTER TABLE public.learning_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_question_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning questions author" ON public.learning_questions;
DROP POLICY IF EXISTS "learning keys author" ON public.learning_question_keys;
CREATE POLICY "learning questions author" ON public.learning_questions FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.learning_content c WHERE c.id = content_id AND (c.creator_id = auth.uid() OR public.learning_is_admin(auth.uid()))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.learning_content c WHERE c.id = content_id AND c.creator_id = auth.uid() AND c.type IN ('quiz','test')));
CREATE POLICY "learning keys author" ON public.learning_question_keys FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.learning_questions q JOIN public.learning_content c ON c.id = q.content_id
                  WHERE q.id = question_id AND (c.creator_id = auth.uid() OR public.learning_is_admin(auth.uid()))))
  WITH CHECK (EXISTS (SELECT 1 FROM public.learning_questions q JOIN public.learning_content c ON c.id = q.content_id
                  WHERE q.id = question_id AND c.creator_id = auth.uid()));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.learning_questions, public.learning_question_keys TO authenticated;
REVOKE ALL ON public.learning_questions, public.learning_question_keys FROM anon;

CREATE TABLE IF NOT EXISTS public.learning_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  submitted_at timestamptz,
  question_ids uuid[] NOT NULL DEFAULT '{}',
  answers jsonb,
  score numeric, max_score numeric, percent numeric,
  passed boolean, timed_out boolean NOT NULL DEFAULT false,
  review jsonb
);
CREATE INDEX IF NOT EXISTS learning_attempts_user_idx ON public.learning_attempts (user_id, content_id, started_at DESC);
ALTER TABLE public.learning_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning attempts own" ON public.learning_attempts;
CREATE POLICY "learning attempts own" ON public.learning_attempts FOR SELECT TO authenticated USING (user_id = auth.uid());
GRANT SELECT ON public.learning_attempts TO authenticated;        -- no insert/update/delete: only the grading functions write
REVOKE ALL ON public.learning_attempts FROM anon;

-- ---------------------------------------------------------------------------------------------------
-- 6. Progress, history, saves, views
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_progress (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'started' CHECK (status IN ('started','in_progress','completed')),
  percent integer NOT NULL DEFAULT 0 CHECK (percent BETWEEN 0 AND 100),
  position_seconds integer NOT NULL DEFAULT 0 CHECK (position_seconds >= 0),
  first_opened_at timestamptz NOT NULL DEFAULT now(),
  last_opened_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (user_id, content_id)
);
CREATE INDEX IF NOT EXISTS learning_progress_recent_idx ON public.learning_progress (user_id, last_opened_at DESC);
ALTER TABLE public.learning_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning progress own" ON public.learning_progress;
CREATE POLICY "learning progress own" ON public.learning_progress FOR SELECT TO authenticated USING (user_id = auth.uid());
GRANT SELECT ON public.learning_progress TO authenticated;
REVOKE ALL ON public.learning_progress FROM anon;

CREATE TABLE IF NOT EXISTS public.learning_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('opened','watched','read','attempted','started','submitted','completed')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_history_user_idx ON public.learning_history (user_id, created_at DESC);
ALTER TABLE public.learning_history ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning history own read" ON public.learning_history;
DROP POLICY IF EXISTS "learning history own delete" ON public.learning_history;
CREATE POLICY "learning history own read" ON public.learning_history FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "learning history own delete" ON public.learning_history FOR DELETE TO authenticated USING (user_id = auth.uid());
GRANT SELECT, DELETE ON public.learning_history TO authenticated;     -- you can read and clear YOUR history; entries are written by the server
REVOKE ALL ON public.learning_history FROM anon;

CREATE TABLE IF NOT EXISTS public.learning_saves (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, content_id)
);
ALTER TABLE public.learning_saves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning saves own read" ON public.learning_saves;
DROP POLICY IF EXISTS "learning saves own insert" ON public.learning_saves;
DROP POLICY IF EXISTS "learning saves own delete" ON public.learning_saves;
CREATE POLICY "learning saves own read" ON public.learning_saves FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "learning saves own insert" ON public.learning_saves FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.learning_can_view(content_id, auth.uid()));
CREATE POLICY "learning saves own delete" ON public.learning_saves FOR DELETE TO authenticated USING (user_id = auth.uid());
GRANT SELECT, INSERT, DELETE ON public.learning_saves TO authenticated;
REVOKE ALL ON public.learning_saves FROM anon;

CREATE TABLE IF NOT EXISTS public.learning_views (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT current_date,
  PRIMARY KEY (user_id, content_id, day)
);
ALTER TABLE public.learning_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.learning_views FROM anon, authenticated;

-- counters kept by the database
CREATE OR REPLACE FUNCTION public.learning_count_saves() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN UPDATE public.learning_content SET saves_count = saves_count + 1 WHERE id = NEW.content_id;
  ELSE UPDATE public.learning_content SET saves_count = greatest(saves_count - 1, 0) WHERE id = OLD.content_id; END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_learning_count_saves ON public.learning_saves;
CREATE TRIGGER trg_learning_count_saves AFTER INSERT OR DELETE ON public.learning_saves FOR EACH ROW EXECUTE FUNCTION public.learning_count_saves();

-- ---------------------------------------------------------------------------------------------------
-- 7. Likes and comments: the existing social tables, extended
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text;
BEGIN
  -- add 'learning' to whatever list the constraint holds now (so nothing that works today stops working)
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = 'public.likes'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%target_type%'
  LOOP
    IF c.d NOT ILIKE '%''learning''%' THEN
      def := replace(c.d, 'ARRAY[', 'ARRAY[''learning''::text, ');
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''learning''))'); END IF;
      EXECUTE format('ALTER TABLE public.likes DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.likes ADD CONSTRAINT %I %s', c.conname, def);
    END IF;
  END LOOP;
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = 'public.comments'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%target_type%'
  LOOP
    IF c.d NOT ILIKE '%''learning''%' THEN
      def := replace(c.d, 'ARRAY[', 'ARRAY[''learning''::text, ');
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''learning''))'); END IF;
      EXECUTE format('ALTER TABLE public.comments DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.comments ADD CONSTRAINT %I %s', c.conname, def);
    END IF;
  END LOOP;
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.content_reports'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%content_type%'
    LOOP
      IF c.d NOT ILIKE '%''learning''%' THEN
        def := replace(c.d, 'ARRAY[', 'ARRAY[''learning''::text, ''learning_comment''::text, ');
        IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''learning'', ''learning_comment''))'); END IF;
        EXECUTE format('ALTER TABLE public.content_reports DROP CONSTRAINT %I', c.conname);
        EXECUTE format('ALTER TABLE public.content_reports ADD CONSTRAINT %I %s', c.conname, def);
      END IF;
    END LOOP;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.learning_count_likes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.target_type = 'learning' THEN
    UPDATE public.learning_content SET likes_count = likes_count + 1 WHERE id = NEW.target_id;
  ELSIF TG_OP = 'DELETE' AND OLD.target_type = 'learning' THEN
    UPDATE public.learning_content SET likes_count = greatest(likes_count - 1, 0) WHERE id = OLD.target_id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_learning_count_likes ON public.likes;
CREATE TRIGGER trg_learning_count_likes AFTER INSERT OR DELETE ON public.likes FOR EACH ROW EXECUTE FUNCTION public.learning_count_likes();

-- comments on learning content: only on published content whose mentor allows comments; counted; the mentor is told
CREATE OR REPLACE FUNCTION public.learning_comment_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.learning_content;
BEGIN
  IF NEW.target_type <> 'learning' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = NEW.target_id;
  IF c.id IS NULL OR c.status <> 'published' THEN RAISE EXCEPTION 'This content isn''t available for comments'; END IF;
  IF NOT c.allow_comments THEN RAISE EXCEPTION 'Comments are turned off for this content'; END IF;
  IF char_length(btrim(coalesce(NEW.content, ''))) = 0 OR char_length(NEW.content) > 2000 THEN RAISE EXCEPTION 'A comment must be between 1 and 2000 characters'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_learning_comment_guard ON public.comments;
CREATE TRIGGER trg_learning_comment_guard BEFORE INSERT ON public.comments FOR EACH ROW EXECUTE FUNCTION public.learning_comment_guard();

CREATE OR REPLACE FUNCTION public.learning_count_comments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; ttl text;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.target_type = 'learning' THEN
    UPDATE public.learning_content SET comments_count = comments_count + 1 WHERE id = NEW.target_id
      RETURNING creator_id, title INTO owner, ttl;
    BEGIN
      IF owner IS NOT NULL AND owner <> NEW.user_id THEN
        INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
        VALUES (owner, NEW.user_id, 'comment', 'New comment', 'commented on "' || left(ttl, 60) || '"',
                nullif(left(regexp_replace(coalesce(NEW.content, ''), '\s+', ' ', 'g'), 100), ''), 'learning', NEW.target_id);
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'learning comment notification: %', SQLERRM;
    END;
  ELSIF TG_OP = 'DELETE' AND OLD.target_type = 'learning' THEN
    UPDATE public.learning_content SET comments_count = greatest(comments_count - 1, 0) WHERE id = OLD.target_id;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_learning_count_comments ON public.comments;
CREATE TRIGGER trg_learning_count_comments AFTER INSERT OR DELETE ON public.comments FOR EACH ROW EXECUTE FUNCTION public.learning_count_comments();

-- moderation: an admin can remove a learning comment; people can already edit / delete their own
DROP POLICY IF EXISTS "Admins can delete learning comments" ON public.comments;
CREATE POLICY "Admins can delete learning comments" ON public.comments FOR DELETE TO authenticated
  USING (target_type = 'learning' AND public.learning_is_admin(auth.uid()));

-- notifications: allow the 'learning' type and the 'learning' target
DO $$
DECLARE c record; def text;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
                 AND pg_get_constraintdef(oid) NOT ILIKE '%''learning''%'
  LOOP
    def := replace(c.d, 'ARRAY[', 'ARRAY[''learning''::text, ');
    IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''learning''))'); END IF;
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 8. Projects & assignments: submissions and mentor review
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 10000),
  links text[] NOT NULL DEFAULT '{}',
  file_path text,
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','needs_changes','accepted')),
  feedback text,
  reviewer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, content_id)
);
ALTER TABLE public.learning_submissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning submissions read" ON public.learning_submissions;
CREATE POLICY "learning submissions read" ON public.learning_submissions FOR SELECT TO authenticated
  USING (user_id = auth.uid()
         OR EXISTS (SELECT 1 FROM public.learning_content c WHERE c.id = content_id AND c.creator_id = auth.uid())
         OR public.learning_is_admin(auth.uid()));
GRANT SELECT ON public.learning_submissions TO authenticated;
REVOKE ALL ON public.learning_submissions FROM anon;

-- ---------------------------------------------------------------------------------------------------
-- 9. Certificates
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('course','test','path')),
  title text NOT NULL,
  code text NOT NULL UNIQUE DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  score_percent numeric,
  issued_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, content_id)
);
ALTER TABLE public.learning_certificates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning certificates own" ON public.learning_certificates;
CREATE POLICY "learning certificates own" ON public.learning_certificates FOR SELECT TO authenticated USING (user_id = auth.uid());
GRANT SELECT ON public.learning_certificates TO authenticated;
REVOKE ALL ON public.learning_certificates FROM anon;

-- ---------------------------------------------------------------------------------------------------
-- 10. Moderation log
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.learning_moderation_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL REFERENCES public.learning_content(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_moderation_content_idx ON public.learning_moderation_log (content_id, created_at DESC);
ALTER TABLE public.learning_moderation_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "learning moderation log read" ON public.learning_moderation_log;
CREATE POLICY "learning moderation log read" ON public.learning_moderation_log FOR SELECT TO authenticated
  USING (public.learning_is_admin(auth.uid())
         OR EXISTS (SELECT 1 FROM public.learning_content c WHERE c.id = content_id AND c.creator_id = auth.uid()));
GRANT SELECT ON public.learning_moderation_log TO authenticated;
REVOKE ALL ON public.learning_moderation_log FROM anon;

-- ---------------------------------------------------------------------------------------------------
-- 11. Server functions
-- ---------------------------------------------------------------------------------------------------

-- the small card every list shows (internal)
CREATE OR REPLACE FUNCTION public.learning_card(c public.learning_content, _uid uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'type', c.type, 'title', c.title, 'description', left(c.description, 220),
    'thumbnail_path', c.thumbnail_path, 'duration_minutes', c.duration_minutes, 'difficulty', c.difficulty,
    'skills', to_jsonb(c.skills), 'topics', to_jsonb(c.topics), 'status', c.status, 'page_count', c.page_count,
    'category', (SELECT jsonb_build_object('id', k.id, 'name', k.name) FROM public.learning_categories k WHERE k.id = c.category_id),
    'creator', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url, 'headline', p.headline)
                  FROM public.profiles p WHERE p.id = c.creator_id),
    'views', c.views_count, 'likes', c.likes_count, 'comments', c.comments_count, 'saves', c.saves_count,
    'completions', c.completions_count, 'published_at', c.published_at, 'is_featured', c.is_featured,
    'lesson_count', CASE WHEN c.type IN ('course','path') THEN (SELECT count(*) FROM public.learning_links l WHERE l.parent_id = c.id) END,
    'question_count', CASE WHEN c.type IN ('quiz','test') THEN (SELECT count(*) FROM public.learning_questions q WHERE q.content_id = c.id) END,
    'my', CASE WHEN _uid IS NULL THEN NULL ELSE jsonb_build_object(
        'status', (SELECT p.status FROM public.learning_progress p WHERE p.user_id = _uid AND p.content_id = c.id),
        'percent', coalesce((SELECT p.percent FROM public.learning_progress p WHERE p.user_id = _uid AND p.content_id = c.id), 0),
        'position', coalesce((SELECT p.position_seconds FROM public.learning_progress p WHERE p.user_id = _uid AND p.content_id = c.id), 0),
        'saved', EXISTS (SELECT 1 FROM public.learning_saves s WHERE s.user_id = _uid AND s.content_id = c.id),
        'liked', EXISTS (SELECT 1 FROM public.likes l WHERE l.user_id = _uid AND l.target_type = 'learning' AND l.target_id = c.id)
      ) END
  )
$$;

-- one place that writes history: the same action on the same item within 30 minutes is one entry, not a pile
CREATE OR REPLACE FUNCTION public.learning_log(_uid uuid, _content uuid, _action text, _detail jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE hid uuid;
BEGIN
  SELECT id INTO hid FROM public.learning_history
   WHERE user_id = _uid AND content_id = _content AND action = _action AND created_at > now() - interval '30 minutes'
   ORDER BY created_at DESC LIMIT 1;
  IF hid IS NOT NULL THEN
    UPDATE public.learning_history SET created_at = now(), detail = _detail WHERE id = hid;
  ELSE
    INSERT INTO public.learning_history (user_id, content_id, action, detail) VALUES (_uid, _content, _action, coalesce(_detail, '{}'::jsonb));
  END IF;
END $$;

-- certificates (internal)
CREATE OR REPLACE FUNCTION public.learning_issue_certificate(_uid uuid, _content uuid, _percent numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.learning_content; cert public.learning_certificates;
BEGIN
  SELECT * INTO c FROM public.learning_content WHERE id = _content;
  IF c.id IS NULL OR c.type NOT IN ('course','test','path') THEN RETURN NULL; END IF;
  INSERT INTO public.learning_certificates (user_id, content_id, kind, title, score_percent)
  VALUES (_uid, _content, c.type, c.title, _percent)
  ON CONFLICT (user_id, content_id) DO NOTHING;
  SELECT * INTO cert FROM public.learning_certificates WHERE user_id = _uid AND content_id = _content;
  RETURN jsonb_build_object('id', cert.id, 'code', cert.code, 'title', cert.title, 'issued_at', cert.issued_at);
END $$;

-- mark something completed ONCE (counts, history, certificate for courses/paths, then the courses that contain it)
CREATE OR REPLACE FUNCTION public.learning_mark_completed(_uid uuid, _content uuid, _percent numeric DEFAULT NULL, _depth integer DEFAULT 0) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.learning_content; was text; fresh boolean;
BEGIN
  SELECT * INTO c FROM public.learning_content WHERE id = _content;
  IF c.id IS NULL THEN RETURN false; END IF;
  SELECT status INTO was FROM public.learning_progress WHERE user_id = _uid AND content_id = _content;
  fresh := was IS DISTINCT FROM 'completed';
  INSERT INTO public.learning_progress (user_id, content_id, status, percent, completed_at, last_opened_at)
  VALUES (_uid, _content, 'completed', 100, now(), now())
  ON CONFLICT (user_id, content_id) DO UPDATE
    SET status = 'completed', percent = 100, completed_at = coalesce(public.learning_progress.completed_at, now()), last_opened_at = now();
  IF fresh THEN
    IF c.creator_id <> _uid THEN UPDATE public.learning_content SET completions_count = completions_count + 1 WHERE id = _content; END IF;
    PERFORM public.learning_log(_uid, _content, 'completed', jsonb_build_object('percent', _percent));
    IF c.type IN ('course','path') THEN PERFORM public.learning_issue_certificate(_uid, _content, NULL); END IF;
  END IF;
  IF _depth < 3 THEN PERFORM public.learning_refresh_parents(_uid, _content, _depth + 1); END IF;
  RETURN fresh;
END $$;

-- a course / path's progress is always derived from its required published items (never typed in by the browser)
CREATE OR REPLACE FUNCTION public.learning_recompute_container(_uid uuid, _container uuid, _depth integer DEFAULT 0) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE total integer; done integer; pct integer; st text;
BEGIN
  SELECT count(*), count(*) FILTER (WHERE p.status = 'completed')
    INTO total, done
    FROM public.learning_links l
    JOIN public.learning_content ch ON ch.id = l.child_id AND ch.status = 'published'
    LEFT JOIN public.learning_progress p ON p.user_id = _uid AND p.content_id = l.child_id
   WHERE l.parent_id = _container AND l.is_required;
  IF total = 0 THEN RETURN; END IF;
  pct := round(100.0 * done / total);
  IF pct >= 100 THEN
    PERFORM public.learning_mark_completed(_uid, _container, 100, _depth);
  ELSE
    st := CASE WHEN pct > 0 THEN 'in_progress' ELSE 'started' END;
    INSERT INTO public.learning_progress (user_id, content_id, status, percent, last_opened_at)
    VALUES (_uid, _container, st, pct, now())
    ON CONFLICT (user_id, content_id) DO UPDATE
      SET percent = pct, status = st, completed_at = NULL, last_opened_at = now();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.learning_refresh_parents(_uid uuid, _child uuid, _depth integer DEFAULT 0) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pr uuid;
BEGIN
  IF _depth > 3 THEN RETURN; END IF;
  FOR pr IN SELECT l.parent_id FROM public.learning_links l JOIN public.learning_content p ON p.id = l.parent_id AND p.status = 'published'
             WHERE l.child_id = _child
  LOOP
    PERFORM public.learning_recompute_container(_uid, pr, _depth);
  END LOOP;
END $$;

-- opening a page: counts one view per person per day (not your own), logs history, starts progress
CREATE OR REPLACE FUNCTION public.learning_open(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; ins integer; pr public.learning_progress;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _id;
  IF c.id IS NULL OR NOT (c.status = 'published' OR c.creator_id = uid OR public.learning_is_admin(uid)) THEN RAISE EXCEPTION 'This content isn''t available'; END IF;
  IF c.status = 'published' AND c.creator_id <> uid THEN
    INSERT INTO public.learning_views (user_id, content_id) VALUES (uid, _id) ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS ins = ROW_COUNT;
    IF ins > 0 THEN UPDATE public.learning_content SET views_count = views_count + 1 WHERE id = _id; END IF;
    INSERT INTO public.learning_progress (user_id, content_id, status, percent) VALUES (uid, _id, 'started', 0)
    ON CONFLICT (user_id, content_id) DO UPDATE SET last_opened_at = now();
    PERFORM public.learning_log(uid, _id, 'opened');
  END IF;
  IF c.type IN ('course','path') AND c.status = 'published' THEN PERFORM public.learning_recompute_container(uid, _id); END IF;
  SELECT * INTO pr FROM public.learning_progress WHERE user_id = uid AND content_id = _id;
  RETURN CASE WHEN pr.user_id IS NULL THEN NULL ELSE jsonb_build_object('status', pr.status, 'percent', pr.percent, 'position', pr.position_seconds) END;
END $$;

-- videos / PDFs / articles / images / links: save where you are, or mark finished. Courses, quizzes and projects are
-- never set from here: they complete through their own rules.
CREATE OR REPLACE FUNCTION public.learning_record_progress(_id uuid, _percent integer DEFAULT NULL, _position integer DEFAULT NULL, _complete boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; old public.learning_progress; pct integer; pos integer; fin boolean := false; act text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _id;
  IF c.id IS NULL OR NOT (c.status = 'published' OR c.creator_id = uid) THEN RAISE EXCEPTION 'This content isn''t available'; END IF;
  IF c.type IN ('course','path') THEN RAISE EXCEPTION 'Course progress is calculated from its lessons'; END IF;
  IF c.type IN ('quiz','test') THEN RAISE EXCEPTION 'Quizzes and tests are completed by taking them'; END IF;
  IF c.type IN ('project','assignment') THEN RAISE EXCEPTION 'Projects are completed by submitting your work'; END IF;
  SELECT * INTO old FROM public.learning_progress WHERE user_id = uid AND content_id = _id;
  pct := least(greatest(coalesce(_percent, old.percent, 0), 0), 100);
  pos := greatest(coalesce(_position, old.position_seconds, 0), 0);
  -- videos can only be marked finished when (almost) all of it has been watched
  IF _complete THEN
    fin := CASE WHEN c.type IN ('video','short_video') THEN greatest(pct, coalesce(old.percent, 0)) >= 90 ELSE true END;
  END IF;
  IF old.status = 'completed' THEN
    UPDATE public.learning_progress SET position_seconds = pos, last_opened_at = now() WHERE user_id = uid AND content_id = _id;
    RETURN jsonb_build_object('status', 'completed', 'percent', 100, 'position', pos);
  END IF;
  INSERT INTO public.learning_progress (user_id, content_id, status, percent, position_seconds)
  VALUES (uid, _id, CASE WHEN pct > 0 THEN 'in_progress' ELSE 'started' END, least(pct, 99), pos)
  ON CONFLICT (user_id, content_id) DO UPDATE
    SET percent = least(greatest(public.learning_progress.percent, EXCLUDED.percent), 99),
        status = CASE WHEN greatest(public.learning_progress.percent, EXCLUDED.percent) > 0 THEN 'in_progress' ELSE public.learning_progress.status END,
        position_seconds = EXCLUDED.position_seconds, last_opened_at = now();
  act := CASE WHEN c.type IN ('video','short_video') THEN 'watched' WHEN c.type IN ('pdf','article') THEN 'read' ELSE 'opened' END;
  IF act <> 'opened' THEN PERFORM public.learning_log(uid, _id, act, jsonb_build_object('seconds', pos, 'percent', pct)); END IF;
  IF fin THEN PERFORM public.learning_mark_completed(uid, _id, pct); END IF;
  SELECT * INTO old FROM public.learning_progress WHERE user_id = uid AND content_id = _id;
  RETURN jsonb_build_object('status', old.status, 'percent', old.percent, 'position', old.position_seconds);
END $$;

-- ------------------------------- quizzes and tests (graded here, not in the browser) -------------------------------
CREATE OR REPLACE FUNCTION public.learning_is_correct(_kind text, _correct jsonb, _accepted text[], _ans jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE a text[]; b text[];
BEGIN
  IF _ans IS NULL OR _ans = 'null'::jsonb THEN RETURN false; END IF;
  IF _kind IN ('single', 'true_false') THEN
    RETURN jsonb_typeof(_ans) = 'string' AND _ans = _correct;
  ELSIF _kind = 'multiple' THEN
    IF jsonb_typeof(_ans) <> 'array' OR jsonb_typeof(_correct) <> 'array' THEN RETURN false; END IF;
    SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}'::text[]) INTO a FROM jsonb_array_elements_text(_ans) x;
    SELECT coalesce(array_agg(DISTINCT x ORDER BY x), '{}'::text[]) INTO b FROM jsonb_array_elements_text(_correct) x;
    RETURN cardinality(b) > 0 AND a = b;
  ELSIF _kind = 'short' THEN
    RETURN jsonb_typeof(_ans) = 'string'
       AND EXISTS (SELECT 1 FROM unnest(_accepted) t WHERE lower(btrim(t)) = lower(btrim(_ans #>> '{}')) AND btrim(t) <> '');
  END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.learning_attempt_paper(a public.learning_attempts) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'section', q.section, 'kind', q.kind, 'prompt', q.prompt,
                                               'options', q.options, 'points', q.points) ORDER BY t.ord), '[]'::jsonb)
    FROM unnest(a.question_ids) WITH ORDINALITY t(qid, ord)
    JOIN public.learning_questions q ON q.id = t.qid
$$;

CREATE OR REPLACE FUNCTION public.learning_start_attempt(_content uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; a public.learning_attempts; used integer; qids uuid[];
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _content;
  IF c.id IS NULL OR c.type NOT IN ('quiz','test') OR NOT (c.status = 'published' OR c.creator_id = uid) THEN RAISE EXCEPTION 'This quiz isn''t available'; END IF;
  -- an attempt left open past its time (plus a short grace) is closed and counted, as a timed-out attempt
  UPDATE public.learning_attempts
     SET submitted_at = now(), timed_out = true, passed = false, score = 0, percent = 0, answers = '{}'::jsonb, review = '[]'::jsonb,
         max_score = (SELECT coalesce(sum(points), 0) FROM public.learning_questions q WHERE q.id = ANY (question_ids))
   WHERE user_id = uid AND content_id = _content AND submitted_at IS NULL AND expires_at IS NOT NULL AND expires_at < now() - interval '2 minutes';
  SELECT * INTO a FROM public.learning_attempts WHERE user_id = uid AND content_id = _content AND submitted_at IS NULL ORDER BY started_at DESC LIMIT 1;
  SELECT count(*) INTO used FROM public.learning_attempts WHERE user_id = uid AND content_id = _content AND submitted_at IS NOT NULL;
  IF a.id IS NULL THEN
    IF c.max_attempts IS NOT NULL AND used >= c.max_attempts THEN RAISE EXCEPTION 'You have used all % attempts', c.max_attempts; END IF;
    SELECT coalesce(array_agg(id ORDER BY position, created_at), '{}') INTO qids FROM public.learning_questions WHERE content_id = _content;
    IF cardinality(qids) = 0 THEN RAISE EXCEPTION 'This has no questions yet'; END IF;
    INSERT INTO public.learning_attempts (user_id, content_id, expires_at, question_ids)
    VALUES (uid, _content, CASE WHEN c.time_limit_minutes IS NOT NULL THEN now() + c.time_limit_minutes * interval '1 minute' END, qids)
    RETURNING * INTO a;
    INSERT INTO public.learning_progress (user_id, content_id, status, percent) VALUES (uid, _content, 'started', 0)
    ON CONFLICT (user_id, content_id) DO UPDATE SET last_opened_at = now();
    PERFORM public.learning_log(uid, _content, 'started', jsonb_build_object('attempt', used + 1));
  END IF;
  RETURN jsonb_build_object('attempt_id', a.id, 'started_at', a.started_at, 'expires_at', a.expires_at,
                            'time_limit_minutes', c.time_limit_minutes, 'passing_percent', c.passing_percent,
                            'attempts_used', used, 'max_attempts', c.max_attempts,
                            'questions', public.learning_attempt_paper(a));
END $$;

CREATE OR REPLACE FUNCTION public.learning_attempt_result(_attempt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); a public.learning_attempts; c public.learning_content; cert jsonb; used integer;
BEGIN
  SELECT * INTO a FROM public.learning_attempts WHERE id = _attempt;
  IF a.id IS NULL OR a.user_id <> uid OR a.submitted_at IS NULL THEN RAISE EXCEPTION 'Result not available'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = a.content_id;
  SELECT jsonb_build_object('id', id, 'code', code, 'title', title) INTO cert FROM public.learning_certificates WHERE user_id = uid AND content_id = a.content_id;
  SELECT count(*) INTO used FROM public.learning_attempts WHERE user_id = uid AND content_id = a.content_id AND submitted_at IS NOT NULL;
  RETURN jsonb_build_object('attempt_id', a.id, 'content_id', a.content_id, 'title', c.title, 'type', c.type, 'score', a.score, 'max_score', a.max_score,
    'percent', a.percent, 'passed', a.passed, 'timed_out', a.timed_out, 'passing_percent', c.passing_percent,
    'submitted_at', a.submitted_at, 'review', coalesce(a.review, '[]'::jsonb), 'certificate', cert,
    'attempts_used', used, 'max_attempts', c.max_attempts);
END $$;

CREATE OR REPLACE FUNCTION public.learning_submit_attempt(_attempt uuid, _answers jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); a public.learning_attempts; c public.learning_content; qid uuid; q public.learning_questions; k public.learning_question_keys;
        ans jsonb; v_ok boolean; v_score numeric := 0; maxs numeric := 0; v_review jsonb := '[]'::jsonb; late boolean; pct numeric; v_passed boolean;
        prev public.learning_progress;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO a FROM public.learning_attempts WHERE id = _attempt FOR UPDATE;
  IF a.id IS NULL OR a.user_id <> uid THEN RAISE EXCEPTION 'Attempt not found'; END IF;
  IF a.submitted_at IS NOT NULL THEN RAISE EXCEPTION 'This attempt was already submitted'; END IF;
  IF _answers IS NULL OR jsonb_typeof(_answers) <> 'object' THEN _answers := '{}'::jsonb; END IF;
  IF length(_answers::text) > 200000 THEN RAISE EXCEPTION 'Answers are too long'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = a.content_id;
  late := a.expires_at IS NOT NULL AND now() > a.expires_at + interval '2 minutes';

  FOREACH qid IN ARRAY a.question_ids LOOP
    SELECT * INTO q FROM public.learning_questions WHERE id = qid;
    CONTINUE WHEN q.id IS NULL;                                  -- removed by the mentor meanwhile
    SELECT * INTO k FROM public.learning_question_keys WHERE question_id = qid;
    ans := _answers -> qid::text;
    v_ok := public.learning_is_correct(q.kind, k.correct, k.accepted, ans);
    maxs := maxs + q.points;
    IF v_ok THEN v_score := v_score + q.points; END IF;
    v_review := v_review || jsonb_build_array(jsonb_build_object(
      'question_id', q.id, 'section', q.section, 'kind', q.kind, 'prompt', q.prompt, 'options', q.options, 'points', q.points,
      'your_answer', ans, 'correct', v_ok,
      'correct_answer', CASE WHEN q.kind = 'short' THEN to_jsonb(k.accepted[1:1]) ELSE k.correct END,
      'explanation', k.explanation));
  END LOOP;

  pct := CASE WHEN maxs > 0 THEN round(100 * v_score / maxs, 1) ELSE 0 END;
  v_passed := (NOT late) AND maxs > 0 AND pct >= c.passing_percent;
  UPDATE public.learning_attempts
     SET submitted_at = now(), answers = _answers, score = v_score, max_score = maxs, percent = pct,
         passed = v_passed, timed_out = late, review = v_review
   WHERE id = a.id;
  PERFORM public.learning_log(uid, a.content_id, 'attempted', jsonb_build_object('percent', pct, 'passed', v_passed));
  IF v_passed THEN
    PERFORM public.learning_mark_completed(uid, a.content_id, pct);
    IF c.type = 'test' THEN PERFORM public.learning_issue_certificate(uid, a.content_id, pct); END IF;
  ELSE
    SELECT * INTO prev FROM public.learning_progress WHERE user_id = uid AND content_id = a.content_id;
    IF prev.status IS DISTINCT FROM 'completed' THEN
      INSERT INTO public.learning_progress (user_id, content_id, status, percent)
      VALUES (uid, a.content_id, 'in_progress', least(floor(pct)::int, 99))
      ON CONFLICT (user_id, content_id) DO UPDATE
        SET status = 'in_progress', percent = least(greatest(public.learning_progress.percent, floor(pct)::int), 99), last_opened_at = now();
    END IF;
  END IF;
  RETURN public.learning_attempt_result(a.id);
END $$;

-- ------------------------------- projects & assignments -------------------------------
CREATE OR REPLACE FUNCTION public.learning_submit_project(_content uuid, _body text, _links text[] DEFAULT '{}', _file_path text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; s public.learning_submissions; l text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _content;
  IF c.id IS NULL OR c.type NOT IN ('project','assignment') OR c.status <> 'published' THEN RAISE EXCEPTION 'This project isn''t available'; END IF;
  _body := btrim(coalesce(_body, '')); _links := coalesce(_links, '{}');
  IF _body = '' AND cardinality(_links) = 0 AND coalesce(_file_path, '') = '' THEN RAISE EXCEPTION 'Add a description, a link or a file to submit'; END IF;
  IF cardinality(_links) > 10 THEN RAISE EXCEPTION 'Add at most 10 links'; END IF;
  FOREACH l IN ARRAY _links LOOP
    IF l !~* '^https?://\S+$' THEN RAISE EXCEPTION 'Links must start with http:// or https://'; END IF;
  END LOOP;
  IF coalesce(_file_path, '') <> '' AND _file_path NOT LIKE 'submissions/' || uid::text || '/%' THEN RAISE EXCEPTION 'Invalid file'; END IF;
  INSERT INTO public.learning_submissions (user_id, content_id, body, links, file_path)
  VALUES (uid, _content, _body, _links, nullif(_file_path, ''))
  ON CONFLICT (user_id, content_id) DO UPDATE
    SET body = EXCLUDED.body, links = EXCLUDED.links, file_path = EXCLUDED.file_path, status = 'submitted', updated_at = now()
  RETURNING * INTO s;
  PERFORM public.learning_log(uid, _content, 'submitted');
  PERFORM public.learning_mark_completed(uid, _content, 100);
  BEGIN
    IF c.creator_id <> uid THEN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
      VALUES (c.creator_id, uid, 'learning', 'New project submission', 'submitted work for "' || left(c.title, 60) || '"', 'learning', c.id);
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'learning submission notification: %', SQLERRM;
  END;
  RETURN jsonb_build_object('id', s.id, 'status', s.status);
END $$;

CREATE OR REPLACE FUNCTION public.learning_review_submission(_id uuid, _status text, _feedback text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); s public.learning_submissions; c public.learning_content;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF _status NOT IN ('accepted','needs_changes') THEN RAISE EXCEPTION 'Choose accepted or needs changes'; END IF;
  SELECT * INTO s FROM public.learning_submissions WHERE id = _id;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Submission not found'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = s.content_id;
  IF c.creator_id <> uid AND NOT public.learning_is_admin(uid) THEN RAISE EXCEPTION 'Only the mentor who published this can review it'; END IF;
  IF char_length(coalesce(_feedback, '')) > 2000 THEN RAISE EXCEPTION 'Feedback is too long'; END IF;
  UPDATE public.learning_submissions SET status = _status, feedback = nullif(btrim(coalesce(_feedback, '')), ''), reviewer_id = uid,
         reviewed_at = now(), updated_at = now() WHERE id = _id;
  BEGIN
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    VALUES (s.user_id, uid, 'learning', CASE WHEN _status = 'accepted' THEN 'Project accepted' ELSE 'Changes requested' END,
            'on "' || left(c.title, 60) || '"', nullif(left(coalesce(_feedback, ''), 100), ''), 'learning', c.id);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'learning review notification: %', SQLERRM;
  END;
END $$;

CREATE OR REPLACE FUNCTION public.learning_list_submissions(_content uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT (EXISTS (SELECT 1 FROM public.learning_content c WHERE c.id = _content AND c.creator_id = uid) OR public.learning_is_admin(uid)) THEN
    RAISE EXCEPTION 'Only the mentor who published this can see submissions';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'body', s.body, 'links', to_jsonb(s.links), 'file_path', s.file_path,
            'status', s.status, 'feedback', s.feedback, 'created_at', s.created_at, 'updated_at', s.updated_at,
            'student', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url))
            ORDER BY s.updated_at DESC)
     FROM public.learning_submissions s JOIN public.profiles p ON p.id = s.user_id WHERE s.content_id = _content), '[]'::jsonb);
END $$;

-- anyone can check a certificate code
CREATE OR REPLACE FUNCTION public.learning_verify_certificate(_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT jsonb_build_object('valid', true, 'holder', p.full_name, 'title', ce.title, 'kind', ce.kind, 'issued_at', ce.issued_at, 'score_percent', ce.score_percent)
                     FROM public.learning_certificates ce JOIN public.profiles p ON p.id = ce.user_id WHERE ce.code = upper(btrim(_code))),
                  jsonb_build_object('valid', false))
$$;

-- ------------------------------- moderation -------------------------------
CREATE OR REPLACE FUNCTION public.learning_moderate(_content uuid, _action text, _reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; why text := nullif(btrim(coalesce(_reason, '')), ''); msg text;
BEGIN
  IF NOT public.learning_is_admin(uid) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _content;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Content not found'; END IF;
  IF _action IN ('unpublish', 'remove') AND (why IS NULL OR char_length(why) < 5) THEN
    RAISE EXCEPTION 'Please give the mentor a reason (at least a few words)';
  END IF;
  IF why IS NOT NULL AND char_length(why) > 1000 THEN RAISE EXCEPTION 'The reason is too long'; END IF;

  IF _action = 'unpublish' THEN
    UPDATE public.learning_content SET status = 'unpublished', moderation_status = 'unpublished', moderation_reason = why, moderated_by = uid, moderated_at = now() WHERE id = _content;
    msg := 'was unpublished by a moderator';
  ELSIF _action = 'remove' THEN
    UPDATE public.learning_content SET status = 'deleted', moderation_status = 'removed', moderation_reason = why, moderated_by = uid, moderated_at = now(), deleted_at = now() WHERE id = _content;
    msg := 'was removed by a moderator';
  ELSIF _action = 'archive' THEN
    UPDATE public.learning_content SET status = 'archived', moderated_by = uid, moderated_at = now() WHERE id = _content;
  ELSIF _action = 'restore' THEN
    UPDATE public.learning_content SET status = 'unpublished', moderation_status = 'none', moderation_reason = NULL, deleted_at = NULL, moderated_by = uid, moderated_at = now() WHERE id = _content;
    msg := 'was restored by a moderator; you can edit and republish it';
  ELSIF _action = 'feature' THEN UPDATE public.learning_content SET is_featured = true WHERE id = _content;
  ELSIF _action = 'unfeature' THEN UPDATE public.learning_content SET is_featured = false WHERE id = _content;
  ELSIF _action = 'pin' THEN UPDATE public.learning_content SET is_pinned = true WHERE id = _content;
  ELSIF _action = 'unpin' THEN UPDATE public.learning_content SET is_pinned = false WHERE id = _content;
  ELSE RAISE EXCEPTION 'Unknown action';
  END IF;

  INSERT INTO public.learning_moderation_log (content_id, actor_id, action, reason) VALUES (_content, uid, _action, why);
  IF msg IS NOT NULL AND c.creator_id <> uid THEN
    BEGIN
      INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
      VALUES (c.creator_id, uid, 'learning', 'Your learning content ' || CASE WHEN _action = 'restore' THEN 'was restored' ELSE 'needs attention' END,
              '"' || left(c.title, 60) || '" ' || msg, nullif(left(coalesce(why, ''), 150), ''), 'learning', c.id);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'learning moderation notification: %', SQLERRM;
    END;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 12. Read APIs (browse, search, detail, recommendations, home, library)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_list(
  _q text DEFAULT NULL, _types text[] DEFAULT NULL, _category uuid DEFAULT NULL, _difficulty text DEFAULT NULL,
  _max_minutes integer DEFAULT NULL, _min_minutes integer DEFAULT NULL, _creator uuid DEFAULT NULL, _skill text DEFAULT NULL,
  _sort text DEFAULT 'recent', _limit integer DEFAULT 24, _offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); q text := lower(btrim(coalesce(_q, ''))); total integer; items jsonb; lim integer := least(greatest(coalesce(_limit, 24), 1), 60);
BEGIN
  q := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  WITH f AS (
    SELECT c.* FROM public.learning_content c
    WHERE c.status = 'published' AND c.visibility = 'public'
      AND (q = '' OR c.search_text LIKE '%' || q || '%')
      AND (_types IS NULL OR cardinality(_types) = 0 OR c.type = ANY(_types))
      AND (_category IS NULL OR c.category_id = _category)
      AND (_difficulty IS NULL OR c.difficulty = _difficulty)
      AND (_max_minutes IS NULL OR c.duration_minutes <= _max_minutes)
      AND (_min_minutes IS NULL OR c.duration_minutes >= _min_minutes)
      AND (_creator IS NULL OR c.creator_id = _creator)
      AND (_skill IS NULL OR lower(_skill) = ANY (SELECT lower(x) FROM unnest(c.skills || c.topics) x))
  )
  SELECT (SELECT count(*) FROM f),
         coalesce((SELECT jsonb_agg(public.learning_card(r, uid)) FROM (
            SELECT * FROM f ORDER BY
              CASE WHEN _sort = 'popular' THEN (likes_count * 3 + saves_count * 3 + completions_count * 4 + views_count) END DESC NULLS LAST,
              CASE WHEN _sort = 'trending' THEN (likes_count + saves_count * 2 + completions_count * 3 + views_count * 0.2) /
                     power(1 + extract(epoch FROM (now() - coalesce(published_at, created_at))) / 604800.0, 1.2) END DESC NULLS LAST,
              CASE WHEN _sort = 'title' THEN title END ASC,
              is_pinned DESC, coalesce(published_at, created_at) DESC
            LIMIT lim OFFSET greatest(coalesce(_offset, 0), 0)) r), '[]'::jsonb)
  INTO total, items;
  RETURN jsonb_build_object('items', items, 'total', total);
END $$;

CREATE OR REPLACE FUNCTION public.learning_search(_q text, _limit integer DEFAULT 12) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE q text := lower(btrim(coalesce(_q, ''))); lk text;
BEGIN
  IF char_length(q) < 2 THEN RETURN jsonb_build_object('items', '[]'::jsonb, 'mentors', '[]'::jsonb, 'skills', '[]'::jsonb); END IF;
  lk := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  RETURN jsonb_build_object(
    'items', public.learning_list(_q, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'popular', _limit, 0) -> 'items',
    'mentors', coalesce((SELECT jsonb_agg(m) FROM (
        SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url, 'headline', p.headline,
               'content_count', (SELECT count(*) FROM public.learning_content c WHERE c.creator_id = p.id AND c.status = 'published' AND c.visibility = 'public')) m
        FROM public.profiles p
        WHERE p.is_mentor AND NOT coalesce(p.is_banned, false)
          AND (lower(coalesce(p.full_name, '')) LIKE lk OR lower(coalesce(p.username, '')) LIKE lk OR lower(coalesce(p.headline, '')) LIKE lk)
        LIMIT 6) s), '[]'::jsonb),
    'skills', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.s, 'count', t.n)) FROM (
        SELECT x AS s, count(*) AS n FROM public.learning_content c, unnest(c.skills || c.topics) x
        WHERE c.status = 'published' AND c.visibility = 'public' AND lower(x) LIKE lk GROUP BY x ORDER BY n DESC LIMIT 8) t), '[]'::jsonb)
  );
END $$;

CREATE OR REPLACE FUNCTION public.learning_get(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; owner boolean; adm boolean; res jsonb;
BEGIN
  SELECT * INTO c FROM public.learning_content WHERE id = _id;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  adm := public.learning_is_admin(uid);
  owner := c.creator_id = uid;
  IF NOT (c.status = 'published' OR owner OR adm) THEN RETURN NULL; END IF;
  res := public.learning_card(c, uid) || jsonb_build_object(
    'description', c.description, 'visibility', c.visibility, 'allow_comments', c.allow_comments, 'allow_download', c.allow_download,
    'media_path', c.media_path, 'captions_path', c.captions_path, 'transcript', c.transcript, 'external_url', c.external_url,
    'body', c.body, 'data', c.data, 'time_limit_minutes', c.time_limit_minutes, 'passing_percent', c.passing_percent,
    'max_attempts', c.max_attempts, 'category_id', c.category_id, 'is_pinned', c.is_pinned, 'created_at', c.created_at, 'updated_at', c.updated_at,
    'is_owner', owner, 'is_admin', adm,
    'moderation_status', CASE WHEN owner OR adm THEN c.moderation_status END,
    'moderation_reason', CASE WHEN owner OR adm THEN c.moderation_reason END,
    'children', CASE WHEN c.type IN ('course','path') THEN coalesce((
        SELECT jsonb_agg(public.learning_card(k, uid) || jsonb_build_object('position', l.position, 'section', l.section, 'is_required', l.is_required) ORDER BY l.position)
        FROM public.learning_links l JOIN public.learning_content k ON k.id = l.child_id
        WHERE l.parent_id = c.id AND (k.status = 'published' OR owner OR adm)), '[]'::jsonb) END,
    'certificate', CASE WHEN uid IS NULL THEN NULL ELSE (SELECT to_jsonb(x) FROM public.learning_certificates x WHERE x.user_id = uid AND x.content_id = c.id) END,
    'attempts', CASE WHEN uid IS NULL OR c.type NOT IN ('quiz','test') THEN NULL ELSE coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', a.id, 'started_at', a.started_at, 'submitted_at', a.submitted_at, 'percent', a.percent, 'passed', a.passed, 'timed_out', a.timed_out) ORDER BY a.started_at DESC)
        FROM public.learning_attempts a WHERE a.user_id = uid AND a.content_id = c.id), '[]'::jsonb) END,
    'submission', CASE WHEN uid IS NULL OR c.type NOT IN ('project','assignment') THEN NULL ELSE (SELECT to_jsonb(s) FROM public.learning_submissions s WHERE s.user_id = uid AND s.content_id = c.id) END,
    'moderation_log', CASE WHEN owner OR adm THEN coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at DESC) FROM public.learning_moderation_log m WHERE m.content_id = c.id), '[]'::jsonb) END
  );
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.learning_related(_id uuid, _limit integer DEFAULT 8) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content;
BEGIN
  SELECT * INTO c FROM public.learning_content WHERE id = _id;
  IF c.id IS NULL THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.learning_card(r, uid)) FROM (
    SELECT k.* FROM public.learning_content k
    WHERE k.id <> c.id AND k.status = 'published' AND k.visibility = 'public'
      AND (k.category_id = c.category_id OR k.skills && c.skills OR k.topics && c.topics OR k.creator_id = c.creator_id)
    ORDER BY (CASE WHEN k.skills && c.skills THEN 3 ELSE 0 END + CASE WHEN k.topics && c.topics THEN 2 ELSE 0 END
              + CASE WHEN k.category_id = c.category_id THEN 2 ELSE 0 END + CASE WHEN k.creator_id = c.creator_id THEN 1 ELSE 0 END) DESC,
             k.likes_count DESC, k.published_at DESC
    LIMIT least(greatest(coalesce(_limit, 8), 1), 24)) r), '[]'::jsonb);
END $$;

-- Deterministic recommendations. Signals: your profile skills, what you opened/saved/finished, your own ideas and idea
-- workspaces (read ONLY for your own rows, never returned), and your current path. No randomness, no private data out.
CREATE OR REPLACE FUNCTION public.learning_recommendations(_limit integer DEFAULT 12) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); my_skills text[]; sig_skills text[]; sig_topics text[]; sig_cats uuid[]; idea_blob text := ''; res jsonb;
BEGIN
  IF uid IS NULL THEN RETURN '[]'::jsonb; END IF;
  SELECT coalesce(array_agg(DISTINCT lower(s)), '{}') INTO my_skills FROM public.profiles p, unnest(coalesce(p.skills, '{}') || coalesce(p.interests, '{}')) s WHERE p.id = uid;
  SELECT coalesce(array_agg(DISTINCT lower(x)), '{}') INTO sig_skills FROM public.learning_content c, unnest(c.skills) x
   WHERE c.id IN (SELECT content_id FROM public.learning_progress WHERE user_id = uid UNION SELECT content_id FROM public.learning_saves WHERE user_id = uid);
  SELECT coalesce(array_agg(DISTINCT lower(x)), '{}') INTO sig_topics FROM public.learning_content c, unnest(c.topics) x
   WHERE c.id IN (SELECT content_id FROM public.learning_progress WHERE user_id = uid UNION SELECT content_id FROM public.learning_saves WHERE user_id = uid);
  SELECT coalesce(array_agg(DISTINCT c.category_id) FILTER (WHERE c.category_id IS NOT NULL), '{}') INTO sig_cats FROM public.learning_content c
   WHERE c.id IN (SELECT content_id FROM public.learning_progress WHERE user_id = uid UNION SELECT content_id FROM public.learning_saves WHERE user_id = uid);
  IF to_regclass('public.ideas') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(string_agg(lower(coalesce(title,'''') || '' '' || coalesce(domain,'''') || '' '' || coalesce(description,'''')), '' ''), '''') FROM public.ideas WHERE user_id = $1' INTO idea_blob USING uid;
  END IF;
  IF to_regclass('public.idea_workspaces') IS NOT NULL THEN
    EXECUTE 'SELECT $2 || '' '' || coalesce(string_agg(lower(coalesce(idea_name,'''') || '' '' || coalesce(domain,'''') || '' '' || coalesce(one_liner,'''')), '' ''), '''') FROM public.idea_workspaces WHERE user_id = $1' INTO idea_blob USING uid, idea_blob;
  END IF;

  SELECT coalesce(jsonb_agg(public.learning_card(r.c, uid) || jsonb_build_object('reason', r.reason) ORDER BY r.score DESC, (r.c).published_at DESC), '[]'::jsonb) INTO res FROM (
    SELECT k AS c,
      (3 * (SELECT count(*) FROM unnest(k.skills) s WHERE lower(s) = ANY (my_skills))
       + 2 * (SELECT count(*) FROM unnest(k.skills) s WHERE lower(s) = ANY (sig_skills))
       + 1 * (SELECT count(*) FROM unnest(k.topics) s WHERE lower(s) = ANY (sig_topics))
       + CASE WHEN k.category_id = ANY (sig_cats) THEN 2 ELSE 0 END
       + 3 * (SELECT count(*) FROM unnest(k.skills || k.topics) s WHERE char_length(s) > 2 AND position(lower(s) in idea_blob) > 0)
       + CASE WHEN k.is_featured THEN 1 ELSE 0 END
       + least(k.likes_count + k.completions_count, 20) / 10.0) AS score,
      CASE WHEN (SELECT count(*) FROM unnest(k.skills || k.topics) s WHERE char_length(s) > 2 AND position(lower(s) in idea_blob) > 0) > 0 THEN 'Relevant to your idea'
           WHEN EXISTS (SELECT 1 FROM unnest(k.skills) s WHERE lower(s) = ANY (my_skills)) THEN 'Matches your skills'
           WHEN EXISTS (SELECT 1 FROM unnest(k.skills) s WHERE lower(s) = ANY (sig_skills)) THEN 'Based on what you''ve learned'
           WHEN k.category_id = ANY (sig_cats) THEN 'Similar to your recent learning'
           ELSE 'Popular right now' END AS reason
    FROM public.learning_content k
    WHERE k.status = 'published' AND k.visibility = 'public' AND k.creator_id <> uid
      AND NOT EXISTS (SELECT 1 FROM public.learning_progress p WHERE p.user_id = uid AND p.content_id = k.id AND p.status = 'completed')
    ORDER BY score DESC, k.published_at DESC
    LIMIT least(greatest(coalesce(_limit, 12), 1), 30)
  ) r;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.learning_home() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  RETURN jsonb_build_object(
    'continue', CASE WHEN uid IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(public.learning_card(k, uid) ORDER BY p.last_opened_at DESC) FROM (
        SELECT * FROM public.learning_progress WHERE user_id = uid AND status <> 'completed' ORDER BY last_opened_at DESC LIMIT 10) p
        JOIN public.learning_content k ON k.id = p.content_id AND k.status = 'published'), '[]'::jsonb) END,
    'recommended', public.learning_recommendations(12),
    'popular_courses', public.learning_list(NULL, ARRAY['course'], NULL, NULL, NULL, NULL, NULL, NULL, 'popular', 10, 0) -> 'items',
    'trending_videos', public.learning_list(NULL, ARRAY['video','short_video'], NULL, NULL, NULL, NULL, NULL, NULL, 'trending', 10, 0) -> 'items',
    'new_content', public.learning_list(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'recent', 10, 0) -> 'items',
    'paths', public.learning_list(NULL, ARRAY['path'], NULL, NULL, NULL, NULL, NULL, NULL, 'popular', 10, 0) -> 'items',
    'resources', public.learning_list(NULL, ARRAY['pdf','article','image','link'], NULL, NULL, NULL, NULL, NULL, NULL, 'popular', 10, 0) -> 'items',
    'tests', public.learning_list(NULL, ARRAY['quiz','test','project','assignment'], NULL, NULL, NULL, NULL, NULL, NULL, 'popular', 10, 0) -> 'items',
    'featured', coalesce((SELECT jsonb_agg(public.learning_card(k, uid)) FROM (
        SELECT * FROM public.learning_content WHERE status = 'published' AND visibility = 'public' AND is_featured ORDER BY is_pinned DESC, published_at DESC LIMIT 8) k), '[]'::jsonb),
    'mentors', coalesce((SELECT jsonb_agg(m) FROM (
        SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url, 'headline', p.headline, 'content_count', n.cnt) m
        FROM (SELECT creator_id, count(*) cnt FROM public.learning_content WHERE status = 'published' AND visibility = 'public' GROUP BY creator_id ORDER BY count(*) DESC LIMIT 8) n
        JOIN public.profiles p ON p.id = n.creator_id AND NOT coalesce(p.is_banned, false)) s), '[]'::jsonb),
    'recent', CASE WHEN uid IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(public.learning_card(k, uid) ORDER BY h.last_at DESC) FROM (
        SELECT content_id, max(created_at) AS last_at FROM public.learning_history WHERE user_id = uid GROUP BY content_id ORDER BY max(created_at) DESC LIMIT 10) h
        JOIN public.learning_content k ON k.id = h.content_id AND k.status = 'published'), '[]'::jsonb) END,
    'categories', coalesce((SELECT jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'count',
        (SELECT count(*) FROM public.learning_content c WHERE c.category_id = k.id AND c.status = 'published' AND c.visibility = 'public')) ORDER BY k.sort_order)
        FROM public.learning_categories k WHERE k.is_active), '[]'::jsonb)
  );
END $$;

-- My Learning / Saved / Liked / Certificates
CREATE OR REPLACE FUNCTION public.learning_my_library(_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  IF _kind = 'certificates' THEN
    RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.issued_at DESC) FROM public.learning_certificates x WHERE x.user_id = uid), '[]'::jsonb);
  ELSIF _kind IN ('in_progress', 'completed') THEN
    RETURN coalesce((SELECT jsonb_agg(public.learning_card(k, uid) ORDER BY p.last_opened_at DESC) FROM public.learning_progress p
        JOIN public.learning_content k ON k.id = p.content_id AND k.status = 'published'
        WHERE p.user_id = uid AND ((_kind = 'completed') = (p.status = 'completed'))), '[]'::jsonb);
  ELSIF _kind = 'saved' THEN
    RETURN coalesce((SELECT jsonb_agg(public.learning_card(k, uid) ORDER BY s.created_at DESC) FROM public.learning_saves s
        JOIN public.learning_content k ON k.id = s.content_id AND k.status = 'published' WHERE s.user_id = uid), '[]'::jsonb);
  ELSIF _kind = 'liked' THEN
    RETURN coalesce((SELECT jsonb_agg(public.learning_card(k, uid) ORDER BY l.created_at DESC) FROM public.likes l
        JOIN public.learning_content k ON k.id = l.target_id AND k.status = 'published' WHERE l.user_id = uid AND l.target_type = 'learning'), '[]'::jsonb);
  END IF;
  RAISE EXCEPTION 'Unknown library';
END $$;

CREATE OR REPLACE FUNCTION public.learning_history_list(_limit integer DEFAULT 60, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'action', h.action, 'created_at', h.created_at, 'item', public.learning_card(k, uid)) ORDER BY h.created_at DESC)
    FROM (SELECT * FROM public.learning_history WHERE user_id = uid ORDER BY created_at DESC LIMIT least(greatest(coalesce(_limit, 60), 1), 200) OFFSET greatest(coalesce(_offset, 0), 0)) h
    JOIN public.learning_content k ON k.id = h.content_id AND k.status = 'published'), '[]'::jsonb);
END $$;

-- Studio + admin numbers
CREATE OR REPLACE FUNCTION public.learning_creator_stats() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT public.learning_is_creator(uid) THEN RAISE EXCEPTION 'Mentors only'; END IF;
  RETURN jsonb_build_object(
    'totals', (SELECT jsonb_build_object(
        'drafts', count(*) FILTER (WHERE status = 'draft'), 'published', count(*) FILTER (WHERE status = 'published'),
        'unpublished', count(*) FILTER (WHERE status = 'unpublished'), 'archived', count(*) FILTER (WHERE status = 'archived'),
        'views', coalesce(sum(views_count), 0), 'likes', coalesce(sum(likes_count), 0), 'comments', coalesce(sum(comments_count), 0),
        'saves', coalesce(sum(saves_count), 0), 'completions', coalesce(sum(completions_count), 0))
      FROM public.learning_content WHERE creator_id = uid AND status <> 'deleted'),
    'learners', (SELECT count(DISTINCT p.user_id) FROM public.learning_progress p JOIN public.learning_content c ON c.id = p.content_id WHERE c.creator_id = uid),
    'pending_reviews', (SELECT count(*) FROM public.learning_submissions s JOIN public.learning_content c ON c.id = s.content_id WHERE c.creator_id = uid AND s.status = 'submitted'),
    'top', coalesce((SELECT jsonb_agg(public.learning_card(k, uid)) FROM (
        SELECT * FROM public.learning_content WHERE creator_id = uid AND status = 'published' ORDER BY views_count DESC LIMIT 5) k), '[]'::jsonb)
  );
END $$;

CREATE OR REPLACE FUNCTION public.learning_admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.learning_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Admins only'; END IF;
  RETURN jsonb_build_object(
    'by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.learning_content GROUP BY status) s), '{}'::jsonb),
    'by_type', coalesce((SELECT jsonb_object_agg(type, n) FROM (SELECT type, count(*) n FROM public.learning_content WHERE status = 'published' GROUP BY type) s), '{}'::jsonb),
    'mentors', (SELECT count(DISTINCT creator_id) FROM public.learning_content WHERE status = 'published'),
    'learners', (SELECT count(DISTINCT user_id) FROM public.learning_progress),
    'completions', (SELECT count(*) FROM public.learning_progress WHERE status = 'completed'),
    'certificates', (SELECT count(*) FROM public.learning_certificates),
    'comments', (SELECT count(*) FROM public.comments WHERE target_type = 'learning'),
    'open_reports', (SELECT count(*) FROM public.content_reports WHERE content_type = 'learning' AND status = 'pending'),
    'top', coalesce((SELECT jsonb_agg(public.learning_card(k, auth.uid())) FROM (
        SELECT * FROM public.learning_content WHERE status = 'published' ORDER BY views_count DESC LIMIT 8) k), '[]'::jsonb),
    'recent_actions', coalesce((SELECT jsonb_agg(to_jsonb(m)) FROM (SELECT * FROM public.learning_moderation_log ORDER BY created_at DESC LIMIT 15) m), '[]'::jsonb)
  );
END $$;

-- admin content list: every status, with search
CREATE OR REPLACE FUNCTION public.learning_admin_list(_q text DEFAULT NULL, _status text DEFAULT NULL, _type text DEFAULT NULL, _limit integer DEFAULT 50, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); q text := lower(btrim(coalesce(_q, '')));
BEGIN
  IF NOT public.learning_is_admin(uid) THEN RAISE EXCEPTION 'Admins only'; END IF;
  q := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.learning_content c WHERE (q = '' OR c.search_text LIKE '%' || q || '%') AND (_status IS NULL OR c.status = _status) AND (_type IS NULL OR c.type = _type) AND c.status <> 'draft'),
    'items', coalesce((SELECT jsonb_agg(public.learning_card(r, uid) || jsonb_build_object('moderation_status', r.moderation_status, 'moderation_reason', r.moderation_reason, 'is_pinned', r.is_pinned, 'updated_at', r.updated_at)) FROM (
      SELECT * FROM public.learning_content c WHERE (q = '' OR c.search_text LIKE '%' || q || '%') AND (_status IS NULL OR c.status = _status) AND (_type IS NULL OR c.type = _type) AND c.status <> 'draft'
      ORDER BY c.updated_at DESC LIMIT least(greatest(coalesce(_limit, 50), 1), 200) OFFSET greatest(coalesce(_offset, 0), 0)) r), '[]'::jsonb));
END $$;

-- a mentor's own content list (all statuses except deleted)
CREATE OR REPLACE FUNCTION public.learning_my_content(_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT public.learning_is_creator(uid) THEN RAISE EXCEPTION 'Mentors only'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.learning_card(r, uid) || jsonb_build_object('moderation_status', r.moderation_status, 'moderation_reason', r.moderation_reason, 'updated_at', r.updated_at, 'visibility', r.visibility) ORDER BY r.updated_at DESC)
    FROM public.learning_content r WHERE r.creator_id = uid AND r.status <> 'deleted' AND (_status IS NULL OR r.status = _status)), '[]'::jsonb);
END $$;

-- admin: who is learning (counts only; never what they watched)
CREATE OR REPLACE FUNCTION public.learning_admin_learners(_q text DEFAULT NULL, _limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE q text := lower(btrim(coalesce(_q, '')));
BEGIN
  IF NOT public.learning_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Admins only'; END IF;
  q := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  RETURN coalesce((SELECT jsonb_agg(r ORDER BY (r->>'last_active') DESC) FROM (
    SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url,
             'started', count(*), 'completed', count(*) FILTER (WHERE g.status = 'completed'),
             'certificates', (SELECT count(*) FROM public.learning_certificates c WHERE c.user_id = p.id),
             'last_active', max(g.last_opened_at)) AS r
    FROM public.learning_progress g JOIN public.profiles p ON p.id = g.user_id
    WHERE q = '' OR lower(coalesce(p.full_name, '')) LIKE '%' || q || '%' OR lower(coalesce(p.username, '')) LIKE '%' || q || '%'
    GROUP BY p.id, p.full_name, p.username, p.avatar_url
    ORDER BY max(g.last_opened_at) DESC LIMIT least(greatest(coalesce(_limit, 50), 1), 200)) t), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 13. Grants
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname LIKE 'learning\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', f);
  END LOOP;
END $$;
-- public read APIs (the share page works signed-out)
GRANT EXECUTE ON FUNCTION public.learning_list(text, text[], uuid, text, integer, integer, uuid, text, text, integer, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.learning_search(text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.learning_get(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.learning_related(uuid, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.learning_home() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.learning_verify_certificate(text) TO anon, authenticated;
-- RLS helpers used inside policies
GRANT EXECUTE ON FUNCTION public.learning_is_admin(uuid), public.learning_is_creator(uuid), public.learning_can_view(uuid, uuid) TO anon, authenticated;
-- the content guard trigger (which runs as the signed-in user) calls this read-only check
GRANT EXECUTE ON FUNCTION public.learning_assert_publishable(public.learning_content) TO authenticated;
-- signed-in only
GRANT EXECUTE ON FUNCTION public.learning_recommendations(integer), public.learning_open(uuid), public.learning_record_progress(uuid, integer, integer, boolean),
  public.learning_start_attempt(uuid), public.learning_attempt_result(uuid), public.learning_submit_attempt(uuid, jsonb),
  public.learning_submit_project(uuid, text, text[], text), public.learning_review_submission(uuid, text, text), public.learning_list_submissions(uuid),
  public.learning_moderate(uuid, text, text), public.learning_my_library(text), public.learning_history_list(integer, integer),
  public.learning_creator_stats(), public.learning_admin_overview(), public.learning_admin_list(text, text, text, integer, integer), public.learning_my_content(text), public.learning_admin_learners(text, integer)
  TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 14. Storage: private media (signed URLs) + public thumbnails
-- ---------------------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public) VALUES ('learning-media', 'learning-media', false) ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.buckets (id, name, public) VALUES ('learning-thumbnails', 'learning-thumbnails', true) ON CONFLICT (id) DO NOTHING;
UPDATE storage.buckets SET file_size_limit = 52428800,
  allowed_mime_types = ARRAY['video/mp4','video/webm','video/quicktime','application/pdf','image/jpeg','image/png','image/webp','image/gif','text/vtt']
 WHERE id = 'learning-media';
UPDATE storage.buckets SET file_size_limit = 5242880, allowed_mime_types = ARRAY['image/jpeg','image/png','image/webp'] WHERE id = 'learning-thumbnails';

CREATE INDEX IF NOT EXISTS learning_content_media_idx ON public.learning_content (media_path) WHERE media_path IS NOT NULL;
CREATE INDEX IF NOT EXISTS learning_content_captions_idx ON public.learning_content (captions_path) WHERE captions_path IS NOT NULL;

DROP POLICY IF EXISTS "learning media insert own" ON storage.objects;
DROP POLICY IF EXISTS "learning media update own" ON storage.objects;
DROP POLICY IF EXISTS "learning media delete own" ON storage.objects;
DROP POLICY IF EXISTS "learning media select" ON storage.objects;
-- creators write inside their own folder:  <uid>/...      learners upload project files into  submissions/<uid>/...
CREATE POLICY "learning media insert own" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'learning-media' AND (
      ((storage.foldername(name))[1] = auth.uid()::text AND public.learning_is_creator(auth.uid()))
      OR ((storage.foldername(name))[1] = 'submissions' AND (storage.foldername(name))[2] = auth.uid()::text)));
CREATE POLICY "learning media update own" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'learning-media' AND ((storage.foldername(name))[1] = auth.uid()::text OR ((storage.foldername(name))[1] = 'submissions' AND (storage.foldername(name))[2] = auth.uid()::text)));
CREATE POLICY "learning media delete own" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'learning-media' AND ((storage.foldername(name))[1] = auth.uid()::text OR ((storage.foldername(name))[1] = 'submissions' AND (storage.foldername(name))[2] = auth.uid()::text)));
CREATE POLICY "learning media select" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'learning-media' AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.learning_is_admin(auth.uid())
      OR EXISTS (SELECT 1 FROM public.learning_content c WHERE c.status = 'published' AND (c.media_path = name OR c.captions_path = name))
      OR ((storage.foldername(name))[1] = 'submissions' AND (storage.foldername(name))[2] = auth.uid()::text)
      OR EXISTS (SELECT 1 FROM public.learning_submissions s JOIN public.learning_content c ON c.id = s.content_id
                 WHERE s.file_path = name AND c.creator_id = auth.uid())));

DROP POLICY IF EXISTS "learning thumbs read" ON storage.objects;
DROP POLICY IF EXISTS "learning thumbs insert" ON storage.objects;
DROP POLICY IF EXISTS "learning thumbs update" ON storage.objects;
DROP POLICY IF EXISTS "learning thumbs delete" ON storage.objects;
CREATE POLICY "learning thumbs read" ON storage.objects FOR SELECT USING (bucket_id = 'learning-thumbnails');
CREATE POLICY "learning thumbs insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'learning-thumbnails' AND (storage.foldername(name))[1] = auth.uid()::text AND public.learning_is_creator(auth.uid()));
CREATE POLICY "learning thumbs update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'learning-thumbnails' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "learning thumbs delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'learning-thumbnails' AND (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------------------------------
-- 15. Retire the old mock "tracks": nothing can write progress into them any more, and the table is flagged as legacy.
--     (The three seeded tracks are removed by docs/learning_remove_legacy_tracks.sql, run manually.)
-- ---------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.user_progress') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Users can manage own progress" ON public.user_progress;
    DROP POLICY IF EXISTS "Users can read own legacy progress" ON public.user_progress;
    CREATE POLICY "Users can read own legacy progress" ON public.user_progress FOR SELECT TO authenticated USING (auth.uid() = user_id);
    REVOKE INSERT, UPDATE, DELETE ON public.user_progress FROM authenticated, anon;
  END IF;
  IF to_regclass('public.learning_tracks') IS NOT NULL THEN
    COMMENT ON TABLE public.learning_tracks IS 'LEGACY (pre learning platform). Replaced by learning_content. Safe to drop once nothing references it.';
  END IF;
END $$;
