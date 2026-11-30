-- =====================================================================================================
-- CONTRIVER Mentor platform
--
--   1.  foundation        : role priority, helpers, notification types
--   2.  mentors           : settings columns, RLS repair (a user could insert THEMSELVES as a verified mentor), server-managed rating
--   3.  applications      : tightened insert, ONE transactional approve / reject function that also grants the `mentor` role
--   4.  requests          : guidance + mentorship requests (kept separate from sessions and relationships)
--   5.  mentorships       : many-to-many relationships, blocks, goals
--   6.  availability      : weekly hours, slot generation (timezone / DST aware)
--   7.  sessions          : booking state machine, no double-booking (exclusion constraint), participants, invitations, audit events
--   8.  meetings          : server-side join authorization, attendance, outcome reconciliation, chat
--   9.  feedback, reviews : mentor feedback + private notes, one review per completed session, server-computed rating
--   10. resources         : private storage bucket, shares
--   11. read APIs         : directory, profile, dashboards, lists
--   12. grants, storage, realtime
--
-- Safe to run more than once. Nothing is dropped or deleted (old policies on `mentors` / `mentor_applications` are replaced).
-- =====================================================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------------------------------
-- 1. Foundation
-- ---------------------------------------------------------------------------------------------------
-- A person can hold several roles (student + mentor). The app uses ONE "primary" role to choose a dashboard:
-- admin first, then mentor, then whatever they signed up as. (Before, it was simply the oldest role, which would
-- have kept an approved mentor on the student dashboard.)
DO $$
BEGIN
  IF to_regtype('public.app_role') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.get_user_role(_user_id uuid) RETURNS public.app_role
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $q$
        SELECT role FROM public.user_roles WHERE user_id = _user_id
        ORDER BY CASE role::text WHEN 'admin' THEN 0 WHEN 'mentor' THEN 1 ELSE 2 END, assigned_at ASC
        LIMIT 1
      $q$ $f$;
  END IF;
END $$;

-- notification types used by the mentor platform
DO $$
DECLARE c record; def text;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
                 AND pg_get_constraintdef(oid) NOT ILIKE '%''mentor_request''%'
  LOOP
    def := replace(c.d, 'ARRAY[', 'ARRAY[''mentor_request''::text, ''mentor_response''::text, ''mentorship''::text, ''mentor_session''::text, ''mentor_review''::text, ''mentor_resource''::text, ');
    IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''mentor_request'', ''mentor_response'', ''mentorship'', ''mentor_session'', ''mentor_review'', ''mentor_resource''))'); END IF;
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
  END LOOP;
END $$;

-- content reports may point at a mentor review
DO $$
DECLARE c record; def text;
BEGIN
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.content_reports'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%content_type%'
                   AND pg_get_constraintdef(oid) NOT ILIKE '%''mentor_review''%'
    LOOP
      def := replace(c.d, 'ARRAY[', 'ARRAY[''mentor_review''::text, ');
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''mentor_review''))'); END IF;
      EXECUTE format('ALTER TABLE public.content_reports DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.content_reports ADD CONSTRAINT %I %s', c.conname, def);
    END LOOP;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_i_is_admin(_u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _u IS NOT NULL AND coalesce(public.has_role(_u, 'admin'), false)
$$;

CREATE OR REPLACE FUNCTION public.mentor_i_tz_ok(_tz text) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT _tz IS NOT NULL AND EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = _tz) $$;

-- in-app notification; never lets a notification problem break the action that caused it
CREATE OR REPLACE FUNCTION public.mentor_i_notify(_to uuid, _type text, _title text, _message text, _target_type text, _target_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _to IS NULL THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
  VALUES (_to, CASE WHEN auth.uid() = _to THEN NULL ELSE auth.uid() END, _type, _title, left(_message, 300), _target_type, _target_id);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mentor notification failed: %', SQLERRM;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_i_person(_u uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'CONTRIVER member'),
                            'username', p.username, 'avatar_url', p.avatar_url, 'headline', p.headline)
  FROM public.profiles p WHERE p.id = _u
$$;

-- ---------------------------------------------------------------------------------------------------
-- 2. mentors
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.mentors
  ADD COLUMN IF NOT EXISTS specialization text,
  ADD COLUMN IF NOT EXISTS website_url text,
  ADD COLUMN IF NOT EXISTS accepts_guidance boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS accepts_mentees boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS max_active_mentees integer,
  ADD COLUMN IF NOT EXISTS direct_booking boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_confirm boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS session_formats text[] NOT NULL DEFAULT '{video,audio}',
  ADD COLUMN IF NOT EXISTS session_durations integer[] NOT NULL DEFAULT '{30,60}',
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS booking_window_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS min_notice_hours integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS buffer_minutes integer NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS max_group_size integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS allow_mentee_invites boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS followup_days integer NOT NULL DEFAULT 14;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mentors_settings_ranges') THEN
    ALTER TABLE public.mentors ADD CONSTRAINT mentors_settings_ranges CHECK (
      (max_active_mentees IS NULL OR max_active_mentees BETWEEN 1 AND 500)
      AND booking_window_days BETWEEN 1 AND 180 AND min_notice_hours BETWEEN 0 AND 168
      AND buffer_minutes BETWEEN 0 AND 120 AND max_group_size BETWEEN 1 AND 12 AND followup_days BETWEEN 3 AND 90
      AND (specialization IS NULL OR char_length(specialization) <= 120)
      AND (website_url IS NULL OR website_url ~* '^https?://')
      AND (linkedin_url IS NULL OR linkedin_url ~* '^https?://')
      AND (bio IS NULL OR char_length(bio) <= 3000)) NOT VALID;
  END IF;
END $$;

-- list-type settings can't use a sub-select in a CHECK, so a trigger validates them
CREATE OR REPLACE FUNCTION public.mentor_i_validate_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.mentor_i_tz_ok(NEW.timezone) THEN RAISE EXCEPTION 'Unknown time zone: %', NEW.timezone USING ERRCODE = '22023'; END IF;
  IF NEW.session_formats IS NULL OR cardinality(NEW.session_formats) = 0 OR NOT (NEW.session_formats <@ ARRAY['video','audio']) THEN
    RAISE EXCEPTION 'Session formats must be video and/or audio' USING ERRCODE = '22023'; END IF;
  IF NEW.session_durations IS NULL OR cardinality(NEW.session_durations) = 0 OR NOT (NEW.session_durations <@ ARRAY[15,30,45,60,90,120]) THEN
    RAISE EXCEPTION 'Session durations must be chosen from 15, 30, 45, 60, 90 or 120 minutes' USING ERRCODE = '22023'; END IF;
  IF (TG_OP = 'INSERT' OR NEW.availability IS DISTINCT FROM OLD.availability) AND NEW.availability IS NOT NULL AND NEW.availability NOT IN ('available', 'busy', 'unavailable') THEN
    RAISE EXCEPTION 'Availability must be available, busy or unavailable' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_mentor_validate_settings ON public.mentors;
CREATE TRIGGER trg_mentor_validate_settings BEFORE INSERT OR UPDATE ON public.mentors
  FOR EACH ROW EXECUTE FUNCTION public.mentor_i_validate_settings();

-- Old policy "Users can manage their mentor profile" was FOR ALL with no WITH CHECK: anyone could INSERT their own
-- mentors row with is_verified = true (and edit their own rating). Replace it. Nobody writes `mentors` from the browser
-- except the mentor editing their own public fields (column grants below); rows are created by the approval function.
DROP POLICY IF EXISTS "Users can manage their mentor profile" ON public.mentors;
DROP POLICY IF EXISTS "Mentors edit their own profile" ON public.mentors;
CREATE POLICY "Mentors edit their own profile" ON public.mentors FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND is_verified) WITH CHECK (auth.uid() = user_id AND is_verified);
REVOKE INSERT, UPDATE, DELETE ON public.mentors FROM anon, authenticated;
GRANT UPDATE (expertise, bio, years_experience, linkedin_url, website_url, specialization, availability, accepts_guidance, accepts_mentees,
              max_active_mentees, direct_booking, auto_confirm, session_formats, session_durations, timezone, booking_window_days,
              min_notice_hours, buffer_minutes, max_group_size, allow_mentee_invites, followup_days)
  ON public.mentors TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 3. Applications and approval
-- ---------------------------------------------------------------------------------------------------
-- one open application per person
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentor_applications_one_pending ON public.mentor_applications (user_id) WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.mentor_can_apply() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = auth.uid() AND m.is_verified)
     AND NOT EXISTS (SELECT 1 FROM public.mentor_applications a WHERE a.user_id = auth.uid() AND a.status = 'pending')
     AND NOT coalesce((SELECT is_banned FROM public.profiles WHERE id = auth.uid()), false)
$$;

-- An applicant may only create a PENDING application of their own (before, they could insert one already "approved").
DROP POLICY IF EXISTS "Users can create applications" ON public.mentor_applications;
DROP POLICY IF EXISTS "Applicants create pending applications" ON public.mentor_applications;
CREATE POLICY "Applicants create pending applications" ON public.mentor_applications FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND status = 'pending' AND admin_feedback IS NULL AND reviewed_by IS NULL AND reviewed_at IS NULL
              AND public.mentor_can_apply()
              AND char_length(bio) BETWEEN 20 AND 3000 AND char_length(motivation) BETWEEN 20 AND 3000
              AND cardinality(expertise_areas) BETWEEN 1 AND 12 AND years_experience BETWEEN 0 AND 70);
-- Reviews go through admin_review_mentor_application() so that approval is one transaction. No direct UPDATE any more.
DROP POLICY IF EXISTS "Admins can update applications" ON public.mentor_applications;
REVOKE UPDATE, DELETE ON public.mentor_applications FROM anon, authenticated;

-- Approve or reject, as ONE transaction: application status, mentor profile, verified flag, profiles.is_mentor,
-- the `mentor` role, reviewer + timestamps, feedback, notification. Anything failing rolls everything back.
CREATE OR REPLACE FUNCTION public.admin_review_mentor_application(_application_id uuid, _approve boolean, _feedback text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  a public.mentor_applications;
  fb text := nullif(btrim(coalesce(_feedback, '')), '');
BEGIN
  IF uid IS NULL OR NOT public.mentor_i_is_admin(uid) THEN RAISE EXCEPTION 'Only admins can review mentor applications' USING ERRCODE = '42501'; END IF;
  IF fb IS NOT NULL AND char_length(fb) > 2000 THEN RAISE EXCEPTION 'Feedback is too long (2000 characters at most)'; END IF;
  SELECT * INTO a FROM public.mentor_applications WHERE id = _application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  IF a.user_id = uid THEN RAISE EXCEPTION 'You cannot review your own application' USING ERRCODE = '42501'; END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'This application was already %', a.status USING ERRCODE = '55000'; END IF;

  IF _approve THEN
    UPDATE public.mentor_applications SET status = 'approved', admin_feedback = fb, reviewed_by = uid, reviewed_at = now() WHERE id = a.id;
    INSERT INTO public.mentors (user_id, expertise, bio, years_experience, linkedin_url, is_verified, verified_at)
    VALUES (a.user_id, a.expertise_areas, a.bio, a.years_experience, a.linkedin_url, true, now())
    ON CONFLICT (user_id) DO UPDATE SET expertise = EXCLUDED.expertise, bio = EXCLUDED.bio, years_experience = EXCLUDED.years_experience,
      linkedin_url = EXCLUDED.linkedin_url, is_verified = true, verified_at = coalesce(public.mentors.verified_at, now()), updated_at = now();
    UPDATE public.profiles SET is_mentor = true WHERE id = a.user_id;
    INSERT INTO public.user_roles (user_id, role) SELECT a.user_id, 'mentor'
      WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = a.user_id AND r.role::text = 'mentor');
    PERFORM public.mentor_i_notify(a.user_id, 'mentor_approved', 'Mentor application approved',
      'Congratulations! You are now a verified CONTRIVER mentor.' || CASE WHEN fb IS NOT NULL THEN ' Note from the team: ' || fb ELSE '' END, 'mentor_home', a.id);
  ELSE
    IF fb IS NULL THEN RAISE EXCEPTION 'Please give a reason so the applicant knows what to improve'; END IF;
    UPDATE public.mentor_applications SET status = 'rejected', admin_feedback = fb, reviewed_by = uid, reviewed_at = now() WHERE id = a.id;
    PERFORM public.mentor_i_notify(a.user_id, 'mentor_rejected', 'Mentor application update',
      'Your mentor application was not approved. Reason: ' || fb || ' You can apply again.', 'mentor_apply', a.id);
  END IF;
  RETURN jsonb_build_object('id', a.id, 'status', CASE WHEN _approve THEN 'approved' ELSE 'rejected' END, 'user_id', a.user_id);
END $$;

-- Existing mentors that were approved before this fix have the flag but not the role. Give them the role (additive; nothing removed).
INSERT INTO public.user_roles (user_id, role)
SELECT m.user_id, 'mentor' FROM public.mentors m
 WHERE m.is_verified AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = m.user_id AND r.role::text = 'mentor')
   AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = m.user_id);
UPDATE public.profiles p SET is_mentor = true FROM public.mentors m WHERE m.user_id = p.id AND m.is_verified AND NOT coalesce(p.is_mentor, false);

