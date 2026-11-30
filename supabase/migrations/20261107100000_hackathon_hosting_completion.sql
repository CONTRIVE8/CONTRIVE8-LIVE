-- =====================================================================================================================
-- HackRadar hosting workflow, completion. EXTENDS the Organizer Portal (20261027100000 / 20261027110000); nothing is dropped,
-- no row is deleted, and it is safe to run twice. Run AFTER those two migrations.
--
--   1. Organizer profile: more fields (contact person, social links, previous events, private supporting document), more organizer types,
--      and it can be saved as an INCOMPLETE draft. Completeness is checked when the event is submitted and again when it is approved
--      (organizer_profile_problems), instead of by a table constraint that blocked every incomplete save.
--   2. Hackathon form: timezone, registration opening, results date, country / state, online instructions, accessibility, category, judging
--      criteria, submission requirements, code of conduct, fee, age limits, prerequisites, prize terms, benefits, website, social links.
--   3. Review workflow: 'under_review' (an admin has picked it up), change requests that name the form sections to fix, restore after a
--      suspension, a review history (append-only) with organizer-visible messages and admin-only internal notes, and a version counter.
--   4. Admin queue: search, sort, review state, flags computed from real data; an admin cannot review their own event.
--   5. A published event's registration deadline can no longer be extended from the live controls (that is a material change that needs review).
--   6. Registration cannot open before the organizer's registration start.
--   7. Decision notifications are also queued as email (through the existing, setting-aware email queue).
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. helpers
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.all_http_urls(_u text[]) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(bool_and(x ~* '^https?://[^\s]+$' AND char_length(x) <= 300), true) FROM unnest(_u) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Organizer profile
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.organizer_profiles DROP CONSTRAINT IF EXISTS organizer_profiles_org_type_check;
ALTER TABLE public.organizer_profiles ADD CONSTRAINT organizer_profiles_org_type_check
  CHECK (org_type IN ('college', 'club', 'company', 'startup', 'community', 'individual', 'ngo', 'nonprofit', 'other'));

ALTER TABLE public.organizer_profiles
  ADD COLUMN IF NOT EXISTS contact_name text CHECK (contact_name IS NULL OR char_length(contact_name) <= 100),
  ADD COLUMN IF NOT EXISTS country text CHECK (country IS NULL OR char_length(country) <= 80),
  ADD COLUMN IF NOT EXISTS social_links text[] NOT NULL DEFAULT '{}' CHECK (cardinality(social_links) <= 6 AND public.all_http_urls(social_links)),
  ADD COLUMN IF NOT EXISTS previous_events text CHECK (previous_events IS NULL OR char_length(previous_events) <= 2000),
  ADD COLUMN IF NOT EXISTS supporting_doc_path text,
  ADD COLUMN IF NOT EXISTS supporting_doc_name text CHECK (supporting_doc_name IS NULL OR char_length(supporting_doc_name) <= 200);

-- the old rule ("every field, on every save") made an unfinished profile impossible to save. Completeness is now checked on submit and approve.
ALTER TABLE public.organizer_profiles DROP CONSTRAINT IF EXISTS organizer_profile_complete;

GRANT INSERT (contact_name, country, social_links, previous_events, supporting_doc_path, supporting_doc_name) ON public.organizer_profiles TO authenticated;
GRANT UPDATE (contact_name, country, social_links, previous_events, supporting_doc_path, supporting_doc_name) ON public.organizer_profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.organizer_profile_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.logo_path IS NOT NULL AND left(NEW.logo_path, length(NEW.user_id::text) + 1) <> NEW.user_id::text || '/' THEN
    RAISE EXCEPTION 'That file is not in your own folder';
  END IF;
  IF NEW.supporting_doc_path IS NOT NULL AND left(NEW.supporting_doc_path, length(NEW.user_id::text) + 1) <> NEW.user_id::text || '/' THEN
    RAISE EXCEPTION 'That document is not in your own folder';
  END IF;
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN NEW.is_verified := false; NEW.verified_by := NULL; NEW.verified_at := NULL;
    ELSE NEW.is_verified := OLD.is_verified; NEW.verified_by := OLD.verified_by; NEW.verified_at := OLD.verified_at; END IF;
  END IF;
  RETURN NEW;
END $$;

-- What is still missing from an organizer profile. Not every organizer has a company registration: the proof asked for depends on the type.
CREATE OR REPLACE FUNCTION public.organizer_profile_problems(_o public.organizer_profiles) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE p text[] := '{}';
BEGIN
  IF char_length(btrim(coalesce(_o.org_name, ''))) < 2 THEN p := array_append(p, 'Enter the organizer or organization name'); END IF;
  IF char_length(btrim(coalesce(_o.description, ''))) < 20 THEN p := array_append(p, 'Describe the organization (at least 20 characters)'); END IF;
  IF char_length(btrim(coalesce(_o.contact_name, ''))) < 2 THEN p := array_append(p, 'Enter the name of the contact person'); END IF;
  IF coalesce(_o.contact_email, '') = '' THEN p := array_append(p, 'Enter an official contact email'); END IF;
  IF coalesce(_o.contact_phone, '') <> '' AND _o.contact_phone !~ '^\+?[0-9][0-9 ()-]{6,18}$' THEN p := array_append(p, 'The contact number does not look right'); END IF;
  IF char_length(btrim(coalesce(_o.city, ''))) < 2 THEN p := array_append(p, 'Enter the organization''s city'); END IF;
  IF _o.org_type IN ('company', 'startup', 'college', 'ngo', 'nonprofit') THEN
    IF coalesce(_o.website, '') = '' AND _o.supporting_doc_path IS NULL THEN p := array_append(p, 'Add the organization''s website or upload a supporting document'); END IF;
  ELSIF coalesce(_o.website, '') = '' AND cardinality(coalesce(_o.social_links, '{}')) = 0 AND char_length(btrim(coalesce(_o.previous_events, ''))) < 10 THEN
    p := array_append(p, 'Add a website, a social page, or describe events you ran before, so a reviewer can check who you are');
  END IF;
  RETURN p;
END $$;

