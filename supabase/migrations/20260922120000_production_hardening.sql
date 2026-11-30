-- =====================================================================
-- Batch C: production hardening.  Idempotent and NON-DESTRUCTIVE: no table, column or row is dropped.
--
--   1. Privilege flags (is_verified / is_mentor / is_banned / ban_reason) can no longer be set by their owner
--   2. Talents: signed-in only, follows profile privacy, salary and legacy resume_url unreachable, writes via RPC
--   3. Resume PDFs: private bucket `talent-resumes`, owner-only writes, privacy-aware reads
--   4. Connection count hidden when "Show my connections" is off
--   5. (HackRadar is left exactly as it was)
--   6. Obsolete `subscriptions` table locked down (SeedShorts has used connections since the follow retirement)
--   7. Public post / short sharing for signed-out visitors
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Privilege flags
-- ---------------------------------------------------------------------
-- "Users can update own profile" lets a person change ANY column of their own row, which included
-- is_verified, is_mentor and is_banned (and ban_reason). This trigger is the database-level guard.
--
-- It is SECURITY INVOKER on purpose: current_user is then the role the request runs as. Requests from the
-- browser run as `authenticated` / `anon` and are checked; code that runs as the table owner or service role
-- (the admin_ban_user() function, the signup trigger, Edge Functions, the SQL editor) is trusted.
CREATE OR REPLACE FUNCTION public.protect_profile_privileges() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND public.has_role(auth.uid(), 'admin') THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF coalesce(NEW.is_verified, false) OR coalesce(NEW.is_mentor, false) OR coalesce(NEW.is_banned, false) OR NEW.ban_reason IS NOT NULL THEN
      RAISE EXCEPTION 'You cannot set verification, mentor or ban status' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
       OR NEW.is_mentor IS DISTINCT FROM OLD.is_mentor
       OR NEW.is_banned IS DISTINCT FROM OLD.is_banned
       OR NEW.ban_reason IS DISTINCT FROM OLD.ban_reason THEN
      RAISE EXCEPTION 'You cannot change verification, mentor or ban status' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS trg_protect_profile_privileges ON public.profiles;
CREATE TRIGGER trg_protect_profile_privileges BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileges();

-- ---------------------------------------------------------------------
-- 2. Talents
-- ---------------------------------------------------------------------
ALTER TABLE public.talents
  ADD COLUMN IF NOT EXISTS resume_uploaded_at timestamptz,
  ADD COLUMN IF NOT EXISTS resume_name text,
  ADD COLUMN IF NOT EXISTS resume_size integer;

-- Who may see a Talent row: the owner, an admin, or a signed-in person who may see the owner's profile,
-- as long as the owner is listed as available / open and not banned. Signed-out visitors see nothing.
CREATE OR REPLACE FUNCTION public.can_view_talent(_owner uuid, _availability text, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _viewer IS NOT NULL AND (
    _owner = _viewer
    OR public.has_role(_viewer, 'admin')
    OR (
      coalesce(_availability, 'available') <> 'not_available'
      AND public.can_view_profile_content(_owner, _viewer)
      AND NOT coalesce((SELECT is_banned FROM public.profiles WHERE id = _owner), false)
    )
  )
$$;

DROP POLICY IF EXISTS "Anyone can view available talents" ON public.talents;
DROP POLICY IF EXISTS "Users can manage their talent profile" ON public.talents;
DROP POLICY IF EXISTS "Admins can view all talents" ON public.talents;
DROP POLICY IF EXISTS "Admins can update talents" ON public.talents;
DROP POLICY IF EXISTS "Talents visible per profile privacy" ON public.talents;
DROP POLICY IF EXISTS "Owners delete their talent profile" ON public.talents;
DROP POLICY IF EXISTS "Admins delete talents" ON public.talents;
DROP POLICY IF EXISTS "Admins can delete talents" ON public.talents;

CREATE POLICY "Talents visible per profile privacy" ON public.talents
  FOR SELECT TO authenticated USING (public.can_view_talent(user_id, availability, auth.uid()));
CREATE POLICY "Owners delete their talent profile" ON public.talents
  FOR DELETE TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Admins delete talents" ON public.talents
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));
-- (No INSERT / UPDATE policy at all: writes go through save_my_talent() and admin_set_talent_featured().)