-- ---------------------------------------------------------------------------------------------------
-- 4. Requests (guidance + mentorship) -- distinct from sessions and relationships
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('guidance', 'mentorship')),
  requester_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  subject text NOT NULL CHECK (char_length(btrim(subject)) BETWEEN 3 AND 140),
  message text NOT NULL CHECK (char_length(btrim(message)) BETWEEN 10 AND 4000),
  area text CHECK (area IS NULL OR char_length(area) <= 120),
  project text CHECK (project IS NULL OR char_length(project) <= 600),
  intent text NOT NULL DEFAULT 'brief' CHECK (intent IN ('brief', 'ongoing', 'session')),
  preferred_format text CHECK (preferred_format IS NULL OR preferred_format IN ('chat', 'video', 'audio')),
  links text[] NOT NULL DEFAULT '{}' CHECK (cardinality(links) <= 5),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'responded', 'accepted', 'declined', 'withdrawn', 'closed')),
  response text CHECK (response IS NULL OR char_length(response) <= 2000),
  responded_at timestamptz,
  mentorship_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentor_requests_one_pending ON public.mentor_requests (requester_id, mentor_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_mentor_requests_mentor ON public.mentor_requests (mentor_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mentor_requests_requester ON public.mentor_requests (requester_id, created_at DESC);
ALTER TABLE public.mentor_requests ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------------
-- 5. Mentorships (many per student, many per mentor), blocks
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentorships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  mentee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  goals text CHECK (goals IS NULL OR char_length(goals) <= 2000),
  project text CHECK (project IS NULL OR char_length(project) <= 600),
  origin_request_id uuid REFERENCES public.mentor_requests(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  end_reason text CHECK (end_reason IS NULL OR char_length(end_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentorships_one_active ON public.mentorships (mentor_id, mentee_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_mentorships_mentee ON public.mentorships (mentee_id, status);
CREATE INDEX IF NOT EXISTS idx_mentorships_mentor ON public.mentorships (mentor_id, status);
ALTER TABLE public.mentorships ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mentor_requests_mentorship_fk') THEN
    ALTER TABLE public.mentor_requests ADD CONSTRAINT mentor_requests_mentorship_fk FOREIGN KEY (mentorship_id) REFERENCES public.mentorships(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mentor_blocks (
  mentor_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text CHECK (reason IS NULL OR char_length(reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mentor_user_id, blocked_user_id),
  CHECK (mentor_user_id <> blocked_user_id)
);
ALTER TABLE public.mentor_blocks ENABLE ROW LEVEL SECURITY;

-- who is the caller as a mentor? (raises if they are not an active, verified mentor)
CREATE OR REPLACE FUNCTION public.mentor_i_me() RETURNS public.mentors
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM public.mentors WHERE user_id = auth.uid() AND is_verified;
  IF NOT FOUND OR coalesce((SELECT is_banned FROM public.profiles WHERE id = auth.uid()), false) THEN
    RAISE EXCEPTION 'Only verified mentors can do this' USING ERRCODE = '42501'; END IF;
  RETURN m;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_i_uid() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Please sign in' USING ERRCODE = '42501'; END IF;
  IF coalesce((SELECT is_banned FROM public.profiles WHERE id = auth.uid()), false) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  RETURN auth.uid();
END $$;

CREATE OR REPLACE FUNCTION public.mentor_i_blocked(_mentor_user uuid, _other uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.mentor_blocks b WHERE b.mentor_user_id = _mentor_user AND b.blocked_user_id = _other)
$$;

-- safe links: https/http only, trimmed, max 5
CREATE OR REPLACE FUNCTION public.mentor_i_clean_links(_links text[]) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE l text; out text[] := '{}';
BEGIN
  IF _links IS NULL THEN RETURN out; END IF;
  FOREACH l IN ARRAY _links LOOP
    l := btrim(l);
    IF l = '' THEN CONTINUE; END IF;
    IF char_length(l) > 300 OR l !~* '^https?://[^\s]+$' THEN RAISE EXCEPTION 'Links must start with http:// or https:// (300 characters at most)'; END IF;
    out := out || l;
  END LOOP;
  IF cardinality(out) > 5 THEN RAISE EXCEPTION 'You can add up to 5 links'; END IF;
  RETURN out;
END $$;

-- ---- create a request ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_create_request(
  _mentor_id uuid, _kind text, _subject text, _message text, _area text DEFAULT NULL, _project text DEFAULT NULL,
  _intent text DEFAULT 'brief', _format text DEFAULT NULL, _links text[] DEFAULT '{}')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); m public.mentors; rid uuid; nm text; active_n integer;
BEGIN
  SELECT * INTO m FROM public.mentors WHERE id = _mentor_id AND is_verified;
  IF NOT FOUND THEN RAISE EXCEPTION 'That mentor is not available'; END IF;
  IF m.user_id = uid THEN RAISE EXCEPTION 'You cannot send a request to yourself'; END IF;
  IF coalesce((SELECT is_banned FROM public.profiles WHERE id = m.user_id), false) THEN RAISE EXCEPTION 'That mentor is not available'; END IF;
  IF _kind NOT IN ('guidance', 'mentorship') THEN RAISE EXCEPTION 'Unknown request type'; END IF;
  IF public.mentor_i_blocked(m.user_id, uid) THEN RAISE EXCEPTION 'This mentor is not accepting requests from you'; END IF;
  IF _kind = 'guidance' AND NOT m.accepts_guidance THEN RAISE EXCEPTION 'This mentor is not taking guidance questions right now'; END IF;
  IF _kind = 'mentorship' THEN
    IF NOT m.accepts_mentees THEN RAISE EXCEPTION 'This mentor is not accepting new mentees right now'; END IF;
    IF EXISTS (SELECT 1 FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = uid AND status = 'active') THEN
      RAISE EXCEPTION 'You are already mentored by this person'; END IF;
    IF m.max_active_mentees IS NOT NULL THEN
      SELECT count(*) INTO active_n FROM public.mentorships WHERE mentor_id = m.id AND status = 'active';
      IF active_n >= m.max_active_mentees THEN RAISE EXCEPTION 'This mentor has no free mentee places right now'; END IF;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.mentor_requests WHERE requester_id = uid AND mentor_id = m.id AND kind = _kind AND status = 'pending') THEN
    RAISE EXCEPTION 'You already have a pending % request with this mentor', _kind USING ERRCODE = '23505'; END IF;
  IF (SELECT count(*) FROM public.mentor_requests WHERE requester_id = uid AND status = 'pending') >= 15 THEN
    RAISE EXCEPTION 'You have 15 requests waiting for an answer. Please wait for replies or withdraw some.'; END IF;

  INSERT INTO public.mentor_requests (kind, requester_id, mentor_id, subject, message, area, project, intent, preferred_format, links)
  VALUES (_kind, uid, m.id, btrim(_subject), btrim(_message), nullif(btrim(coalesce(_area, '')), ''), nullif(btrim(coalesce(_project, '')), ''),
          coalesce(_intent, 'brief'), _format, public.mentor_i_clean_links(_links))
  RETURNING id INTO rid;
  SELECT coalesce(nullif(btrim(full_name), ''), 'Someone') INTO nm FROM public.profiles WHERE id = uid;
  PERFORM public.mentor_i_notify(m.user_id, 'mentor_request',
    CASE WHEN _kind = 'guidance' THEN 'New guidance request' ELSE 'New mentorship request' END,
    nm || ': ' || btrim(_subject), 'mentor_request_in', rid);
  RETURN rid;
END $$;

-- ---- mentor answers a request ---------------------------------------------------------------------
-- _action: respond (answered, no relationship) | accept (ongoing mentorship begins) | decline | close
CREATE OR REPLACE FUNCTION public.mentor_respond_request(_request_id uuid, _action text, _response text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); r public.mentor_requests; resp text := nullif(btrim(coalesce(_response, '')), ''); msid uuid; active_n integer;
BEGIN
  IF resp IS NOT NULL AND char_length(resp) > 2000 THEN RAISE EXCEPTION 'Your reply is too long (2000 characters at most)'; END IF;
  SELECT * INTO r FROM public.mentor_requests WHERE id = _request_id AND mentor_id = m.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF _action NOT IN ('respond', 'accept', 'decline', 'close') THEN RAISE EXCEPTION 'Unknown action'; END IF;

  IF _action = 'close' THEN
    IF r.status NOT IN ('responded', 'accepted') THEN RAISE EXCEPTION 'Only answered requests can be closed'; END IF;
    UPDATE public.mentor_requests SET status = 'closed', updated_at = now() WHERE id = r.id;
    RETURN jsonb_build_object('id', r.id, 'status', 'closed');
  END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'This request was already %', r.status USING ERRCODE = '55000'; END IF;
  IF _action = 'respond' AND resp IS NULL THEN RAISE EXCEPTION 'Write a short reply first'; END IF;

  IF _action = 'accept' THEN
    IF public.mentor_i_blocked(m.user_id, r.requester_id) THEN RAISE EXCEPTION 'You have blocked this person'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = r.requester_id AND status = 'active') THEN
      IF m.max_active_mentees IS NOT NULL THEN
        SELECT count(*) INTO active_n FROM public.mentorships WHERE mentor_id = m.id AND status = 'active';
        IF active_n >= m.max_active_mentees THEN RAISE EXCEPTION 'You have reached your limit of % active mentees. Raise it in Availability & settings first.', m.max_active_mentees; END IF;
      END IF;
      INSERT INTO public.mentorships (mentor_id, mentee_id, goals, project, origin_request_id)
      VALUES (m.id, r.requester_id, left(r.message, 2000), r.project, r.id) RETURNING id INTO msid;
    ELSE
      SELECT id INTO msid FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = r.requester_id AND status = 'active';
    END IF;
    UPDATE public.mentor_requests SET status = 'accepted', response = resp, responded_at = now(), mentorship_id = msid, updated_at = now() WHERE id = r.id;
    PERFORM public.mentor_i_notify(r.requester_id, 'mentor_response', 'Mentorship accepted',
      coalesce(public.mentor_i_person(m.user_id)->>'name', 'A mentor') || ' accepted your request. Say hello and book a session.', 'mentor_request_out', r.id);
  ELSIF _action = 'respond' THEN
    UPDATE public.mentor_requests SET status = 'responded', response = resp, responded_at = now(), updated_at = now() WHERE id = r.id;
    PERFORM public.mentor_i_notify(r.requester_id, 'mentor_response', 'Your guidance request was answered',
      coalesce(public.mentor_i_person(m.user_id)->>'name', 'A mentor') || ' replied to "' || r.subject || '".', 'mentor_request_out', r.id);
  ELSE
    UPDATE public.mentor_requests SET status = 'declined', response = resp, responded_at = now(), updated_at = now() WHERE id = r.id;
    PERFORM public.mentor_i_notify(r.requester_id, 'mentor_response', 'Request declined',
      coalesce(public.mentor_i_person(m.user_id)->>'name', 'A mentor') || ' could not take "' || r.subject || '" this time.', 'mentor_request_out', r.id);
  END IF;
  RETURN jsonb_build_object('id', r.id, 'status', (SELECT status FROM public.mentor_requests WHERE id = r.id), 'mentorship_id', msid);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_withdraw_request(_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); r public.mentor_requests;
BEGIN
  SELECT * INTO r FROM public.mentor_requests WHERE id = _request_id AND requester_id = uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'Only a waiting request can be withdrawn'; END IF;
  UPDATE public.mentor_requests SET status = 'withdrawn', updated_at = now() WHERE id = r.id;
  RETURN jsonb_build_object('id', r.id, 'status', 'withdrawn');
END $$;

-- ---- mentorship lifecycle ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_end_mentorship(_mentorship_id uuid, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); ms public.mentorships; mu uuid; other uuid; why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF why IS NOT NULL AND char_length(why) > 500 THEN RAISE EXCEPTION 'Reason is too long (500 characters at most)'; END IF;
  SELECT * INTO ms FROM public.mentorships WHERE id = _mentorship_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Mentorship not found'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = ms.mentor_id;
  IF uid NOT IN (mu, ms.mentee_id) THEN RAISE EXCEPTION 'Mentorship not found'; END IF;
  IF ms.status <> 'active' THEN RAISE EXCEPTION 'This mentorship has already ended'; END IF;
  UPDATE public.mentorships SET status = 'ended', ended_at = now(), ended_by = uid, end_reason = why WHERE id = ms.id;
  other := CASE WHEN uid = mu THEN ms.mentee_id ELSE mu END;
  PERFORM public.mentor_i_notify(other, 'mentorship', 'Mentorship ended',
    coalesce(public.mentor_i_person(uid)->>'name', 'Your mentor/mentee') || ' ended your mentorship.', CASE WHEN other = mu THEN 'mentorship_in' ELSE 'mentorship_out' END, ms.id);
  RETURN jsonb_build_object('id', ms.id, 'status', 'ended');
END $$;

CREATE OR REPLACE FUNCTION public.mentor_set_mentorship_goals(_mentorship_id uuid, _goals text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); g text := nullif(btrim(coalesce(_goals, '')), '');
BEGIN
  IF g IS NOT NULL AND char_length(g) > 2000 THEN RAISE EXCEPTION 'Goals are too long (2000 characters at most)'; END IF;
  UPDATE public.mentorships SET goals = g WHERE id = _mentorship_id AND mentor_id = m.id AND status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Mentorship not found'; END IF;
  RETURN jsonb_build_object('id', _mentorship_id, 'goals', g);
END $$;

-- ---- blocking ---------------------------------------------------------------------------------------
-- Blocking stops new requests, bookings and invitations, ends the mentorship, and clears what is waiting.
CREATE OR REPLACE FUNCTION public.mentor_block_user(_user_id uuid, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); s record;
BEGIN
  IF _user_id = m.user_id THEN RAISE EXCEPTION 'You cannot block yourself'; END IF;
  IF _reason IS NOT NULL AND char_length(_reason) > 500 THEN RAISE EXCEPTION 'Reason is too long (500 characters at most)'; END IF;
  INSERT INTO public.mentor_blocks (mentor_user_id, blocked_user_id, reason) VALUES (m.user_id, _user_id, nullif(btrim(coalesce(_reason, '')), ''))
    ON CONFLICT DO NOTHING;
  UPDATE public.mentor_requests SET status = 'declined', responded_at = now(), updated_at = now()
    WHERE mentor_id = m.id AND requester_id = _user_id AND status = 'pending';
  UPDATE public.mentorships SET status = 'ended', ended_at = now(), ended_by = m.user_id, end_reason = 'Blocked by mentor'
    WHERE mentor_id = m.id AND mentee_id = _user_id AND status = 'active';
  FOR s IN SELECT id FROM public.mentor_sessions WHERE mentor_id = m.id AND created_by = _user_id AND status IN ('requested', 'confirmed') AND starts_at > now() LOOP
    PERFORM public.mentor_i_cancel_session(s.id, m.user_id, 'The mentor is no longer available to you', true);
  END LOOP;
  RETURN jsonb_build_object('blocked', _user_id);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_unblock_user(_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  DELETE FROM public.mentor_blocks WHERE mentor_user_id = uid AND blocked_user_id = _user_id;
  RETURN jsonb_build_object('unblocked', _user_id);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_list_blocks() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(public.mentor_i_person(b.blocked_user_id) || jsonb_build_object('reason', b.reason, 'blocked_at', b.created_at) ORDER BY b.created_at DESC)
                   FROM public.mentor_blocks b WHERE b.mentor_user_id = uid), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Availability (weekly hours in the MENTOR's time zone; real instants are computed per date, so DST is handled)
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),     -- 0 = Sunday ... 6 = Saturday (same as extract(dow))
  start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
  end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440),
  CHECK (end_minute > start_minute)
);
CREATE INDEX IF NOT EXISTS idx_mentor_availability_mentor ON public.mentor_availability (mentor_id, weekday);
ALTER TABLE public.mentor_availability ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------------------------------
-- 7. Sessions
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mentorship_id uuid REFERENCES public.mentorships(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 140),
  agenda text CHECK (agenda IS NULL OR char_length(agenda) <= 2000),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'UTC',
  format text NOT NULL DEFAULT 'video' CHECK (format IN ('video', 'audio')),
  capacity integer NOT NULL DEFAULT 1 CHECK (capacity BETWEEN 1 AND 12),   -- how many people besides the mentor
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'live', 'completed', 'declined', 'cancelled', 'no_show', 'failed')),
  decision_note text CHECK (decision_note IS NULL OR char_length(decision_note) <= 1000),
  cancel_reason text CHECK (cancel_reason IS NULL OR char_length(cancel_reason) <= 500),
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  meeting_room text UNIQUE,
  allow_invites boolean NOT NULL DEFAULT false,
  waiting_room boolean NOT NULL DEFAULT false,
  participants_can_share boolean NOT NULL DEFAULT true,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at - starts_at BETWEEN interval '15 minutes' AND interval '120 minutes'),
  CHECK (status NOT IN ('confirmed', 'live', 'completed') OR meeting_room IS NOT NULL OR status = 'completed'),
  -- the mentor can never have two confirmed / live sessions that overlap, whatever the race
  CONSTRAINT mentor_sessions_no_overlap EXCLUDE USING gist (mentor_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status IN ('confirmed', 'live'))
);
CREATE INDEX IF NOT EXISTS idx_mentor_sessions_mentor ON public.mentor_sessions (mentor_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_mentor_sessions_creator ON public.mentor_sessions (created_by, starts_at);
CREATE INDEX IF NOT EXISTS idx_mentor_sessions_status ON public.mentor_sessions (status, starts_at);
ALTER TABLE public.mentor_sessions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.mentor_session_participants (
  session_id uuid NOT NULL REFERENCES public.mentor_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'participant' CHECK (role IN ('host', 'cohost', 'participant')),
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('invited', 'requested', 'accepted', 'declined', 'removed')),
  admitted boolean NOT NULL DEFAULT true,
  invited_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_mentor_session_participants_user ON public.mentor_session_participants (user_id, status);
ALTER TABLE public.mentor_session_participants ENABLE ROW LEVEL SECURITY;

-- audit trail + attendance evidence
CREATE TABLE IF NOT EXISTS public.mentor_session_events (
  id bigserial PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES public.mentor_sessions(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  event text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mentor_session_events ON public.mentor_session_events (session_id, at);
ALTER TABLE public.mentor_session_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.mentor_session_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.mentor_sessions(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mentor_session_messages ON public.mentor_session_messages (session_id, created_at);
ALTER TABLE public.mentor_session_messages ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.mentor_i_log(_session uuid, _user uuid, _event text, _detail jsonb DEFAULT '{}'::jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.mentor_session_events (session_id, user_id, event, detail) VALUES (_session, _user, _event, coalesce(_detail, '{}'::jsonb))
$$;

-- who may see / join a session (host, co-host, accepted participant)
CREATE OR REPLACE FUNCTION public.mentor_i_session_role(_session uuid, _u uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.role FROM public.mentor_session_participants p WHERE p.session_id = _session AND p.user_id = _u AND p.status = 'accepted'
$$;
CREATE OR REPLACE FUNCTION public.mentor_i_in_session(_session uuid, _u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _u IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = _session AND p.user_id = _u AND p.status IN ('accepted', 'invited', 'requested'))
    OR EXISTS (SELECT 1 FROM public.mentor_sessions s JOIN public.mentors m ON m.id = s.mentor_id WHERE s.id = _session AND m.user_id = _u)
    OR public.mentor_i_is_admin(_u))
$$;

-- people who actually joined (attendance evidence)
CREATE OR REPLACE FUNCTION public.mentor_i_attendance(_session uuid) RETURNS TABLE (host_attended boolean, others integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(bool_or(p.role IN ('host', 'cohost')), false), count(DISTINCT e.user_id) FILTER (WHERE p.role = 'participant')::integer
  FROM (SELECT DISTINCT user_id FROM public.mentor_session_events WHERE session_id = _session AND event = 'joined') e
  JOIN public.mentor_session_participants p ON p.session_id = _session AND p.user_id = e.user_id
$$;

-- state machine: the only legal moves. Browsers can't update this table at all; this protects against mistakes in server code too.
CREATE OR REPLACE FUNCTION public.mentor_i_session_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE ok boolean; att record;
BEGIN
  IF NEW.mentor_id <> OLD.mentor_id OR NEW.created_by <> OLD.created_by OR NEW.capacity <> OLD.capacity THEN
    RAISE EXCEPTION 'A session''s mentor, booker and capacity cannot be changed' USING ERRCODE = '42501'; END IF;
  IF NEW.status <> OLD.status THEN
    ok := CASE OLD.status
      WHEN 'requested' THEN NEW.status IN ('confirmed', 'declined', 'cancelled')
      WHEN 'confirmed' THEN NEW.status IN ('requested', 'live', 'cancelled', 'no_show', 'failed')
      WHEN 'live' THEN NEW.status IN ('completed', 'no_show', 'failed')
      ELSE false END;
    IF NOT ok THEN RAISE EXCEPTION 'A session cannot go from % to %', OLD.status, NEW.status USING ERRCODE = '55000'; END IF;
    IF NEW.status = 'completed' THEN
      SELECT * INTO att FROM public.mentor_i_attendance(NEW.id);
      IF NOT (att.host_attended AND att.others >= 1) THEN
        RAISE EXCEPTION 'A session can only be completed when the mentor and at least one participant actually joined' USING ERRCODE = '55000'; END IF;
    END IF;
  END IF;
  IF (NEW.starts_at <> OLD.starts_at OR NEW.ends_at <> OLD.ends_at) AND NOT (OLD.status IN ('requested', 'confirmed') AND NEW.status IN ('requested', 'confirmed')) THEN
    RAISE EXCEPTION 'Only a waiting or confirmed session can be moved' USING ERRCODE = '55000'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_mentor_session_guard ON public.mentor_sessions;
CREATE TRIGGER trg_mentor_session_guard BEFORE UPDATE ON public.mentor_sessions FOR EACH ROW EXECUTE FUNCTION public.mentor_i_session_guard();

-- ---- slots ------------------------------------------------------------------------------------------
-- Bookable start times for one duration. Rules: inside the weekly hours (in the mentor's zone), at least `min_notice_hours`
-- from now, inside the booking window, not touching a confirmed / live session (plus the buffer).
CREATE OR REPLACE FUNCTION public.mentor_i_slots(_mentor_id uuid, _from date, _to date, _duration integer)
RETURNS SETOF timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors; d date; r record; t integer; s timestamptz; local_ts timestamp; lo timestamptz; hi timestamptz;
BEGIN
  SELECT * INTO m FROM public.mentors WHERE id = _mentor_id AND is_verified;
  IF NOT FOUND OR m.availability = 'unavailable' THEN RETURN; END IF;
  lo := now() + make_interval(hours => m.min_notice_hours);
  hi := now() + make_interval(days => m.booking_window_days);
  FOR d IN SELECT g::date FROM generate_series(_from::timestamp, _to::timestamp, interval '1 day') g LOOP
    FOR r IN SELECT * FROM public.mentor_availability a WHERE a.mentor_id = m.id AND a.weekday = extract(dow FROM d)::integer ORDER BY a.start_minute LOOP
      t := r.start_minute;
      WHILE t + _duration <= r.end_minute LOOP
        local_ts := d::timestamp + make_interval(mins => t);
        s := local_ts AT TIME ZONE m.timezone;
        -- a local time skipped by a clock change doesn't exist: the round trip tells us
        IF (s AT TIME ZONE m.timezone) = local_ts AND s >= lo AND s <= hi
           AND NOT EXISTS (SELECT 1 FROM public.mentor_sessions x WHERE x.mentor_id = m.id AND x.status IN ('confirmed', 'live')
                           AND tstzrange(x.starts_at - make_interval(mins => m.buffer_minutes), x.ends_at + make_interval(mins => m.buffer_minutes), '[)')
                               && tstzrange(s, s + make_interval(mins => _duration), '[)')) THEN
          RETURN NEXT s;
        END IF;
        t := t + _duration + m.buffer_minutes;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_available_slots(_mentor_id uuid, _from date, _to date, _duration integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); m public.mentors;
BEGIN
  SELECT * INTO m FROM public.mentors WHERE id = _mentor_id AND is_verified;
  IF NOT FOUND THEN RAISE EXCEPTION 'That mentor is not available'; END IF;
  IF _to < _from OR _to - _from > 31 THEN RAISE EXCEPTION 'Choose a range of at most 31 days'; END IF;
  IF NOT (_duration = ANY (m.session_durations)) THEN RAISE EXCEPTION 'This mentor does not offer % minute sessions', _duration; END IF;
  IF public.mentor_i_blocked(m.user_id, uid) OR NOT m.direct_booking THEN
    RETURN jsonb_build_object('timezone', m.timezone, 'slots', '[]'::jsonb, 'bookable', false);
  END IF;
  RETURN jsonb_build_object('timezone', m.timezone, 'bookable', true, 'duration', _duration,
    'slots', coalesce((SELECT jsonb_agg(s ORDER BY s) FROM public.mentor_i_slots(m.id, _from, _to, _duration) s), '[]'::jsonb));
END $$;

-- ---- availability editing ---------------------------------------------------------------------------
-- _rules: [{"weekday":1,"start":"09:00","end":"12:00"}, ...]  (mentor's own time zone). Replaces the whole week.
CREATE OR REPLACE FUNCTION public.mentor_save_availability(_rules jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); r jsonb; wd integer; s integer; e integer; seen int4range[] := '{}'; rg int4range; x int4range;
BEGIN
  IF _rules IS NULL OR jsonb_typeof(_rules) <> 'array' THEN RAISE EXCEPTION 'Availability must be a list'; END IF;
  IF jsonb_array_length(_rules) > 28 THEN RAISE EXCEPTION 'Up to 28 time ranges are allowed'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(_rules) LOOP
    wd := (r->>'weekday')::integer;
    s := split_part(r->>'start', ':', 1)::integer * 60 + split_part(r->>'start', ':', 2)::integer;
    e := split_part(r->>'end', ':', 1)::integer * 60 + split_part(r->>'end', ':', 2)::integer;
    IF wd NOT BETWEEN 0 AND 6 OR s NOT BETWEEN 0 AND 1439 OR e NOT BETWEEN 1 AND 1440 OR e <= s THEN RAISE EXCEPTION 'Each range needs a weekday and an end time after its start'; END IF;
    rg := int4range(wd * 2000 + s, wd * 2000 + e, '[)');
    FOREACH x IN ARRAY seen LOOP
      IF x && rg THEN RAISE EXCEPTION 'Time ranges on the same day cannot overlap'; END IF;
    END LOOP;
    seen := seen || rg;
  END LOOP;
  DELETE FROM public.mentor_availability WHERE mentor_id = m.id;
  FOR r IN SELECT * FROM jsonb_array_elements(_rules) LOOP
    INSERT INTO public.mentor_availability (mentor_id, weekday, start_minute, end_minute)
    VALUES (m.id, (r->>'weekday')::integer,
            split_part(r->>'start', ':', 1)::integer * 60 + split_part(r->>'start', ':', 2)::integer,
            split_part(r->>'end', ':', 1)::integer * 60 + split_part(r->>'end', ':', 2)::integer);
  END LOOP;
  RETURN jsonb_build_object('saved', jsonb_array_length(_rules));
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR invalid_parameter_value THEN
  RAISE EXCEPTION 'Times must look like 09:30';
END $$;

CREATE OR REPLACE FUNCTION public.mentor_get_availability() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  RETURN jsonb_build_object('settings', to_jsonb(m) - 'user_id' - 'rating' - 'total_reviews',
    'rules', coalesce((SELECT jsonb_agg(jsonb_build_object('weekday', weekday, 'start', to_char(make_interval(mins => start_minute), 'HH24:MI'),
                                                           'end', CASE WHEN end_minute = 1440 THEN '24:00' ELSE to_char(make_interval(mins => end_minute), 'HH24:MI') END)
                                       ORDER BY weekday, start_minute) FROM public.mentor_availability WHERE mentor_id = m.id), '[]'::jsonb));
END $$;

-- ---- booking ----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_i_new_room() RETURNS text
LANGUAGE sql VOLATILE AS $$ SELECT 'mentor-' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') $$;

CREATE OR REPLACE FUNCTION public.mentor_book_session(_mentor_id uuid, _starts_at timestamptz, _duration integer, _title text,
                                                      _agenda text DEFAULT NULL, _format text DEFAULT 'video') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); m public.mentors; sid uuid; st text; nm text; local_day date; agenda text := nullif(btrim(coalesce(_agenda, '')), '');
BEGIN
  SELECT * INTO m FROM public.mentors WHERE id = _mentor_id AND is_verified;
  IF NOT FOUND THEN RAISE EXCEPTION 'That mentor is not available'; END IF;
  IF m.user_id = uid THEN RAISE EXCEPTION 'You cannot book your own sessions'; END IF;
  IF public.mentor_i_blocked(m.user_id, uid) THEN RAISE EXCEPTION 'This mentor is not accepting bookings from you'; END IF;
  IF NOT m.direct_booking THEN RAISE EXCEPTION 'This mentor does not take direct bookings. Send a request instead.'; END IF;
  IF m.availability = 'unavailable' THEN RAISE EXCEPTION 'This mentor is unavailable right now'; END IF;
  IF NOT (_duration = ANY (m.session_durations)) THEN RAISE EXCEPTION 'This mentor does not offer % minute sessions', _duration; END IF;
  IF NOT (_format = ANY (m.session_formats)) THEN RAISE EXCEPTION 'This mentor does not offer % sessions', _format; END IF;
  IF _title IS NULL OR char_length(btrim(_title)) < 3 THEN RAISE EXCEPTION 'Give the session a short title'; END IF;
  IF agenda IS NOT NULL AND char_length(agenda) > 2000 THEN RAISE EXCEPTION 'The agenda is too long (2000 characters at most)'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-book:' || m.id::text, 0));   -- two people can't both pass the check below
  local_day := (_starts_at AT TIME ZONE m.timezone)::date;
  IF NOT EXISTS (SELECT 1 FROM public.mentor_i_slots(m.id, local_day - 1, local_day + 1, _duration) s WHERE s = _starts_at) THEN
    RAISE EXCEPTION 'That time is no longer available. Please pick another slot.' USING ERRCODE = '23P01'; END IF;
  IF EXISTS (SELECT 1 FROM public.mentor_sessions WHERE mentor_id = m.id AND created_by = uid AND starts_at = _starts_at AND status IN ('requested', 'confirmed')) THEN
    RAISE EXCEPTION 'You already asked for this time' USING ERRCODE = '23505'; END IF;
  IF (SELECT count(*) FROM public.mentor_sessions WHERE created_by = uid AND status = 'requested') >= 10 THEN
    RAISE EXCEPTION 'You have 10 bookings waiting for an answer. Please wait for replies first.'; END IF;

  st := CASE WHEN m.auto_confirm THEN 'confirmed' ELSE 'requested' END;
  INSERT INTO public.mentor_sessions (mentor_id, created_by, mentorship_id, title, agenda, starts_at, ends_at, timezone, format, capacity, status,
                                      meeting_room, allow_invites, waiting_room)
  VALUES (m.id, uid, (SELECT id FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = uid AND status = 'active'),
          btrim(_title), agenda, _starts_at, _starts_at + make_interval(mins => _duration), m.timezone, _format, m.max_group_size, st,
          CASE WHEN st = 'confirmed' THEN public.mentor_i_new_room() END, m.allow_mentee_invites, m.max_group_size > 1)
  RETURNING id INTO sid;
  INSERT INTO public.mentor_session_participants (session_id, user_id, role, status, admitted) VALUES
    (sid, m.user_id, 'host', 'accepted', true), (sid, uid, 'participant', 'accepted', true);
  PERFORM public.mentor_i_log(sid, uid, 'created', jsonb_build_object('status', st));
  SELECT coalesce(nullif(btrim(full_name), ''), 'Someone') INTO nm FROM public.profiles WHERE id = uid;
  IF st = 'confirmed' THEN
    PERFORM public.mentor_i_log(sid, m.user_id, 'confirmed', '{"auto":true}');
    PERFORM public.mentor_i_notify(m.user_id, 'mentor_session', 'New session booked', nm || ' booked "' || btrim(_title) || '".', 'mentor_session', sid);
    PERFORM public.mentor_i_notify(uid, 'mentor_session', 'Session confirmed', 'Your session "' || btrim(_title) || '" is confirmed.', 'mentor_session', sid);
  ELSE
    PERFORM public.mentor_i_notify(m.user_id, 'mentor_session', 'Session request', nm || ' asked for "' || btrim(_title) || '".', 'mentor_session', sid);
  END IF;
  RETURN jsonb_build_object('id', sid, 'status', st);
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'That time was just taken. Please pick another slot.' USING ERRCODE = '23P01';
END $$;

-- the mentor books a session for one of their active mentees (confirmed at once; the mentee can still cancel)
CREATE OR REPLACE FUNCTION public.mentor_schedule_session(_mentee_id uuid, _starts_at timestamptz, _duration integer, _title text,
                                                          _agenda text DEFAULT NULL, _format text DEFAULT 'video') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); sid uuid; ms uuid; agenda text := nullif(btrim(coalesce(_agenda, '')), '');
BEGIN
  SELECT id INTO ms FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = _mentee_id AND status = 'active';
  IF ms IS NULL THEN RAISE EXCEPTION 'You can schedule sessions for your active mentees'; END IF;
  IF _starts_at < now() + interval '5 minutes' THEN RAISE EXCEPTION 'Pick a time in the future'; END IF;
  IF _duration NOT BETWEEN 15 AND 120 THEN RAISE EXCEPTION 'Sessions last between 15 and 120 minutes'; END IF;
  IF _format NOT IN ('video', 'audio') THEN RAISE EXCEPTION 'Choose video or audio'; END IF;
  IF _title IS NULL OR char_length(btrim(_title)) < 3 THEN RAISE EXCEPTION 'Give the session a short title'; END IF;
  IF agenda IS NOT NULL AND char_length(agenda) > 2000 THEN RAISE EXCEPTION 'The agenda is too long (2000 characters at most)'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-book:' || m.id::text, 0));
  INSERT INTO public.mentor_sessions (mentor_id, created_by, mentorship_id, title, agenda, starts_at, ends_at, timezone, format, capacity, status,
                                      meeting_room, allow_invites, waiting_room)
  VALUES (m.id, m.user_id, ms, btrim(_title), agenda, _starts_at, _starts_at + make_interval(mins => _duration), m.timezone, _format, m.max_group_size, 'confirmed',
          public.mentor_i_new_room(), m.allow_mentee_invites, m.max_group_size > 1) RETURNING id INTO sid;
  INSERT INTO public.mentor_session_participants (session_id, user_id, role, status, admitted) VALUES
    (sid, m.user_id, 'host', 'accepted', true), (sid, _mentee_id, 'participant', 'accepted', true);
  PERFORM public.mentor_i_log(sid, m.user_id, 'created', '{"status":"confirmed","by":"mentor"}');
  PERFORM public.mentor_i_log(sid, m.user_id, 'confirmed', '{"auto":true}');
  PERFORM public.mentor_i_notify(_mentee_id, 'mentor_session', 'Session scheduled', coalesce(public.mentor_i_person(m.user_id)->>'name', 'Your mentor') || ' scheduled "' || btrim(_title) || '".', 'mentor_session', sid);
  RETURN jsonb_build_object('id', sid, 'status', 'confirmed');
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'You already have a confirmed session at that time.' USING ERRCODE = '23P01';
END $$;

CREATE OR REPLACE FUNCTION public.mentor_decide_session(_session_id uuid, _action text, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); s public.mentor_sessions; note text := nullif(btrim(coalesce(_note, '')), ''); p record;
BEGIN
  IF note IS NOT NULL AND char_length(note) > 1000 THEN RAISE EXCEPTION 'Note is too long (1000 characters at most)'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-book:' || m.id::text, 0));
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id AND mentor_id = m.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF s.status <> 'requested' THEN RAISE EXCEPTION 'This booking was already %', s.status USING ERRCODE = '55000'; END IF;
  IF _action = 'confirm' THEN
    IF s.starts_at < now() THEN RAISE EXCEPTION 'This time has already passed'; END IF;
    UPDATE public.mentor_sessions SET status = 'confirmed', decision_note = note, meeting_room = coalesce(meeting_room, public.mentor_i_new_room()) WHERE id = s.id;
    PERFORM public.mentor_i_log(s.id, m.user_id, 'confirmed', '{}');
  ELSIF _action = 'decline' THEN
    UPDATE public.mentor_sessions SET status = 'declined', decision_note = note WHERE id = s.id;
    PERFORM public.mentor_i_log(s.id, m.user_id, 'declined', '{}');
  ELSE RAISE EXCEPTION 'Unknown action'; END IF;
  FOR p IN SELECT user_id FROM public.mentor_session_participants WHERE session_id = s.id AND role = 'participant' AND status = 'accepted' LOOP
    PERFORM public.mentor_i_notify(p.user_id, 'mentor_session', CASE WHEN _action = 'confirm' THEN 'Session confirmed' ELSE 'Session declined' END,
      '"' || s.title || '" ' || CASE WHEN _action = 'confirm' THEN 'is confirmed.' ELSE 'could not be scheduled.' END || coalesce(' ' || note, ''), 'mentor_session', s.id);
  END LOOP;
  RETURN jsonb_build_object('id', s.id, 'status', CASE WHEN _action = 'confirm' THEN 'confirmed' ELSE 'declined' END);
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'This overlaps another confirmed session. Move or cancel that one first.' USING ERRCODE = '23P01';
END $$;

-- cancel (internal: used by the cancel button, by blocking and by expiry)
CREATE OR REPLACE FUNCTION public.mentor_i_cancel_session(_session_id uuid, _by uuid, _reason text, _force boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.mentor_sessions; mu uuid; p record; why text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF why IS NOT NULL AND char_length(why) > 500 THEN RAISE EXCEPTION 'Reason is too long (500 characters at most)'; END IF;
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = s.mentor_id;
  IF _by IS NOT NULL AND NOT _force AND _by <> mu AND NOT EXISTS (SELECT 1 FROM public.mentor_session_participants WHERE session_id = s.id AND user_id = _by AND status = 'accepted') THEN
    RAISE EXCEPTION 'Session not found'; END IF;
  IF s.status NOT IN ('requested', 'confirmed') THEN RAISE EXCEPTION 'This session is already %', s.status USING ERRCODE = '55000'; END IF;
  IF NOT _force AND _by <> mu AND s.status = 'confirmed' AND s.starts_at < now() + interval '2 hours' THEN
    RAISE EXCEPTION 'Confirmed sessions can be cancelled up to 2 hours before they start. Please message your mentor.' USING ERRCODE = '55000'; END IF;
  IF s.starts_at < now() - interval '15 minutes' AND NOT _force THEN RAISE EXCEPTION 'This session has already started'; END IF;
  UPDATE public.mentor_sessions SET status = 'cancelled', cancelled_by = _by, cancel_reason = why WHERE id = s.id;
  UPDATE public.mentor_session_participants SET status = 'removed', updated_at = now() WHERE session_id = s.id AND status IN ('invited', 'requested');
  PERFORM public.mentor_i_log(s.id, _by, 'cancelled', jsonb_build_object('reason', why));
  FOR p IN SELECT user_id FROM public.mentor_session_participants WHERE session_id = s.id AND status = 'accepted' AND user_id IS DISTINCT FROM _by LOOP
    PERFORM public.mentor_i_notify(p.user_id, 'mentor_session', 'Session cancelled', '"' || s.title || '" was cancelled.' || coalesce(' Reason: ' || why, ''), 'mentor_session', s.id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_cancel_session(_session_id uuid, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.mentor_i_cancel_session(_session_id, public.mentor_i_uid(), _reason, false);
  RETURN jsonb_build_object('id', _session_id, 'status', 'cancelled');
END $$;

-- move a waiting or confirmed session. Mentor: stays confirmed (must not overlap). Booker: must be a valid slot, and goes back to "requested".
CREATE OR REPLACE FUNCTION public.mentor_reschedule_session(_session_id uuid, _new_starts_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; m public.mentors; dur integer; as_mentor boolean; newstatus text; p record; local_day date;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  SELECT * INTO m FROM public.mentors WHERE id = s.mentor_id;
  as_mentor := (m.user_id = uid);
  IF NOT as_mentor AND s.created_by <> uid THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF s.status NOT IN ('requested', 'confirmed') THEN RAISE EXCEPTION 'This session is already %', s.status USING ERRCODE = '55000'; END IF;
  IF _new_starts_at < now() + interval '5 minutes' THEN RAISE EXCEPTION 'Pick a time in the future'; END IF;
  IF NOT as_mentor AND s.status = 'confirmed' AND s.starts_at < now() + interval '2 hours' THEN RAISE EXCEPTION 'Confirmed sessions can be moved up to 2 hours before they start.'; END IF;
  dur := (extract(epoch FROM (s.ends_at - s.starts_at)) / 60)::integer;
  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-book:' || m.id::text, 0));
  IF as_mentor THEN
    newstatus := s.status;
  ELSE
    IF public.mentor_i_blocked(m.user_id, uid) OR NOT m.direct_booking THEN RAISE EXCEPTION 'This mentor is not accepting bookings from you'; END IF;
    local_day := (_new_starts_at AT TIME ZONE m.timezone)::date;
    IF NOT EXISTS (SELECT 1 FROM public.mentor_i_slots(m.id, local_day - 1, local_day + 1, dur) x WHERE x = _new_starts_at) THEN
      RAISE EXCEPTION 'That time is not available. Please pick another slot.' USING ERRCODE = '23P01'; END IF;
    newstatus := 'requested';
  END IF;
  UPDATE public.mentor_sessions SET starts_at = _new_starts_at, ends_at = _new_starts_at + make_interval(mins => dur), status = newstatus WHERE id = s.id;
  PERFORM public.mentor_i_log(s.id, uid, 'rescheduled', jsonb_build_object('from', s.starts_at, 'to', _new_starts_at));
  FOR p IN SELECT user_id FROM public.mentor_session_participants WHERE session_id = s.id AND status = 'accepted' AND user_id <> uid LOOP
    PERFORM public.mentor_i_notify(p.user_id, 'mentor_session', 'Session moved', '"' || s.title || '" has a new time' || CASE WHEN newstatus = 'requested' THEN ' and needs confirmation.' ELSE '.' END, 'mentor_session', s.id);
  END LOOP;
  RETURN jsonb_build_object('id', s.id, 'status', newstatus, 'starts_at', _new_starts_at);
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'That overlaps another confirmed session.' USING ERRCODE = '23P01';
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 8. Meetings: who may join, attendance, outcome
-- ---------------------------------------------------------------------------------------------------
-- Everything a meeting needs to know about the caller. The Edge Function that signs the media-server token calls THIS (as the
-- signed-in user), so the token is only ever issued to someone this function lets in. The room name is unguessable and is
-- never returned to anybody who is not a participant of a confirmed session inside its time window.
CREATE OR REPLACE FUNCTION public.mentor_meeting_join(_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; v_role text; p public.mentor_session_participants; last_ev text; last_at timestamptz;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  SELECT * INTO p FROM public.mentor_session_participants WHERE session_id = s.id AND user_id = uid AND status = 'accepted';
  IF NOT FOUND THEN RAISE EXCEPTION 'You are not part of this session' USING ERRCODE = '42501'; END IF;
  v_role := p.role;
  IF s.status NOT IN ('confirmed', 'live') THEN RAISE EXCEPTION 'This session is %', s.status USING ERRCODE = '55000'; END IF;
  IF now() < s.starts_at - interval '10 minutes' THEN RAISE EXCEPTION 'The room opens 10 minutes before the session starts' USING ERRCODE = '55000'; END IF;
  IF now() > s.ends_at + interval '15 minutes' THEN RAISE EXCEPTION 'This session has ended' USING ERRCODE = '55000'; END IF;
  IF v_role = 'participant' AND NOT p.admitted THEN
    RETURN jsonb_build_object('waiting', true, 'role', v_role, 'status', s.status);
  END IF;
  -- attendance evidence (not logged again for a reconnect within 5 minutes)
  SELECT event, at INTO last_ev, last_at FROM public.mentor_session_events WHERE session_id = s.id AND user_id = uid AND event IN ('joined', 'left') ORDER BY at DESC, id DESC LIMIT 1;
  IF last_ev IS DISTINCT FROM 'joined' OR last_at < now() - interval '5 minutes' THEN
    PERFORM public.mentor_i_log(s.id, uid, 'joined', jsonb_build_object('role', v_role));
  END IF;
  IF v_role IN ('host', 'cohost') AND s.status = 'confirmed' THEN
    UPDATE public.mentor_sessions SET status = 'live', started_at = coalesce(started_at, now()) WHERE id = s.id;
    PERFORM public.mentor_i_log(s.id, uid, 'started', '{}');
    s.status := 'live';
  END IF;
  RETURN jsonb_build_object('waiting', false, 'room', s.meeting_room, 'identity', uid, 'name', coalesce(public.mentor_i_person(uid)->>'name', 'Guest'),
    'role', v_role, 'format', s.format, 'status', s.status, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'title', s.title,
    'can_share', (v_role IN ('host', 'cohost') OR s.participants_can_share), 'is_host', v_role IN ('host', 'cohost'));
END $$;

CREATE OR REPLACE FUNCTION public.mentor_meeting_leave(_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  IF public.mentor_i_session_role(_session_id, uid) IS NULL THEN RAISE EXCEPTION 'You are not part of this session' USING ERRCODE = '42501'; END IF;
  PERFORM public.mentor_i_log(_session_id, uid, 'left', '{}');     -- leaving never ends the meeting for anyone else
  RETURN jsonb_build_object('left', true);
END $$;

-- decide how a session turned out, from who actually joined
CREATE OR REPLACE FUNCTION public.mentor_i_finish(_session_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.mentor_sessions; att record; res text; p record;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND OR s.status NOT IN ('confirmed', 'live') THEN RETURN coalesce(s.status, 'missing'); END IF;
  SELECT * INTO att FROM public.mentor_i_attendance(s.id);
  res := CASE WHEN att.host_attended AND att.others >= 1 THEN 'completed'
              WHEN att.host_attended THEN 'no_show'            -- the mentor came, nobody else did
              WHEN att.others >= 1 THEN 'failed'               -- participants came, the mentor didn't
              ELSE 'no_show' END;
  IF s.status = 'confirmed' AND res = 'completed' THEN
    UPDATE public.mentor_sessions SET status = 'live', started_at = coalesce(started_at, s.starts_at) WHERE id = s.id;
  END IF;
  UPDATE public.mentor_sessions SET status = res, ended_at = coalesce(ended_at, now()) WHERE id = s.id;
  PERFORM public.mentor_i_log(s.id, NULL, 'outcome', jsonb_build_object('status', res, 'host_attended', att.host_attended, 'participants_attended', att.others));
  IF res = 'completed' THEN
    FOR p IN SELECT user_id, role FROM public.mentor_session_participants WHERE session_id = s.id AND status = 'accepted' LOOP
      IF p.role = 'participant' THEN
        PERFORM public.mentor_i_notify(p.user_id, 'mentor_review', 'How was your session?', 'Rate "' || s.title || '" to help others choose a mentor.', 'mentor_session', s.id);
      ELSE
        PERFORM public.mentor_i_notify(p.user_id, 'mentor_session', 'Session completed', 'Record feedback for "' || s.title || '" while it is fresh.', 'mentor_session', s.id);
      END IF;
    END LOOP;
  END IF;
  RETURN res;
END $$;

-- the host ends the meeting for everyone (leaving is different: it only logs that this person left)
CREATE OR REPLACE FUNCTION public.mentor_meeting_end(_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); r text;
BEGIN
  IF coalesce(public.mentor_i_session_role(_session_id, uid), '') NOT IN ('host', 'cohost') THEN RAISE EXCEPTION 'Only the host can end the meeting for everyone' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.mentor_sessions WHERE id = _session_id AND status IN ('confirmed', 'live')) THEN RAISE EXCEPTION 'This session is not open' USING ERRCODE = '55000'; END IF;
  PERFORM public.mentor_i_log(_session_id, uid, 'ended', '{}');
  r := public.mentor_i_finish(_session_id);
  RETURN jsonb_build_object('status', r);
END $$;

-- The room name is only handed to a host (the meeting server function uses it to remove someone or close the room).
CREATE OR REPLACE FUNCTION public.mentor_meeting_room(_session_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF coalesce(public.mentor_i_session_role(_session_id, public.mentor_i_uid()), '') NOT IN ('host', 'cohost') THEN RETURN NULL; END IF;
  RETURN (SELECT meeting_room FROM public.mentor_sessions WHERE id = _session_id);
END $$;

-- sessions nobody closed: close them from the attendance evidence. Also expires booking requests that were never answered.
CREATE OR REPLACE FUNCTION public.mentor_i_reconcile(_uid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record;
BEGIN
  FOR s IN SELECT x.id, x.status FROM public.mentor_sessions x
           WHERE ((x.status = 'confirmed' AND x.ends_at < now() - interval '30 minutes') OR (x.status = 'live' AND x.ends_at < now() - interval '60 minutes'))
             AND (EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = x.id AND p.user_id = _uid)) LIMIT 50 LOOP
    PERFORM public.mentor_i_finish(s.id);
  END LOOP;
  FOR s IN SELECT x.id FROM public.mentor_sessions x
           WHERE x.status = 'requested' AND x.starts_at < now()
             AND EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = x.id AND p.user_id = _uid) LIMIT 50 LOOP
    UPDATE public.mentor_sessions SET status = 'cancelled', cancel_reason = 'Expired without an answer' WHERE id = s.id;
    PERFORM public.mentor_i_log(s.id, NULL, 'expired', '{}');
    PERFORM public.mentor_i_notify((SELECT created_by FROM public.mentor_sessions WHERE id = s.id), 'mentor_session', 'Booking expired', 'A booking request ran out of time without an answer.', 'mentor_session', s.id);
  END LOOP;
END $$;

-- "starts within the hour" reminders, once per person per session (each person's own, created when they open the app)
CREATE OR REPLACE FUNCTION public.mentor_i_reminders(_uid uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s record;
BEGIN
  FOR s IN SELECT x.id, x.title, x.starts_at FROM public.mentor_sessions x JOIN public.mentor_session_participants p ON p.session_id = x.id AND p.user_id = _uid AND p.status = 'accepted'
           WHERE x.status = 'confirmed' AND x.starts_at BETWEEN now() AND now() + interval '60 minutes'
             AND NOT EXISTS (SELECT 1 FROM public.mentor_session_events e WHERE e.session_id = x.id AND e.user_id = _uid AND e.event = 'reminder') LOOP
    PERFORM public.mentor_i_log(s.id, _uid, 'reminder', '{}');
    INSERT INTO public.notifications (user_id, type, title, message, target_type, target_id)
    VALUES (_uid, 'mentor_session', 'Session starting soon', '"' || s.title || '" starts in under an hour.', 'mentor_session', s.id);
  END LOOP;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'mentor reminders failed: %', SQLERRM;
END $$;

-- ---- invitations ("Add member") ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_search_invitees(_session_id uuid, _q text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); q text := btrim(coalesce(_q, ''));
BEGIN
  IF public.mentor_i_session_role(_session_id, uid) IS NULL THEN RAISE EXCEPTION 'You are not part of this session' USING ERRCODE = '42501'; END IF;
  IF char_length(q) < 2 THEN RETURN '[]'::jsonb; END IF;
  q := replace(replace(q, '%', ''), '_', '');
  RETURN coalesce((SELECT jsonb_agg(public.mentor_i_person(x.id)) FROM (
    SELECT p.id FROM public.profiles p
    WHERE NOT coalesce(p.is_banned, false) AND p.id <> uid
      AND (p.full_name ILIKE '%' || q || '%' OR p.username ILIKE q || '%')
      AND public.can_view_profile_content(p.id, uid)
      AND NOT EXISTS (SELECT 1 FROM public.mentor_session_participants sp WHERE sp.session_id = _session_id AND sp.user_id = p.id AND sp.status IN ('accepted', 'invited', 'requested'))
      AND NOT EXISTS (SELECT 1 FROM public.mentor_blocks b JOIN public.mentors mm ON mm.user_id = b.mentor_user_id
                      JOIN public.mentor_sessions ss ON ss.mentor_id = mm.id WHERE ss.id = _session_id AND b.blocked_user_id = p.id)
    ORDER BY p.full_name LIMIT 8) x), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_session_invite(_session_id uuid, _user_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; v_role text; u uuid; used integer; mu uuid; added integer := 0; st text;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  v_role := public.mentor_i_session_role(s.id, uid);
  IF v_role IS NULL THEN RAISE EXCEPTION 'You are not part of this session' USING ERRCODE = '42501'; END IF;
  IF s.status NOT IN ('requested', 'confirmed', 'live') THEN RAISE EXCEPTION 'This session is %', s.status USING ERRCODE = '55000'; END IF;
  IF _user_ids IS NULL OR cardinality(_user_ids) = 0 THEN RAISE EXCEPTION 'Choose at least one person'; END IF;
  IF cardinality(_user_ids) > 12 THEN RAISE EXCEPTION 'Invite up to 12 people at a time'; END IF;
  IF v_role = 'participant' AND NOT s.allow_invites THEN
    st := 'requested';                         -- the mentor's policy doesn't allow direct invites: ask the host
  ELSE st := 'invited'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = s.mentor_id;
  FOREACH u IN ARRAY _user_ids LOOP
    IF u = uid OR u = mu THEN CONTINUE; END IF;
    IF public.mentor_i_blocked(mu, u) OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = u AND NOT coalesce(is_banned, false)) THEN CONTINUE; END IF;
    SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status IN ('accepted', 'invited');
    IF st = 'invited' AND used >= s.capacity THEN RAISE EXCEPTION 'This session is full (% people besides the mentor)', s.capacity USING ERRCODE = '53400'; END IF;
    INSERT INTO public.mentor_session_participants (session_id, user_id, role, status, admitted, invited_by)
    VALUES (s.id, u, 'participant', st, false, uid)
    ON CONFLICT (session_id, user_id) DO UPDATE SET status = EXCLUDED.status, invited_by = EXCLUDED.invited_by, updated_at = now()
      WHERE public.mentor_session_participants.status IN ('declined', 'removed');
    IF FOUND THEN
      added := added + 1;
      PERFORM public.mentor_i_log(s.id, uid, CASE WHEN st = 'invited' THEN 'invited' ELSE 'invite_requested' END, jsonb_build_object('user', u));
      IF st = 'invited' THEN
        PERFORM public.mentor_i_notify(u, 'mentor_session', 'You are invited to a session', coalesce(public.mentor_i_person(uid)->>'name', 'Someone') || ' invited you to "' || s.title || '".', 'mentor_session', s.id);
      ELSE
        PERFORM public.mentor_i_notify(mu, 'mentor_session', 'Participant request', coalesce(public.mentor_i_person(uid)->>'name', 'A participant') || ' wants to add someone to "' || s.title || '".', 'mentor_session', s.id);
      END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('added', added, 'status', st);
END $$;

-- _action: accept | decline (the invitee) -- cancel | approve (the host: withdraw an invite / approve a participant's request) -- remove | cohost | admit | share_on | share_off
CREATE OR REPLACE FUNCTION public.mentor_session_manage(_session_id uuid, _user_id uuid, _action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; myrole text; target public.mentor_session_participants; used integer; mu uuid;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = s.mentor_id;
  IF _action IN ('accept', 'decline') THEN
    IF _user_id IS DISTINCT FROM uid THEN RAISE EXCEPTION 'You can only answer your own invitation' USING ERRCODE = '42501'; END IF;
    SELECT * INTO target FROM public.mentor_session_participants WHERE session_id = s.id AND user_id = uid AND status = 'invited';
    IF NOT FOUND THEN RAISE EXCEPTION 'No invitation found'; END IF;
    IF _action = 'accept' THEN
      SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status = 'accepted';
      IF used >= s.capacity THEN RAISE EXCEPTION 'This session is full' USING ERRCODE = '53400'; END IF;
      UPDATE public.mentor_session_participants SET status = 'accepted', admitted = NOT s.waiting_room OR target.invited_by = mu, updated_at = now() WHERE session_id = s.id AND user_id = uid;
    ELSE
      UPDATE public.mentor_session_participants SET status = 'declined', updated_at = now() WHERE session_id = s.id AND user_id = uid;
    END IF;
    PERFORM public.mentor_i_log(s.id, uid, _action || 'ed', '{}');
    PERFORM public.mentor_i_notify(mu, 'mentor_session', 'Invitation ' || _action || 'ed', coalesce(public.mentor_i_person(uid)->>'name', 'A guest') || ' ' || _action || 'ed the invitation to "' || s.title || '".', 'mentor_session', s.id);
    RETURN jsonb_build_object('status', CASE WHEN _action = 'accept' THEN 'accepted' ELSE 'declined' END);
  END IF;

  myrole := public.mentor_i_session_role(s.id, uid);
  IF coalesce(myrole, '') NOT IN ('host', 'cohost') THEN RAISE EXCEPTION 'Only the host can do this' USING ERRCODE = '42501'; END IF;
  IF _action IN ('share_on', 'share_off') THEN
    UPDATE public.mentor_sessions SET participants_can_share = (_action = 'share_on') WHERE id = s.id;
    RETURN jsonb_build_object('participants_can_share', _action = 'share_on');
  END IF;
  SELECT * INTO target FROM public.mentor_session_participants WHERE session_id = s.id AND user_id = _user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person is not on this session'; END IF;
  IF target.role = 'host' THEN RAISE EXCEPTION 'The mentor cannot be changed'; END IF;

  IF _action = 'cancel' THEN
    IF target.status NOT IN ('invited', 'requested') THEN RAISE EXCEPTION 'Only a pending invitation can be cancelled'; END IF;
    UPDATE public.mentor_session_participants SET status = 'removed', updated_at = now() WHERE session_id = s.id AND user_id = _user_id;
  ELSIF _action = 'approve' THEN
    IF target.status <> 'requested' THEN RAISE EXCEPTION 'Nothing to approve'; END IF;
    SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status IN ('accepted', 'invited');
    IF used >= s.capacity THEN RAISE EXCEPTION 'This session is full' USING ERRCODE = '53400'; END IF;
    UPDATE public.mentor_session_participants SET status = 'invited', updated_at = now() WHERE session_id = s.id AND user_id = _user_id;
    PERFORM public.mentor_i_notify(_user_id, 'mentor_session', 'You are invited to a session', 'You were invited to "' || s.title || '".', 'mentor_session', s.id);
  ELSIF _action = 'remove' THEN
    UPDATE public.mentor_session_participants SET status = 'removed', updated_at = now() WHERE session_id = s.id AND user_id = _user_id;
  ELSIF _action = 'cohost' THEN
    IF target.status <> 'accepted' THEN RAISE EXCEPTION 'Only someone who accepted can be a co-host'; END IF;
    UPDATE public.mentor_session_participants SET role = 'cohost', admitted = true, updated_at = now() WHERE session_id = s.id AND user_id = _user_id;
  ELSIF _action = 'admit' THEN
    IF target.status <> 'accepted' THEN RAISE EXCEPTION 'Only someone who accepted can be admitted'; END IF;
    UPDATE public.mentor_session_participants SET admitted = true, updated_at = now() WHERE session_id = s.id AND user_id = _user_id;
  ELSE RAISE EXCEPTION 'Unknown action'; END IF;
  PERFORM public.mentor_i_log(s.id, uid, _action, jsonb_build_object('user', _user_id));
  RETURN jsonb_build_object('status', _action);
END $$;

-- ---- meeting chat ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_session_send_message(_session_id uuid, _body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; mid uuid; b text := btrim(coalesce(_body, ''));
BEGIN
  IF b = '' OR char_length(b) > 2000 THEN RAISE EXCEPTION 'Messages are 1 to 2000 characters'; END IF;
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id;
  IF NOT FOUND OR public.mentor_i_session_role(s.id, uid) IS NULL THEN RAISE EXCEPTION 'You are not part of this session' USING ERRCODE = '42501'; END IF;
  IF s.status NOT IN ('confirmed', 'live') OR now() < s.starts_at - interval '10 minutes' OR now() > s.ends_at + interval '30 minutes' THEN
    RAISE EXCEPTION 'The session chat is open while the meeting room is open' USING ERRCODE = '55000'; END IF;
  INSERT INTO public.mentor_session_messages (session_id, sender_id, body) VALUES (s.id, uid, b) RETURNING id INTO mid;
  RETURN mid;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 9. Feedback, notes, reviews
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  mentee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  mentorship_id uuid REFERENCES public.mentorships(id) ON DELETE SET NULL,
  session_id uuid REFERENCES public.mentor_sessions(id) ON DELETE SET NULL,
  progress text CHECK (progress IS NULL OR char_length(progress) <= 3000),
  strengths text CHECK (strengths IS NULL OR char_length(strengths) <= 3000),
  challenges text CHECK (challenges IS NULL OR char_length(challenges) <= 3000),
  next_goals text CHECK (next_goals IS NULL OR char_length(next_goals) <= 3000),
  action_items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(action_items) = 'array' AND jsonb_array_length(action_items) <= 12),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(progress, strengths, challenges, next_goals) IS NOT NULL OR jsonb_array_length(action_items) > 0)
);
CREATE INDEX IF NOT EXISTS idx_mentor_feedback_mentee ON public.mentor_feedback (mentee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mentor_feedback_mentor ON public.mentor_feedback (mentor_id, mentee_id, created_at DESC);
ALTER TABLE public.mentor_feedback ENABLE ROW LEVEL SECURITY;

-- private notes live in their OWN table: the mentee's feedback query can't ever return them
CREATE TABLE IF NOT EXISTS public.mentor_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  mentee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  feedback_id uuid REFERENCES public.mentor_feedback(id) ON DELETE CASCADE,
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mentor_notes ON public.mentor_notes (mentor_id, mentee_id, created_at DESC);
ALTER TABLE public.mentor_notes ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.mentor_i_clean_items(_items jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE it jsonb; t text; out jsonb := '[]'::jsonb;
BEGIN
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' THEN RETURN out; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(_items) LOOP
    t := btrim(coalesce(it->>'text', ''));
    IF t = '' THEN CONTINUE; END IF;
    IF char_length(t) > 200 THEN RAISE EXCEPTION 'Each action item is 200 characters at most'; END IF;
    out := out || jsonb_build_array(jsonb_build_object('text', t, 'done', coalesce((it->>'done')::boolean, false)));
  END LOOP;
  IF jsonb_array_length(out) > 12 THEN RAISE EXCEPTION 'Up to 12 action items'; END IF;
  RETURN out;
END $$;

-- a mentor may give feedback to someone they mentor, or who attended one of their completed sessions
CREATE OR REPLACE FUNCTION public.mentor_save_feedback(_mentee_id uuid, _progress text, _strengths text, _challenges text, _next_goals text,
                                                       _action_items jsonb DEFAULT '[]', _private_note text DEFAULT NULL, _session_id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); fid uuid; ms uuid; items jsonb := public.mentor_i_clean_items(_action_items); pn text := nullif(btrim(coalesce(_private_note, '')), '');
BEGIN
  SELECT id INTO ms FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = _mentee_id ORDER BY (status = 'active') DESC, started_at DESC LIMIT 1;
  IF ms IS NULL AND NOT EXISTS (
       SELECT 1 FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = _mentee_id AND p.status = 'accepted'
       WHERE s.mentor_id = m.id AND s.status = 'completed') THEN
    RAISE EXCEPTION 'You can give feedback to people you mentor or have completed a session with'; END IF;
  IF _session_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.mentor_sessions WHERE id = _session_id AND mentor_id = m.id AND status = 'completed') THEN
    RAISE EXCEPTION 'That session is not one of your completed sessions'; END IF;
  IF pn IS NOT NULL AND char_length(pn) > 4000 THEN RAISE EXCEPTION 'Private notes are 4000 characters at most'; END IF;
  INSERT INTO public.mentor_feedback (mentor_id, mentee_id, mentorship_id, session_id, progress, strengths, challenges, next_goals, action_items)
  VALUES (m.id, _mentee_id, ms, _session_id, nullif(btrim(coalesce(_progress, '')), ''), nullif(btrim(coalesce(_strengths, '')), ''),
          nullif(btrim(coalesce(_challenges, '')), ''), nullif(btrim(coalesce(_next_goals, '')), ''), items) RETURNING id INTO fid;
  IF pn IS NOT NULL THEN INSERT INTO public.mentor_notes (mentor_id, mentee_id, feedback_id, note) VALUES (m.id, _mentee_id, fid, pn); END IF;
  PERFORM public.mentor_i_notify(_mentee_id, 'mentor_review', 'New feedback from your mentor', coalesce(public.mentor_i_person(m.user_id)->>'name', 'Your mentor') || ' shared feedback with you.', 'mentorship_out', ms);
  RETURN fid;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_toggle_action_item(_feedback_id uuid, _index integer, _done boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); f public.mentor_feedback; mu uuid;
BEGIN
  SELECT * INTO f FROM public.mentor_feedback WHERE id = _feedback_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = f.mentor_id;
  IF uid NOT IN (mu, f.mentee_id) THEN RAISE EXCEPTION 'Not found'; END IF;
  IF _index < 0 OR _index >= jsonb_array_length(f.action_items) THEN RAISE EXCEPTION 'No such item'; END IF;
  UPDATE public.mentor_feedback SET action_items = jsonb_set(action_items, ARRAY[_index::text, 'done'], to_jsonb(coalesce(_done, false))), updated_at = now() WHERE id = f.id;
  RETURN jsonb_build_object('id', f.id);
END $$;

-- feedback history. The mentor sees everything they wrote (+ private notes); the mentee sees only what was shared with them, never the notes.
CREATE OR REPLACE FUNCTION public.mentor_feedback_list(_mentee_id uuid DEFAULT NULL, _limit integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); m public.mentors; lim integer := least(greatest(coalesce(_limit, 30), 1), 100);
BEGIN
  SELECT * INTO m FROM public.mentors WHERE user_id = uid AND is_verified;
  IF FOUND AND _mentee_id IS NOT NULL AND _mentee_id <> uid THEN
    RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'mentee', public.mentor_i_person(f.mentee_id), 'progress', f.progress, 'strengths', f.strengths,
             'challenges', f.challenges, 'next_goals', f.next_goals, 'action_items', f.action_items, 'session_id', f.session_id, 'created_at', f.created_at,
             'private_notes', coalesce((SELECT jsonb_agg(n.note ORDER BY n.created_at) FROM public.mentor_notes n WHERE n.feedback_id = f.id), '[]'::jsonb)) ORDER BY f.created_at DESC)
             FROM (SELECT * FROM public.mentor_feedback WHERE mentor_id = m.id AND mentee_id = _mentee_id ORDER BY created_at DESC LIMIT lim) f), '[]'::jsonb);
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'mentor', public.mentor_i_person(mm.user_id), 'progress', f.progress, 'strengths', f.strengths,
           'challenges', f.challenges, 'next_goals', f.next_goals, 'action_items', f.action_items, 'session_id', f.session_id, 'created_at', f.created_at) ORDER BY f.created_at DESC)
           FROM (SELECT * FROM public.mentor_feedback WHERE mentee_id = uid ORDER BY created_at DESC LIMIT lim) f JOIN public.mentors mm ON mm.id = f.mentor_id), '[]'::jsonb);
END $$;

-- ---- reviews ----------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.mentor_sessions(id) ON DELETE CASCADE,
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text CHECK (body IS NULL OR char_length(body) <= 1500),
  is_hidden boolean NOT NULL DEFAULT false,
  hidden_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, reviewer_id)                      -- one review per person per session
);
CREATE INDEX IF NOT EXISTS idx_mentor_reviews_mentor ON public.mentor_reviews (mentor_id, created_at DESC) WHERE NOT is_hidden;
ALTER TABLE public.mentor_reviews ENABLE ROW LEVEL SECURITY;

-- rating and review count are DERIVED from visible reviews, in the same transaction, by the server only
CREATE OR REPLACE FUNCTION public.mentor_i_recompute_rating(_mentor uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.mentors SET
    rating = coalesce((SELECT round(avg(rating)::numeric, 2) FROM public.mentor_reviews WHERE mentor_id = _mentor AND NOT is_hidden), 0),
    total_reviews = (SELECT count(*) FROM public.mentor_reviews WHERE mentor_id = _mentor AND NOT is_hidden)
  WHERE id = _mentor
$$;
CREATE OR REPLACE FUNCTION public.mentor_i_reviews_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.mentor_i_recompute_rating(coalesce(NEW.mentor_id, OLD.mentor_id));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_mentor_reviews_changed ON public.mentor_reviews;
CREATE TRIGGER trg_mentor_reviews_changed AFTER INSERT OR UPDATE OF rating, is_hidden OR DELETE ON public.mentor_reviews
  FOR EACH ROW EXECUTE FUNCTION public.mentor_i_reviews_changed();

CREATE OR REPLACE FUNCTION public.mentor_submit_review(_session_id uuid, _rating integer, _body text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; rid uuid; b text := nullif(btrim(coalesce(_body, '')), ''); mu uuid;
BEGIN
  IF _rating IS NULL OR _rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Choose a rating from 1 to 5'; END IF;
  IF b IS NOT NULL AND char_length(b) > 1500 THEN RAISE EXCEPTION 'Reviews are 1500 characters at most'; END IF;
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = s.mentor_id;
  IF uid = mu THEN RAISE EXCEPTION 'You cannot review your own session' USING ERRCODE = '42501'; END IF;
  IF s.status <> 'completed' THEN RAISE EXCEPTION 'You can review a session once it is completed' USING ERRCODE = '55000'; END IF;
  -- must have been a participant who really joined
  IF NOT EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.user_id = uid AND p.status = 'accepted' AND p.role = 'participant')
     OR NOT EXISTS (SELECT 1 FROM public.mentor_session_events e WHERE e.session_id = s.id AND e.user_id = uid AND e.event = 'joined') THEN
    RAISE EXCEPTION 'Only people who attended this session can review it' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.mentor_reviews WHERE session_id = s.id AND reviewer_id = uid) THEN RAISE EXCEPTION 'You already reviewed this session' USING ERRCODE = '23505'; END IF;
  INSERT INTO public.mentor_reviews (session_id, mentor_id, reviewer_id, rating, body) VALUES (s.id, s.mentor_id, uid, _rating, b) RETURNING id INTO rid;
  PERFORM public.mentor_i_notify(mu, 'mentor_review', 'New review', coalesce(public.mentor_i_person(uid)->>'name', 'A mentee') || ' rated your session ' || _rating || '/5.', 'mentor_session', s.id);
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_report_review(_review_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); r public.mentor_reviews; why text := btrim(coalesce(_reason, ''));
BEGIN
  IF char_length(why) < 3 OR char_length(why) > 500 THEN RAISE EXCEPTION 'Tell us briefly what is wrong (3 to 500 characters)'; END IF;
  SELECT * INTO r FROM public.mentor_reviews WHERE id = _review_id AND NOT is_hidden;
  IF NOT FOUND THEN RAISE EXCEPTION 'Review not found'; END IF;
  IF r.reviewer_id = uid THEN RAISE EXCEPTION 'You cannot report your own review'; END IF;
  IF EXISTS (SELECT 1 FROM public.content_reports WHERE reporter_id = uid AND content_type = 'mentor_review' AND content_id = r.id) THEN RAISE EXCEPTION 'You already reported this review'; END IF;
  INSERT INTO public.content_reports (reporter_id, content_type, content_id, reason) VALUES (uid, 'mentor_review', r.id, why);
  RETURN jsonb_build_object('reported', true);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_mentor_review_hidden(_review_id uuid, _hidden boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.mentor_i_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  UPDATE public.mentor_reviews SET is_hidden = coalesce(_hidden, true), hidden_reason = CASE WHEN coalesce(_hidden, true) THEN nullif(btrim(coalesce(_reason, '')), '') END WHERE id = _review_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Review not found'; END IF;
  -- the reports about it are answered either way: hidden = resolved, kept visible = dismissed
  UPDATE public.content_reports SET status = CASE WHEN coalesce(_hidden, true) THEN 'resolved' ELSE 'dismissed' END,
         resolution = CASE WHEN coalesce(_hidden, true) THEN 'Review hidden' ELSE 'Review kept' END, reviewed_by = auth.uid(), resolved_at = now()
   WHERE content_type = 'mentor_review' AND content_id = _review_id AND status = 'pending';
  RETURN jsonb_build_object('id', _review_id, 'hidden', coalesce(_hidden, true));
END $$;

CREATE OR REPLACE FUNCTION public.admin_list_reported_mentor_reviews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.mentor_i_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('review_id', r.id, 'rating', r.rating, 'body', r.body, 'is_hidden', r.is_hidden, 'hidden_reason', r.hidden_reason,
      'reviewer', public.mentor_i_person(r.reviewer_id), 'mentor', public.mentor_i_person(m.user_id), 'reports', x.n, 'last_reason', x.last_reason, 'created_at', r.created_at) ORDER BY x.last_at DESC)
    FROM (SELECT content_id, count(*) n, max(created_at) last_at, (array_agg(reason ORDER BY created_at DESC))[1] last_reason FROM public.content_reports
          WHERE content_type = 'mentor_review' AND status = 'pending' GROUP BY content_id) x
    JOIN public.mentor_reviews r ON r.id = x.content_id JOIN public.mentors m ON m.id = r.mentor_id), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 10. Resources
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 120),
  description text CHECK (description IS NULL OR char_length(description) <= 1000),
  kind text NOT NULL CHECK (kind IN ('file', 'link')),
  url text CHECK (url IS NULL OR url ~* '^https?://[^\s]+$'),
  storage_path text,
  file_name text,
  mime_type text,
  size_bytes bigint CHECK (size_bytes IS NULL OR size_bytes BETWEEN 1 AND 26214400),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'file' AND storage_path IS NOT NULL AND url IS NULL) OR (kind = 'link' AND url IS NOT NULL AND storage_path IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_mentor_resources_mentor ON public.mentor_resources (mentor_id, created_at DESC);
ALTER TABLE public.mentor_resources ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.mentor_resource_shares (
  resource_id uuid NOT NULL REFERENCES public.mentor_resources(id) ON DELETE CASCADE,
  mentee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  shared_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (resource_id, mentee_id)
);
CREATE INDEX IF NOT EXISTS idx_mentor_resource_shares_mentee ON public.mentor_resource_shares (mentee_id, shared_at DESC);
ALTER TABLE public.mentor_resource_shares ENABLE ROW LEVEL SECURITY;

-- used by the storage policy: may the CALLER read this object? (always about the caller, so it can't be used to probe other people)
CREATE OR REPLACE FUNCTION public.mentor_can_read_resource_file(_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    split_part(_path, '/', 1) = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.mentor_resources r JOIN public.mentor_resource_shares s ON s.resource_id = r.id
               WHERE r.storage_path = _path AND s.mentee_id = auth.uid()))
$$;
-- used by the chat policy
CREATE OR REPLACE FUNCTION public.mentor_can_read_chat(_session uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.mentor_i_session_role(_session, auth.uid()) IS NOT NULL
$$;

-- _mentee_ids: the people it is shared with (each must be an ACTIVE mentee of yours). Pass the whole set: it replaces the old one.
CREATE OR REPLACE FUNCTION public.mentor_save_resource(_id uuid, _title text, _description text, _kind text, _url text, _storage_path text,
                                                       _file_name text, _mime_type text, _size_bytes bigint, _mentee_ids uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); rid uuid := _id; u uuid; existing public.mentor_resources; added uuid[] := '{}';
BEGIN
  IF _kind NOT IN ('file', 'link') THEN RAISE EXCEPTION 'Choose a file or a link'; END IF;
  IF _kind = 'file' THEN
    IF _storage_path IS NULL OR split_part(_storage_path, '/', 1) <> m.user_id::text THEN RAISE EXCEPTION 'Upload the file to your own folder first'; END IF;
    IF _url IS NOT NULL THEN RAISE EXCEPTION 'A file resource has no link'; END IF;
  ELSE
    IF _url IS NULL OR _url !~* '^https?://[^\s]+$' OR char_length(_url) > 500 THEN RAISE EXCEPTION 'Enter a link starting with http:// or https://'; END IF;
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.mentor_resources (mentor_id, title, description, kind, url, storage_path, file_name, mime_type, size_bytes)
    VALUES (m.id, btrim(_title), nullif(btrim(coalesce(_description, '')), ''), _kind, _url, _storage_path, _file_name, _mime_type, _size_bytes) RETURNING id INTO rid;
  ELSE
    SELECT * INTO existing FROM public.mentor_resources WHERE id = _id AND mentor_id = m.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Resource not found'; END IF;
    UPDATE public.mentor_resources SET title = btrim(_title), description = nullif(btrim(coalesce(_description, '')), ''), updated_at = now() WHERE id = _id;   -- the file itself is not swappable
  END IF;
  IF _mentee_ids IS NOT NULL THEN
    FOREACH u IN ARRAY _mentee_ids LOOP
      IF NOT EXISTS (SELECT 1 FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = u AND status = 'active') THEN
        RAISE EXCEPTION 'You can only share with your active mentees'; END IF;
    END LOOP;
    SELECT coalesce(array_agg(x), '{}') INTO added FROM unnest(_mentee_ids) x WHERE NOT EXISTS (SELECT 1 FROM public.mentor_resource_shares WHERE resource_id = rid AND mentee_id = x);
    DELETE FROM public.mentor_resource_shares WHERE resource_id = rid AND mentee_id <> ALL (_mentee_ids);
    INSERT INTO public.mentor_resource_shares (resource_id, mentee_id) SELECT rid, x FROM unnest(_mentee_ids) x ON CONFLICT DO NOTHING;
    FOREACH u IN ARRAY added LOOP
      PERFORM public.mentor_i_notify(u, 'mentor_resource', 'New resource from your mentor', btrim(_title), 'mentorship_out', rid);
    END LOOP;
  END IF;
  RETURN rid;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_delete_resource(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); r public.mentor_resources;
BEGIN
  SELECT * INTO r FROM public.mentor_resources WHERE id = _id AND mentor_id = m.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Resource not found'; END IF;
  DELETE FROM public.mentor_resources WHERE id = r.id;
  RETURN jsonb_build_object('deleted', r.id, 'storage_path', r.storage_path);   -- the app then removes the file from storage
END $$;

CREATE OR REPLACE FUNCTION public.mentor_my_resources() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'description', r.description, 'kind', r.kind, 'url', r.url, 'storage_path', r.storage_path,
      'file_name', r.file_name, 'mime_type', r.mime_type, 'size_bytes', r.size_bytes, 'created_at', r.created_at,
      'shared_with', coalesce((SELECT jsonb_agg(public.mentor_i_person(s.mentee_id)) FROM public.mentor_resource_shares s WHERE s.resource_id = r.id), '[]'::jsonb)) ORDER BY r.created_at DESC)
    FROM public.mentor_resources r WHERE r.mentor_id = m.id), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_resources_shared_with_me() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'description', r.description, 'kind', r.kind, 'url', r.url, 'storage_path', r.storage_path,
      'file_name', r.file_name, 'mime_type', r.mime_type, 'size_bytes', r.size_bytes, 'shared_at', s.shared_at, 'mentor', public.mentor_i_person(m.user_id)) ORDER BY s.shared_at DESC)
    FROM public.mentor_resource_shares s JOIN public.mentor_resources r ON r.id = s.resource_id JOIN public.mentors m ON m.id = r.mentor_id WHERE s.mentee_id = uid), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 11. Read APIs
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_i_like(_q text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT '%' || replace(replace(replace(btrim(coalesce(_q, '')), '\', ''), '%', ''), '_', '') || '%' $$;

CREATE OR REPLACE FUNCTION public.mentor_i_card(m public.mentors) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', m.id, 'user_id', m.user_id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'CONTRIVER mentor'), 'username', p.username,
    'avatar_url', p.avatar_url, 'headline', p.headline, 'location', p.location, 'bio', m.bio, 'expertise', to_jsonb(m.expertise), 'specialization', m.specialization,
    'years_experience', m.years_experience, 'rating', CASE WHEN m.total_reviews > 0 THEN m.rating END, 'total_reviews', m.total_reviews,
    'availability', m.availability, 'accepts_guidance', m.accepts_guidance,
    'accepts_mentees', m.accepts_mentees AND (m.max_active_mentees IS NULL OR (SELECT count(*) FROM public.mentorships x WHERE x.mentor_id = m.id AND x.status = 'active') < m.max_active_mentees),
    'bookable', m.direct_booking AND m.availability <> 'unavailable' AND EXISTS (SELECT 1 FROM public.mentor_availability a WHERE a.mentor_id = m.id),
    'session_formats', to_jsonb(m.session_formats), 'session_durations', to_jsonb(m.session_durations), 'timezone', m.timezone, 'verified', m.is_verified)
  FROM public.profiles p WHERE p.id = m.user_id
$$;

CREATE OR REPLACE FUNCTION public.mentor_directory(_q text DEFAULT NULL, _expertise text DEFAULT NULL, _sort text DEFAULT 'relevance',
                                                   _only_open boolean DEFAULT false, _limit integer DEFAULT 12, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); lim integer := least(greatest(coalesce(_limit, 12), 1), 48); off integer := greatest(coalesce(_offset, 0), 0);
        qq text := nullif(btrim(coalesce(_q, '')), ''); pat text := public.mentor_i_like(_q); ex text := nullif(btrim(coalesce(_expertise, '')), ''); total integer; items jsonb;
BEGIN
  IF ex IS NOT NULL AND lower(ex) = 'all' THEN ex := NULL; END IF;
  WITH f AS (
    SELECT m.id, m.rating, m.total_reviews, m.created_at,
           (CASE WHEN qq IS NULL THEN 0 ELSE (CASE WHEN p.full_name ILIKE pat THEN 3 ELSE 0 END)
              + (CASE WHEN EXISTS (SELECT 1 FROM unnest(m.expertise) e WHERE e ILIKE pat) OR m.specialization ILIKE pat THEN 2 ELSE 0 END)
              + (CASE WHEN m.bio ILIKE pat OR p.headline ILIKE pat THEN 1 ELSE 0 END) END) AS score,
           (m.availability <> 'unavailable' AND (m.accepts_guidance OR m.accepts_mentees OR (m.direct_booking AND EXISTS (SELECT 1 FROM public.mentor_availability a WHERE a.mentor_id = m.id)))) AS open_now
    FROM public.mentors m JOIN public.profiles p ON p.id = m.user_id
    WHERE m.is_verified AND NOT coalesce(p.is_banned, false)
      AND (qq IS NULL OR p.full_name ILIKE pat OR p.username ILIKE pat OR m.bio ILIKE pat OR p.headline ILIKE pat OR m.specialization ILIKE pat
           OR EXISTS (SELECT 1 FROM unnest(m.expertise) e WHERE e ILIKE pat))
      AND (ex IS NULL OR EXISTS (SELECT 1 FROM unnest(m.expertise) e WHERE e ILIKE public.mentor_i_like(ex)))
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

CREATE OR REPLACE FUNCTION public.mentor_public_profile(_mentor_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); m public.mentors;
BEGIN
  SELECT * INTO m FROM public.mentors WHERE (id = _mentor_id OR user_id = _mentor_id) AND is_verified;
  IF NOT FOUND OR coalesce((SELECT is_banned FROM public.profiles WHERE id = m.user_id), false) THEN RAISE EXCEPTION 'Mentor not found'; END IF;
  RETURN public.mentor_i_card(m) || jsonb_build_object(
    'linkedin_url', m.linkedin_url, 'website_url', m.website_url, 'is_me', m.user_id = uid,
    'direct_booking', m.direct_booking, 'allow_group', m.max_group_size > 1,
    'rating_distribution', coalesce((SELECT jsonb_object_agg(rating::text, n) FROM (SELECT rating, count(*) n FROM public.mentor_reviews WHERE mentor_id = m.id AND NOT is_hidden GROUP BY rating) x), '{}'::jsonb),
    'stories', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'story_type', s.story_type, 'excerpt', left(s.content, 300), 'created_at', s.created_at) ORDER BY s.created_at DESC)
                         FROM (SELECT * FROM public.mentor_stories WHERE mentor_id = m.id AND is_published ORDER BY created_at DESC LIMIT 5) s), '[]'::jsonb),
    'learning', coalesce((SELECT jsonb_agg(public.learning_card(k, uid)) FROM (SELECT * FROM public.learning_content WHERE creator_id = m.user_id AND status = 'published' AND visibility = 'public' ORDER BY published_at DESC NULLS LAST LIMIT 6) k), '[]'::jsonb),
    'my', jsonb_build_object(
      'blocked', public.mentor_i_blocked(m.user_id, uid),
      'pending_guidance', (SELECT id FROM public.mentor_requests WHERE requester_id = uid AND mentor_id = m.id AND kind = 'guidance' AND status = 'pending'),
      'pending_mentorship', (SELECT id FROM public.mentor_requests WHERE requester_id = uid AND mentor_id = m.id AND kind = 'mentorship' AND status = 'pending'),
      'mentorship_id', (SELECT id FROM public.mentorships WHERE mentor_id = m.id AND mentee_id = uid AND status = 'active')));
