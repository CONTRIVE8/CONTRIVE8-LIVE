-- Profile redesign, Phase 1: data and security foundation.
--
-- Principle: "Discover first. Connect when there is a reason to."
--   * Viewing a PUBLIC profile and its PUBLIC content never requires a connection.
--   * Connection state only changes which ACTIONS you see (Connect / Accept / ...).
--   * Private things stay private: drafts, saved items, analytics, private posts.
--
-- Everything defaults to today's behaviour (public), so nothing changes for
-- existing users until they choose a stricter setting.

-- ---------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS cover_url text,
  ADD COLUMN IF NOT EXISTS education text,
  ADD COLUMN IF NOT EXISTS college text,
  ADD COLUMN IF NOT EXISTS branch text,
  ADD COLUMN IF NOT EXISTS profile_visibility text NOT NULL DEFAULT 'public';

ALTER TABLE public.posts  ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public';
ALTER TABLE public.shorts ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'public';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_visibility_check') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_visibility_check
      CHECK (profile_visibility IN ('public', 'private'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_about_length_check') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_about_length_check
      CHECK (char_length(coalesce(education, '')) <= 120
         AND char_length(coalesce(college, '')) <= 120
         AND char_length(coalesce(branch, '')) <= 120) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_cover_url_check') THEN
    -- only web links: never javascript:, data: etc.
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_cover_url_check
      CHECK (cover_url IS NULL OR cover_url ~* '^https?://') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'posts_visibility_check') THEN
    ALTER TABLE public.posts ADD CONSTRAINT posts_visibility_check
      CHECK (visibility IN ('public', 'connections', 'private'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shorts_visibility_check') THEN
    ALTER TABLE public.shorts ADD CONSTRAINT shorts_visibility_check
      CHECK (visibility IN ('public', 'connections', 'private'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_posts_user_published ON public.posts (user_id, created_at DESC) WHERE is_published;
CREATE INDEX IF NOT EXISTS idx_shorts_creator_published ON public.shorts (creator_id, created_at DESC) WHERE is_published;
CREATE INDEX IF NOT EXISTS idx_connections_user_a ON public.connections (user_a);
CREATE INDEX IF NOT EXISTS idx_connections_user_b ON public.connections (user_b);

-- ---------------------------------------------------------------------
-- 2. Who may see what (SECURITY DEFINER so they can read the tables whose own
--    policies call them without re-entering RLS)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.are_connected(_a uuid, _b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _a IS NOT NULL AND _b IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.connections
    WHERE (user_a = _a AND user_b = _b) OR (user_a = _b AND user_b = _a)
  )
$$;

-- A profile's public content is visible to everyone unless its owner made the
-- profile private; then only the owner and their connections see it.
CREATE OR REPLACE FUNCTION public.can_view_profile_content(_owner uuid, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (_viewer IS NOT NULL AND _owner = _viewer)
      OR coalesce((SELECT profile_visibility FROM public.profiles WHERE id = _owner), 'public') = 'public'
      OR public.are_connected(_owner, _viewer)
$$;

-- One item (post / short) with its own visibility on top of the profile's.
CREATE OR REPLACE FUNCTION public.can_view_item(_owner uuid, _visibility text, _viewer uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN _viewer IS NOT NULL AND _viewer = _owner THEN true
    WHEN _visibility = 'private' THEN false
    WHEN _visibility = 'connections' THEN public.are_connected(_owner, _viewer)
    ELSE public.can_view_profile_content(_owner, _viewer)
  END
$$;

DROP POLICY IF EXISTS "Anyone can view published posts" ON public.posts;
DROP POLICY IF EXISTS "Posts visible per visibility and profile privacy" ON public.posts;
CREATE POLICY "Posts visible per visibility and profile privacy" ON public.posts
  FOR SELECT USING (
    auth.uid() = user_id
    OR (is_published = true AND public.can_view_item(user_id, visibility, auth.uid()))
  );

DROP POLICY IF EXISTS "Anyone can view published shorts" ON public.shorts;
DROP POLICY IF EXISTS "Shorts visible per visibility and profile privacy" ON public.shorts;
CREATE POLICY "Shorts visible per visibility and profile privacy" ON public.shorts
  FOR SELECT USING (
    auth.uid() = creator_id
    OR (is_published = true AND public.can_view_item(creator_id, visibility, auth.uid()))
  );

-- ---------------------------------------------------------------------
-- 3. Connections: state, count and list for ANY profile
-- ---------------------------------------------------------------------
-- The connections table is (rightly) readable only by its two members, so a
-- visitor cannot count or list someone else's connections directly. These
-- functions expose exactly the public part, and nothing else.
CREATE OR REPLACE FUNCTION public.connection_state(_other uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR _other IS NULL THEN 'NONE'
    WHEN auth.uid() = _other THEN 'SELF'
    WHEN public.are_connected(auth.uid(), _other) THEN 'CONNECTED'
    WHEN EXISTS (SELECT 1 FROM public.connection_requests
                 WHERE sender_id = auth.uid() AND receiver_id = _other AND status = 'pending') THEN 'REQUEST_SENT'
    WHEN EXISTS (SELECT 1 FROM public.connection_requests
                 WHERE sender_id = _other AND receiver_id = auth.uid() AND status = 'pending') THEN 'REQUEST_RECEIVED'
    ELSE 'NONE'
  END
$$;

CREATE OR REPLACE FUNCTION public.connection_count(_user uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::integer FROM public.connections WHERE user_a = _user OR user_b = _user
$$;

-- Returns identity fields only (never email or phone), and only if the caller
-- may see this profile's content.
CREATE OR REPLACE FUNCTION public.list_connections(_user uuid, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS TABLE (id uuid, full_name text, username text, avatar_url text, headline text, connected_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.username, p.avatar_url, p.headline, c.created_at
  FROM public.connections c
  JOIN public.profiles p ON p.id = CASE WHEN c.user_a = _user THEN c.user_b ELSE c.user_a END
  WHERE (c.user_a = _user OR c.user_b = _user)
    AND NOT p.is_banned
    AND public.can_view_profile_content(_user, auth.uid())
  ORDER BY c.created_at DESC, p.id
  LIMIT least(greatest(coalesce(_limit, 50), 1), 100)
  OFFSET greatest(coalesce(_offset, 0), 0)
$$;

-- Requests used to be accepted from anyone, for anyone, any number of times -
-- including to yourself, someone you're already connected to, or someone who
-- has already sent YOU a request.
CREATE OR REPLACE FUNCTION public.validate_connection_request()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.sender_id = NEW.receiver_id THEN
    RAISE EXCEPTION 'You cannot connect with yourself' USING ERRCODE = '23514';
  END IF;
  IF public.are_connected(NEW.sender_id, NEW.receiver_id) THEN
    RAISE EXCEPTION 'You are already connected' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE status = 'pending'
      AND ((sender_id = NEW.sender_id AND receiver_id = NEW.receiver_id)
        OR (sender_id = NEW.receiver_id AND receiver_id = NEW.sender_id))
  ) THEN
    RAISE EXCEPTION 'A connection request is already pending between you' USING ERRCODE = '23514';
  END IF;

  -- The table is UNIQUE(sender_id, receiver_id), so an old request that is no
  -- longer pending would make a new one fail with a raw database error (and,
  -- after an "ignore", the Connect button would just break). Instead: if the
  -- person IGNORED the earlier request, the sender must wait 7 days (this also
  -- stops repeat-asking); otherwise clear the stale row so a fresh request can
  -- be made (e.g. after disconnecting).
  IF EXISTS (
    SELECT 1 FROM public.connection_requests
    WHERE sender_id = NEW.sender_id AND receiver_id = NEW.receiver_id
      AND status = 'declined'
      AND coalesce(updated_at, created_at) > now() - interval '7 days'
  ) THEN
    RAISE EXCEPTION 'This person has not accepted your earlier request. You can ask again after 7 days.' USING ERRCODE = '23514';
  END IF;
  DELETE FROM public.connection_requests
  WHERE sender_id = NEW.sender_id AND receiver_id = NEW.receiver_id AND status <> 'pending';
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_validate_connection_request ON public.connection_requests;
CREATE TRIGGER trg_validate_connection_request
  BEFORE INSERT ON public.connection_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_connection_request();

-- ---------------------------------------------------------------------
-- 4. The public profile, as one safe query
-- ---------------------------------------------------------------------
-- Visitors read profiles through this, not the raw table: it returns no email
-- or phone, and for a PRIVATE profile it returns only the identity card (name,
-- @username, photo, cover, headline) to people who aren't connected.
CREATE OR REPLACE FUNCTION public.get_profile(_id uuid DEFAULT NULL, _username text DEFAULT NULL)
RETURNS TABLE (
  id uuid, full_name text, username text, avatar_url text, cover_url text, headline text,
  profile_visibility text, is_verified boolean, is_mentor boolean, is_talent boolean, created_at timestamptz,
  can_view_content boolean,
  bio text, location text, education text, college text, branch text,
  skills text[], interests text[], tech_stack text[],
  website text, linkedin_url text, github_url text, twitter_url text, portfolio_url text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.username, p.avatar_url, p.cover_url, p.headline,
         p.profile_visibility, p.is_verified, p.is_mentor, p.is_talent, p.created_at,
         v.ok,
         CASE WHEN v.ok THEN p.bio END, CASE WHEN v.ok THEN p.location END,
         CASE WHEN v.ok THEN p.education END, CASE WHEN v.ok THEN p.college END, CASE WHEN v.ok THEN p.branch END,
         CASE WHEN v.ok THEN p.skills END, CASE WHEN v.ok THEN p.interests END, CASE WHEN v.ok THEN p.tech_stack END,
         CASE WHEN v.ok THEN p.website END, CASE WHEN v.ok THEN p.linkedin_url END, CASE WHEN v.ok THEN p.github_url END,
         CASE WHEN v.ok THEN p.twitter_url END, CASE WHEN v.ok THEN p.portfolio_url END
  FROM public.profiles p
  CROSS JOIN LATERAL (SELECT public.can_view_profile_content(p.id, auth.uid()) AS ok) v
  WHERE NOT p.is_banned
    AND (
      (_id IS NOT NULL AND p.id = _id)
      OR (_id IS NULL AND _username IS NOT NULL AND lower(p.username) = lower(ltrim(_username, '@')))
    )
$$;

-- Header numbers. SECURITY INVOKER on purpose: the post and project counts go
-- through row-level security, so a visitor is counted only what they can see.
CREATE OR REPLACE FUNCTION public.profile_counts(_user uuid)
RETURNS TABLE (posts bigint, connections bigint, projects bigint)
LANGUAGE sql STABLE AS $$
  SELECT
    (SELECT count(*) FROM public.posts p WHERE p.user_id = _user AND p.is_published),
    public.connection_count(_user)::bigint,
    (SELECT count(*) FROM public.ideas i WHERE i.user_id = _user AND i.is_published)
$$;

GRANT EXECUTE ON FUNCTION public.connection_state(uuid), public.connection_count(uuid),
  public.list_connections(uuid, integer, integer), public.get_profile(uuid, text),
  public.profile_counts(uuid) TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Achievements (new: the profile has an Achievements tab)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profile_achievements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR char_length(description) <= 500),
  achieved_on date,
  url text CHECK (url IS NULL OR (char_length(url) <= 300 AND url ~* '^https?://')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_profile_achievements_user ON public.profile_achievements (user_id, achieved_on DESC NULLS LAST, created_at DESC);
ALTER TABLE public.profile_achievements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Achievements follow profile visibility" ON public.profile_achievements;
CREATE POLICY "Achievements follow profile visibility" ON public.profile_achievements
  FOR SELECT USING (auth.uid() = user_id OR public.can_view_profile_content(user_id, auth.uid()));
DROP POLICY IF EXISTS "Users add their own achievements" ON public.profile_achievements;
CREATE POLICY "Users add their own achievements" ON public.profile_achievements
  FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users edit their own achievements" ON public.profile_achievements;
CREATE POLICY "Users edit their own achievements" ON public.profile_achievements
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users delete their own achievements" ON public.profile_achievements;
CREATE POLICY "Users delete their own achievements" ON public.profile_achievements
  FOR DELETE USING (auth.uid() = user_id);

-- ---------------------------------------------------------------------
-- 6. Profile analytics (PRIVATE to the owner)
-- ---------------------------------------------------------------------
-- Only profile views are tracked. Post impressions and search appearances are
-- not measured anywhere in the product, so they are not offered.
CREATE TABLE IF NOT EXISTS public.profile_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  viewed_on date NOT NULL DEFAULT current_date,
  UNIQUE (profile_id, viewer_id, viewed_on)
);
CREATE INDEX IF NOT EXISTS idx_profile_views_profile ON public.profile_views (profile_id, viewed_on DESC);
ALTER TABLE public.profile_views ENABLE ROW LEVEL SECURITY;

-- Readable by the profile's owner only. No INSERT/UPDATE/DELETE policies: the
-- only writer is record_profile_view() below, so views can't be forged.
DROP POLICY IF EXISTS "Owners read their own profile views" ON public.profile_views;
CREATE POLICY "Owners read their own profile views" ON public.profile_views
  FOR SELECT USING (auth.uid() = profile_id);

CREATE OR REPLACE FUNCTION public.record_profile_view(_profile uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- signed-in visitors only; you don't count as a view of yourself; once a day
  IF auth.uid() IS NULL OR _profile IS NULL OR auth.uid() = _profile THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _profile) THEN RETURN; END IF;
  INSERT INTO public.profile_views (profile_id, viewer_id) VALUES (_profile, auth.uid())
  ON CONFLICT (profile_id, viewer_id, viewed_on) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.my_profile_view_count(_days integer DEFAULT 30)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*) FROM public.profile_views
  WHERE profile_id = auth.uid() AND viewed_on > current_date - greatest(coalesce(_days, 30), 1)
$$;
GRANT EXECUTE ON FUNCTION public.record_profile_view(uuid), public.my_profile_view_count(integer) TO authenticated;

-- ---------------------------------------------------------------------
-- 7. Reporting a profile through the existing moderation table
-- ---------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    FOR c IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.content_reports'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%content_type%'
    LOOP
      EXECUTE format('ALTER TABLE public.content_reports DROP CONSTRAINT %I', c.conname);
    END LOOP;
    ALTER TABLE public.content_reports
      ADD CONSTRAINT content_reports_content_type_check
      CHECK (content_type IN ('post', 'short', 'comment', 'story', 'job', 'startup', 'group', 'profile'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.validate_profile_report()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.content_type = 'profile' AND auth.uid() IS NOT NULL THEN
    IF NEW.content_id = auth.uid() THEN
      RAISE EXCEPTION 'You cannot report yourself' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.content_id) THEN
      RAISE EXCEPTION 'That profile does not exist' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DO $$
BEGIN
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_validate_profile_report ON public.content_reports;
    CREATE TRIGGER trg_validate_profile_report
      BEFORE INSERT ON public.content_reports
      FOR EACH ROW EXECUTE FUNCTION public.validate_profile_report();
  END IF;
END $$;
