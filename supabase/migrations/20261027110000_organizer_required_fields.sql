-- =====================================================================================================================
-- Organizer Portal, part 2: required fields, and admins are told about every new organizer.
-- Backward compatible and safe to run twice. Run AFTER 20261027100000_organizer_portal.sql.
--   1. An organizer profile must be complete (every field) when it is created or edited.
--   2. A hackathon must carry its important details before it can be submitted or approved (the same list the form shows).
--   3. Admins get an in-app notification when an organizer profile is created (hackathon submissions already notify them).
--   4. Admins can list organizer profiles (Hackathon Management -> Organizers) and the sidebar badge counts them too.
-- =====================================================================================================================

-- 1. complete profiles. NOT VALID: rows that already exist are left alone, every new or edited row must pass.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'organizer_profile_complete') THEN
    ALTER TABLE public.organizer_profiles ADD CONSTRAINT organizer_profile_complete CHECK (
      char_length(btrim(coalesce(description, ''))) >= 20
      AND coalesce(website, '') <> '' AND coalesce(contact_email, '') <> ''
      AND coalesce(contact_phone, '') ~ '^\+?[0-9][0-9 ()-]{6,18}$'
      AND char_length(btrim(coalesce(city, ''))) >= 2) NOT VALID;
  END IF;
END $$;

-- 2. more required fields on a hackathon
CREATE OR REPLACE FUNCTION public.hackathon_submission_problems(_s public.hackathon_submissions) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE p text[] := '{}'; q jsonb; ids text[] := '{}'; qid text;
BEGIN
  IF char_length(btrim(_s.title)) < 5 THEN p := p || 'Give the hackathon a title (at least 5 characters)'; END IF;
  IF char_length(btrim(_s.description)) < 50 THEN p := p || 'Describe the hackathon (at least 50 characters)'; END IF;
  IF _s.start_date IS NULL OR _s.end_date IS NULL THEN p := p || 'Set the start and end dates';
  ELSE
    IF _s.end_date <= _s.start_date THEN p := p || 'The end date must be after the start date'; END IF;
    IF _s.end_date <= now() THEN p := p || 'The end date is already in the past'; END IF;
  END IF;
  IF _s.registration_mode = 'platform' AND _s.registration_deadline IS NULL THEN p := p || 'Set a registration deadline'; END IF;
  IF _s.registration_deadline IS NOT NULL AND _s.end_date IS NOT NULL AND _s.registration_deadline > _s.end_date THEN p := p || 'Registration must close on or before the end date'; END IF;
  IF _s.mode <> 'online' AND char_length(btrim(coalesce(_s.venue, _s.city, ''))) < 2 THEN p := p || 'Add the venue or city for an in-person or hybrid event'; END IF;
  IF cardinality(_s.themes) < 1 THEN p := p || 'Choose at least one theme'; END IF;
  IF _s.team_size_max < _s.team_size_min THEN p := p || 'The largest team size cannot be smaller than the smallest'; END IF;
  IF _s.allows_solo AND _s.team_size_min > 1 THEN p := p || 'Solo entries need a smallest team size of 1'; END IF;
  IF _s.registration_mode = 'external' AND coalesce(_s.external_url, '') = '' THEN p := p || 'Add the link where people register'; END IF;
  IF char_length(btrim(coalesce(_s.tagline, ''))) < 10 THEN p := p || 'Add a tagline (at least 10 characters)'; END IF;
  IF _s.banner_path IS NULL THEN p := p || 'Upload a banner image'; END IF;
  IF cardinality(_s.eligibility) < 1 THEN p := p || 'Say who the hackathon is open to'; END IF;
  IF char_length(btrim(coalesce(_s.rules, ''))) < 20 THEN p := p || 'Write the rules (at least 20 characters)'; END IF;
  IF coalesce(_s.contact_email, '') = '' THEN p := p || 'Add a contact email for participants'; END IF;
  IF jsonb_array_length(_s.prizes) < 1 AND char_length(btrim(coalesce(_s.prize_pool_text, ''))) < 1 THEN p := p || 'Add the prizes (or a prize pool)'; END IF;
  IF _s.registration_mode = 'platform' THEN
    FOR q IN SELECT * FROM jsonb_array_elements(_s.custom_questions) LOOP
      qid := q ->> 'id';
      IF jsonb_typeof(q) <> 'object' OR coalesce(qid, '') !~ '^[a-z0-9_]{1,40}$' OR char_length(btrim(coalesce(q ->> 'label', ''))) < 2 OR char_length(q ->> 'label') > 200 THEN
        p := p || 'Every application question needs a label'; EXIT;
      END IF;
      IF coalesce(q ->> 'type', '') NOT IN ('text', 'long_text', 'choice', 'url') THEN p := p || ('Question "' || left(q ->> 'label', 40) || '" has an unknown type'); END IF;
      IF q ->> 'type' = 'choice' AND (jsonb_typeof(q -> 'options') <> 'array' OR jsonb_array_length(q -> 'options') NOT BETWEEN 2 AND 10) THEN
        p := p || ('Question "' || left(q ->> 'label', 40) || '" needs 2 to 10 choices');
      END IF;
      IF qid = ANY (ids) THEN p := p || 'Two application questions share the same id'; END IF;
      ids := ids || qid;
    END LOOP;
  END IF;
  RETURN p;