END $$;

CREATE OR REPLACE FUNCTION public.mentor_public_reviews(_mentor_id uuid, _limit integer DEFAULT 10, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'rating', r.rating, 'body', r.body, 'created_at', r.created_at, 'mine', r.reviewer_id = uid,
      'reviewer', public.mentor_i_person(r.reviewer_id) - 'username' - 'headline') ORDER BY r.created_at DESC)
    FROM (SELECT * FROM public.mentor_reviews WHERE mentor_id = _mentor_id AND NOT is_hidden ORDER BY created_at DESC LIMIT least(greatest(coalesce(_limit, 10), 1), 50) OFFSET greatest(coalesce(_offset, 0), 0)) r), '[]'::jsonb);
END $$;

-- requests I sent
CREATE OR REPLACE FUNCTION public.mentor_my_requests() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'subject', r.subject, 'message', r.message, 'area', r.area, 'project', r.project,
      'intent', r.intent, 'preferred_format', r.preferred_format, 'links', to_jsonb(r.links), 'status', r.status, 'response', r.response, 'responded_at', r.responded_at,
      'mentorship_id', r.mentorship_id, 'created_at', r.created_at, 'mentor', public.mentor_i_card(m)) ORDER BY r.created_at DESC)
    FROM (SELECT * FROM public.mentor_requests WHERE requester_id = uid ORDER BY created_at DESC LIMIT 100) r JOIN public.mentors m ON m.id = r.mentor_id), '[]'::jsonb);