-- Column privileges: the salary columns and the legacy resume_url are not readable or writable by anyone but
-- the database owner. The data stays in the table (nothing is dropped) but no API response can contain it.
REVOKE ALL ON public.talents FROM anon, authenticated;
GRANT SELECT (id, user_id, title, bio, skills, experience_years, portfolio_url, availability,
              preferred_work_type, is_featured, created_at, updated_at,
              resume_uploaded_at, resume_name, resume_size)
  ON public.talents TO authenticated;
GRANT DELETE ON public.talents TO authenticated;

CREATE OR REPLACE FUNCTION public.save_my_talent(
  _title text, _bio text, _skills text[], _experience_years integer,
  _portfolio_url text, _availability text, _preferred_work_type text[] DEFAULT '{}'
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); t text := btrim(coalesce(_title, '')); url text := nullif(btrim(coalesce(_portfolio_url, '')), ''); tid uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501'; END IF;
  IF t = '' OR char_length(t) > 120 THEN RAISE EXCEPTION 'Enter a title (up to 120 characters)' USING ERRCODE = '22023'; END IF;
  IF char_length(coalesce(_bio, '')) > 2000 THEN RAISE EXCEPTION 'Bio is too long (2000 characters max)' USING ERRCODE = '22023'; END IF;
  IF coalesce(array_length(_skills, 1), 0) > 30 THEN RAISE EXCEPTION 'Add at most 30 skills' USING ERRCODE = '22023'; END IF;
  IF _experience_years IS NOT NULL AND (_experience_years < 0 OR _experience_years > 70) THEN
    RAISE EXCEPTION 'Years of experience must be between 0 and 70' USING ERRCODE = '22023';
  END IF;
  IF coalesce(_availability, 'available') NOT IN ('available', 'open', 'not_available') THEN
    RAISE EXCEPTION 'Choose an availability' USING ERRCODE = '22023';
  END IF;
  IF url IS NOT NULL AND (char_length(url) > 300 OR url !~* '^https?://[^\s]+$') THEN
    RAISE EXCEPTION 'Portfolio URL must start with http:// or https://' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.talents (user_id, title, bio, skills, experience_years, portfolio_url, availability, preferred_work_type)
  VALUES (me, t, nullif(btrim(coalesce(_bio, '')), ''), coalesce(_skills, '{}'), _experience_years, url,
          coalesce(_availability, 'available'), coalesce(_preferred_work_type, '{}'))
  ON CONFLICT (user_id) DO UPDATE SET
    title = EXCLUDED.title, bio = EXCLUDED.bio, skills = EXCLUDED.skills, experience_years = EXCLUDED.experience_years,
    portfolio_url = EXCLUDED.portfolio_url, availability = EXCLUDED.availability,
    preferred_work_type = EXCLUDED.preferred_work_type
  RETURNING id INTO tid;

  UPDATE public.profiles SET is_talent = true WHERE id = me AND is_talent IS DISTINCT FROM true;
  RETURN tid;
END; $$;

-- The resume lives at exactly `{user id}/resume.pdf` in the private bucket. These two record (or forget) that it exists.
CREATE OR REPLACE FUNCTION public.set_my_resume(_name text, _size integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); nm text := nullif(btrim(regexp_replace(coalesce(_name, ''), '[\r\n\t/\\]', '', 'g')), '');
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501'; END IF;
  IF _size IS NULL OR _size <= 0 OR _size > 10485760 THEN RAISE EXCEPTION 'A resume must be a PDF of 10 MB or less' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.talents WHERE user_id = me) THEN
    RAISE EXCEPTION 'Save your Talent profile first' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'talent-resumes' AND name = me::text || '/resume.pdf') THEN
    RAISE EXCEPTION 'No uploaded file was found. Please upload your resume again.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.talents SET resume_uploaded_at = now(), resume_name = left(coalesce(nm, 'resume.pdf'), 120), resume_size = _size
   WHERE user_id = me;
