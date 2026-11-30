-- =====================================================================================================
-- MENTOR APPLICATION -> ADMIN REVIEW -> APPROVAL / REJECTION / SUSPENSION
-- =====================================================================================================
-- Inspected first. Already in the database (20260925100000, 20261021100000): the applications table with one-pending-per-person,
-- one transactional approve / reject, the trigger that tells admins, and every marketplace / booking / meeting function gated on
-- mentors.is_verified. This migration adds only what was missing:
--
--   1. The application itself was thin (bio, motivation, years, LinkedIn, expertise). It now holds the full professional picture:
--      organization, job title, industry, location, experience / education / certifications entries, mentoring profile,
--      supporting links and uploaded documents, and the applicant's declaration.
--   2. submit_mentor_application(): ONE validated, idempotent submit. It requires the declaration, refuses a second open
--      application (returning the existing one), and re-sends a missing admin notification safely on a retry.
--   3. A fourth status, 'suspended'. Suspending flips public visibility and booking eligibility at once (is_verified, the
--      mentor flag, the mentor role) and cancels upcoming sessions; reinstating reverses it.
--   4. Admin tools that return real, complete data: a searchable list and a full review record with account details, review history
--      and private notes. Private notes and history live in tables the applicant can never read.
--   5. The admin notification now reads "New Mentor Application" with the applicant's name, and is idempotent.
--   6. A private storage bucket for application documents (owner + admins only).
--   7. Public-safe professional background for the mentor profile page (never contact details, notes or documents).
--
-- Additive and safe to run more than once. Nothing is dropped except the old three-argument admin_review_mentor_application(),
-- which is replaced by the same function with one more optional argument. Rollback notes are at the bottom.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.mentor_applications
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS headline text,
  ADD COLUMN IF NOT EXISTS organization text,
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS industry text,
  ADD COLUMN IF NOT EXISTS location text,
  ADD COLUMN IF NOT EXISTS professional_email text,
  ADD COLUMN IF NOT EXISTS links jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS skills text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS industries text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS experience jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS education jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS certifications jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS achievements text,
  ADD COLUMN IF NOT EXISTS audiences text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS formats text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS languages text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS availability_notes text,
  ADD COLUMN IF NOT EXISTS outcomes text,
  ADD COLUMN IF NOT EXISTS approach text,
  ADD COLUMN IF NOT EXISTS documents jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS declaration_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mentor_applications_extended_shape') THEN
    ALTER TABLE public.mentor_applications ADD CONSTRAINT mentor_applications_extended_shape CHECK (
      jsonb_typeof(links) = 'array' AND jsonb_array_length(links) <= 6
      AND jsonb_typeof(experience) = 'array' AND jsonb_array_length(experience) <= 10
      AND jsonb_typeof(education) = 'array' AND jsonb_array_length(education) <= 6
      AND jsonb_typeof(certifications) = 'array' AND jsonb_array_length(certifications) <= 10
      AND jsonb_typeof(documents) = 'array' AND jsonb_array_length(documents) <= 6
      AND cardinality(skills) <= 20 AND cardinality(industries) <= 10 AND cardinality(audiences) <= 8
      AND cardinality(formats) <= 2 AND cardinality(languages) <= 8
      AND (organization IS NULL OR char_length(organization) <= 160) AND (job_title IS NULL OR char_length(job_title) <= 120)
      AND (headline IS NULL OR char_length(headline) <= 160) AND (full_name IS NULL OR char_length(full_name) <= 120)
      AND (achievements IS NULL OR char_length(achievements) <= 2000) AND (approach IS NULL OR char_length(approach) <= 2000)
      AND (outcomes IS NULL OR char_length(outcomes) <= 1500) AND (availability_notes IS NULL OR char_length(availability_notes) <= 500)
    ) NOT VALID;
  END IF;
END $$;

-- the status list gets a fourth value
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
           WHERE conrelid = 'public.mentor_applications'::regclass AND contype = 'c'
             AND pg_get_constraintdef(oid) ILIKE '%status%' AND pg_get_constraintdef(oid) ILIKE '%pending%' AND pg_get_constraintdef(oid) NOT ILIKE '%suspended%'
  LOOP
    EXECUTE format('ALTER TABLE public.mentor_applications DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.mentor_applications'::regclass AND contype = 'c'
                 AND pg_get_constraintdef(oid) ILIKE '%suspended%') THEN
    ALTER TABLE public.mentor_applications ADD CONSTRAINT mentor_applications_status_check
      CHECK (status IN ('pending', 'approved', 'rejected', 'suspended'));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_i_touch_application() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_mentor_application_touch ON public.mentor_applications;
CREATE TRIGGER trg_mentor_application_touch BEFORE UPDATE ON public.mentor_applications FOR EACH ROW EXECUTE FUNCTION public.mentor_i_touch_application();