END $$;

-- requests sent to me (mentor). _kind / _status optional.
CREATE OR REPLACE FUNCTION public.mentor_incoming_requests(_kind text DEFAULT NULL, _status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'subject', r.subject, 'message', r.message, 'area', r.area, 'project', r.project,
      'intent', r.intent, 'preferred_format', r.preferred_format, 'links', to_jsonb(r.links), 'status', r.status, 'response', r.response, 'responded_at', r.responded_at,
      'mentorship_id', r.mentorship_id, 'created_at', r.created_at, 'requester', public.mentor_i_person(r.requester_id) ||
        jsonb_build_object('location', p.location, 'skills', to_jsonb(p.skills), 'bio', left(p.bio, 400)),
      'already_mentoring', EXISTS (SELECT 1 FROM public.mentorships x WHERE x.mentor_id = m.id AND x.mentee_id = r.requester_id AND x.status = 'active'))
      ORDER BY (r.status = 'pending') DESC, r.created_at DESC)
    FROM (SELECT * FROM public.mentor_requests WHERE mentor_id = m.id AND (_kind IS NULL OR kind = _kind) AND (_status IS NULL OR status = _status) ORDER BY created_at DESC LIMIT 100) r
    JOIN public.profiles p ON p.id = r.requester_id), '[]'::jsonb);