-- incomplete / complete / verified, for the badge on the profile page
CREATE OR REPLACE FUNCTION public.organizer_profile_state(_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := coalesce(_user, auth.uid()); o public.organizer_profiles; probs text[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF uid <> auth.uid() AND NOT coalesce(public.has_role(auth.uid(), 'admin'), false) THEN RAISE EXCEPTION 'Not allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = uid;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'none', 'problems', '[]'::jsonb); END IF;
  probs := public.organizer_profile_problems(o);
  RETURN jsonb_build_object('status', CASE WHEN o.is_verified THEN 'verified' WHEN cardinality(probs) = 0 THEN 'complete' ELSE 'incomplete' END, 'problems', to_jsonb(probs));
END $$;
REVOKE ALL ON FUNCTION public.organizer_profile_problems(public.organizer_profiles) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organizer_profile_problems(public.organizer_profiles) TO authenticated;
REVOKE ALL ON FUNCTION public.organizer_profile_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organizer_profile_state(uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The hackathon form: the sections that were missing
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.hackathon_submissions
  ADD COLUMN IF NOT EXISTS timezone text CHECK (timezone IS NULL OR char_length(timezone) <= 60),
  ADD COLUMN IF NOT EXISTS registration_start timestamptz,
  ADD COLUMN IF NOT EXISTS results_date timestamptz,
  ADD COLUMN IF NOT EXISTS country text CHECK (country IS NULL OR char_length(country) <= 80),
  ADD COLUMN IF NOT EXISTS state text CHECK (state IS NULL OR char_length(state) <= 80),
  ADD COLUMN IF NOT EXISTS online_instructions text CHECK (online_instructions IS NULL OR char_length(online_instructions) <= 2000),
  ADD COLUMN IF NOT EXISTS accessibility text CHECK (accessibility IS NULL OR char_length(accessibility) <= 1000),
  ADD COLUMN IF NOT EXISTS category text CHECK (category IS NULL OR char_length(category) <= 80),
  ADD COLUMN IF NOT EXISTS judging_criteria text CHECK (judging_criteria IS NULL OR char_length(judging_criteria) <= 4000),
  ADD COLUMN IF NOT EXISTS submission_requirements text CHECK (submission_requirements IS NULL OR char_length(submission_requirements) <= 4000),
  ADD COLUMN IF NOT EXISTS code_of_conduct text CHECK (code_of_conduct IS NULL OR char_length(code_of_conduct) <= 4000),
  ADD COLUMN IF NOT EXISTS participation_fee text CHECK (participation_fee IS NULL OR char_length(participation_fee) <= 200),
  ADD COLUMN IF NOT EXISTS age_restrictions text CHECK (age_restrictions IS NULL OR char_length(age_restrictions) <= 200),
  ADD COLUMN IF NOT EXISTS prerequisites text CHECK (prerequisites IS NULL OR char_length(prerequisites) <= 1000),
  ADD COLUMN IF NOT EXISTS prize_terms text CHECK (prize_terms IS NULL OR char_length(prize_terms) <= 2000),
  ADD COLUMN IF NOT EXISTS benefits text[] NOT NULL DEFAULT '{}' CHECK (cardinality(benefits) <= 8),
  ADD COLUMN IF NOT EXISTS benefits_note text CHECK (benefits_note IS NULL OR char_length(benefits_note) <= 1000),
  ADD COLUMN IF NOT EXISTS event_website text CHECK (event_website IS NULL OR event_website ~* '^https?://[^\s]+$'),
  ADD COLUMN IF NOT EXISTS social_links text[] NOT NULL DEFAULT '{}' CHECK (cardinality(social_links) <= 6 AND public.all_http_urls(social_links)),
  -- review state (written only by the review functions)
  ADD COLUMN IF NOT EXISTS review_sections text[] NOT NULL DEFAULT '{}' CHECK (cardinality(review_sections) <= 12),
  ADD COLUMN IF NOT EXISTS reviewer_id uuid,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0;

ALTER TABLE public.hackathon_submissions DROP CONSTRAINT IF EXISTS hackathon_submissions_status_check;
ALTER TABLE public.hackathon_submissions ADD CONSTRAINT hackathon_submissions_status_check
  CHECK (status IN ('draft', 'pending_review', 'under_review', 'changes_requested', 'approved', 'rejected', 'unpublished'));

GRANT INSERT (timezone, registration_start, results_date, country, state, online_instructions, accessibility, category, judging_criteria, submission_requirements, code_of_conduct,
              participation_fee, age_restrictions, prerequisites, prize_terms, benefits, benefits_note, event_website, social_links) ON public.hackathon_submissions TO authenticated;
GRANT UPDATE (timezone, registration_start, results_date, country, state, online_instructions, accessibility, category, judging_criteria, submission_requirements, code_of_conduct,
              participation_fee, age_restrictions, prerequisites, prize_terms, benefits, benefits_note, event_website, social_links) ON public.hackathon_submissions TO authenticated;

-- An owner may delete only a draft that was never submitted. Anything that went to review keeps its decision history.
DROP POLICY IF EXISTS "submissions: owner delete unpublished" ON public.hackathon_submissions;
CREATE POLICY "submissions: owner delete unpublished" ON public.hackathon_submissions FOR DELETE TO authenticated
  USING (owner_id = auth.uid() AND status = 'draft' AND version = 0 AND published_hackathon_id IS NULL);

-- the browser can edit content only. Status, review fields and the listing are never writable from the browser; nothing is editable during review.
CREATE OR REPLACE FUNCTION public.hackathon_submission_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE content_changed boolean;
  server_cols text[] := ARRAY['status','submitted_at','reviewed_by','reviewed_at','review_note','published_hackathon_id','published_at','updated_at','owner_id','review_sections','reviewer_id','version'];
BEGIN
  IF NEW.banner_path IS NOT NULL AND left(NEW.banner_path, length(NEW.owner_id::text) + 1) <> NEW.owner_id::text || '/' THEN RAISE EXCEPTION 'That banner is not in your own folder'; END IF;
  IF NEW.document_path IS NOT NULL AND left(NEW.document_path, length(NEW.owner_id::text) + 1) <> NEW.owner_id::text || '/' THEN RAISE EXCEPTION 'That document is not in your own folder'; END IF;
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;       -- the review / lifecycle functions run as the owner of the database
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.organizer_profiles WHERE user_id = NEW.owner_id) THEN RAISE EXCEPTION 'Create your organizer profile first'; END IF;
    NEW.status := 'draft'; NEW.submitted_at := NULL; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL; NEW.review_note := NULL;
    NEW.published_hackathon_id := NULL; NEW.published_at := NULL; NEW.review_sections := '{}'; NEW.reviewer_id := NULL; NEW.version := 0;
    RETURN NEW;
  END IF;
  content_changed := (to_jsonb(NEW) - server_cols) IS DISTINCT FROM (to_jsonb(OLD) - server_cols);
  NEW.owner_id := OLD.owner_id; NEW.status := OLD.status; NEW.submitted_at := OLD.submitted_at; NEW.reviewed_by := OLD.reviewed_by; NEW.reviewed_at := OLD.reviewed_at;
  NEW.review_note := OLD.review_note; NEW.published_hackathon_id := OLD.published_hackathon_id; NEW.published_at := OLD.published_at;
  NEW.review_sections := OLD.review_sections; NEW.reviewer_id := OLD.reviewer_id; NEW.version := OLD.version;
  IF content_changed THEN
    IF OLD.status IN ('pending_review', 'under_review') THEN RAISE EXCEPTION 'This event is in review. Withdraw it from review to make changes.' USING ERRCODE = '42501'; END IF;
    -- editing an approved event creates a new draft of it; the live listing stays exactly as approved until the new version is approved
    IF OLD.status IN ('approved', 'unpublished') THEN NEW.status := 'draft'; END IF;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. Review history (append-only). `message` is shown to the organizer; `internal_note` and `snapshot` are for admins only.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hackathon_review_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id uuid NOT NULL REFERENCES public.hackathon_submissions(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,
  actor_role text NOT NULL CHECK (actor_role IN ('organizer', 'admin', 'system')),
  action text NOT NULL CHECK (action IN ('submitted', 'resubmitted', 'withdrawn', 'review_started', 'approved', 'changes_requested', 'rejected', 'suspended', 'restored', 'edited_after_publication')),
  from_status text,
  to_status text,
  message text CHECK (message IS NULL OR char_length(message) <= 1000),
  internal_note text CHECK (internal_note IS NULL OR char_length(internal_note) <= 1000),
  sections text[] NOT NULL DEFAULT '{}',
  version integer,
  snapshot jsonb
);
CREATE INDEX IF NOT EXISTS hackathon_review_history_sub_idx ON public.hackathon_review_history (submission_id, created_at DESC);
ALTER TABLE public.hackathon_review_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hackathon_review_history FROM PUBLIC, anon, authenticated;     -- read only through the two functions below

CREATE OR REPLACE FUNCTION public.hackathon_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The review history cannot be changed or deleted' USING ERRCODE = '42501'; END $$;
DROP TRIGGER IF EXISTS hackathon_history_immutable ON public.hackathon_review_history;
CREATE TRIGGER hackathon_history_immutable BEFORE UPDATE OR DELETE ON public.hackathon_review_history FOR EACH ROW EXECUTE FUNCTION public.hackathon_history_immutable();

CREATE OR REPLACE FUNCTION public.hackathon_i_history(_sub uuid, _actor uuid, _role text, _action text, _from text, _to text, _message text, _internal text, _sections text[], _version integer, _snapshot jsonb DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.hackathon_review_history (submission_id, actor_id, actor_role, action, from_status, to_status, message, internal_note, sections, version, snapshot)
  VALUES (_sub, _actor, _role, _action, _from, _to, left(_message, 1000), left(_internal, 1000), coalesce(_sections, '{}'), _version, _snapshot)
$$;
REVOKE ALL ON FUNCTION public.hackathon_i_history(uuid, uuid, text, text, text, text, text, text, text[], integer, jsonb) FROM PUBLIC, anon, authenticated;

-- the organizer's own view of the history: decisions and feedback, never internal notes or snapshots
CREATE OR REPLACE FUNCTION public.organizer_submission_history(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF NOT (public.can_manage_submission(_id, auth.uid()) OR coalesce(public.has_role(auth.uid(), 'admin'), false)) THEN RAISE EXCEPTION 'Event not found' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'created_at', h.created_at, 'actor_role', h.actor_role, 'action', h.action, 'from_status', h.from_status,
                     'to_status', h.to_status, 'message', h.message, 'sections', h.sections, 'version', h.version) ORDER BY h.created_at DESC, h.id DESC)
                   FROM public.hackathon_review_history h WHERE h.submission_id = _id), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.organizer_submission_history(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organizer_submission_history(uuid) TO authenticated;

-- a change to a live (approved / suspended) event moves it back to a draft: record who changed it, once per edit session
CREATE OR REPLACE FUNCTION public.hackathon_submission_log_edit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.status IN ('approved', 'unpublished') AND NEW.status = 'draft' THEN
    PERFORM public.hackathon_i_history(NEW.id, auth.uid(), 'organizer', 'edited_after_publication', OLD.status, 'draft',
      'Edited a published event. The live listing stays as approved until the new version is approved.', NULL, '{}', NEW.version);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.hackathon_submission_log_edit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_hackathon_submission_log_edit ON public.hackathon_submissions;
CREATE TRIGGER trg_hackathon_submission_log_edit AFTER UPDATE ON public.hackathon_submissions FOR EACH ROW EXECUTE FUNCTION public.hackathon_submission_log_edit();

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Validation: the one list of rules (used by Submit and again by Approve)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.money_amount(_t text) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _t ~* '^\s*(₹|rs\.?|inr|\$|usd)?\s*[0-9][0-9,]*(\.[0-9]+)?\s*$' THEN replace(regexp_replace(_t, '[^0-9.,]', '', 'g'), ',', '')::numeric END
$$;

CREATE OR REPLACE FUNCTION public.hackathon_submission_problems(_s public.hackathon_submissions) RETURNS text[]
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE p text[] := '{}'; q jsonb; ids text[] := '{}'; qid text; pool numeric; total numeric := 0; amt numeric; pr jsonb; all_numeric boolean := true;
BEGIN
  IF char_length(btrim(_s.title)) < 5 THEN p := array_append(p, 'Give the hackathon a title (at least 5 characters)'); END IF;
  IF char_length(btrim(_s.description)) < 50 THEN p := array_append(p, 'Describe the hackathon (at least 50 characters)'); END IF;
  IF char_length(btrim(coalesce(_s.category, ''))) < 2 THEN p := array_append(p, 'Choose the category or domain of the hackathon'); END IF;
  IF _s.start_date IS NULL OR _s.end_date IS NULL THEN p := array_append(p, 'Set the start and end dates');
  ELSE
    IF _s.end_date <= _s.start_date THEN p := array_append(p, 'The end date must be after the start date'); END IF;
    IF _s.end_date <= now() THEN p := array_append(p, 'The end date is already in the past'); END IF;
  END IF;
  IF coalesce(_s.timezone, '') = '' OR NOT EXISTS (SELECT 1 FROM pg_timezone_names z WHERE z.name = _s.timezone) THEN p := array_append(p, 'Choose the event''s timezone'); END IF;
  IF _s.registration_mode = 'platform' AND _s.registration_deadline IS NULL THEN p := array_append(p, 'Set a registration deadline'); END IF;
  IF _s.registration_deadline IS NOT NULL AND _s.end_date IS NOT NULL AND _s.registration_deadline > _s.end_date THEN p := array_append(p, 'Registration must close on or before the end date'); END IF;
  IF _s.registration_start IS NOT NULL AND _s.registration_deadline IS NOT NULL AND _s.registration_start >= _s.registration_deadline THEN p := array_append(p, 'Registration must open before it closes'); END IF;
  IF _s.registration_start IS NOT NULL AND _s.end_date IS NOT NULL AND _s.registration_start >= _s.end_date THEN p := array_append(p, 'Registration must open before the event ends'); END IF;
  IF _s.results_date IS NOT NULL AND _s.end_date IS NOT NULL AND _s.results_date < _s.end_date THEN p := array_append(p, 'Results cannot be announced before the event ends'); END IF;
  IF _s.mode <> 'online' AND char_length(btrim(coalesce(_s.venue, _s.city, ''))) < 2 THEN p := array_append(p, 'Add the venue or city for an in-person or hybrid event'); END IF;
  IF _s.mode <> 'offline' AND char_length(btrim(coalesce(_s.online_instructions, ''))) < 10 THEN p := array_append(p, 'Explain how people take part online (at least 10 characters)'); END IF;
  IF cardinality(_s.themes) < 1 THEN p := array_append(p, 'Choose at least one theme'); END IF;
  IF _s.team_size_max < _s.team_size_min THEN p := array_append(p, 'The largest team size cannot be smaller than the smallest'); END IF;
  IF _s.allows_solo AND _s.team_size_min > 1 THEN p := array_append(p, 'Solo entries need a smallest team size of 1'); END IF;
  IF _s.registration_mode = 'external' AND coalesce(_s.external_url, '') = '' THEN p := array_append(p, 'Add the link where people register'); END IF;
  IF char_length(btrim(coalesce(_s.tagline, ''))) < 10 THEN p := array_append(p, 'Add a tagline (at least 10 characters)'); END IF;
  IF _s.banner_path IS NULL THEN p := array_append(p, 'Upload a banner image'); END IF;
  IF cardinality(_s.eligibility) < 1 THEN p := array_append(p, 'Say who the hackathon is open to'); END IF;
  IF char_length(btrim(coalesce(_s.rules, ''))) < 20 THEN p := array_append(p, 'Write the rules (at least 20 characters)'); END IF;
  IF char_length(btrim(coalesce(_s.judging_criteria, ''))) < 20 THEN p := array_append(p, 'Explain how projects will be judged (at least 20 characters)'); END IF;
  IF coalesce(_s.contact_email, '') = '' THEN p := array_append(p, 'Add a contact email for participants'); END IF;
  IF jsonb_array_length(_s.prizes) < 1 AND char_length(btrim(coalesce(_s.prize_pool_text, ''))) < 1 THEN p := array_append(p, 'Add the prizes (or a prize pool)'); END IF;
  -- prize claims must be complete and consistent
  IF char_length(btrim(coalesce(_s.prize_pool_text, ''))) > 0 AND jsonb_array_length(_s.prizes) < 1 AND char_length(btrim(coalesce(_s.prize_terms, ''))) < 10 THEN
    p := array_append(p, 'You stated a prize pool: list the individual prizes, or explain how it is awarded in the prize terms');
  END IF;
  pool := public.money_amount(_s.prize_pool_text);
  IF pool IS NOT NULL AND jsonb_array_length(_s.prizes) > 0 THEN
    FOR pr IN SELECT * FROM jsonb_array_elements(_s.prizes) LOOP
      amt := public.money_amount(pr ->> 'amount');
      IF amt IS NULL THEN all_numeric := false; ELSE total := total + amt; END IF;
    END LOOP;
    IF total > pool THEN p := array_append(p, 'The listed prizes add up to more than the stated prize pool. Check the amounts'); END IF;
  END IF;
  IF (_s.benefits && ARRAY['internships', 'jobs']) AND char_length(btrim(coalesce(_s.benefits_note, ''))) < 10 THEN
    p := array_append(p, 'You offer internships or jobs: describe them (who offers them, how many)');
  END IF;
  IF _s.registration_mode = 'platform' THEN
    FOR q IN SELECT * FROM jsonb_array_elements(_s.custom_questions) LOOP
      qid := q ->> 'id';
      IF jsonb_typeof(q) <> 'object' OR coalesce(qid, '') !~ '^[a-z0-9_]{1,40}$' OR char_length(btrim(coalesce(q ->> 'label', ''))) < 2 OR char_length(q ->> 'label') > 200 THEN
        p := array_append(p, 'Every application question needs a label'); EXIT;
      END IF;
      IF coalesce(q ->> 'type', '') NOT IN ('text', 'long_text', 'choice', 'url') THEN p := array_append(p, ('Question "' || left(q ->> 'label', 40) || '" has an unknown type')); END IF;
      IF q ->> 'type' = 'choice' AND (jsonb_typeof(q -> 'options') <> 'array' OR jsonb_array_length(q -> 'options') NOT BETWEEN 2 AND 10) THEN
        p := array_append(p, ('Question "' || left(q ->> 'label', 40) || '" needs 2 to 10 choices'));
      END IF;
      IF qid = ANY (ids) THEN p := array_append(p, 'Two application questions share the same id'); END IF;
      ids := ids || qid;
    END LOOP;
  END IF;
  RETURN p;
END $$;
REVOKE ALL ON FUNCTION public.hackathon_submission_problems(public.hackathon_submissions) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hackathon_submission_problems(public.hackathon_submissions) TO authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Organizer actions: submit / resubmit / withdraw
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_hackathon_submission(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); s public.hackathon_submissions; o public.organizer_profiles; probs text[]; oprobs text[]; a record; was integer; fresh public.hackathon_submissions;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR s.owner_id <> uid THEN RAISE EXCEPTION 'Event not found' USING ERRCODE = '42501'; END IF;
  IF s.status IN ('pending_review', 'under_review') THEN RAISE EXCEPTION 'This event is already waiting for review'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Create your organizer profile first'; END IF;
  oprobs := public.organizer_profile_problems(o);
  IF cardinality(oprobs) > 0 THEN RAISE EXCEPTION 'Complete your organizer profile first: %', array_to_string(oprobs[1:3], '; '); END IF;
  probs := public.hackathon_submission_problems(s);
  IF cardinality(probs) > 0 THEN RAISE EXCEPTION 'Please fix: %', array_to_string(probs[1:4], '; '); END IF;
  was := s.version;
  UPDATE public.hackathon_submissions SET status = 'pending_review', submitted_at = now(), review_note = NULL, review_sections = '{}', reviewed_by = NULL, reviewed_at = NULL, reviewer_id = NULL, version = version + 1
   WHERE id = _id RETURNING * INTO fresh;
  PERFORM public.hackathon_i_history(_id, uid, 'organizer', CASE WHEN was > 0 THEN 'resubmitted' ELSE 'submitted' END, s.status, 'pending_review', NULL, NULL, '{}', fresh.version,
    to_jsonb(fresh) - ARRAY['reviewer_id', 'reviewed_by']);
  FOR a IN SELECT user_id FROM public.user_roles WHERE role = 'admin' LOOP
    PERFORM public.organizer_notify(a.user_id, CASE WHEN was > 0 THEN 'Hackathon resubmitted for review' ELSE 'Hackathon waiting for review' END,
      '"' || s.title || '" by ' || o.org_name || CASE WHEN was > 0 THEN ' was resubmitted.' ELSE ' was submitted.' END, 'organizer_review', _id, uid);
  END LOOP;
  PERFORM public.organizer_notify(uid, 'Application submitted', '"' || s.title || '" is waiting for an admin to review it. It is not public yet.', 'organizer_event', _id, NULL);
  RETURN jsonb_build_object('id', _id, 'status', 'pending_review', 'version', fresh.version);
END $$;

CREATE OR REPLACE FUNCTION public.withdraw_hackathon_submission(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); v integer;
BEGIN
  UPDATE public.hackathon_submissions SET status = 'draft' WHERE id = _id AND owner_id = uid AND status = 'pending_review' RETURNING version INTO v;
  IF NOT FOUND THEN RAISE EXCEPTION 'Only your own event that is waiting for review (and not yet picked up by an admin) can be withdrawn'; END IF;
  PERFORM public.hackathon_i_history(_id, uid, 'organizer', 'withdrawn', 'pending_review', 'draft', NULL, NULL, '{}', v);
  RETURN jsonb_build_object('id', _id, 'status', 'draft');
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. The organizer's dashboard rows
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.organizer_dashboard() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(r ORDER BY (r ->> 'updated_at') DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', s.id, 'title', s.title, 'status', s.status, 'role', CASE WHEN s.owner_id = auth.uid() THEN 'owner' ELSE 'manager' END,
      'review_note', s.review_note, 'review_sections', s.review_sections, 'version', s.version, 'reviewed_at', s.reviewed_at, 'submitted_at', s.submitted_at, 'updated_at', s.updated_at,
      'start_date', s.start_date, 'end_date', s.end_date, 'registration_deadline', s.registration_deadline, 'mode', s.mode, 'banner_path', s.banner_path,
      'registration_mode', s.registration_mode, 'hackathon_id', s.published_hackathon_id,
      'live', coalesce(h.is_verified AND h.lifecycle <> 'archived', false),
      'views', coalesce(h.views_count, 0), 'saves', coalesce(h.saves_count, 0), 'register_clicks', coalesce(h.register_clicks_count, 0),
      'applications', (SELECT count(*) FROM public.hackathon_applications a WHERE a.hackathon_id = s.published_hackathon_id AND a.status <> 'withdrawn'),
      'pending', (SELECT count(*) FROM public.hackathon_applications a WHERE a.hackathon_id = s.published_hackathon_id AND a.status = 'submitted')
    ) AS r
    FROM public.hackathon_submissions s LEFT JOIN public.hackathons h ON h.id = s.published_hackathon_id
    WHERE public.can_manage_submission(s.id, auth.uid())
  ) x
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. The public copy gets the new fields; publishing copies them
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.hackathon_details
  ADD COLUMN IF NOT EXISTS timezone text, ADD COLUMN IF NOT EXISTS registration_start timestamptz, ADD COLUMN IF NOT EXISTS results_date timestamptz,
  ADD COLUMN IF NOT EXISTS country text, ADD COLUMN IF NOT EXISTS state text, ADD COLUMN IF NOT EXISTS online_instructions text, ADD COLUMN IF NOT EXISTS accessibility text,
  ADD COLUMN IF NOT EXISTS category text, ADD COLUMN IF NOT EXISTS judging_criteria text, ADD COLUMN IF NOT EXISTS submission_requirements text,
  ADD COLUMN IF NOT EXISTS code_of_conduct text, ADD COLUMN IF NOT EXISTS participation_fee text, ADD COLUMN IF NOT EXISTS age_restrictions text,
  ADD COLUMN IF NOT EXISTS prerequisites text, ADD COLUMN IF NOT EXISTS prize_terms text, ADD COLUMN IF NOT EXISTS benefits text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS benefits_note text, ADD COLUMN IF NOT EXISTS event_website text, ADD COLUMN IF NOT EXISTS social_links text[] NOT NULL DEFAULT '{}',
  -- the deadline an admin approved: the live controls may shorten it but never extend it
  ADD COLUMN IF NOT EXISTS approved_registration_deadline timestamptz;
UPDATE public.hackathon_details d SET approved_registration_deadline = h.registration_deadline FROM public.hackathons h WHERE h.id = d.hackathon_id AND d.approved_registration_deadline IS NULL;

CREATE OR REPLACE FUNCTION public.publish_hackathon_submission(_sub uuid, _admin uuid, _banner_base text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.hackathon_submissions; o public.organizer_profiles; hid uuid; st text; img text; loc text;
BEGIN
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _sub;
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = s.owner_id;
  st := CASE WHEN s.end_date < now() THEN 'completed' WHEN s.start_date <= now() THEN 'live' ELSE 'upcoming' END;
  IF s.banner_path IS NOT NULL AND _banner_base ~ '^https://[^/\s]+/storage/v1/object/public/hackathon-banners/$' THEN img := _banner_base || s.banner_path; END IF;
  loc := nullif(btrim(coalesce(s.venue, '')), '');
  hid := s.published_hackathon_id;
  IF hid IS NULL THEN
    INSERT INTO public.hackathons (creator_id, title, description, organizer, status, prize, prize_pool_text, start_date, end_date, registration_deadline, location, city, country, mode, themes, tags,
                                   team_size_min, team_size_max, is_student_only, is_beginner_friendly, allows_solo, registration_url, external_url, website_url, source_slug, max_participants,
                                   eligibility, is_verified, verified_by, verified_at, image_url, hosted_on_platform, lifecycle)
    VALUES (s.owner_id, s.title, s.description, o.org_name, st, s.prize_pool_text, s.prize_pool_text, s.start_date, s.end_date, s.registration_deadline, loc, s.city, coalesce(s.country, 'India'), s.mode, s.themes, s.themes,
            s.team_size_min, s.team_size_max, s.is_student_only, s.is_beginner_friendly, s.allows_solo, CASE WHEN s.registration_mode = 'external' THEN s.external_url END, s.external_url, coalesce(s.event_website, o.website), 'user', s.max_participants,
            s.eligibility, true, _admin, now(), img, true, 'active')
    RETURNING id INTO hid;
  ELSE
    UPDATE public.hackathons SET title = s.title, description = s.description, organizer = o.org_name, status = st, prize = s.prize_pool_text, prize_pool_text = s.prize_pool_text,
      start_date = s.start_date, end_date = s.end_date, registration_deadline = s.registration_deadline, location = loc, city = s.city, country = coalesce(s.country, country), mode = s.mode, themes = s.themes, tags = s.themes,
      team_size_min = s.team_size_min, team_size_max = s.team_size_max, is_student_only = s.is_student_only, is_beginner_friendly = s.is_beginner_friendly, allows_solo = s.allows_solo,
      registration_url = CASE WHEN s.registration_mode = 'external' THEN s.external_url END, external_url = s.external_url, website_url = coalesce(s.event_website, o.website), max_participants = s.max_participants,
      eligibility = s.eligibility, is_verified = true, verified_by = _admin, verified_at = now(), image_url = coalesce(img, image_url), lifecycle = 'active', hosted_on_platform = true
    WHERE id = hid;
  END IF;
  INSERT INTO public.hackathon_details AS d (hackathon_id, submission_id, organizer_user, organizer_name, organizer_type, organizer_description, organizer_website, organizer_verified, contact_email,
      tagline, rules, eligibility_text, prizes, problem_statements, faqs, schedule, custom_questions, registration_mode, registration_open, banner_path, document_path, document_name, updated_at,
      timezone, registration_start, results_date, country, state, online_instructions, accessibility, category, judging_criteria, submission_requirements, code_of_conduct, participation_fee,
      age_restrictions, prerequisites, prize_terms, benefits, benefits_note, event_website, social_links, approved_registration_deadline)
  VALUES (hid, _sub, s.owner_id, o.org_name, o.org_type, o.description, o.website, o.is_verified, coalesce(s.contact_email, o.contact_email),
      s.tagline, s.rules, s.eligibility_text, s.prizes, s.problem_statements, s.faqs, s.schedule, s.custom_questions, s.registration_mode, true, s.banner_path, s.document_path, s.document_name, now(),
      s.timezone, s.registration_start, s.results_date, s.country, s.state, s.online_instructions, s.accessibility, s.category, s.judging_criteria, s.submission_requirements, s.code_of_conduct, s.participation_fee,
      s.age_restrictions, s.prerequisites, s.prize_terms, s.benefits, s.benefits_note, s.event_website, s.social_links, s.registration_deadline)
  ON CONFLICT (hackathon_id) DO UPDATE SET submission_id = EXCLUDED.submission_id, organizer_user = EXCLUDED.organizer_user, organizer_name = EXCLUDED.organizer_name, organizer_type = EXCLUDED.organizer_type,
      organizer_description = EXCLUDED.organizer_description, organizer_website = EXCLUDED.organizer_website, organizer_verified = EXCLUDED.organizer_verified, contact_email = EXCLUDED.contact_email,
      tagline = EXCLUDED.tagline, rules = EXCLUDED.rules, eligibility_text = EXCLUDED.eligibility_text, prizes = EXCLUDED.prizes, problem_statements = EXCLUDED.problem_statements, faqs = EXCLUDED.faqs,
      schedule = EXCLUDED.schedule, custom_questions = EXCLUDED.custom_questions, registration_mode = EXCLUDED.registration_mode, banner_path = EXCLUDED.banner_path,
      document_path = EXCLUDED.document_path, document_name = EXCLUDED.document_name, updated_at = now(),
      timezone = EXCLUDED.timezone, registration_start = EXCLUDED.registration_start, results_date = EXCLUDED.results_date, country = EXCLUDED.country, state = EXCLUDED.state,
      online_instructions = EXCLUDED.online_instructions, accessibility = EXCLUDED.accessibility, category = EXCLUDED.category, judging_criteria = EXCLUDED.judging_criteria,
      submission_requirements = EXCLUDED.submission_requirements, code_of_conduct = EXCLUDED.code_of_conduct, participation_fee = EXCLUDED.participation_fee, age_restrictions = EXCLUDED.age_restrictions,
      prerequisites = EXCLUDED.prerequisites, prize_terms = EXCLUDED.prize_terms, benefits = EXCLUDED.benefits, benefits_note = EXCLUDED.benefits_note, event_website = EXCLUDED.event_website,
      social_links = EXCLUDED.social_links, approved_registration_deadline = EXCLUDED.approved_registration_deadline;   -- registration_open and results_published are the organizer's live controls: not reset here
  RETURN hid;
END $$;
REVOKE ALL ON FUNCTION public.publish_hackathon_submission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- The live registration controls may close or shorten registration, never extend it past what an admin approved (that needs a new review).
CREATE OR REPLACE FUNCTION public.organizer_update_registration(_hackathon uuid, _deadline timestamptz, _open boolean, _capacity integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h public.hackathons; cap timestamptz;
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, uid) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon FOR UPDATE;
  SELECT coalesce(d.approved_registration_deadline, h.registration_deadline) INTO cap FROM public.hackathon_details d WHERE d.hackathon_id = _hackathon;
  cap := coalesce(cap, h.registration_deadline);
  IF cap IS NOT NULL AND (_deadline IS NULL OR _deadline > cap) THEN
    RAISE EXCEPTION 'Extending the registration deadline needs a new review. Edit the event and submit it again.' USING ERRCODE = '42501';
  END IF;
  IF _deadline IS NOT NULL AND _deadline > h.end_date THEN RAISE EXCEPTION 'Registration cannot close after the event ends'; END IF;
  IF _capacity IS NOT NULL AND (_capacity < 1 OR _capacity > 100000) THEN RAISE EXCEPTION 'Capacity must be between 1 and 100000'; END IF;
  IF _capacity IS NOT NULL AND _capacity < public.hackathon_participant_count(_hackathon) THEN RAISE EXCEPTION 'Capacity cannot be lower than the % people already registered', public.hackathon_participant_count(_hackathon); END IF;
  UPDATE public.hackathons SET registration_deadline = _deadline, max_participants = _capacity WHERE id = _hackathon;
  UPDATE public.hackathon_details SET registration_open = coalesce(_open, registration_open), updated_at = now() WHERE hackathon_id = _hackathon;
  UPDATE public.hackathon_submissions SET registration_deadline = _deadline, max_participants = _capacity WHERE published_hackathon_id = _hackathon AND status = 'approved';
  RETURN jsonb_build_object('registration_deadline', _deadline, 'registration_open', _open, 'capacity', _capacity);
END $$;

-- nobody can register before the organizer's registration start (every registration is inserted through register_for_hackathon)
CREATE OR REPLACE FUNCTION public.hackathon_application_window() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE opens timestamptz;
BEGIN
  SELECT d.registration_start INTO opens FROM public.hackathon_details d WHERE d.hackathon_id = NEW.hackathon_id;
  IF opens IS NOT NULL AND opens > now() THEN RAISE EXCEPTION 'Registration has not opened yet'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.hackathon_application_window() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_hackathon_application_window ON public.hackathon_applications;
CREATE TRIGGER trg_hackathon_application_window BEFORE INSERT ON public.hackathon_applications FOR EACH ROW EXECUTE FUNCTION public.hackathon_application_window();

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Admin: queue, detail, start review, decisions
-- ---------------------------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_list_hackathon_submissions(text, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_list_hackathon_submissions(_status text DEFAULT 'pending_review', _limit integer DEFAULT 25, _offset integer DEFAULT 0, _search text DEFAULT NULL, _sort text DEFAULT 'newest') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE total integer; rows jsonb; pat text := NULL;
BEGIN
  PERFORM public.admin_i_require();
  IF _status IS NOT NULL AND _status NOT IN ('all', 'open', 'draft', 'pending_review', 'under_review', 'changes_requested', 'approved', 'rejected', 'unpublished') THEN RAISE EXCEPTION 'Unknown status'; END IF;
  IF coalesce(_sort, 'newest') NOT IN ('newest', 'oldest', 'start_date', 'title') THEN RAISE EXCEPTION 'Unknown sort'; END IF;
  IF nullif(btrim(coalesce(_search, '')), '') IS NOT NULL THEN pat := '%' || replace(replace(replace(left(btrim(_search), 80), '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;
  SELECT count(*) INTO total FROM public.hackathon_submissions s LEFT JOIN public.organizer_profiles o ON o.user_id = s.owner_id LEFT JOIN public.profiles p ON p.id = s.owner_id
   WHERE (_status IS NULL OR _status = 'all' OR (_status = 'open' AND s.status IN ('pending_review', 'under_review')) OR s.status = _status)
     AND (pat IS NULL OR s.title ILIKE pat OR o.org_name ILIKE pat OR p.username ILIKE pat OR p.full_name ILIKE pat);
  SELECT coalesce(jsonb_agg(r ORDER BY ord), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'submitted_at', s.submitted_at, 'updated_at', s.updated_at, 'start_date', s.start_date, 'end_date', s.end_date,
             'registration_deadline', s.registration_deadline, 'mode', s.mode, 'registration_mode', s.registration_mode, 'hackathon_id', s.published_hackathon_id, 'version', s.version,
             'reviewer', (SELECT jsonb_build_object('id', rp.id, 'full_name', rp.full_name) FROM public.profiles rp WHERE rp.id = s.reviewer_id),
             'owner', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username),
             'organizer', jsonb_build_object('name', o.org_name, 'type', o.org_type, 'verified', coalesce(o.is_verified, false))) AS r,
           CASE coalesce(_sort, 'newest') WHEN 'oldest' THEN extract(epoch FROM coalesce(s.submitted_at, s.updated_at))
                                          WHEN 'start_date' THEN extract(epoch FROM s.start_date)
                                          WHEN 'title' THEN NULL ELSE -extract(epoch FROM coalesce(s.submitted_at, s.updated_at)) END AS ord_num,
           lower(s.title) AS ord_title,
           row_number() OVER (ORDER BY
             CASE WHEN coalesce(_sort, 'newest') = 'newest' THEN coalesce(s.submitted_at, s.updated_at) END DESC NULLS LAST,
             CASE WHEN _sort = 'oldest' THEN coalesce(s.submitted_at, s.updated_at) END ASC NULLS LAST,
             CASE WHEN _sort = 'start_date' THEN s.start_date END ASC NULLS LAST,
             CASE WHEN _sort = 'title' THEN lower(s.title) END ASC, s.id) AS ord
    FROM public.hackathon_submissions s LEFT JOIN public.profiles p ON p.id = s.owner_id LEFT JOIN public.organizer_profiles o ON o.user_id = s.owner_id
    WHERE (_status IS NULL OR _status = 'all' OR (_status = 'open' AND s.status IN ('pending_review', 'under_review')) OR s.status = _status)
      AND (pat IS NULL OR s.title ILIKE pat OR o.org_name ILIKE pat OR p.username ILIKE pat OR p.full_name ILIKE pat)
    ORDER BY ord LIMIT least(greatest(_limit, 1), 100) OFFSET greatest(_offset, 0)) x;
  RETURN jsonb_build_object('total', total, 'rows', rows);
END $$;

-- Concerns computed from real data. They are prompts for the reviewer, never a verdict: a website or an email domain does not prove an organization is genuine.
CREATE OR REPLACE FUNCTION public.hackathon_review_flags(_s public.hackathon_submissions) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.organizer_profiles; f jsonb := '[]'::jsonb; created timestamptz; bad integer; dom text;
BEGIN
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = _s.owner_id;
  IF NOT FOUND THEN RETURN jsonb_build_array(jsonb_build_object('code', 'no_organizer', 'text', 'The owner has no organizer profile')); END IF;
  IF NOT o.is_verified THEN f := f || jsonb_build_object('code', 'unverified', 'text', 'This organizer has not been verified yet'); END IF;
  IF cardinality(public.organizer_profile_problems(o)) > 0 THEN f := f || jsonb_build_object('code', 'incomplete_profile', 'text', 'The organizer profile is incomplete: ' || array_to_string((public.organizer_profile_problems(o))[1:3], '; ')); END IF;
  SELECT p.created_at INTO created FROM public.profiles p WHERE p.id = _s.owner_id;
  IF created IS NOT NULL AND created > now() - interval '7 days' THEN f := f || jsonb_build_object('code', 'new_account', 'text', 'The account was created less than 7 days ago'); END IF;
  dom := lower(split_part(coalesce(o.contact_email, ''), '@', 2));
  IF o.org_type IN ('company', 'startup', 'college', 'ngo', 'nonprofit') AND dom IN ('gmail.com', 'yahoo.com', 'yahoo.in', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'rediffmail.com') THEN
    f := f || jsonb_build_object('code', 'free_email', 'text', 'An organization is using a free email provider, so the address does not show who owns it');
  END IF;
  IF coalesce(o.website, '') = '' AND cardinality(o.social_links) = 0 THEN f := f || jsonb_build_object('code', 'no_links', 'text', 'No website or social page was given'); END IF;
  IF _s.start_date IS NOT NULL AND _s.start_date < now() + interval '7 days' THEN f := f || jsonb_build_object('code', 'short_notice', 'text', 'The event starts within 7 days'); END IF;
  IF char_length(btrim(coalesce(_s.prize_pool_text, ''))) > 0 AND jsonb_array_length(_s.prizes) = 0 THEN f := f || jsonb_build_object('code', 'prize_unitemised', 'text', 'A prize pool is stated but the individual prizes are not listed'); END IF;
  IF _s.benefits && ARRAY['internships', 'jobs'] THEN f := f || jsonb_build_object('code', 'opportunity_claim', 'text', 'The organizer promises internships or jobs: confirm they are real'); END IF;
  SELECT count(*) INTO bad FROM public.hackathon_submissions x WHERE x.owner_id = _s.owner_id AND x.id <> _s.id AND x.status IN ('rejected', 'unpublished');
  IF bad > 0 THEN f := f || jsonb_build_object('code', 'earlier_problems', 'text', bad || ' earlier event(s) from this organizer were rejected or suspended'); END IF;
  RETURN f;
END $$;
REVOKE ALL ON FUNCTION public.hackathon_review_flags(public.hackathon_submissions) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_hackathon_submission(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.hackathon_submissions; res jsonb; o public.organizer_profiles;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = s.owner_id;
  SELECT jsonb_build_object(
    'submission', to_jsonb(s),
    'problems', to_jsonb(public.hackathon_submission_problems(s)),
    'organizer_problems', CASE WHEN o.user_id IS NULL THEN '["No organizer profile"]'::jsonb ELSE to_jsonb(public.organizer_profile_problems(o)) END,
    'flags', public.hackathon_review_flags(s),
    'owner', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'college', p.college, 'is_verified', p.is_verified, 'created_at', p.created_at) FROM public.profiles p WHERE p.id = s.owner_id),
    'organizer', (SELECT to_jsonb(x) FROM public.organizer_profiles x WHERE x.user_id = s.owner_id),
    'reviewer', (SELECT jsonb_build_object('id', rp.id, 'full_name', rp.full_name) FROM public.profiles rp WHERE rp.id = s.reviewer_id),
    'other_events', (SELECT count(*) FROM public.hackathon_submissions x WHERE x.owner_id = s.owner_id AND x.id <> s.id AND x.status = 'approved'),
    'managers', (SELECT coalesce(jsonb_agg(jsonb_build_object('full_name', p.full_name, 'username', p.username)), '[]'::jsonb) FROM public.hackathon_organizers m JOIN public.profiles p ON p.id = m.user_id WHERE m.submission_id = s.id),
    'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'created_at', h.created_at, 'actor_role', h.actor_role, 'actor', (SELECT ap.full_name FROM public.profiles ap WHERE ap.id = h.actor_id),
                  'action', h.action, 'from_status', h.from_status, 'to_status', h.to_status, 'message', h.message, 'internal_note', h.internal_note, 'sections', h.sections, 'version', h.version)
                  ORDER BY h.created_at DESC, h.id DESC), '[]'::jsonb) FROM public.hackathon_review_history h WHERE h.submission_id = s.id)
  ) INTO res;
  RETURN res;