END $$;
REVOKE ALL ON FUNCTION public.hackathon_submission_problems(public.hackathon_submissions) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hackathon_submission_problems(public.hackathon_submissions) TO authenticated;

-- 3. tell the admins about a new organizer
CREATE OR REPLACE FUNCTION public.notify_admins_new_organizer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record;
BEGIN
  FOR a IN SELECT user_id FROM public.user_roles WHERE role = 'admin' LOOP
    PERFORM public.organizer_notify(a.user_id, 'New organizer to verify', NEW.org_name || ' created an organizer profile.', 'organizer_profile', NEW.user_id, NEW.user_id);
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_admins_new_organizer() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_admins_new_organizer ON public.organizer_profiles;
CREATE TRIGGER trg_notify_admins_new_organizer AFTER INSERT ON public.organizer_profiles FOR EACH ROW EXECUTE FUNCTION public.notify_admins_new_organizer();

-- 4. the admin list of organizers
CREATE OR REPLACE FUNCTION public.admin_list_organizers(_verified text DEFAULT 'unverified', _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE total integer; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT count(*) INTO total FROM public.organizer_profiles o WHERE _verified = 'all' OR (_verified = 'verified') = o.is_verified;
  SELECT coalesce(jsonb_agg(r ORDER BY (r ->> 'created_at') DESC), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object('user_id', o.user_id, 'org_name', o.org_name, 'org_type', o.org_type, 'description', o.description, 'website', o.website, 'contact_email', o.contact_email,
             'contact_phone', o.contact_phone, 'city', o.city, 'is_verified', o.is_verified, 'created_at', o.created_at,
             'owner', jsonb_build_object('full_name', p.full_name, 'username', p.username, 'college', p.college),
             'events', (SELECT count(*) FROM public.hackathon_submissions s WHERE s.owner_id = o.user_id),
             'approved_events', (SELECT count(*) FROM public.hackathon_submissions s WHERE s.owner_id = o.user_id AND s.status = 'approved')) AS r
    FROM public.organizer_profiles o LEFT JOIN public.profiles p ON p.id = o.user_id
    WHERE _verified = 'all' OR (_verified = 'verified') = o.is_verified
    ORDER BY o.created_at DESC LIMIT least(greatest(_limit, 1), 100) OFFSET greatest(_offset, 0)) x;
  RETURN jsonb_build_object('total', total, 'rows', rows);
END $$;
REVOKE ALL ON FUNCTION public.admin_list_organizers(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_organizers(text, integer, integer) TO authenticated;

-- the sidebar badge: hackathons waiting for review + organizers waiting for verification
DO $do$
BEGIN
  IF to_regprocedure('public.admin_pending_counts()') IS NOT NULL AND to_regclass('public.mentor_applications') IS NOT NULL AND to_regclass('public.content_reports') IS NOT NULL THEN
    EXECUTE $fn$
      CREATE OR REPLACE FUNCTION public.admin_pending_counts() RETURNS jsonb
      LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $body$
      BEGIN
        PERFORM public.admin_i_require();
        RETURN jsonb_build_object(
          'mentor_applications', (SELECT count(*) FROM public.mentor_applications WHERE status = 'pending'),
          'reports', (SELECT count(*) FROM public.content_reports WHERE status = 'pending'),
          'feedback', CASE WHEN to_regclass('public.platform_feedback') IS NOT NULL THEN (SELECT count(*) FROM public.platform_feedback WHERE status = 'new') ELSE 0 END,
          'hackathons', (SELECT count(*) FROM public.hackathon_submissions WHERE status = 'pending_review') + (SELECT count(*) FROM public.organizer_profiles WHERE NOT is_verified));
      END $body$ $fn$;
    REVOKE ALL ON FUNCTION public.admin_pending_counts() FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.admin_pending_counts() TO authenticated;
  END IF;
END $do$;