END $$;

-- shape of one session for lists
CREATE OR REPLACE FUNCTION public.mentor_i_session_json(s public.mentor_sessions, _uid uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', s.id, 'title', s.title, 'agenda', s.agenda, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
    'duration_minutes', (extract(epoch FROM (s.ends_at - s.starts_at)) / 60)::integer, 'timezone', s.timezone, 'format', s.format, 'status', s.status,
    'capacity', s.capacity, 'decision_note', s.decision_note, 'cancel_reason', s.cancel_reason, 'started_at', s.started_at, 'ended_at', s.ended_at,
    'created_by', s.created_by, 'created_at', s.created_at,
    'mentor', public.mentor_i_person(m.user_id) || jsonb_build_object('mentor_id', m.id),
    'participants', coalesce((SELECT jsonb_agg(public.mentor_i_person(p.user_id) || jsonb_build_object('role', p.role, 'status', p.status, 'admitted', p.admitted) ORDER BY (p.role = 'host') DESC, p.created_at)
                              FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.status IN ('accepted', 'invited', 'requested')), '[]'::jsonb),
    'participant_count', (SELECT count(*) FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.status = 'accepted'),
    'my_role', public.mentor_i_session_role(s.id, _uid),
    'my_invite', (SELECT p.status FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.user_id = _uid AND p.status IN ('invited', 'requested')),
    'can_join', s.status IN ('confirmed', 'live') AND public.mentor_i_session_role(s.id, _uid) IS NOT NULL
                AND now() BETWEEN s.starts_at - interval '10 minutes' AND s.ends_at + interval '15 minutes',
    'my_review', (SELECT jsonb_build_object('id', r.id, 'rating', r.rating, 'body', r.body) FROM public.mentor_reviews r WHERE r.session_id = s.id AND r.reviewer_id = _uid),
    'can_review', s.status = 'completed' AND m.user_id <> _uid
                  AND EXISTS (SELECT 1 FROM public.mentor_session_events e WHERE e.session_id = s.id AND e.user_id = _uid AND e.event = 'joined')
                  AND EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.user_id = _uid AND p.role = 'participant' AND p.status = 'accepted')
                  AND NOT EXISTS (SELECT 1 FROM public.mentor_reviews r WHERE r.session_id = s.id AND r.reviewer_id = _uid),
    'feedback_given', EXISTS (SELECT 1 FROM public.mentor_feedback f WHERE f.session_id = s.id))
  FROM public.mentors m WHERE m.id = s.mentor_id