END $$;

-- an admin picks the application up: it is now "under review" and nobody else starts it
CREATE OR REPLACE FUNCTION public.admin_start_hackathon_review(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); s public.hackathon_submissions; who text;
BEGIN
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.owner_id = uid THEN RAISE EXCEPTION 'You cannot review your own hackathon. Ask another admin.' USING ERRCODE = '42501'; END IF;
  IF s.status = 'under_review' THEN
    SELECT full_name INTO who FROM public.profiles WHERE id = s.reviewer_id;
    RAISE EXCEPTION 'This event is already being reviewed by %', coalesce(who, 'another admin');
  END IF;
  IF s.status <> 'pending_review' THEN RAISE EXCEPTION 'Only an event that is waiting for review can be picked up (it is %)', s.status; END IF;
  UPDATE public.hackathon_submissions SET status = 'under_review', reviewer_id = uid WHERE id = _id;
  PERFORM public.hackathon_i_history(_id, uid, 'admin', 'review_started', 'pending_review', 'under_review', NULL, NULL, '{}', s.version);
  PERFORM public.organizer_notify(s.owner_id, 'Your hackathon is being reviewed', '"' || s.title || '" has been picked up by an admin.', 'organizer_event', _id, uid);
  PERFORM public.admin_i_log('hackathon_submission.review_started', 'hackathon_submission', _id::text, s.owner_id, NULL, jsonb_build_object('status', s.status), jsonb_build_object('status', 'under_review'));
  RETURN jsonb_build_object('id', _id, 'status', 'under_review');
