-- =====================================================================================================
-- MENTOR DISCOVERY AND MENTORING, SIMPLIFIED
-- =====================================================================================================
-- Inspected first: the mentor platform (20260925100000) already has applications with one transactional approve / reject,
-- availability and slot generation, bookings with an exclusion constraint against overlapping confirmed sessions,
-- server-side meeting authorisation, session reviews, stories and learning content. This migration adds ONLY what was missing:
--
--   1. Admins are told (in-app) when someone applies to be a mentor. Only admins, once per application.
--   2. Every booking now needs the mentor's answer. Before, a mentor with `auto_confirm` on had bookings confirmed at once,
--      and a mentor with `direct_booking` off could not be booked at all. Both settings are kept in the table (nothing is
--      deleted) but no longer change what a student can do.
--   3. Mentor directory: filter by years of experience, search also matches skills, "open" means "has real availability".
--   4. Stories could not actually be liked or commented on (the likes / comments tables did not accept the 'story' target,
--      and the story_type list did not match the screen). Fixed, plus a server-kept comment count.
--      Stories of an un-verified mentor are no longer visible or writable.
--
-- Safe to run more than once. Nothing is dropped or deleted except the OLD six-argument mentor_directory(), which is replaced
-- by the same function with one more optional argument. Rollback notes are at the bottom.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Tell the admins about a new mentor application
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
             AND pg_get_constraintdef(oid) NOT ILIKE '%''mentor_application''%'
  LOOP
    def := replace(c.d, 'ARRAY[', 'ARRAY[''mentor_application''::text, ');
    IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''mentor_application''))'); END IF;
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.notify_admins_new_mentor_application() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE who text; uname text; a record;
BEGIN
  SELECT coalesce(nullif(btrim(full_name), ''), 'Someone'), username INTO who, uname FROM public.profiles WHERE id = NEW.user_id;
  FOR a IN
    SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role::text = 'admin' AND NOT coalesce(p.is_banned, false) AND r.user_id <> NEW.user_id
  LOOP
    IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = a.user_id AND n.type = 'mentor_application' AND n.target_id = NEW.id) THEN
      BEGIN
        INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
        VALUES (a.user_id, NEW.user_id, 'mentor_application', 'New mentor application',
                who || coalesce(' (@' || uname || ')', '') || ' applied to become a mentor.',
                'Submitted ' || to_char(NEW.created_at AT TIME ZONE 'UTC', 'DD Mon YYYY, HH24:MI') || ' UTC',
                'mentor_application', NEW.id);
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'mentor application notification failed: %', SQLERRM;   -- never block the application itself
      END;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_admins_new_mentor_application() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_admins_mentor_application ON public.mentor_applications;
CREATE TRIGGER trg_notify_admins_mentor_application AFTER INSERT ON public.mentor_applications
  FOR EACH ROW EXECUTE FUNCTION public.notify_admins_new_mentor_application();