$$;

-- _as: 'mentor' (sessions I host) | 'mentee' (sessions I am a participant of). _scope: upcoming | pending | history
CREATE OR REPLACE FUNCTION public.mentor_sessions_list(_as text DEFAULT 'mentee', _scope text DEFAULT 'upcoming', _limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); lim integer := least(greatest(coalesce(_limit, 50), 1), 100); mid uuid;
BEGIN
  PERFORM public.mentor_i_reconcile(uid);
  PERFORM public.mentor_i_reminders(uid);
  IF _as = 'mentor' THEN mid := (public.mentor_i_me()).id; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.mentor_i_session_json(s, uid) ORDER BY CASE WHEN _scope = 'history' THEN NULL ELSE s.starts_at END ASC, CASE WHEN _scope = 'history' THEN s.starts_at END DESC)
    FROM (SELECT x.* FROM public.mentor_sessions x
          WHERE (CASE WHEN _as = 'mentor' THEN x.mentor_id = mid
                      ELSE EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = x.id AND p.user_id = uid AND p.status IN ('accepted', 'invited', 'requested')) AND x.mentor_id NOT IN (SELECT id FROM public.mentors WHERE user_id = uid) END)
            AND (CASE _scope
                   WHEN 'upcoming' THEN x.status IN ('confirmed', 'live') AND x.ends_at >= now() - interval '15 minutes'
                   WHEN 'pending' THEN x.status = 'requested' AND x.starts_at >= now()
                   ELSE x.status IN ('completed', 'cancelled', 'declined', 'no_show', 'failed') OR (x.status IN ('confirmed', 'live') AND x.ends_at < now() - interval '15 minutes') END)
          ORDER BY CASE WHEN _scope = 'history' THEN x.starts_at END DESC, x.starts_at ASC LIMIT lim) s), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_session_get(_session_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; is_host boolean;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id;
  IF NOT FOUND OR NOT public.mentor_i_in_session(s.id, uid) THEN RAISE EXCEPTION 'Session not found'; END IF;
  is_host := coalesce(public.mentor_i_session_role(s.id, uid) IN ('host', 'cohost'), false);
  RETURN public.mentor_i_session_json(s, uid) || jsonb_build_object('allow_invites', s.allow_invites, 'waiting_room', s.waiting_room, 'participants_can_share', s.participants_can_share,
    'is_host', is_host,
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('event', e.event, 'at', e.at, 'by', public.mentor_i_person(e.user_id)->>'name') ORDER BY e.at, e.id)
                         FROM public.mentor_session_events e WHERE e.session_id = s.id AND e.event NOT IN ('reminder')), '[]'::jsonb));