END $$;

DROP FUNCTION IF EXISTS public.admin_review_hackathon_submission(uuid, text, text, text);
CREATE OR REPLACE FUNCTION public.admin_review_hackathon_submission(_id uuid, _decision text, _note text DEFAULT NULL, _banner_base text DEFAULT NULL, _sections text[] DEFAULT '{}', _internal_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); s public.hackathon_submissions; o public.organizer_profiles; why text; probs text[]; hid uuid; new_status text; msg text; ttl text; act text; secs text[] := '{}'; internal text;
BEGIN
  IF _decision NOT IN ('approve', 'reject', 'request_changes', 'unpublish', 'restore') THEN RAISE EXCEPTION 'Unknown decision'; END IF;
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  IF s.owner_id = uid AND _decision <> 'unpublish' THEN RAISE EXCEPTION 'You cannot review your own hackathon. Ask another admin.' USING ERRCODE = '42501'; END IF;
  why := public.admin_i_reason(_note, _decision NOT IN ('approve', 'restore'));
  internal := nullif(btrim(coalesce(_internal_note, '')), '');
  IF _decision = 'request_changes' AND coalesce(_sections, '{}') <> '{}' THEN
    IF EXISTS (SELECT 1 FROM unnest(_sections) x WHERE x NOT IN ('organizer', 'basics', 'format', 'dates', 'eligibility', 'tracks', 'prizes', 'registration', 'media', 'rules')) THEN RAISE EXCEPTION 'Unknown form section'; END IF;
    secs := _sections;
  END IF;
  ttl := s.title;
  IF _decision = 'unpublish' THEN
    IF s.published_hackathon_id IS NULL THEN RAISE EXCEPTION 'This event has no public listing to remove'; END IF;
    UPDATE public.hackathons SET is_verified = false, lifecycle = 'archived' WHERE id = s.published_hackathon_id;
    UPDATE public.hackathon_details SET registration_open = false, updated_at = now() WHERE hackathon_id = s.published_hackathon_id;
    new_status := 'unpublished'; act := 'suspended'; msg := '"' || ttl || '" was taken off HackRadar. Reason: ' || why;
  ELSIF _decision = 'restore' THEN
    IF s.status <> 'unpublished' OR s.published_hackathon_id IS NULL THEN RAISE EXCEPTION 'Only a suspended event can be restored (it is %)', s.status; END IF;
    UPDATE public.hackathons SET is_verified = true, lifecycle = 'active', verified_by = uid, verified_at = now() WHERE id = s.published_hackathon_id;
    UPDATE public.hackathon_details SET registration_open = true, updated_at = now() WHERE hackathon_id = s.published_hackathon_id;
    new_status := 'approved'; act := 'restored'; msg := '"' || ttl || '" is back on HackRadar.' || coalesce(' Note: ' || why, '');
  ELSE
    IF s.status NOT IN ('pending_review', 'under_review') THEN RAISE EXCEPTION 'Only an event that is waiting for review can be % (it is %)', _decision, s.status; END IF;
    IF _decision = 'approve' THEN
      SELECT * INTO o FROM public.organizer_profiles WHERE user_id = s.owner_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'This event is not ready to publish: the organizer has no profile'; END IF;
      probs := public.organizer_profile_problems(o) || public.hackathon_submission_problems(s);
      IF cardinality(probs) > 0 THEN RAISE EXCEPTION 'This event is not ready to publish: %', array_to_string(probs[1:4], '; '); END IF;
      hid := public.publish_hackathon_submission(_id, uid, _banner_base);
      UPDATE public.hackathon_submissions SET published_hackathon_id = hid, published_at = coalesce(published_at, now()) WHERE id = _id;
      new_status := 'approved'; act := 'approved'; msg := '"' || ttl || '" was approved and is now live on HackRadar.' || coalesce(' Note: ' || why, '');
    ELSIF _decision = 'reject' THEN
      new_status := 'rejected'; act := 'rejected'; msg := '"' || ttl || '" was not approved. Reason: ' || why;
    ELSE
      new_status := 'changes_requested'; act := 'changes_requested'; msg := 'Changes are needed before "' || ttl || '" can be published: ' || why;
    END IF;
  END IF;
  UPDATE public.hackathon_submissions SET status = new_status, reviewed_by = uid, reviewed_at = now(), review_note = why, review_sections = secs, reviewer_id = coalesce(reviewer_id, uid) WHERE id = _id;
  PERFORM public.hackathon_i_history(_id, uid, 'admin', act, s.status, new_status, why, internal, secs, s.version);
  PERFORM public.organizer_notify(s.owner_id,
    CASE _decision WHEN 'approve' THEN 'Your hackathon is live' WHEN 'reject' THEN 'Your hackathon was not approved' WHEN 'request_changes' THEN 'Changes requested on your hackathon'
                   WHEN 'restore' THEN 'Your hackathon is back on HackRadar' ELSE 'Your hackathon was suspended' END,
    msg, 'organizer_event', _id, uid);
  PERFORM public.admin_i_log('hackathon_submission.' || _decision, 'hackathon_submission', _id::text, s.owner_id, why, jsonb_build_object('status', s.status, 'title', s.title),
    jsonb_build_object('status', new_status, 'hackathon_id', coalesce(hid, s.published_hackathon_id), 'sections', secs));
  RETURN jsonb_build_object('id', _id, 'status', new_status, 'hackathon_id', coalesce(hid, s.published_hackathon_id));