-- public-safe background shown on the mentor profile (copied when an application is approved)
ALTER TABLE public.mentors ADD COLUMN IF NOT EXISTS profile_details jsonb NOT NULL DEFAULT '{}';

-- notification kinds: make sure the three the workflow uses are accepted
DO $$
DECLARE c record; def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mentor_application', 'mentor_suspended', 'mentor_reinstated'] LOOP
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
               AND pg_get_constraintdef(oid) NOT ILIKE '%''' || t || '''%'
    LOOP
      def := replace(c.d, 'ARRAY[', 'ARRAY[''' || t || '''::text, ');
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''' || t || '''))'); END IF;
      EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 2. Review history and private notes: tables the applicant can never read
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_application_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.mentor_applications(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('submitted', 'approved', 'rejected', 'suspended', 'reinstated')),
  note text CHECK (note IS NULL OR char_length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mentor_app_events_app ON public.mentor_application_events (application_id, created_at);
ALTER TABLE public.mentor_application_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read application history" ON public.mentor_application_events;
CREATE POLICY "Admins read application history" ON public.mentor_application_events FOR SELECT TO authenticated
  USING (coalesce(public.has_role(auth.uid(), 'admin'), false));
REVOKE ALL ON public.mentor_application_events FROM anon, authenticated;
GRANT SELECT ON public.mentor_application_events TO authenticated;

CREATE TABLE IF NOT EXISTS public.mentor_application_private (
  application_id uuid PRIMARY KEY REFERENCES public.mentor_applications(id) ON DELETE CASCADE,
  admin_notes text CHECK (admin_notes IS NULL OR char_length(admin_notes) <= 4000),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.mentor_application_private ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read private notes" ON public.mentor_application_private;
CREATE POLICY "Admins read private notes" ON public.mentor_application_private FOR SELECT TO authenticated
  USING (coalesce(public.has_role(auth.uid(), 'admin'), false));
REVOKE ALL ON public.mentor_application_private FROM anon, authenticated;
GRANT SELECT ON public.mentor_application_private TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 3. Telling the admins: one notification per admin per application, retry-safe
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_i_notify_admins_application(_app_id uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.mentor_applications; who text; adm record; made integer := 0;
BEGIN
  SELECT * INTO a FROM public.mentor_applications WHERE id = _app_id;
  IF NOT FOUND OR a.status <> 'pending' THEN RETURN 0; END IF;
  SELECT coalesce(nullif(btrim(a.full_name), ''), nullif(btrim(p.full_name), ''), 'A member') INTO who FROM public.profiles p WHERE p.id = a.user_id;
  who := coalesce(who, 'A member');
  FOR adm IN
    SELECT DISTINCT r.user_id FROM public.user_roles r JOIN public.profiles p ON p.id = r.user_id
    WHERE r.role::text = 'admin' AND NOT coalesce(p.is_banned, false) AND r.user_id <> a.user_id
  LOOP
    IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = adm.user_id AND n.type = 'mentor_application' AND n.target_id = a.id) THEN
      BEGIN
        INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
        VALUES (adm.user_id, a.user_id, 'mentor_application', 'New Mentor Application',
                'A new mentor application from ' || who || ' is awaiting review.',
                'Submitted ' || to_char(a.created_at AT TIME ZONE 'UTC', 'DD Mon YYYY, HH24:MI') || ' UTC',
                'mentor_application', a.id);
        made := made + 1;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'mentor application notification failed for admin %: %', adm.user_id, SQLERRM;   -- logged; a retry of the submit sends it again
      END;
    END IF;
  END LOOP;
  RETURN made;
END $$;
REVOKE ALL ON FUNCTION public.mentor_i_notify_admins_application(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.notify_admins_new_mentor_application() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    INSERT INTO public.mentor_application_events (application_id, actor_id, action) VALUES (NEW.id, NEW.user_id, 'submitted');
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'mentor application history failed: %', SQLERRM; END;
  PERFORM public.mentor_i_notify_admins_application(NEW.id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_admins_new_mentor_application() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_admins_mentor_application ON public.mentor_applications;
CREATE TRIGGER trg_notify_admins_mentor_application AFTER INSERT ON public.mentor_applications
  FOR EACH ROW EXECUTE FUNCTION public.notify_admins_new_mentor_application();

-- a suspended mentor cannot simply apply again; an admin reinstates them
CREATE OR REPLACE FUNCTION public.mentor_can_apply() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = auth.uid() AND m.is_verified)
     AND NOT EXISTS (SELECT 1 FROM public.mentor_applications a WHERE a.user_id = auth.uid() AND a.status IN ('pending', 'suspended'))
     AND NOT coalesce((SELECT is_banned FROM public.profiles WHERE id = auth.uid()), false)
$$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Validation helpers + the single submit
-- ---------------------------------------------------------------------------------------------------
-- keep only the named keys of each object, trimmed and capped; objects that end up empty are dropped
CREATE OR REPLACE FUNCTION public.mentor_i_clean_items(_arr jsonb, _keys text[], _max integer, _len integer, _what text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE el jsonb; k text; v text; o jsonb; out jsonb := '[]'::jsonb;
BEGIN
  IF _arr IS NULL OR jsonb_typeof(_arr) = 'null' THEN RETURN out; END IF;
  IF jsonb_typeof(_arr) <> 'array' THEN RAISE EXCEPTION '% must be a list', _what USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(_arr) > _max THEN RAISE EXCEPTION 'Too many % entries (at most %)', _what, _max USING ERRCODE = '22023'; END IF;
  FOR el IN SELECT * FROM jsonb_array_elements(_arr) LOOP
    IF jsonb_typeof(el) <> 'object' THEN RAISE EXCEPTION 'Each % entry must be an object', _what USING ERRCODE = '22023'; END IF;
    o := '{}'::jsonb;
    FOREACH k IN ARRAY _keys LOOP
      v := nullif(btrim(coalesce(el ->> k, '')), '');
      IF v IS NOT NULL THEN
        IF char_length(v) > _len THEN RAISE EXCEPTION 'A % entry is too long (% characters at most)', _what, _len USING ERRCODE = '22023'; END IF;
        o := o || jsonb_build_object(k, v);
      END IF;
    END LOOP;
    IF o <> '{}'::jsonb THEN out := out || jsonb_build_array(o); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_i_clean_list(_arr jsonb, _max integer, _len integer, _what text) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v text; out text[] := '{}';
BEGIN
  IF _arr IS NULL OR jsonb_typeof(_arr) = 'null' THEN RETURN out; END IF;
  IF jsonb_typeof(_arr) <> 'array' THEN RAISE EXCEPTION '% must be a list', _what USING ERRCODE = '22023'; END IF;
  FOR v IN SELECT btrim(x) FROM jsonb_array_elements_text(_arr) x LOOP
    IF v = '' THEN CONTINUE; END IF;
    IF char_length(v) > _len THEN RAISE EXCEPTION 'An item in % is too long (% characters at most)', _what, _len USING ERRCODE = '22023'; END IF;
    IF NOT (lower(v) = ANY (SELECT lower(z) FROM unnest(out) z)) THEN out := out || v; END IF;
  END LOOP;
  IF cardinality(out) > _max THEN RAISE EXCEPTION 'Too many items in % (at most %)', _what, _max USING ERRCODE = '22023'; END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.submit_mentor_application(_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  existing public.mentor_applications;
  prof public.profiles;
  p jsonb := coalesce(_payload, '{}'::jsonb);
  v_name text; v_head text; v_org text; v_title text; v_ind text; v_loc text; v_pemail text; v_li text; v_bio text; v_mot text;
  v_ach text; v_appr text; v_out text; v_avail text; v_years numeric;
  v_exp jsonb; v_edu jsonb; v_cert jsonb; v_links jsonb; v_docs jsonb; v_expertise text[]; v_formats text[]; v_langs text[];
  v_skills text[]; v_inds text[]; v_aud text[]; l jsonb; d jsonb; new_id uuid; created boolean := true;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Please sign in to apply' USING ERRCODE = '42501'; END IF;
  SELECT * INTO prof FROM public.profiles WHERE id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Your profile is still being set up. Please try again in a moment.' USING ERRCODE = '55000'; END IF;
  IF coalesce(prof.is_banned, false) THEN RAISE EXCEPTION 'This account cannot apply' USING ERRCODE = '42501'; END IF;

  -- serialise one person's submissions: a double click or two tabs cannot both create an application
  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-apply:' || uid::text, 0));

  IF EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = uid AND m.is_verified) THEN
    RAISE EXCEPTION 'You are already an approved mentor' USING ERRCODE = '55000'; END IF;
  SELECT * INTO existing FROM public.mentor_applications WHERE user_id = uid AND status = 'suspended' ORDER BY created_at DESC LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'Your mentor access is suspended. Please contact the CONTRIVE8 team.' USING ERRCODE = '55000'; END IF;

  -- already waiting: hand back that application (and make sure the admins were told), never a second one
  SELECT * INTO existing FROM public.mentor_applications WHERE user_id = uid AND status = 'pending';
  IF FOUND THEN
    PERFORM public.mentor_i_notify_admins_application(existing.id);
    RETURN jsonb_build_object('id', existing.id, 'status', existing.status, 'created', false, 'submitted_at', existing.created_at);
  END IF;

  IF NOT public.platform_flag('mentor_applications_enabled') THEN RAISE EXCEPTION 'Mentor applications are closed right now' USING ERRCODE = 'P0001'; END IF;

  IF coalesce((p ->> 'declaration')::boolean, false) IS NOT TRUE THEN RAISE EXCEPTION 'Please confirm the declaration before submitting' USING ERRCODE = '22023'; END IF;

  v_name  := nullif(btrim(coalesce(p ->> 'full_name', prof.full_name, '')), '');
  v_head  := nullif(btrim(coalesce(p ->> 'headline', '')), '');
  v_org   := nullif(btrim(coalesce(p ->> 'organization', '')), '');
  v_title := nullif(btrim(coalesce(p ->> 'job_title', '')), '');
  v_ind   := nullif(btrim(coalesce(p ->> 'industry', '')), '');
  v_loc   := nullif(btrim(coalesce(p ->> 'location', '')), '');
  v_pemail:= nullif(btrim(coalesce(p ->> 'professional_email', '')), '');
  v_li    := nullif(btrim(coalesce(p ->> 'linkedin_url', '')), '');
  v_bio   := btrim(coalesce(p ->> 'bio', ''));
  v_mot   := btrim(coalesce(p ->> 'motivation', ''));
  v_ach   := nullif(btrim(coalesce(p ->> 'achievements', '')), '');
  v_appr  := nullif(btrim(coalesce(p ->> 'approach', '')), '');
  v_out   := nullif(btrim(coalesce(p ->> 'outcomes', '')), '');
  v_avail := nullif(btrim(coalesce(p ->> 'availability_notes', '')), '');

  IF v_name IS NULL OR char_length(v_name) < 2 OR char_length(v_name) > 120 THEN RAISE EXCEPTION 'Please enter your full name' USING ERRCODE = '22023'; END IF;
  IF v_head IS NULL OR char_length(v_head) < 3 OR char_length(v_head) > 160 THEN RAISE EXCEPTION 'Please add a professional headline (3 to 160 characters)' USING ERRCODE = '22023'; END IF;
  IF v_org IS NOT NULL AND char_length(v_org) > 160 THEN RAISE EXCEPTION 'The organization name is too long' USING ERRCODE = '22023'; END IF;
  IF v_title IS NOT NULL AND char_length(v_title) > 120 THEN RAISE EXCEPTION 'The job title is too long' USING ERRCODE = '22023'; END IF;
  IF v_ind IS NOT NULL AND char_length(v_ind) > 120 THEN RAISE EXCEPTION 'The industry is too long' USING ERRCODE = '22023'; END IF;
  IF v_loc IS NOT NULL AND char_length(v_loc) > 120 THEN RAISE EXCEPTION 'The location is too long' USING ERRCODE = '22023'; END IF;
  IF v_pemail IS NOT NULL AND (char_length(v_pemail) > 200 OR v_pemail !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN RAISE EXCEPTION 'The professional email does not look right' USING ERRCODE = '22023'; END IF;
  IF v_li IS NULL OR v_li !~* '^https?://' OR char_length(v_li) > 300 THEN RAISE EXCEPTION 'Please add your LinkedIn profile link (starting with https://)' USING ERRCODE = '22023'; END IF;
  IF char_length(v_bio) < 20 OR char_length(v_bio) > 3000 THEN RAISE EXCEPTION 'Your professional summary should be 20 to 3000 characters' USING ERRCODE = '22023'; END IF;
  IF char_length(v_mot) < 20 OR char_length(v_mot) > 3000 THEN RAISE EXCEPTION 'Tell us why you want to mentor (20 to 3000 characters)' USING ERRCODE = '22023'; END IF;
  IF v_ach IS NOT NULL AND char_length(v_ach) > 2000 THEN RAISE EXCEPTION 'Achievements are too long (2000 characters at most)' USING ERRCODE = '22023'; END IF;
  IF v_appr IS NOT NULL AND char_length(v_appr) > 2000 THEN RAISE EXCEPTION 'Your mentoring approach is too long (2000 characters at most)' USING ERRCODE = '22023'; END IF;
  IF v_out IS NOT NULL AND char_length(v_out) > 1500 THEN RAISE EXCEPTION 'The outcomes text is too long (1500 characters at most)' USING ERRCODE = '22023'; END IF;
  IF v_avail IS NOT NULL AND char_length(v_avail) > 500 THEN RAISE EXCEPTION 'The availability note is too long (500 characters at most)' USING ERRCODE = '22023'; END IF;

  BEGIN v_years := (p ->> 'years_experience')::numeric; EXCEPTION WHEN OTHERS THEN v_years := NULL; END;
  IF v_years IS NULL OR v_years < 0 OR v_years > 60 OR v_years <> trunc(v_years) THEN RAISE EXCEPTION 'Years of experience should be a whole number from 0 to 60' USING ERRCODE = '22023'; END IF;

  v_expertise := public.mentor_i_clean_list(p -> 'expertise_areas', 12, 60, 'areas of expertise');
  IF cardinality(v_expertise) = 0 THEN RAISE EXCEPTION 'Pick at least one area you can mentor in' USING ERRCODE = '22023'; END IF;
  v_skills := public.mentor_i_clean_list(p -> 'skills', 20, 60, 'skills');
  v_inds   := public.mentor_i_clean_list(p -> 'industries', 10, 60, 'industries');
  v_aud    := public.mentor_i_clean_list(p -> 'audiences', 8, 60, 'audiences');
  v_langs  := public.mentor_i_clean_list(p -> 'languages', 8, 40, 'languages');
  IF cardinality(v_langs) = 0 THEN RAISE EXCEPTION 'Add at least one language you can mentor in' USING ERRCODE = '22023'; END IF;
  v_formats := public.mentor_i_clean_list(p -> 'formats', 2, 20, 'formats');
  IF cardinality(v_formats) = 0 OR NOT (v_formats <@ ARRAY['online', 'in_person']) THEN RAISE EXCEPTION 'Choose online, in person, or both' USING ERRCODE = '22023'; END IF;

  v_exp   := public.mentor_i_clean_items(p -> 'experience', ARRAY['company', 'role', 'start', 'end', 'description'], 10, 1500, 'experience');
  v_edu   := public.mentor_i_clean_items(p -> 'education', ARRAY['institution', 'degree', 'field', 'year'], 6, 200, 'education');
  v_cert  := public.mentor_i_clean_items(p -> 'certifications', ARRAY['name', 'issuer', 'year'], 10, 200, 'certification');
  v_links := public.mentor_i_clean_items(p -> 'links', ARRAY['label', 'url'], 6, 300, 'link');
  FOR l IN SELECT * FROM jsonb_array_elements(v_links) LOOP
    IF coalesce(l ->> 'url', '') !~* '^https?://' THEN RAISE EXCEPTION 'Every supporting link must start with https://' USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF jsonb_array_length(v_exp) = 0 THEN RAISE EXCEPTION 'Add at least one work experience entry' USING ERRCODE = '22023'; END IF;
  IF jsonb_array_length(v_edu) = 0 THEN RAISE EXCEPTION 'Add at least one education or qualification entry' USING ERRCODE = '22023'; END IF;

  -- uploaded documents: only files this person actually uploaded to their own folder of the private bucket
  v_docs := public.mentor_i_clean_items(p -> 'documents', ARRAY['path', 'name', 'kind', 'size', 'type'], 6, 300, 'document');
  FOR d IN SELECT * FROM jsonb_array_elements(v_docs) LOOP
    IF (d ->> 'path') IS NULL OR split_part(d ->> 'path', '/', 1) <> uid::text THEN RAISE EXCEPTION 'A document does not belong to you' USING ERRCODE = '42501'; END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'mentor-application-docs' AND o.name = d ->> 'path') THEN
      RAISE EXCEPTION 'A document was not uploaded. Please attach it again.' USING ERRCODE = '22023'; END IF;
  END LOOP;

  BEGIN
    INSERT INTO public.mentor_applications (user_id, status, full_name, headline, organization, job_title, industry, location, professional_email, linkedin_url, links,
        years_experience, bio, motivation, expertise_areas, skills, industries, experience, education, certifications, achievements, audiences, formats, languages,
        availability_notes, outcomes, approach, documents, declaration_accepted_at)
    VALUES (uid, 'pending', v_name, v_head, v_org, v_title, v_ind, v_loc, v_pemail, v_li, v_links,
        v_years::integer, v_bio, v_mot, v_expertise, v_skills, v_inds, v_exp, v_edu, v_cert, v_ach, v_aud, v_formats, v_langs,
        v_avail, v_out, v_appr, v_docs, now())
    RETURNING id INTO new_id;
  EXCEPTION WHEN unique_violation THEN
    -- lost a race to another submit of the same person: that application is the answer
    SELECT id INTO new_id FROM public.mentor_applications WHERE user_id = uid AND status = 'pending';
    created := false;
  END;
  RETURN jsonb_build_object('id', new_id, 'status', 'pending', 'created', created,
                            'submitted_at', (SELECT created_at FROM public.mentor_applications WHERE id = new_id));
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 5. Admin decisions (approve / reject / suspend / reinstate): each ONE transaction, each checks the caller
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_i_details(a public.mentor_applications) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'organization', a.organization, 'job_title', a.job_title, 'industry', a.industry, 'industries', to_jsonb(a.industries),
    'experience', a.experience, 'education', a.education, 'certifications', a.certifications, 'achievements', a.achievements,
    'languages', to_jsonb(a.languages), 'formats', to_jsonb(a.formats), 'audiences', to_jsonb(a.audiences), 'skills', to_jsonb(a.skills),
    'approach', a.approach, 'outcomes', a.outcomes, 'availability_notes', a.availability_notes, 'links', a.links))
$$;

DROP FUNCTION IF EXISTS public.admin_review_mentor_application(uuid, boolean, text);
CREATE OR REPLACE FUNCTION public.admin_review_mentor_application(_application_id uuid, _approve boolean, _feedback text DEFAULT NULL, _notes text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  a public.mentor_applications;
  fb text := nullif(btrim(coalesce(_feedback, '')), '');
  nt text := nullif(btrim(coalesce(_notes, '')), '');
BEGIN
  IF uid IS NULL OR NOT public.mentor_i_is_admin(uid) THEN RAISE EXCEPTION 'Only admins can review mentor applications' USING ERRCODE = '42501'; END IF;
  IF fb IS NOT NULL AND char_length(fb) > 2000 THEN RAISE EXCEPTION 'Feedback is too long (2000 characters at most)'; END IF;
  IF nt IS NOT NULL AND char_length(nt) > 4000 THEN RAISE EXCEPTION 'Private notes are too long (4000 characters at most)'; END IF;
  SELECT * INTO a FROM public.mentor_applications WHERE id = _application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  IF a.user_id = uid THEN RAISE EXCEPTION 'You cannot review your own application' USING ERRCODE = '42501'; END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'This application was already %', a.status USING ERRCODE = '55000'; END IF;

  IF _approve THEN
    UPDATE public.mentor_applications SET status = 'approved', admin_feedback = fb, reviewed_by = uid, reviewed_at = now() WHERE id = a.id;
    INSERT INTO public.mentors (user_id, expertise, bio, years_experience, linkedin_url, is_verified, verified_at, profile_details)
    VALUES (a.user_id, a.expertise_areas, a.bio, a.years_experience, a.linkedin_url, true, now(), public.mentor_i_details(a))
    ON CONFLICT (user_id) DO UPDATE SET expertise = EXCLUDED.expertise, bio = EXCLUDED.bio, years_experience = EXCLUDED.years_experience,
      linkedin_url = EXCLUDED.linkedin_url, profile_details = EXCLUDED.profile_details, is_verified = true,
      verified_at = coalesce(public.mentors.verified_at, now()), updated_at = now();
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
  INSERT INTO public.mentor_application_events (application_id, actor_id, action, note) VALUES (a.id, uid, CASE WHEN _approve THEN 'approved' ELSE 'rejected' END, fb);
  IF nt IS NOT NULL THEN
    INSERT INTO public.mentor_application_private (application_id, admin_notes, updated_by) VALUES (a.id, nt, uid)
    ON CONFLICT (application_id) DO UPDATE SET admin_notes = EXCLUDED.admin_notes, updated_by = uid, updated_at = now();
  END IF;
  RETURN jsonb_build_object('id', a.id, 'status', CASE WHEN _approve THEN 'approved' ELSE 'rejected' END, 'user_id', a.user_id);
END $$;

CREATE OR REPLACE FUNCTION public.admin_suspend_mentor(_application_id uuid, _reason text, _notes text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); a public.mentor_applications; mid uuid; s record; cancelled integer := 0;
  why text := nullif(btrim(coalesce(_reason, '')), ''); nt text := nullif(btrim(coalesce(_notes, '')), '');
BEGIN
  IF uid IS NULL OR NOT public.mentor_i_is_admin(uid) THEN RAISE EXCEPTION 'Only admins can suspend a mentor' USING ERRCODE = '42501'; END IF;
  IF why IS NULL THEN RAISE EXCEPTION 'Please give a reason'; END IF;
  IF char_length(why) > 2000 THEN RAISE EXCEPTION 'The reason is too long (2000 characters at most)'; END IF;
  IF nt IS NOT NULL AND char_length(nt) > 4000 THEN RAISE EXCEPTION 'Private notes are too long (4000 characters at most)'; END IF;
  SELECT * INTO a FROM public.mentor_applications WHERE id = _application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  IF a.user_id = uid THEN RAISE EXCEPTION 'You cannot suspend yourself' USING ERRCODE = '42501'; END IF;
  IF a.status <> 'approved' THEN RAISE EXCEPTION 'Only an approved mentor can be suspended (this one is %)', a.status USING ERRCODE = '55000'; END IF;

  UPDATE public.mentor_applications SET status = 'suspended', admin_feedback = why, reviewed_by = uid, reviewed_at = now() WHERE id = a.id;
  UPDATE public.mentors SET is_verified = false, updated_at = now() WHERE user_id = a.user_id RETURNING id INTO mid;
  UPDATE public.profiles SET is_mentor = false WHERE id = a.user_id;
  DELETE FROM public.user_roles WHERE user_id = a.user_id AND role::text = 'mentor';
  IF mid IS NOT NULL THEN
    FOR s IN SELECT id FROM public.mentor_sessions WHERE mentor_id = mid AND status IN ('requested', 'confirmed') AND ends_at > now() LOOP
      PERFORM public.mentor_i_cancel_session(s.id, uid, 'This mentor is no longer available.', true);
      cancelled := cancelled + 1;
    END LOOP;
  END IF;
  INSERT INTO public.mentor_application_events (application_id, actor_id, action, note) VALUES (a.id, uid, 'suspended', why);
  IF nt IS NOT NULL THEN
    INSERT INTO public.mentor_application_private (application_id, admin_notes, updated_by) VALUES (a.id, nt, uid)
    ON CONFLICT (application_id) DO UPDATE SET admin_notes = EXCLUDED.admin_notes, updated_by = uid, updated_at = now();
  END IF;
  PERFORM public.mentor_i_notify(a.user_id, 'mentor_suspended', 'Mentor access suspended', 'Your mentor access was suspended. Reason: ' || why, 'mentor_apply', a.id);
  RETURN jsonb_build_object('id', a.id, 'status', 'suspended', 'cancelled_sessions', cancelled);
END $$;

CREATE OR REPLACE FUNCTION public.admin_reinstate_mentor(_application_id uuid, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); a public.mentor_applications; n text := nullif(btrim(coalesce(_note, '')), '');
BEGIN
  IF uid IS NULL OR NOT public.mentor_i_is_admin(uid) THEN RAISE EXCEPTION 'Only admins can reinstate a mentor' USING ERRCODE = '42501'; END IF;
  IF n IS NOT NULL AND char_length(n) > 2000 THEN RAISE EXCEPTION 'The note is too long (2000 characters at most)'; END IF;
  SELECT * INTO a FROM public.mentor_applications WHERE id = _application_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found'; END IF;
  IF a.status <> 'suspended' THEN RAISE EXCEPTION 'Only a suspended mentor can be reinstated (this one is %)', a.status USING ERRCODE = '55000'; END IF;
  UPDATE public.mentor_applications SET status = 'approved', admin_feedback = n, reviewed_by = uid, reviewed_at = now() WHERE id = a.id;
  INSERT INTO public.mentors (user_id, expertise, bio, years_experience, linkedin_url, is_verified, verified_at, profile_details)
  VALUES (a.user_id, a.expertise_areas, a.bio, a.years_experience, a.linkedin_url, true, now(), public.mentor_i_details(a))
  ON CONFLICT (user_id) DO UPDATE SET is_verified = true, verified_at = coalesce(public.mentors.verified_at, now()), updated_at = now();
  UPDATE public.profiles SET is_mentor = true WHERE id = a.user_id;
  INSERT INTO public.user_roles (user_id, role) SELECT a.user_id, 'mentor'
    WHERE NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = a.user_id AND r.role::text = 'mentor');
  INSERT INTO public.mentor_application_events (application_id, actor_id, action, note) VALUES (a.id, uid, 'reinstated', n);
  PERFORM public.mentor_i_notify(a.user_id, 'mentor_reinstated', 'Mentor access restored', 'Your mentor access has been restored.' || coalesce(' Note: ' || n, ''), 'mentor_home', a.id);
  RETURN jsonb_build_object('id', a.id, 'status', 'approved');
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Admin reads: a searchable list and the full record
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_mentor_applications(_status text DEFAULT NULL, _q text DEFAULT NULL, _limit integer DEFAULT 50, _offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  st text := CASE WHEN _status IN ('pending', 'approved', 'rejected', 'suspended') THEN _status END;
  pat text := public.mentor_i_like(_q);
  lim integer := least(greatest(coalesce(_limit, 50), 1), 100); off integer := greatest(coalesce(_offset, 0), 0);
  result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.mentor_i_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Only admins can read the mentor application queue' USING ERRCODE = '42501'; END IF;
  WITH base AS (
    SELECT a.*, p.full_name AS p_name, p.username, p.avatar_url, p.headline AS p_headline
    FROM public.mentor_applications a LEFT JOIN public.profiles p ON p.id = a.user_id
  ), hit AS (
    SELECT * FROM base b
    WHERE pat IS NULL OR concat_ws(' ', b.full_name, b.p_name, b.username, b.organization, b.job_title, b.headline, b.p_headline, array_to_string(b.expertise_areas, ' '), array_to_string(b.skills, ' ')) ILIKE pat
  )
  SELECT jsonb_build_object(
    'counts', jsonb_build_object(
      'pending', count(*) FILTER (WHERE status = 'pending'), 'approved', count(*) FILTER (WHERE status = 'approved'),
      'rejected', count(*) FILTER (WHERE status = 'rejected'), 'suspended', count(*) FILTER (WHERE status = 'suspended'), 'all', count(*)),
    'total', count(*) FILTER (WHERE st IS NULL OR status = st),
    'items', coalesce((SELECT jsonb_agg(row_to_json(x)::jsonb) FROM (
        SELECT h.id, h.user_id, h.status, h.created_at, h.reviewed_at, h.years_experience, h.expertise_areas, h.organization, h.job_title,
               coalesce(nullif(btrim(h.full_name), ''), h.p_name) AS name, coalesce(h.headline, h.p_headline) AS headline, h.username, h.avatar_url
        FROM hit h WHERE st IS NULL OR h.status = st
        ORDER BY (h.status = 'pending') DESC, h.created_at DESC LIMIT lim OFFSET off) x), '[]'::jsonb))
  INTO result FROM hit;
  RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.admin_get_mentor_application(_application_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.mentor_applications; p public.profiles; u record; mid uuid; verified boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.mentor_i_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Only admins can read a mentor application' USING ERRCODE = '42501'; END IF;
  SELECT * INTO a FROM public.mentor_applications WHERE id = _application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO p FROM public.profiles WHERE id = a.user_id;
  SELECT x.email, to_jsonb(x) ->> 'created_at' AS created, to_jsonb(x) ->> 'last_sign_in_at' AS last_sign_in INTO u FROM auth.users x WHERE x.id = a.user_id;
  SELECT m.id, m.is_verified INTO mid, verified FROM public.mentors m WHERE m.user_id = a.user_id;
  RETURN jsonb_build_object(
    'application', to_jsonb(a),
    'applicant', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url, 'headline', p.headline,
                  'location', p.location, 'skills', to_jsonb(p) -> 'skills', 'bio', to_jsonb(p) ->> 'bio', 'is_banned', coalesce(p.is_banned, false),
                  'joined', p.created_at),
    'account', jsonb_build_object('email', u.email, 'created_at', u.created, 'last_sign_in_at', u.last_sign_in,
                  'roles', coalesce((SELECT jsonb_agg(r.role::text ORDER BY r.role::text) FROM public.user_roles r WHERE r.user_id = a.user_id), '[]'::jsonb)),
    'mentor', CASE WHEN mid IS NULL THEN NULL ELSE jsonb_build_object('id', mid, 'is_verified', verified) END,
    'private_notes', (SELECT admin_notes FROM public.mentor_application_private WHERE application_id = a.id),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'action', e.action, 'note', e.note, 'created_at', e.created_at,
                  'actor_id', e.actor_id, 'actor_name', coalesce(nullif(btrim(ap.full_name), ''), 'Admin')) ORDER BY e.created_at)
                FROM public.mentor_application_events e LEFT JOIN public.profiles ap ON ap.id = e.actor_id WHERE e.application_id = a.id), '[]'::jsonb),
    'other_applications', (SELECT count(*) FROM public.mentor_applications o WHERE o.user_id = a.user_id AND o.id <> a.id));
END $$;

-- public-safe background for the mentor profile page: nothing private (no email, notes or documents)
CREATE OR REPLACE FUNCTION public.mentor_public_details(_mentor_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() IS NULL THEN NULL ELSE
    (SELECT m.profile_details FROM public.mentors m JOIN public.profiles p ON p.id = m.user_id
      WHERE (m.id = _mentor_id OR m.user_id = _mentor_id) AND m.is_verified AND NOT coalesce(p.is_banned, false) LIMIT 1) END
$$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Private bucket for the applicant's documents: the owner and admins only
-- ---------------------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('mentor-application-docs', 'mentor-application-docs', false, 10485760,
        ARRAY['application/pdf', 'image/png', 'image/jpeg', 'image/webp',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "mentor application docs: owner uploads" ON storage.objects;
DROP POLICY IF EXISTS "mentor application docs: owner or admin reads" ON storage.objects;
DROP POLICY IF EXISTS "mentor application docs: owner deletes unsubmitted" ON storage.objects;
CREATE POLICY "mentor application docs: owner uploads" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'mentor-application-docs' AND (storage.foldername(name))[1] = auth.uid()::text AND public.mentor_can_apply());
CREATE POLICY "mentor application docs: owner or admin reads" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'mentor-application-docs' AND ((storage.foldername(name))[1] = auth.uid()::text OR coalesce(public.has_role(auth.uid(), 'admin'), false)));
-- a file that a submitted application points to is evidence and stays; only an unused upload can be removed
CREATE POLICY "mentor application docs: owner deletes unsubmitted" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'mentor-application-docs' AND (storage.foldername(name))[1] = auth.uid()::text
         AND NOT EXISTS (SELECT 1 FROM public.mentor_applications a WHERE a.user_id = auth.uid() AND a.documents @> jsonb_build_array(jsonb_build_object('path', name))));

-- ---------------------------------------------------------------------------------------------------
-- 8. Who may call what
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('submit_mentor_application', 'admin_review_mentor_application', 'admin_suspend_mentor', 'admin_reinstate_mentor',
             'admin_list_mentor_applications', 'admin_get_mentor_application', 'mentor_public_details', 'mentor_i_clean_items', 'mentor_i_clean_list', 'mentor_i_details')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', f);
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('submit_mentor_application', 'admin_review_mentor_application', 'admin_suspend_mentor', 'admin_reinstate_mentor',
             'admin_list_mentor_applications', 'admin_get_mentor_application', 'mentor_public_details')
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- Rollback notes: DROP the functions above, the two history / notes tables, the three storage policies and the bucket (after emptying it);
-- the added columns can stay (they default to empty). Re-create the 3-argument admin_review_mentor_application() from 20260925100000.