END $$;

-- people I mentor (mentor's view). Private notes are not here.
CREATE OR REPLACE FUNCTION public.mentor_my_mentees(_q text DEFAULT NULL, _status text DEFAULT 'active') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); pat text := public.mentor_i_like(_q);
BEGIN
  PERFORM public.mentor_i_reconcile(m.user_id);
  RETURN coalesce((SELECT jsonb_agg(public.mentor_i_person(x.mentee_id) || jsonb_build_object(
      'mentorship_id', x.id, 'status', x.status, 'started_at', x.started_at, 'ended_at', x.ended_at, 'end_reason', x.end_reason, 'goals', x.goals, 'project', x.project,
      'sessions_completed', (SELECT count(*) FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = x.mentee_id AND p.status = 'accepted'
                             WHERE s.mentor_id = m.id AND s.status = 'completed'),
      'last_session', (SELECT s.ended_at FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = x.mentee_id AND p.status = 'accepted'
                       WHERE s.mentor_id = m.id AND s.status = 'completed' ORDER BY s.ended_at DESC LIMIT 1),
      'next_session', (SELECT jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'status', s.status, 'title', s.title) FROM public.mentor_sessions s
                       JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = x.mentee_id AND p.status = 'accepted'
                       WHERE s.mentor_id = m.id AND s.status IN ('requested', 'confirmed', 'live') AND s.ends_at >= now() ORDER BY s.starts_at LIMIT 1),
      'open_action_items', (SELECT coalesce(sum((SELECT count(*) FROM jsonb_array_elements(f.action_items) it WHERE NOT coalesce((it->>'done')::boolean, false))), 0)::integer
                            FROM public.mentor_feedback f WHERE f.mentor_id = m.id AND f.mentee_id = x.mentee_id),
      'last_feedback', (SELECT jsonb_build_object('at', f.created_at, 'progress', left(f.progress, 200)) FROM public.mentor_feedback f WHERE f.mentor_id = m.id AND f.mentee_id = x.mentee_id ORDER BY f.created_at DESC LIMIT 1))
      ORDER BY (x.status = 'active') DESC, x.started_at DESC)
    FROM public.mentorships x JOIN public.profiles p ON p.id = x.mentee_id
    WHERE x.mentor_id = m.id AND (_status IS NULL OR _status = 'all' OR x.status = _status)
      AND (nullif(btrim(coalesce(_q, '')), '') IS NULL OR p.full_name ILIKE pat OR p.username ILIKE pat OR x.project ILIKE pat)), '[]'::jsonb);
END $$;

-- my mentors (student's view)
CREATE OR REPLACE FUNCTION public.mentor_my_mentors() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  PERFORM public.mentor_i_reconcile(uid);
  PERFORM public.mentor_i_reminders(uid);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('mentorship_id', x.id, 'status', x.status, 'started_at', x.started_at, 'ended_at', x.ended_at, 'goals', x.goals, 'mentor', public.mentor_i_card(m),
      'next_session', (SELECT jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'status', s.status, 'title', s.title) FROM public.mentor_sessions s
                       JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = uid AND p.status = 'accepted'
                       WHERE s.mentor_id = m.id AND s.status IN ('requested', 'confirmed', 'live') AND s.ends_at >= now() ORDER BY s.starts_at LIMIT 1),
      'sessions_completed', (SELECT count(*) FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = uid AND p.status = 'accepted'
                             WHERE s.mentor_id = m.id AND s.status = 'completed'))
      ORDER BY (x.status = 'active') DESC, x.started_at DESC)
    FROM public.mentorships x JOIN public.mentors m ON m.id = x.mentor_id WHERE x.mentee_id = uid), '[]'::jsonb);