END $$;

-- the sidebar badge counts what an admin still has to look at (waiting + being reviewed), plus organizers waiting for verification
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
          'hackathons', (SELECT count(*) FROM public.hackathon_submissions WHERE status IN ('pending_review', 'under_review')) + (SELECT count(*) FROM public.organizer_profiles WHERE NOT is_verified));
      END $body$ $fn$;
    REVOKE ALL ON FUNCTION public.admin_pending_counts() FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.admin_pending_counts() TO authenticated;
  END IF;
END $do$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Permissions on the new / changed functions
-- ---------------------------------------------------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.submit_hackathon_submission(uuid), public.withdraw_hackathon_submission(uuid), public.organizer_dashboard(), public.organizer_update_registration(uuid, timestamptz, boolean, integer),
  public.admin_list_hackathon_submissions(text, integer, integer, text, text), public.admin_get_hackathon_submission(uuid), public.admin_start_hackathon_review(uuid),
  public.admin_review_hackathon_submission(uuid, text, text, text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_hackathon_submission(uuid), public.withdraw_hackathon_submission(uuid), public.organizer_dashboard(), public.organizer_update_registration(uuid, timestamptz, boolean, integer),
  public.admin_list_hackathon_submissions(text, integer, integer, text, text), public.admin_get_hackathon_submission(uuid), public.admin_start_hackathon_review(uuid),
  public.admin_review_hackathon_submission(uuid, text, text, text, text[], text) TO authenticated;       -- each one checks who is asking
REVOKE ALL ON FUNCTION public.organizer_profile_guard(), public.hackathon_submission_guard(), public.hackathon_history_immutable(), public.money_amount(text), public.all_http_urls(text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.all_http_urls(text[]) TO authenticated, anon;        -- used by column checks

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Decision notifications also go to the email queue (the queue honours the admin's email switches and the member's preferences,
--     and records failures; an in-app notification is never held back by it).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.email_from_notification() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cat text; p text;
BEGIN
  cat := CASE
    WHEN NEW.type = 'admin_security' THEN 'security'
    WHEN NEW.target_type IN ('learning_studio', 'learning_review') THEN 'learning'
    WHEN NEW.target_type IN ('mentor_session', 'mentor_request_in', 'mentor_request_out', 'mentorship_in', 'mentorship_out', 'mentor_home', 'mentor_apply', 'mentor_application')
      OR NEW.type IN ('mentor_session', 'mentor_request', 'mentor_response', 'mentorship', 'mentor_approved', 'mentor_rejected', 'mentor_reinstated', 'mentor_suspended') THEN 'mentor'
    WHEN NEW.type IN ('admin_notice', 'broadcast') THEN 'general'
    WHEN NEW.target_type = 'organizer_event' THEN 'general'          -- decisions on a hosted hackathon
    ELSE NULL END;
  IF cat IS NULL THEN RETURN NEW; END IF;
  p := CASE NEW.target_type
    WHEN 'learning_studio' THEN '/dashboard/learning/studio/' || NEW.target_id::text || '?step=6'
    WHEN 'learning_review' THEN '/admin/learning/review/' || NEW.target_id::text
    WHEN 'mentor_session' THEN '/dashboard/session/' || NEW.target_id::text
    WHEN 'mentor_request_in' THEN '/dashboard/mentor/requests'
    WHEN 'mentor_request_out' THEN '/dashboard/mentors/sessions'
    WHEN 'organizer_event' THEN CASE WHEN NEW.target_id IS NOT NULL THEN '/dashboard/organizer/' || NEW.target_id::text ELSE '/dashboard/organizer' END
    ELSE NULL END;
  BEGIN
    PERFORM public.email_enqueue(NEW.user_id, cat, NEW.title, trim(both E'\n ' FROM coalesce(NEW.message, '') || coalesce(E'\n\n' || NEW.snippet, '')), p, 'notification:' || NEW.id::text);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'email queue: %', SQLERRM;
  END;
  RETURN NEW;
END $$;

-- =====================================================================================================================
-- ROLLBACK NOTES (nothing here deletes existing data). To undo by hand: DROP TRIGGER trg_hackathon_application_window / trg_hackathon_submission_log_edit;
-- restore the previous function bodies from 20261027100000 / 20261027110000 / 20261105100000; the new columns and the history table are harmless when unused.
-- =====================================================================================================================