END; $$;

CREATE OR REPLACE FUNCTION public.clear_my_resume() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in again' USING ERRCODE = '42501'; END IF;
  UPDATE public.talents SET resume_uploaded_at = NULL, resume_name = NULL, resume_size = NULL WHERE user_id = auth.uid();
END; $$;

CREATE OR REPLACE FUNCTION public.admin_set_talent_featured(_talent uuid, _featured boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only admins can feature talents' USING ERRCODE = '42501'; END IF;
  UPDATE public.talents SET is_featured = coalesce(_featured, false) WHERE id = _talent;
END; $$;

-- May this viewer open this person's resume? (the storage policy below uses the same rule)
CREATE OR REPLACE FUNCTION public.can_view_resume(_owner uuid, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _viewer IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.talents t
    WHERE t.user_id = _owner AND t.resume_uploaded_at IS NOT NULL
      AND public.can_view_talent(t.user_id, t.availability, _viewer)
  )
$$;

REVOKE ALL ON FUNCTION public.save_my_talent(text, text, text[], integer, text, text, text[]),
  public.set_my_resume(text, integer), public.clear_my_resume(),
  public.admin_set_talent_featured(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_my_talent(text, text, text[], integer, text, text, text[]),
  public.set_my_resume(text, integer), public.clear_my_resume(),
  public.admin_set_talent_featured(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.can_view_talent(uuid, text, uuid), public.can_view_resume(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_talent(uuid, text, uuid), public.can_view_resume(uuid, uuid) TO authenticated;

-- ---------------------------------------------------------------------
-- 3. Resume storage: private bucket, PDF only, 10 MB, enforced by the bucket itself
-- ---------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('talent-resumes', 'talent-resumes', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = 10485760, allowed_mime_types = ARRAY['application/pdf'];

DROP POLICY IF EXISTS "Owners upload their resume" ON storage.objects;
DROP POLICY IF EXISTS "Owners replace their resume" ON storage.objects;
DROP POLICY IF EXISTS "Owners delete their resume" ON storage.objects;
DROP POLICY IF EXISTS "Resumes readable by owner and authorised viewers" ON storage.objects;

-- Every policy pins the whole path to `{auth.uid()}/resume.pdf`, so nobody can write into another person's folder.
CREATE POLICY "Owners upload their resume" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'talent-resumes' AND name = auth.uid()::text || '/resume.pdf');
CREATE POLICY "Owners replace their resume" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'talent-resumes' AND name = auth.uid()::text || '/resume.pdf')
  WITH CHECK (bucket_id = 'talent-resumes' AND name = auth.uid()::text || '/resume.pdf');
CREATE POLICY "Owners delete their resume" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'talent-resumes' AND name = auth.uid()::text || '/resume.pdf');
CREATE POLICY "Resumes readable by owner and authorised viewers" ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'talent-resumes'
    AND (
      name = auth.uid()::text || '/resume.pdf'
      OR public.has_role(auth.uid(), 'admin')
      OR (name ~ '^[0-9a-f-]{36}/resume\.pdf$' AND public.can_view_resume(split_part(name, '/', 1)::uuid, auth.uid()))
    )
  );

-- ---------------------------------------------------------------------
-- 4. "Show my connections" off  =>  the number is hidden too, not only the list
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.connection_count(_user uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN auth.uid() IS NOT NULL AND auth.uid() = _user THEN
      (SELECT count(*)::integer FROM public.connections WHERE user_a = _user OR user_b = _user)
    WHEN coalesce((SELECT show_connections FROM public.privacy_settings WHERE user_id = _user), true) THEN
      (SELECT count(*)::integer FROM public.connections WHERE user_a = _user OR user_b = _user)
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.profile_counts(_user uuid)
RETURNS TABLE (posts bigint, connections bigint, projects bigint)
LANGUAGE sql STABLE AS $$
  SELECT
    (SELECT count(*) FROM public.posts p WHERE p.user_id = _user AND p.is_published),
    public.connection_count(_user)::bigint,
    (SELECT count(*) FROM public.ideas i WHERE i.user_id = _user AND i.is_published)
$$;
GRANT EXECUTE ON FUNCTION public.connection_count(uuid), public.profile_counts(uuid) TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. HackRadar: intentionally NOT touched
-- ---------------------------------------------------------------------
-- (An earlier draft of this batch locked every hackathon table to admins. That was withdrawn: HackRadar keeps its
-- original tables, data and access rules. If that draft was ever applied, run 20260922130000_restore_hackradar_access.sql.)

-- ---------------------------------------------------------------------
-- 6. The obsolete SeedShorts `subscriptions` table (kept, but private)
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.subscriptions') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Anyone can view subscriptions" ON public.subscriptions';
    EXECUTE 'DROP POLICY IF EXISTS "Authenticated users can subscribe" ON public.subscriptions';
    EXECUTE 'DROP POLICY IF EXISTS "Users can unsubscribe" ON public.subscriptions';
    EXECUTE 'DROP POLICY IF EXISTS "Subscribers read their own" ON public.subscriptions';
    EXECUTE 'DROP POLICY IF EXISTS "Subscribers delete their own" ON public.subscriptions';
    EXECUTE 'ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON public.subscriptions FROM anon';
    EXECUTE 'REVOKE INSERT, UPDATE ON public.subscriptions FROM authenticated';
    EXECUTE 'CREATE POLICY "Subscribers read their own" ON public.subscriptions FOR SELECT TO authenticated USING (auth.uid() = subscriber_id)';
    EXECUTE 'CREATE POLICY "Subscribers delete their own" ON public.subscriptions FOR DELETE TO authenticated USING (auth.uid() = subscriber_id)';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 7. Public sharing: one post / one short, for anyone with the link
-- ---------------------------------------------------------------------
-- Returns a row only if the CALLER may see it (a signed-out visitor: public post by a public, un-banned profile).
-- Missing, deleted, private and connections-only items all return nothing, so a link reveals nothing about them.
CREATE OR REPLACE FUNCTION public.get_public_post(_id uuid)
RETURNS TABLE (id uuid, user_id uuid, content_type text, media_url text, thumbnail_url text, caption text, description text,
               likes_count integer, comments_count integer, created_at timestamptz,
               author_name text, author_username text, author_avatar text, author_headline text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.user_id, p.content_type, p.media_url, p.thumbnail_url, p.caption, p.description,
         p.likes_count, p.comments_count, p.created_at,
         a.full_name, a.username, a.avatar_url, a.headline
  FROM public.posts p JOIN public.profiles a ON a.id = p.user_id
  WHERE p.id = _id AND p.is_published AND NOT coalesce(a.is_banned, false)
    AND public.can_view_item(p.user_id, p.visibility, auth.uid())
$$;

CREATE OR REPLACE FUNCTION public.get_public_short(_id uuid)
RETURNS TABLE (id uuid, creator_id uuid, video_url text, thumbnail_url text, title text, description text, category text,
               likes_count integer, comments_count integer, views_count integer, created_at timestamptz,
               author_name text, author_username text, author_avatar text, author_headline text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.id, s.creator_id, s.video_url, s.thumbnail_url, s.title, s.description, s.category,
         s.likes_count, s.comments_count, s.views_count, s.created_at,
         a.full_name, a.username, a.avatar_url, a.headline
  FROM public.shorts s JOIN public.profiles a ON a.id = s.creator_id
  WHERE s.id = _id AND s.is_published AND NOT coalesce(a.is_banned, false)
    AND public.can_view_item(s.creator_id, s.visibility, auth.uid())
$$;
REVOKE ALL ON FUNCTION public.get_public_post(uuid), public.get_public_short(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_post(uuid), public.get_public_short(uuid) TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 8. Notifications for likes and comments, created by the database
-- ---------------------------------------------------------------------
-- Likes used to be announced by the liker's browser (spoofable, silently skipped on a slow connection, and
-- repeated every time someone unliked and re-liked). Comments were never announced at all. Both are now
-- created here, once, honouring the recipient's notification settings (the drop_disabled_notification
-- trigger on the table applies on top).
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