-- ---------------------------------------------------------------------------------------------------
-- 2. Every booking waits for the mentor. Patched from each function's CURRENT definition.
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; fixed text; oid_ oid;
BEGIN
  -- booking: no more instant confirmation, and no "direct booking off" dead end
  SELECT p.oid INTO oid_ FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'mentor_book_session' AND p.prokind = 'f';
  IF oid_ IS NOT NULL THEN
    def := pg_get_functiondef(oid_); fixed := def;
    fixed := replace(fixed, 'CASE WHEN m.auto_confirm THEN ''confirmed'' ELSE ''requested'' END', '''requested''');
    fixed := replace(fixed, 'IF NOT m.direct_booking THEN RAISE EXCEPTION ''This mentor does not take direct bookings. Send a request instead.''; END IF;', '');
    IF fixed <> def THEN EXECUTE fixed; END IF;
  END IF;

  -- the mentor card: "bookable" no longer depends on direct_booking, and it carries the skills for search / display
  SELECT p.oid INTO oid_ FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'mentor_i_card' AND p.prokind = 'f';
  IF oid_ IS NOT NULL THEN
    def := pg_get_functiondef(oid_); fixed := def;
    fixed := replace(fixed, 'm.direct_booking AND m.availability <> ''unavailable''', 'm.availability <> ''unavailable''');
    IF fixed NOT LIKE '%''skills''%' THEN
      fixed := replace(fixed, '''headline'', p.headline,', '''headline'', p.headline, ''skills'', to_jsonb(coalesce(p.skills, ARRAY[]::text[])),');
    END IF;
    IF fixed <> def THEN EXECUTE fixed; END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Directory: experience filter, skills in search, honest "open"
-- ---------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.mentor_directory(text, text, text, boolean, integer, integer);
CREATE OR REPLACE FUNCTION public.mentor_directory(_q text DEFAULT NULL, _expertise text DEFAULT NULL, _sort text DEFAULT 'relevance',
                                                   _only_open boolean DEFAULT false, _limit integer DEFAULT 12, _offset integer DEFAULT 0,
                                                   _min_years integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); lim integer := least(greatest(coalesce(_limit, 12), 1), 48); off integer := greatest(coalesce(_offset, 0), 0);
        qq text := nullif(btrim(coalesce(_q, '')), ''); pat text := public.mentor_i_like(_q); ex text := nullif(btrim(coalesce(_expertise, '')), '');
        miny integer := CASE WHEN _min_years IS NULL OR _min_years <= 0 THEN NULL ELSE least(_min_years, 70) END; total integer; items jsonb;
BEGIN
  IF ex IS NOT NULL AND lower(ex) = 'all' THEN ex := NULL; END IF;
  WITH f AS (
    SELECT m.id, m.rating, m.total_reviews, m.created_at,
           (CASE WHEN qq IS NULL THEN 0 ELSE (CASE WHEN p.full_name ILIKE pat OR p.username ILIKE pat THEN 3 ELSE 0 END)
              + (CASE WHEN EXISTS (SELECT 1 FROM unnest(m.expertise) e WHERE e ILIKE pat) OR m.specialization ILIKE pat THEN 2 ELSE 0 END)
              + (CASE WHEN m.bio ILIKE pat OR p.headline ILIKE pat OR EXISTS (SELECT 1 FROM unnest(coalesce(p.skills, ARRAY[]::text[])) s WHERE s ILIKE pat) THEN 1 ELSE 0 END) END) AS score,
           (m.availability <> 'unavailable' AND EXISTS (SELECT 1 FROM public.mentor_availability a WHERE a.mentor_id = m.id)) AS open_now
    FROM public.mentors m JOIN public.profiles p ON p.id = m.user_id
    WHERE m.is_verified AND NOT coalesce(p.is_banned, false)
      AND (qq IS NULL OR p.full_name ILIKE pat OR p.username ILIKE pat OR m.bio ILIKE pat OR p.headline ILIKE pat OR m.specialization ILIKE pat
           OR EXISTS (SELECT 1 FROM unnest(m.expertise) e WHERE e ILIKE pat)
           OR EXISTS (SELECT 1 FROM unnest(coalesce(p.skills, ARRAY[]::text[])) s WHERE s ILIKE pat))
      AND (ex IS NULL OR EXISTS (SELECT 1 FROM unnest(m.expertise) e WHERE e ILIKE public.mentor_i_like(ex)))
      AND (miny IS NULL OR coalesce(m.years_experience, 0) >= miny)
  ), g AS (SELECT * FROM f WHERE NOT _only_open OR open_now),
  page AS (
    SELECT g.*, row_number() OVER (ORDER BY
        CASE WHEN _sort = 'rating' THEN g.rating END DESC NULLS LAST, CASE WHEN _sort = 'rating' THEN g.total_reviews END DESC NULLS LAST,
        CASE WHEN _sort = 'availability' THEN g.open_now::integer END DESC NULLS LAST, g.score DESC, g.rating DESC, g.total_reviews DESC, g.created_at ASC) AS rn
    FROM g)
  SELECT (SELECT count(*) FROM g),
         coalesce((SELECT jsonb_agg(public.mentor_i_card(m) || jsonb_build_object('open_now', pg.open_now) ORDER BY pg.rn)
                   FROM (SELECT * FROM page WHERE rn > off AND rn <= off + lim) pg JOIN public.mentors m ON m.id = pg.id), '[]'::jsonb)
    INTO total, items;
  RETURN jsonb_build_object('total', total, 'items', items, 'limit', lim, 'offset', off);
END $$;
REVOKE ALL ON FUNCTION public.mentor_directory(text, text, text, boolean, integer, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_directory(text, text, text, boolean, integer, integer, integer) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. Stories: likes, comments, the type list, and who may see / write them
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['likes', 'comments'] LOOP
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = ('public.' || t)::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%target_type%'
               AND pg_get_constraintdef(oid) NOT ILIKE '%''story''%'
    LOOP
      def := replace(c.d, 'ARRAY[', 'ARRAY[''story''::text, ');
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''story''))'); END IF;
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', t, c.conname, def);
    END LOOP;
  END LOOP;
  -- the screen offers success / failure / learning / advice; the table only knew success / failure / insight. Keep all of them.
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.mentor_stories'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%story_type%'
  LOOP EXECUTE format('ALTER TABLE public.mentor_stories DROP CONSTRAINT %I', c.conname); END LOOP;
  ALTER TABLE public.mentor_stories ADD CONSTRAINT mentor_stories_story_type_check CHECK (story_type IN ('success', 'failure', 'insight', 'learning', 'advice'));