END $$;

-- reviews I owe / have written
CREATE OR REPLACE FUNCTION public.mentor_my_reviews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  RETURN jsonb_build_object(
    'due', coalesce((SELECT jsonb_agg(public.mentor_i_session_json(s, uid) ORDER BY s.ended_at DESC) FROM (
        SELECT x.* FROM public.mentor_sessions x WHERE x.status = 'completed'
          AND EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = x.id AND p.user_id = uid AND p.role = 'participant' AND p.status = 'accepted')
          AND EXISTS (SELECT 1 FROM public.mentor_session_events e WHERE e.session_id = x.id AND e.user_id = uid AND e.event = 'joined')
          AND NOT EXISTS (SELECT 1 FROM public.mentor_reviews r WHERE r.session_id = x.id AND r.reviewer_id = uid)
        ORDER BY x.ended_at DESC LIMIT 20) s), '[]'::jsonb),
    'written', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'rating', r.rating, 'body', r.body, 'created_at', r.created_at, 'is_hidden', r.is_hidden,
        'mentor', public.mentor_i_person(m.user_id), 'session_title', s.title) ORDER BY r.created_at DESC)
      FROM public.mentor_reviews r JOIN public.mentors m ON m.id = r.mentor_id JOIN public.mentor_sessions s ON s.id = r.session_id WHERE r.reviewer_id = uid), '[]'::jsonb));
END $$;

-- reviews about me (mentor)
CREATE OR REPLACE FUNCTION public.mentor_received_reviews() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  RETURN jsonb_build_object('rating', CASE WHEN m.total_reviews > 0 THEN m.rating END, 'count', m.total_reviews,
    'distribution', coalesce((SELECT jsonb_object_agg(rating::text, n) FROM (SELECT rating, count(*) n FROM public.mentor_reviews WHERE mentor_id = m.id AND NOT is_hidden GROUP BY rating) x), '{}'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'rating', r.rating, 'body', r.body, 'created_at', r.created_at, 'session_title', s.title,
        'reviewer', public.mentor_i_person(r.reviewer_id) - 'username' - 'headline') ORDER BY r.created_at DESC)
      FROM (SELECT * FROM public.mentor_reviews WHERE mentor_id = m.id AND NOT is_hidden ORDER BY created_at DESC LIMIT 50) r JOIN public.mentor_sessions s ON s.id = r.session_id), '[]'::jsonb));
END $$;

-- the student's summary numbers (also close sessions that nobody closed and send "starting soon" reminders)
CREATE OR REPLACE FUNCTION public.mentor_student_overview() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid();
BEGIN
  PERFORM public.mentor_i_reconcile(uid);
  PERFORM public.mentor_i_reminders(uid);
  RETURN jsonb_build_object(
    'active_mentors', (SELECT count(*) FROM public.mentorships WHERE mentee_id = uid AND status = 'active'),
    'open_requests', (SELECT count(*) FROM public.mentor_requests WHERE requester_id = uid AND status = 'pending'),
    'answered_requests', (SELECT count(*) FROM public.mentor_requests WHERE requester_id = uid AND status IN ('responded', 'accepted', 'declined') AND coalesce(responded_at, created_at) > now() - interval '14 days'),
    'upcoming_sessions', (SELECT count(*) FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = uid AND p.status = 'accepted'
                          WHERE s.status IN ('requested', 'confirmed', 'live') AND s.ends_at >= now() AND s.mentor_id NOT IN (SELECT id FROM public.mentors WHERE user_id = uid)),
    'reviews_due', jsonb_array_length((public.mentor_my_reviews())->'due'),
    'shared_resources', (SELECT count(*) FROM public.mentor_resource_shares WHERE mentee_id = uid),
    'pending_invites', (SELECT count(*) FROM public.mentor_session_participants p JOIN public.mentor_sessions s ON s.id = p.session_id WHERE p.user_id = uid AND p.status = 'invited' AND s.ends_at >= now() AND s.status IN ('requested', 'confirmed', 'live')));
END $$;

-- ---- the mentor's dashboard: every number is a count / sum over real rows ---------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_dashboard() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); attention jsonb := '[]'::jsonb; rec record; days integer;
BEGIN
  PERFORM public.mentor_i_reconcile(m.user_id);
  PERFORM public.mentor_i_reminders(m.user_id);

  -- Needs attention: plain rules, each with the reason shown to the mentor
  FOR rec IN SELECT x.id, x.mentee_id, x.started_at,
                  greatest(x.started_at, coalesce((SELECT max(s.ended_at) FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = x.mentee_id
                                                    WHERE s.mentor_id = m.id AND s.status = 'completed'), x.started_at)) AS last_activity
           FROM public.mentorships x
           WHERE x.mentor_id = m.id AND x.status = 'active'
             AND NOT EXISTS (SELECT 1 FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = x.mentee_id
                             WHERE s.mentor_id = m.id AND s.status IN ('requested', 'confirmed', 'live') AND s.ends_at >= now()) LOOP
    IF rec.last_activity < now() - make_interval(days => m.followup_days) THEN
      days := (extract(epoch FROM (now() - rec.last_activity)) / 86400)::integer;
      attention := attention || jsonb_build_array(jsonb_build_object('type', 'inactive_mentee', 'person', public.mentor_i_person(rec.mentee_id), 'since', rec.last_activity,
        'reason', 'No session for ' || days || ' days (your follow-up window is ' || m.followup_days || ' days) and nothing is booked.', 'link', '/dashboard/mentor/mentees'));
    END IF;
  END LOOP;
  FOR rec IN SELECT s.id, s.title, s.starts_at, s.created_at, s.created_by FROM public.mentor_sessions s WHERE s.mentor_id = m.id AND s.status = 'requested' AND s.starts_at >= now() AND s.created_at < now() - interval '24 hours' LOOP
    attention := attention || jsonb_build_array(jsonb_build_object('type', 'booking_waiting', 'person', public.mentor_i_person(rec.created_by), 'since', rec.created_at,
      'reason', '"' || rec.title || '" has been waiting for your answer for over a day.', 'link', '/dashboard/mentor/sessions'));
  END LOOP;
  FOR rec IN SELECT s.id, s.title, s.ended_at FROM public.mentor_sessions s WHERE s.mentor_id = m.id AND s.status = 'completed' AND s.ended_at > now() - interval '14 days'
             AND NOT EXISTS (SELECT 1 FROM public.mentor_feedback f WHERE f.session_id = s.id) ORDER BY s.ended_at DESC LIMIT 10 LOOP
    attention := attention || jsonb_build_array(jsonb_build_object('type', 'feedback_due', 'session_id', rec.id, 'since', rec.ended_at,
      'reason', 'No feedback recorded yet for "' || rec.title || '".', 'link', '/dashboard/mentor/feedback'));
  END LOOP;
  FOR rec IN SELECT q.id, q.subject, q.created_at, q.requester_id, q.kind FROM public.mentor_requests q WHERE q.mentor_id = m.id AND q.status = 'pending' AND q.created_at < now() - interval '3 days' LOOP
    attention := attention || jsonb_build_array(jsonb_build_object('type', 'request_waiting', 'person', public.mentor_i_person(rec.requester_id), 'since', rec.created_at,
      'reason', 'A ' || rec.kind || ' request ("' || rec.subject || '") has been waiting more than 3 days.', 'link', '/dashboard/mentor/requests'));
  END LOOP;

  RETURN jsonb_build_object(
    'stats', jsonb_build_object(
      'active_mentees', (SELECT count(*) FROM public.mentorships WHERE mentor_id = m.id AND status = 'active'),
      'upcoming_sessions', (SELECT count(*) FROM public.mentor_sessions WHERE mentor_id = m.id AND status IN ('confirmed', 'live') AND ends_at >= now()),
      'pending_bookings', (SELECT count(*) FROM public.mentor_sessions WHERE mentor_id = m.id AND status = 'requested' AND starts_at >= now()),
      'completed_sessions', (SELECT count(*) FROM public.mentor_sessions WHERE mentor_id = m.id AND status = 'completed'),
      'pending_guidance', (SELECT count(*) FROM public.mentor_requests WHERE mentor_id = m.id AND kind = 'guidance' AND status = 'pending'),
      'pending_mentorship', (SELECT count(*) FROM public.mentor_requests WHERE mentor_id = m.id AND kind = 'mentorship' AND status = 'pending'),
      'average_rating', CASE WHEN m.total_reviews > 0 THEN m.rating END,
      'review_count', m.total_reviews,
      'follow_ups', jsonb_array_length(attention)),
    'impact', jsonb_build_object(
      'hours_mentored', (SELECT round(coalesce(sum(extract(epoch FROM (ended_at - started_at))), 0) / 3600.0, 1) FROM public.mentor_sessions WHERE mentor_id = m.id AND status = 'completed' AND started_at IS NOT NULL AND ended_at IS NOT NULL),
      'people_helped', (SELECT count(DISTINCT p.user_id) FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.role = 'participant' AND p.status = 'accepted'
                        WHERE s.mentor_id = m.id AND s.status = 'completed')
                       + (SELECT count(DISTINCT q.requester_id) FROM public.mentor_requests q WHERE q.mentor_id = m.id AND q.kind = 'guidance' AND q.status IN ('responded', 'accepted', 'closed')
                          AND NOT EXISTS (SELECT 1 FROM public.mentor_sessions s JOIN public.mentor_session_participants p ON p.session_id = s.id AND p.user_id = q.requester_id AND p.status = 'accepted' WHERE s.mentor_id = m.id AND s.status = 'completed')),
      'lessons_published', (SELECT count(*) FROM public.learning_content WHERE creator_id = m.user_id AND status = 'published'),
      'learners_reached', (SELECT count(DISTINCT lp.user_id) FROM public.learning_progress lp JOIN public.learning_content c ON c.id = lp.content_id WHERE c.creator_id = m.user_id),
      'lesson_completions', (SELECT coalesce(sum(completions_count), 0) FROM public.learning_content WHERE creator_id = m.user_id AND status = 'published')),
    'needs_attention', attention,
    'upcoming', coalesce((SELECT jsonb_agg(public.mentor_i_session_json(s, m.user_id) ORDER BY s.starts_at) FROM
        (SELECT * FROM public.mentor_sessions WHERE mentor_id = m.id AND status IN ('confirmed', 'live') AND ends_at >= now() ORDER BY starts_at LIMIT 5) s), '[]'::jsonb),
    'pending_requests', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'subject', q.subject, 'message', left(q.message, 240), 'created_at', q.created_at, 'requester', public.mentor_i_person(q.requester_id)) ORDER BY q.created_at)
        FROM (SELECT * FROM public.mentor_requests WHERE mentor_id = m.id AND status = 'pending' ORDER BY created_at LIMIT 5) q), '[]'::jsonb),
    'pending_session_requests', coalesce((SELECT jsonb_agg(public.mentor_i_session_json(s, m.user_id) ORDER BY s.created_at) FROM
        (SELECT * FROM public.mentor_sessions WHERE mentor_id = m.id AND status = 'requested' AND starts_at >= now() ORDER BY created_at LIMIT 5) s), '[]'::jsonb),
    'recent_reviews', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'rating', r.rating, 'body', r.body, 'created_at', r.created_at, 'reviewer', public.mentor_i_person(r.reviewer_id) - 'username' - 'headline') ORDER BY r.created_at DESC)
        FROM (SELECT * FROM public.mentor_reviews WHERE mentor_id = m.id AND NOT is_hidden ORDER BY created_at DESC LIMIT 3) r), '[]'::jsonb),
    'mentees', coalesce((SELECT jsonb_agg(public.mentor_i_person(x.mentee_id) || jsonb_build_object('mentorship_id', x.id, 'started_at', x.started_at) ORDER BY x.started_at DESC)
        FROM (SELECT * FROM public.mentorships WHERE mentor_id = m.id AND status = 'active' ORDER BY started_at DESC LIMIT 5) x), '[]'::jsonb),
    'settings', jsonb_build_object('followup_days', m.followup_days, 'accepts_guidance', m.accepts_guidance, 'accepts_mentees', m.accepts_mentees, 'direct_booking', m.direct_booking,
                                   'has_availability', EXISTS (SELECT 1 FROM public.mentor_availability WHERE mentor_id = m.id)));
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 12. Table access, grants, storage, realtime
-- ---------------------------------------------------------------------------------------------------
-- All writes go through the functions above. The browser may only READ the few rows its own screens need.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mentor_requests','mentorships','mentor_blocks','mentor_availability','mentor_sessions','mentor_session_participants','mentor_session_events',
                           'mentor_session_messages','mentor_feedback','mentor_notes','mentor_reviews','mentor_resources','mentor_resource_shares'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
GRANT SELECT ON public.mentor_session_messages TO authenticated;

DROP POLICY IF EXISTS "Session members read the chat" ON public.mentor_session_messages;
CREATE POLICY "Session members read the chat" ON public.mentor_session_messages FOR SELECT TO authenticated
  USING (public.mentor_can_read_chat(session_id));

-- Function access: nothing is callable until it is listed here. Internal helpers (mentor_i_*) stay locked.
DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND (p.proname LIKE 'mentor\_%' OR p.proname IN ('admin_review_mentor_application', 'admin_set_mentor_review_hidden', 'admin_list_reported_mentor_reviews'))
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', f);
  END LOOP;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN (
    'admin_review_mentor_application','admin_set_mentor_review_hidden','admin_list_reported_mentor_reviews','mentor_can_apply',
    'mentor_create_request','mentor_respond_request','mentor_withdraw_request','mentor_end_mentorship','mentor_set_mentorship_goals',
    'mentor_block_user','mentor_unblock_user','mentor_list_blocks','mentor_available_slots','mentor_save_availability','mentor_get_availability',
    'mentor_book_session','mentor_schedule_session','mentor_decide_session','mentor_cancel_session','mentor_reschedule_session',
    'mentor_meeting_join','mentor_meeting_leave','mentor_meeting_end','mentor_meeting_room','mentor_search_invitees','mentor_session_invite','mentor_session_manage','mentor_session_send_message',
    'mentor_save_feedback','mentor_toggle_action_item','mentor_feedback_list','mentor_submit_review','mentor_report_review',
    'mentor_save_resource','mentor_delete_resource','mentor_my_resources','mentor_resources_shared_with_me',
    'mentor_directory','mentor_public_profile','mentor_public_reviews','mentor_my_requests','mentor_incoming_requests','mentor_sessions_list','mentor_session_get',
    'mentor_my_mentees','mentor_my_mentors','mentor_my_reviews','mentor_received_reviews','mentor_student_overview','mentor_dashboard',
    'mentor_can_read_resource_file', 'mentor_can_read_chat', 'mentor_i_tz_ok')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- Storage: private bucket for resources (signed URLs); 20 MB per file; a list of safe document types.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('mentor-resources', 'mentor-resources', false, 20971520,
        ARRAY['application/pdf','image/png','image/jpeg','image/webp','text/plain','text/markdown','text/csv','application/zip',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation',
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','video/mp4','audio/mpeg'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "mentor resources: owner uploads" ON storage.objects;
DROP POLICY IF EXISTS "mentor resources: owner or shared mentee reads" ON storage.objects;
DROP POLICY IF EXISTS "mentor resources: owner deletes" ON storage.objects;
CREATE POLICY "mentor resources: owner uploads" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'mentor-resources' AND (storage.foldername(name))[1] = auth.uid()::text
              AND EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = auth.uid() AND m.is_verified));
CREATE POLICY "mentor resources: owner or shared mentee reads" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'mentor-resources' AND public.mentor_can_read_resource_file(name));
CREATE POLICY "mentor resources: owner deletes" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'mentor-resources' AND (storage.foldername(name))[1] = auth.uid()::text);

-- Realtime: chat and notifications only
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.mentor_session_messages; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;