END $$;

-- a server-kept comment count for stories (likes_count already has its trigger)
CREATE OR REPLACE FUNCTION public.story_comments_count() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.target_type = 'story' THEN
    UPDATE public.mentor_stories SET comments_count = coalesce(comments_count, 0) + 1 WHERE id = NEW.target_id;
  ELSIF TG_OP = 'DELETE' AND OLD.target_type = 'story' THEN
    UPDATE public.mentor_stories SET comments_count = GREATEST(coalesce(comments_count, 0) - 1, 0) WHERE id = OLD.target_id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.story_comments_count() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_story_comments_count ON public.comments;
CREATE TRIGGER trg_story_comments_count AFTER INSERT OR DELETE ON public.comments FOR EACH ROW EXECUTE FUNCTION public.story_comments_count();

-- only stories of a verified mentor are visible, and only a verified mentor can write them
-- people can remove their own comments (needed for story comments; harmless where a similar policy already exists)
DROP POLICY IF EXISTS "Users can delete their own comments" ON public.comments;
CREATE POLICY "Users can delete their own comments" ON public.comments FOR DELETE TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Anyone can view published stories" ON public.mentor_stories;
CREATE POLICY "Anyone can view published stories" ON public.mentor_stories FOR SELECT
  USING (is_published = true AND EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = mentor_stories.mentor_id AND m.is_verified));
DROP POLICY IF EXISTS "Mentors see their own stories" ON public.mentor_stories;
CREATE POLICY "Mentors see their own stories" ON public.mentor_stories FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = mentor_stories.mentor_id AND m.user_id = auth.uid()));
DROP POLICY IF EXISTS "Mentors can manage their stories" ON public.mentor_stories;
CREATE POLICY "Mentors can manage their stories" ON public.mentor_stories FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = mentor_stories.mentor_id AND m.user_id = auth.uid() AND m.is_verified))
  WITH CHECK (EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = mentor_stories.mentor_id AND m.user_id = auth.uid() AND m.is_verified));
-- the counters are kept by triggers and are never written from the browser (a column-level REVOKE would do nothing next to a table-level grant,
-- so the table grants are replaced by explicit column grants)
-- the existing likes trigger must keep working once the browser can no longer write likes_count, so it runs with the function owner's rights
-- (the original read NEW on DELETE, where it is empty, so unliking never lowered the count; this version is also created if it is missing)
CREATE OR REPLACE FUNCTION public.update_mentor_story_likes() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.target_type = 'story' THEN
    UPDATE public.mentor_stories SET likes_count = coalesce(likes_count, 0) + 1 WHERE id = NEW.target_id;
  ELSIF TG_OP = 'DELETE' AND OLD.target_type = 'story' THEN
    UPDATE public.mentor_stories SET likes_count = GREATEST(coalesce(likes_count, 0) - 1, 0) WHERE id = OLD.target_id;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $f$;
DROP TRIGGER IF EXISTS update_mentor_story_likes_trigger ON public.likes;
CREATE TRIGGER update_mentor_story_likes_trigger AFTER INSERT OR DELETE ON public.likes FOR EACH ROW EXECUTE FUNCTION public.update_mentor_story_likes();
REVOKE ALL ON FUNCTION public.update_mentor_story_likes() FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE ON public.mentor_stories FROM authenticated, anon;
GRANT INSERT (mentor_id, title, content, story_type, media_url, is_published) ON public.mentor_stories TO authenticated;
GRANT UPDATE (title, content, story_type, media_url, is_published) ON public.mentor_stories TO authenticated;

-- =====================================================================================================
-- Rollback notes (nothing here deletes data):
--   DROP TRIGGER trg_notify_admins_mentor_application ON public.mentor_applications;   DROP TRIGGER trg_story_comments_count ON public.comments;
--   Re-apply 20260925100000_mentor_platform.sql to restore mentor_book_session(), mentor_i_card() and the six-argument mentor_directory().
-- =====================================================================================================
