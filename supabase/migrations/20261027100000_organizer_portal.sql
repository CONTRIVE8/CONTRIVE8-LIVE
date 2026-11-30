-- =====================================================================================================================
-- HackRadar Organizer Portal. ADDS to HackRadar; no table is dropped or rebuilt and no row is deleted. Safe to run again.
--
--   1. organizer_profiles        who is hosting (verified only by an admin)
--   2. hackathon_submissions     the event as the organizer writes it: draft -> pending_review -> approved / rejected / changes_requested
--   3. hackathon_organizers      people an owner explicitly authorises to run the event (applications, announcements, results)
--   4. hackathon_details         the PUBLIC copy of an approved event (rules, prizes, FAQs, questions...). Written only by approval.
--   5. hackathon_applications    registrations made on CONTRIVE8 (solo or team), reviewed by organizers
--   6. announcements + results
--   7. functions                 every state change goes through a function that checks WHO is asking
--   8. storage                   banners (public, images only) and documents (private), writable only in your own folder
--
-- Nothing an organizer writes is public until an admin approves it: submissions are a separate table, and the public listing
-- (`hackathons`) is written only by the approval function. Members can no longer insert listings straight into `hackathons`.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. The public listing: which rows are hosted here, and who may no longer write to `hackathons` directly
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.hackathons ADD COLUMN IF NOT EXISTS hosted_on_platform boolean NOT NULL DEFAULT false;

-- Members could INSERT a listing directly (it showed publicly as "pending verification"). New events now go through review.
DROP POLICY IF EXISTS "Authenticated users can create hackathons" ON public.hackathons;
DROP POLICY IF EXISTS "Admins create hackathons" ON public.hackathons;
CREATE POLICY "Admins create hackathons" ON public.hackathons FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- A hosted listing is changed only by the review functions (which run as the database owner), never by its creator from the browser.
CREATE OR REPLACE FUNCTION public.guard_hosted_listing() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') OR (auth.uid() IS NOT NULL AND coalesce(public.has_role(auth.uid(), 'admin'), false)) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN NEW.hosted_on_platform := false; RETURN NEW; END IF;
  IF OLD.hosted_on_platform THEN
    RAISE EXCEPTION 'This event is managed from the Organizer Dashboard' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN NEW.hosted_on_platform := false; RETURN NEW; END IF;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS trg_guard_hosted_listing ON public.hackathons;
CREATE TRIGGER trg_guard_hosted_listing BEFORE INSERT OR UPDATE OR DELETE ON public.hackathons FOR EACH ROW EXECUTE FUNCTION public.guard_hosted_listing();

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Organizer profile
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizer_profiles (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE DEFAULT auth.uid(),
  org_name text NOT NULL CHECK (char_length(btrim(org_name)) BETWEEN 2 AND 100),
  org_type text NOT NULL DEFAULT 'other' CHECK (org_type IN ('college', 'club', 'company', 'startup', 'community', 'individual', 'other')),
  description text CHECK (description IS NULL OR char_length(description) <= 2000),
  website text CHECK (website IS NULL OR website ~* '^https?://[^\s]+$'),
  contact_email text CHECK (contact_email IS NULL OR contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contact_phone text CHECK (contact_phone IS NULL OR char_length(contact_phone) <= 30),
  city text CHECK (city IS NULL OR char_length(city) <= 80),
  logo_path text,
  is_verified boolean NOT NULL DEFAULT false,
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.organizer_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own organizer profile read" ON public.organizer_profiles;
DROP POLICY IF EXISTS "own organizer profile add" ON public.organizer_profiles;
DROP POLICY IF EXISTS "own organizer profile edit" ON public.organizer_profiles;
DROP POLICY IF EXISTS "admins read organizer profiles" ON public.organizer_profiles;
CREATE POLICY "own organizer profile read" ON public.organizer_profiles FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "admins read organizer profiles" ON public.organizer_profiles FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "own organizer profile add" ON public.organizer_profiles FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "own organizer profile edit" ON public.organizer_profiles FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON public.organizer_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.organizer_profiles TO authenticated;
-- verification columns are not in either column list: only admin_set_organizer_verified() can write them
GRANT INSERT (user_id, org_name, org_type, description, website, contact_email, contact_phone, city, logo_path) ON public.organizer_profiles TO authenticated;
GRANT UPDATE (org_name, org_type, description, website, contact_email, contact_phone, city, logo_path) ON public.organizer_profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS trg_touch ON public.organizer_profiles;
CREATE TRIGGER trg_touch BEFORE UPDATE ON public.organizer_profiles FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- a logo lives in the person's own folder (and nowhere else)
CREATE OR REPLACE FUNCTION public.organizer_profile_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.logo_path IS NOT NULL AND left(NEW.logo_path, length(NEW.user_id::text) + 1) <> NEW.user_id::text || '/' THEN
    RAISE EXCEPTION 'That file is not in your own folder';
  END IF;
  IF current_user IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN NEW.is_verified := false; NEW.verified_by := NULL; NEW.verified_at := NULL;
    ELSE NEW.is_verified := OLD.is_verified; NEW.verified_by := OLD.verified_by; NEW.verified_at := OLD.verified_at; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_organizer_profile_guard ON public.organizer_profiles;
CREATE TRIGGER trg_organizer_profile_guard BEFORE INSERT OR UPDATE ON public.organizer_profiles FOR EACH ROW EXECUTE FUNCTION public.organizer_profile_guard();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Submissions
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hackathon_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'changes_requested', 'approved', 'rejected', 'unpublished')),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  tagline text CHECK (tagline IS NULL OR char_length(tagline) <= 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 8000),
  banner_path text,
  document_path text,
  document_name text CHECK (document_name IS NULL OR char_length(document_name) <= 200),
  mode text NOT NULL DEFAULT 'online' CHECK (mode IN ('online', 'offline', 'hybrid')),
  venue text CHECK (venue IS NULL OR char_length(venue) <= 200),
  city text CHECK (city IS NULL OR char_length(city) <= 80),
  start_date timestamptz,
  end_date timestamptz,
  registration_deadline timestamptz,
  themes text[] NOT NULL DEFAULT '{}' CHECK (cardinality(themes) <= 12),
  eligibility text[] NOT NULL DEFAULT '{}' CHECK (cardinality(eligibility) <= 8),
  eligibility_text text CHECK (eligibility_text IS NULL OR char_length(eligibility_text) <= 2000),
  is_student_only boolean NOT NULL DEFAULT false,
  is_beginner_friendly boolean NOT NULL DEFAULT false,
  allows_solo boolean NOT NULL DEFAULT true,
  team_size_min integer NOT NULL DEFAULT 1 CHECK (team_size_min BETWEEN 1 AND 10),
  team_size_max integer NOT NULL DEFAULT 4 CHECK (team_size_max BETWEEN 1 AND 10),
  max_participants integer CHECK (max_participants IS NULL OR max_participants BETWEEN 1 AND 100000),
  prize_pool_text text CHECK (prize_pool_text IS NULL OR char_length(prize_pool_text) <= 120),
  prizes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(prizes) = 'array' AND jsonb_array_length(prizes) <= 15 AND pg_column_size(prizes) < 30000),
  rules text CHECK (rules IS NULL OR char_length(rules) <= 8000),
  problem_statements jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(problem_statements) = 'array' AND jsonb_array_length(problem_statements) <= 30 AND pg_column_size(problem_statements) < 60000),
  faqs jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(faqs) = 'array' AND jsonb_array_length(faqs) <= 30 AND pg_column_size(faqs) < 40000),
  schedule jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(schedule) = 'array' AND jsonb_array_length(schedule) <= 30 AND pg_column_size(schedule) < 30000),
  custom_questions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(custom_questions) = 'array' AND jsonb_array_length(custom_questions) <= 10 AND pg_column_size(custom_questions) < 20000),
  registration_mode text NOT NULL DEFAULT 'platform' CHECK (registration_mode IN ('platform', 'external')),
  external_url text CHECK (external_url IS NULL OR external_url ~* '^https?://[^\s]+$'),
  contact_email text CHECK (contact_email IS NULL OR contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  -- review (written only by the review functions)
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  published_hackathon_id uuid REFERENCES public.hackathons(id) ON DELETE SET NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hackathon_submissions_owner_idx ON public.hackathon_submissions (owner_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS hackathon_submissions_status_idx ON public.hackathon_submissions (status, submitted_at);
CREATE INDEX IF NOT EXISTS hackathon_submissions_listing_idx ON public.hackathon_submissions (published_hackathon_id);

-- people the owner explicitly lets help run the event
CREATE TABLE IF NOT EXISTS public.hackathon_organizers (
  submission_id uuid NOT NULL REFERENCES public.hackathon_submissions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  added_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (submission_id, user_id)
);
CREATE INDEX IF NOT EXISTS hackathon_organizers_user_idx ON public.hackathon_organizers (user_id);

-- "may this person run this event?" owner or an authorised manager. (Admins use the admin functions.)
CREATE OR REPLACE FUNCTION public.can_manage_submission(_sub uuid, _user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.hackathon_submissions s WHERE s.id = _sub AND s.owner_id = _user)
    OR EXISTS (SELECT 1 FROM public.hackathon_organizers o WHERE o.submission_id = _sub AND o.user_id = _user))
$$;
CREATE OR REPLACE FUNCTION public.can_manage_hackathon(_hackathon uuid, _user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.hackathon_submissions s WHERE s.published_hackathon_id = _hackathon AND public.can_manage_submission(s.id, _user))
$$;
CREATE OR REPLACE FUNCTION public.owns_submission(_sub uuid, _user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.hackathon_submissions s WHERE s.id = _sub AND s.owner_id = _user)
$$;
REVOKE ALL ON FUNCTION public.can_manage_submission(uuid, uuid), public.can_manage_hackathon(uuid, uuid), public.owns_submission(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_submission(uuid, uuid), public.can_manage_hackathon(uuid, uuid), public.owns_submission(uuid, uuid) TO authenticated;

ALTER TABLE public.hackathon_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hackathon_organizers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "submissions: owner or manager read" ON public.hackathon_submissions;
DROP POLICY IF EXISTS "submissions: admin read" ON public.hackathon_submissions;
DROP POLICY IF EXISTS "submissions: owner add" ON public.hackathon_submissions;
DROP POLICY IF EXISTS "submissions: owner edit" ON public.hackathon_submissions;
DROP POLICY IF EXISTS "submissions: owner delete unpublished" ON public.hackathon_submissions;
CREATE POLICY "submissions: owner or manager read" ON public.hackathon_submissions FOR SELECT TO authenticated USING (owner_id = auth.uid() OR public.can_manage_submission(id, auth.uid()));
CREATE POLICY "submissions: admin read" ON public.hackathon_submissions FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "submissions: owner add" ON public.hackathon_submissions FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid());
CREATE POLICY "submissions: owner edit" ON public.hackathon_submissions FOR UPDATE TO authenticated USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
CREATE POLICY "submissions: owner delete unpublished" ON public.hackathon_submissions FOR DELETE TO authenticated
  USING (owner_id = auth.uid() AND status IN ('draft', 'rejected', 'changes_requested') AND published_hackathon_id IS NULL);
DROP POLICY IF EXISTS "organizers: owner or self read" ON public.hackathon_organizers;
CREATE POLICY "organizers: owner or self read" ON public.hackathon_organizers FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.owns_submission(submission_id, auth.uid()));
REVOKE ALL ON public.hackathon_submissions, public.hackathon_organizers FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.hackathon_submissions TO authenticated;
GRANT SELECT ON public.hackathon_organizers TO authenticated;       -- added / removed only through add_event_manager / remove_event_manager
GRANT INSERT (id, title, tagline, description, banner_path, document_path, document_name, mode, venue, city, start_date, end_date, registration_deadline, themes, eligibility,
              eligibility_text, is_student_only, is_beginner_friendly, allows_solo, team_size_min, team_size_max, max_participants, prize_pool_text, prizes, rules, problem_statements,
              faqs, schedule, custom_questions, registration_mode, external_url, contact_email) ON public.hackathon_submissions TO authenticated;
GRANT UPDATE (title, tagline, description, banner_path, document_path, document_name, mode, venue, city, start_date, end_date, registration_deadline, themes, eligibility,
              eligibility_text, is_student_only, is_beginner_friendly, allows_solo, team_size_min, team_size_max, max_participants, prize_pool_text, prizes, rules, problem_statements,
              faqs, schedule, custom_questions, registration_mode, external_url, contact_email) ON public.hackathon_submissions TO authenticated;

-- The browser can edit content. It cannot choose its own status, reviewer, or published listing, and cannot edit while the event is in review.
CREATE OR REPLACE FUNCTION public.hackathon_submission_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE content_changed boolean;
BEGIN
  IF NEW.banner_path IS NOT NULL AND left(NEW.banner_path, length(NEW.owner_id::text) + 1) <> NEW.owner_id::text || '/' THEN RAISE EXCEPTION 'That banner is not in your own folder'; END IF;
  IF NEW.document_path IS NOT NULL AND left(NEW.document_path, length(NEW.owner_id::text) + 1) <> NEW.owner_id::text || '/' THEN RAISE EXCEPTION 'That document is not in your own folder'; END IF;
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;       -- the review / lifecycle functions run as the owner of the database
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM public.organizer_profiles WHERE user_id = NEW.owner_id) THEN RAISE EXCEPTION 'Create your organizer profile first'; END IF;
    NEW.status := 'draft'; NEW.submitted_at := NULL; NEW.reviewed_by := NULL; NEW.reviewed_at := NULL; NEW.review_note := NULL;
    NEW.published_hackathon_id := NULL; NEW.published_at := NULL;
    RETURN NEW;
  END IF;
  content_changed := (to_jsonb(NEW) - ARRAY['status','submitted_at','reviewed_by','reviewed_at','review_note','published_hackathon_id','published_at','updated_at','owner_id'])
                     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status','submitted_at','reviewed_by','reviewed_at','review_note','published_hackathon_id','published_at','updated_at','owner_id']);
  NEW.owner_id := OLD.owner_id; NEW.status := OLD.status; NEW.submitted_at := OLD.submitted_at; NEW.reviewed_by := OLD.reviewed_by; NEW.reviewed_at := OLD.reviewed_at;
  NEW.review_note := OLD.review_note; NEW.published_hackathon_id := OLD.published_hackathon_id; NEW.published_at := OLD.published_at;
  IF content_changed THEN
    IF OLD.status = 'pending_review' THEN RAISE EXCEPTION 'This event is in review. Withdraw it from review to make changes.' USING ERRCODE = '42501'; END IF;
    -- editing an approved event creates a new draft of it; the live listing stays exactly as approved until the new version is approved
    IF OLD.status IN ('approved', 'unpublished') THEN NEW.status := 'draft'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_hackathon_submission_guard ON public.hackathon_submissions;
CREATE TRIGGER trg_hackathon_submission_guard BEFORE INSERT OR UPDATE ON public.hackathon_submissions FOR EACH ROW EXECUTE FUNCTION public.hackathon_submission_guard();
DROP TRIGGER IF EXISTS trg_touch ON public.hackathon_submissions;
CREATE TRIGGER trg_touch BEFORE UPDATE ON public.hackathon_submissions FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The public copy of an approved event
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hackathon_details (
  hackathon_id uuid PRIMARY KEY REFERENCES public.hackathons(id) ON DELETE CASCADE,
  submission_id uuid REFERENCES public.hackathon_submissions(id) ON DELETE SET NULL,
  organizer_user uuid,
  organizer_name text,
  organizer_type text,
  organizer_description text,
  organizer_website text,
  organizer_verified boolean NOT NULL DEFAULT false,
  contact_email text,
  tagline text,
  rules text,
  eligibility_text text,
  prizes jsonb NOT NULL DEFAULT '[]',
  problem_statements jsonb NOT NULL DEFAULT '[]',
  faqs jsonb NOT NULL DEFAULT '[]',
  schedule jsonb NOT NULL DEFAULT '[]',
  custom_questions jsonb NOT NULL DEFAULT '[]',
  registration_mode text NOT NULL DEFAULT 'platform' CHECK (registration_mode IN ('platform', 'external')),
  registration_open boolean NOT NULL DEFAULT true,
  banner_path text,
  document_path text,
  document_name text,
  results_published boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hackathon_details ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "details readable by all" ON public.hackathon_details;
CREATE POLICY "details readable by all" ON public.hackathon_details FOR SELECT USING (true);
REVOKE ALL ON public.hackathon_details FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hackathon_details TO anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. Applications (registrations made on CONTRIVE8)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hackathon_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hackathon_id uuid NOT NULL REFERENCES public.hackathons(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,        -- the person who registered (the team owner for a team)
  team_id uuid REFERENCES public.hackathon_teams(id) ON DELETE SET NULL,
  team_name text,
  participants integer NOT NULL DEFAULT 1 CHECK (participants BETWEEN 1 AND 10),
  status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'shortlisted', 'waitlisted', 'accepted', 'rejected', 'withdrawn')),
  answers jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object' AND pg_column_size(answers) < 30000),
  contact text CHECK (contact IS NULL OR char_length(contact) <= 120),
  reviewer_note text CHECK (reviewer_note IS NULL OR char_length(reviewer_note) <= 1000),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- a person registers once per event (a withdrawn registration does not block registering again); a team registers once
CREATE UNIQUE INDEX IF NOT EXISTS hackathon_applications_person_uidx ON public.hackathon_applications (hackathon_id, user_id) WHERE status <> 'withdrawn';
CREATE UNIQUE INDEX IF NOT EXISTS hackathon_applications_team_uidx ON public.hackathon_applications (hackathon_id, team_id) WHERE team_id IS NOT NULL AND status <> 'withdrawn';
CREATE INDEX IF NOT EXISTS hackathon_applications_event_idx ON public.hackathon_applications (hackathon_id, status, created_at);
ALTER TABLE public.hackathon_applications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "applications: mine, my team's, or my event's" ON public.hackathon_applications;
DROP POLICY IF EXISTS "applications: admin read" ON public.hackathon_applications;
CREATE POLICY "applications: mine, my team's, or my event's" ON public.hackathon_applications FOR SELECT TO authenticated USING (
  user_id = auth.uid()
  OR (team_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.hackathon_team_members m WHERE m.team_id = hackathon_applications.team_id AND m.user_id = auth.uid()))
  OR public.can_manage_hackathon(hackathon_id, auth.uid()));
CREATE POLICY "applications: admin read" ON public.hackathon_applications FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.hackathon_applications FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hackathon_applications TO authenticated;       -- every write goes through register_for_hackathon / withdraw_application / organizer_review_applications

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. Announcements and results
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hackathon_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hackathon_id uuid NOT NULL REFERENCES public.hackathons(id) ON DELETE CASCADE,
  author_id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 120),
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 3 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hackathon_announcements_event_idx ON public.hackathon_announcements (hackathon_id, created_at DESC);
ALTER TABLE public.hackathon_announcements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "announcements readable by all" ON public.hackathon_announcements;
CREATE POLICY "announcements readable by all" ON public.hackathon_announcements FOR SELECT USING (true);
REVOKE ALL ON public.hackathon_announcements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hackathon_announcements TO anon, authenticated;

CREATE TABLE IF NOT EXISTS public.hackathon_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hackathon_id uuid NOT NULL REFERENCES public.hackathons(id) ON DELETE CASCADE,
  rank integer NOT NULL CHECK (rank BETWEEN 1 AND 100),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  winner text NOT NULL CHECK (char_length(btrim(winner)) BETWEEN 1 AND 120),
  team_name text CHECK (team_name IS NULL OR char_length(team_name) <= 120),
  prize text CHECK (prize IS NULL OR char_length(prize) <= 120),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hackathon_results_event_idx ON public.hackathon_results (hackathon_id, rank);
ALTER TABLE public.hackathon_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "results: public once published, always to organizers" ON public.hackathon_results;
DROP POLICY IF EXISTS "results: organizers read drafts" ON public.hackathon_results;
CREATE POLICY "results: public once published, always to organizers" ON public.hackathon_results FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.hackathon_details d WHERE d.hackathon_id = hackathon_results.hackathon_id AND d.results_published));
CREATE POLICY "results: organizers read drafts" ON public.hackathon_results FOR SELECT TO authenticated USING (public.can_manage_hackathon(hackathon_id, auth.uid()));
REVOKE ALL ON public.hackathon_results FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hackathon_results TO anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Notifications (the existing 'hackradar' type; targets say where a tap should go)
-- ---------------------------------------------------------------------------------------------------------------------
--   target_type 'hackathon'        -> the public event page          (target_id = listing id)
--   target_type 'organizer_event'  -> the Organizer Dashboard event  (target_id = submission id)
--   target_type 'organizer_review' -> the admin review screen        (target_id = submission id)
CREATE OR REPLACE FUNCTION public.organizer_notify(_user uuid, _title text, _message text, _target_type text, _target uuid, _actor uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _user IS NULL THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
  VALUES (_user, _actor, 'hackradar', left(_title, 120), left(coalesce(_message, ''), 500), _target_type, _target);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'organizer notification: %', SQLERRM;          -- a notification problem never cancels the action itself
END $$;
REVOKE ALL ON FUNCTION public.organizer_notify(uuid, text, text, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Validation (the one list of rules, used by Submit and again by Approve)
-- ---------------------------------------------------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. Organizer actions
-- ---------------------------------------------------------------------------------------------------------------------
-- Submit for review (also how an edited, already-approved event goes back for re-approval).
CREATE OR REPLACE FUNCTION public.submit_hackathon_submission(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); s public.hackathon_submissions; probs text[]; a record; org text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id FOR UPDATE;
  IF NOT FOUND OR s.owner_id <> uid THEN RAISE EXCEPTION 'Event not found' USING ERRCODE = '42501'; END IF;
  IF s.status = 'pending_review' THEN RAISE EXCEPTION 'This event is already waiting for review'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  SELECT org_name INTO org FROM public.organizer_profiles WHERE user_id = uid;
  IF org IS NULL THEN RAISE EXCEPTION 'Create your organizer profile first'; END IF;
  probs := public.hackathon_submission_problems(s);
  IF cardinality(probs) > 0 THEN RAISE EXCEPTION 'Please fix: %', array_to_string(probs[1:4], '; '); END IF;
  UPDATE public.hackathon_submissions SET status = 'pending_review', submitted_at = now(), review_note = NULL, reviewed_by = NULL, reviewed_at = NULL WHERE id = _id;
  FOR a IN SELECT user_id FROM public.user_roles WHERE role = 'admin' LOOP
    PERFORM public.organizer_notify(a.user_id, 'Hackathon waiting for review', '"' || s.title || '" by ' || org || ' was submitted.', 'organizer_review', _id, uid);
  END LOOP;
  RETURN jsonb_build_object('id', _id, 'status', 'pending_review');
END $$;

CREATE OR REPLACE FUNCTION public.withdraw_hackathon_submission(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  UPDATE public.hackathon_submissions SET status = 'draft' WHERE id = _id AND owner_id = uid AND status = 'pending_review';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only your own event that is waiting for review can be withdrawn'; END IF;
  RETURN jsonb_build_object('id', _id, 'status', 'draft');
END $$;

-- Co-organizers: only the owner adds or removes them
CREATE OR REPLACE FUNCTION public.add_event_manager(_submission uuid, _username text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); t record; n integer;
BEGIN
  IF NOT public.owns_submission(_submission, uid) THEN RAISE EXCEPTION 'Only the owner of this event can add organizers' USING ERRCODE = '42501'; END IF;
  SELECT id, full_name, username INTO t FROM public.profiles WHERE lower(username) = lower(btrim(regexp_replace(coalesce(_username, ''), '^@', ''))) AND NOT coalesce(is_banned, false);
  IF NOT FOUND THEN RAISE EXCEPTION 'No member has that username'; END IF;
  IF t.id = uid THEN RAISE EXCEPTION 'You already own this event'; END IF;
  SELECT count(*) INTO n FROM public.hackathon_organizers WHERE submission_id = _submission;
  IF n >= 10 THEN RAISE EXCEPTION 'An event can have at most 10 extra organizers'; END IF;
  INSERT INTO public.hackathon_organizers (submission_id, user_id, added_by) VALUES (_submission, t.id, uid) ON CONFLICT DO NOTHING;
  PERFORM public.organizer_notify(t.id, 'You can now manage a hackathon', 'You were added as an organizer.', 'organizer_event', _submission, uid);
  RETURN jsonb_build_object('user_id', t.id, 'full_name', t.full_name, 'username', t.username);
END $$;
CREATE OR REPLACE FUNCTION public.remove_event_manager(_submission uuid, _user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.owns_submission(_submission, auth.uid()) AND _user IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Only the owner of this event can remove organizers' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.hackathon_organizers WHERE submission_id = _submission AND user_id = _user;
END $$;
CREATE OR REPLACE FUNCTION public.list_event_managers(_submission uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.can_manage_submission(_submission, auth.uid()) THEN
    coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url) ORDER BY o.created_at)
              FROM public.hackathon_organizers o JOIN public.profiles p ON p.id = o.user_id WHERE o.submission_id = _submission), '[]'::jsonb)
  ELSE NULL END
$$;

-- "My Hackathons": every event I own or help run, with real counts
CREATE OR REPLACE FUNCTION public.organizer_dashboard() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(r ORDER BY (r ->> 'updated_at') DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', s.id, 'title', s.title, 'status', s.status, 'role', CASE WHEN s.owner_id = auth.uid() THEN 'owner' ELSE 'manager' END,
      'review_note', s.review_note, 'reviewed_at', s.reviewed_at, 'submitted_at', s.submitted_at, 'updated_at', s.updated_at,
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

CREATE OR REPLACE FUNCTION public.organizer_event_stats(_hackathon uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE h public.hackathons; d public.hackathon_details;
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, auth.uid()) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon;
  SELECT * INTO d FROM public.hackathon_details WHERE hackathon_id = _hackathon;
  RETURN jsonb_build_object(
    'views', coalesce(h.views_count, 0), 'saves', coalesce(h.saves_count, 0), 'shares', coalesce(h.shares_count, 0), 'register_clicks', coalesce(h.register_clicks_count, 0),
    'by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) AS n FROM public.hackathon_applications WHERE hackathon_id = _hackathon GROUP BY status) t), '{}'::jsonb),
    'solo', (SELECT count(*) FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND team_id IS NULL AND status <> 'withdrawn'),
    'teams', (SELECT count(*) FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND team_id IS NOT NULL AND status <> 'withdrawn'),
    'participants', public.hackathon_participant_count(_hackathon),
    'capacity', h.max_participants, 'registration_deadline', h.registration_deadline, 'registration_open', coalesce(d.registration_open, false),
    'results_published', coalesce(d.results_published, false),
    'daily', coalesce((SELECT jsonb_agg(jsonb_build_object('day', day, 'n', n) ORDER BY day)
                       FROM (SELECT created_at::date AS day, count(*) AS n FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND created_at > now() - interval '30 days' GROUP BY 1) q), '[]'::jsonb));
END $$;

-- people counted against capacity: a solo entry is 1, a team is its size; withdrawn and rejected entries free their place
CREATE OR REPLACE FUNCTION public.hackathon_participant_count(_hackathon uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(participants), 0)::int FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND status NOT IN ('withdrawn', 'rejected')
$$;
REVOKE ALL ON FUNCTION public.hackathon_participant_count(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hackathon_participant_count(uuid) TO authenticated;

-- the applications of an event, with just enough about each person to review them (never email or phone from the private profile)
CREATE OR REPLACE FUNCTION public.organizer_list_applications(_hackathon uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, auth.uid()) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', a.id, 'status', a.status, 'created_at', a.created_at, 'reviewed_at', a.reviewed_at, 'reviewer_note', a.reviewer_note,
      'participants', a.participants, 'team_id', a.team_id, 'team_name', a.team_name, 'contact', a.contact, 'answers', a.answers,
      'applicant', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url, 'headline', p.headline, 'college', p.college),
      'members', CASE WHEN a.team_id IS NULL THEN '[]'::jsonb ELSE coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', mp.id, 'full_name', mp.full_name, 'username', mp.username, 'role', m.role) ORDER BY m.joined_at)
        FROM public.hackathon_team_members m JOIN public.profiles mp ON mp.id = m.user_id WHERE m.team_id = a.team_id), '[]'::jsonb) END
    ) ORDER BY a.created_at DESC)
    FROM public.hackathon_applications a JOIN public.profiles p ON p.id = a.user_id WHERE a.hackathon_id = _hackathon), '[]'::jsonb);
END $$;

-- every team of the event (registered or not), for the Teams tab
CREATE OR REPLACE FUNCTION public.organizer_list_teams(_hackathon uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, auth.uid()) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.name, 'size', (SELECT count(*) FROM public.hackathon_team_members m WHERE m.team_id = t.id), 'max_size', t.max_size,
      'owner', (SELECT jsonb_build_object('full_name', p.full_name, 'username', p.username) FROM public.profiles p WHERE p.id = t.owner_id),
      'application_status', (SELECT a.status FROM public.hackathon_applications a WHERE a.team_id = t.id AND a.status <> 'withdrawn' LIMIT 1),
      'members', coalesce((SELECT jsonb_agg(jsonb_build_object('full_name', mp.full_name, 'username', mp.username, 'role', m.role) ORDER BY m.joined_at)
                           FROM public.hackathon_team_members m JOIN public.profiles mp ON mp.id = m.user_id WHERE m.team_id = t.id), '[]'::jsonb)
    ) ORDER BY t.created_at DESC)
    FROM public.hackathon_teams t WHERE t.hackathon_id = _hackathon), '[]'::jsonb);
END $$;

-- Shortlist / reject / waitlist / accept, one or many at once. Each applicant (and each team member) is told.
CREATE OR REPLACE FUNCTION public.organizer_review_applications(_apps uuid[], _status text, _note text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); a record; n integer := 0; ttl text; sub uuid; note text := nullif(btrim(coalesce(_note, '')), ''); rc record;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  IF _status NOT IN ('submitted', 'shortlisted', 'waitlisted', 'accepted', 'rejected') THEN RAISE EXCEPTION 'Unknown decision'; END IF;
  IF note IS NOT NULL AND char_length(note) > 1000 THEN RAISE EXCEPTION 'The note is too long (1000 characters at most)'; END IF;
  IF coalesce(cardinality(_apps), 0) = 0 THEN RETURN 0; END IF;
  IF cardinality(_apps) > 200 THEN RAISE EXCEPTION 'Review at most 200 applications at a time'; END IF;
  FOR a IN SELECT * FROM public.hackathon_applications WHERE id = ANY (_apps) FOR UPDATE LOOP
    IF NOT public.can_manage_hackathon(a.hackathon_id, uid) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
    IF a.status = 'withdrawn' OR a.status = _status THEN CONTINUE; END IF;
    -- accepting must still fit the capacity (an entry that already holds a place does not count twice)
    IF _status = 'accepted' AND a.status = 'rejected' THEN
      IF (SELECT max_participants FROM public.hackathons WHERE id = a.hackathon_id) IS NOT NULL
         AND public.hackathon_participant_count(a.hackathon_id) + a.participants > (SELECT max_participants FROM public.hackathons WHERE id = a.hackathon_id) THEN
        RAISE EXCEPTION 'The event is full, so this rejected entry cannot be accepted';
      END IF;
    END IF;
    UPDATE public.hackathon_applications SET status = _status, reviewer_note = note, reviewed_by = uid, reviewed_at = now(), updated_at = now() WHERE id = a.id;
    n := n + 1;
    SELECT h.title, s.id INTO ttl, sub FROM public.hackathons h LEFT JOIN public.hackathon_submissions s ON s.published_hackathon_id = h.id WHERE h.id = a.hackathon_id;
    FOR rc IN SELECT a.user_id AS user_id UNION SELECT user_id FROM public.hackathon_team_members WHERE team_id = a.team_id LOOP
      PERFORM public.organizer_notify(rc.user_id,
        CASE _status WHEN 'shortlisted' THEN 'You are shortlisted' WHEN 'accepted' THEN 'Your registration is accepted' WHEN 'rejected' THEN 'Update on your registration'
                     WHEN 'waitlisted' THEN 'You are on the waitlist' ELSE 'Your registration is back in review' END,
        '"' || ttl || '": ' || CASE _status WHEN 'shortlisted' THEN 'the organizers shortlisted ' WHEN 'accepted' THEN 'the organizers accepted ' WHEN 'rejected' THEN 'the organizers did not select '
                     WHEN 'waitlisted' THEN 'the organizers put on the waitlist ' ELSE 'status reset for ' END || coalesce(a.team_name, 'your registration') || coalesce('. Note: ' || note, '.'),
        'hackathon', a.hackathon_id, uid);
    END LOOP;
  END LOOP;
  RETURN n;
END $$;

-- Operational controls that do not need a new review: registration deadline, open/closed, capacity
CREATE OR REPLACE FUNCTION public.organizer_update_registration(_hackathon uuid, _deadline timestamptz, _open boolean, _capacity integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h public.hackathons;
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, uid) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon FOR UPDATE;
  IF _deadline IS NOT NULL AND _deadline > h.end_date THEN RAISE EXCEPTION 'Registration cannot close after the event ends'; END IF;
  IF _capacity IS NOT NULL AND (_capacity < 1 OR _capacity > 100000) THEN RAISE EXCEPTION 'Capacity must be between 1 and 100000'; END IF;
  IF _capacity IS NOT NULL AND _capacity < public.hackathon_participant_count(_hackathon) THEN RAISE EXCEPTION 'Capacity cannot be lower than the % people already registered', public.hackathon_participant_count(_hackathon); END IF;
  UPDATE public.hackathons SET registration_deadline = _deadline, max_participants = _capacity WHERE id = _hackathon;
  UPDATE public.hackathon_details SET registration_open = coalesce(_open, registration_open), updated_at = now() WHERE hackathon_id = _hackathon;
  UPDATE public.hackathon_submissions SET registration_deadline = _deadline, max_participants = _capacity WHERE published_hackathon_id = _hackathon;
  RETURN jsonb_build_object('registration_deadline', _deadline, 'registration_open', _open, 'capacity', _capacity);
END $$;

CREATE OR REPLACE FUNCTION public.post_hackathon_announcement(_hackathon uuid, _title text, _body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); new_id uuid; ttl text; a record; recent integer;
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, uid) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  SELECT count(*) INTO recent FROM public.hackathon_announcements WHERE hackathon_id = _hackathon AND created_at > now() - interval '1 hour';
  IF recent >= 5 THEN RAISE EXCEPTION 'Too many announcements in the last hour. Please wait a little.'; END IF;
  INSERT INTO public.hackathon_announcements (hackathon_id, author_id, title, body) VALUES (_hackathon, uid, btrim(_title), btrim(_body)) RETURNING hackathon_announcements.id INTO new_id;
  SELECT title INTO ttl FROM public.hackathons WHERE id = _hackathon;
  FOR a IN SELECT DISTINCT u FROM (
             SELECT user_id AS u FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND status <> 'withdrawn'
             UNION SELECT m.user_id FROM public.hackathon_applications ap JOIN public.hackathon_team_members m ON m.team_id = ap.team_id WHERE ap.hackathon_id = _hackathon AND ap.status <> 'withdrawn') x
           WHERE u <> uid LIMIT 2000 LOOP
    PERFORM public.organizer_notify(a.u, 'New announcement: ' || left(btrim(_title), 80), '"' || ttl || '": ' || left(btrim(_body), 200), 'hackathon', _hackathon, uid);
  END LOOP;
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION public.delete_hackathon_announcement(_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE hid uuid;
BEGIN
  SELECT hackathon_id INTO hid FROM public.hackathon_announcements WHERE id = _id;
  IF hid IS NULL OR NOT public.can_manage_hackathon(hid, auth.uid()) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.hackathon_announcements WHERE id = _id;
END $$;

-- results: replace the whole list; publishing makes it public and tells participants (once)
CREATE OR REPLACE FUNCTION public.set_hackathon_results(_hackathon uuid, _results jsonb, _publish boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); r jsonb; n integer := 0; was boolean; ttl text; a record;
BEGIN
  IF NOT public.can_manage_hackathon(_hackathon, uid) THEN RAISE EXCEPTION 'You do not manage this event' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(coalesce(_results, '[]'::jsonb)) <> 'array' OR jsonb_array_length(coalesce(_results, '[]'::jsonb)) > 30 THEN RAISE EXCEPTION 'Results must be a list of at most 30 entries'; END IF;
  SELECT results_published INTO was FROM public.hackathon_details WHERE hackathon_id = _hackathon FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This event is not published'; END IF;
  DELETE FROM public.hackathon_results WHERE hackathon_id = _hackathon;
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(_results, '[]'::jsonb)) LOOP
    INSERT INTO public.hackathon_results (hackathon_id, rank, title, winner, team_name, prize, note)
    VALUES (_hackathon, coalesce((r ->> 'rank')::int, n + 1), btrim(r ->> 'title'), btrim(r ->> 'winner'), nullif(btrim(coalesce(r ->> 'team_name', '')), ''), nullif(btrim(coalesce(r ->> 'prize', '')), ''), nullif(btrim(coalesce(r ->> 'note', '')), ''));
    n := n + 1;
  END LOOP;
  UPDATE public.hackathon_details SET results_published = coalesce(_publish, false) AND n > 0, updated_at = now() WHERE hackathon_id = _hackathon;
  IF coalesce(_publish, false) AND n > 0 AND NOT was THEN
    SELECT title INTO ttl FROM public.hackathons WHERE id = _hackathon;
    FOR a IN SELECT DISTINCT u FROM (
               SELECT user_id AS u FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND status <> 'withdrawn'
               UNION SELECT m.user_id FROM public.hackathon_applications ap JOIN public.hackathon_team_members m ON m.team_id = ap.team_id WHERE ap.hackathon_id = _hackathon AND ap.status <> 'withdrawn') x
             WHERE u <> uid LIMIT 2000 LOOP
      PERFORM public.organizer_notify(a.u, 'Results are out', 'The results of "' || ttl || '" were announced.', 'hackathon', _hackathon, uid);
    END LOOP;
  END IF;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Registration (participants)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_for_hackathon(_hackathon uuid, _team uuid DEFAULT NULL, _answers jsonb DEFAULT '{}', _contact text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid(); h public.hackathons; d public.hackathon_details; t public.hackathon_teams; sub uuid;
  size integer := 1; aid uuid; q jsonb; v text; clean jsonb := '{}'; tmin integer; tmax integer; rc record; ttl text; lim integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to register' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('hackathon-register:' || _hackathon::text));     -- two people cannot take the last place at the same instant
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon;
  SELECT * INTO d FROM public.hackathon_details WHERE hackathon_id = _hackathon;
  IF h.id IS NULL OR d.hackathon_id IS NULL OR NOT h.hosted_on_platform THEN RAISE EXCEPTION 'This hackathon does not take registrations on CONTRIVE8'; END IF;
  IF d.registration_mode <> 'platform' THEN RAISE EXCEPTION 'This hackathon registers on the organizer''s own site'; END IF;
  IF NOT h.is_verified OR h.lifecycle = 'archived' THEN RAISE EXCEPTION 'This hackathon is not open'; END IF;
  IF h.status = 'completed' OR h.end_date <= now() THEN RAISE EXCEPTION 'This hackathon is over'; END IF;
  IF NOT d.registration_open THEN RAISE EXCEPTION 'Registration is closed'; END IF;
  IF h.registration_deadline IS NOT NULL AND h.registration_deadline <= now() THEN RAISE EXCEPTION 'The registration deadline has passed'; END IF;
  SELECT id INTO sub FROM public.hackathon_submissions WHERE published_hackathon_id = _hackathon;
  IF public.can_manage_submission(sub, uid) THEN RAISE EXCEPTION 'You organize this hackathon, so you cannot register for it'; END IF;
  IF coalesce(h.is_student_only, false) AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND role = 'student') THEN RAISE EXCEPTION 'This hackathon is for students only'; END IF;

  IF EXISTS (SELECT 1 FROM public.hackathon_applications WHERE hackathon_id = _hackathon AND user_id = uid AND status <> 'withdrawn') THEN RAISE EXCEPTION 'You are already registered for this hackathon'; END IF;
  IF EXISTS (SELECT 1 FROM public.hackathon_applications ap JOIN public.hackathon_team_members m ON m.team_id = ap.team_id
             WHERE ap.hackathon_id = _hackathon AND ap.status <> 'withdrawn' AND m.user_id = uid) THEN RAISE EXCEPTION 'Your team is already registered for this hackathon'; END IF;

  tmin := coalesce(h.team_size_min, 1); tmax := coalesce(h.team_size_max, 1);
  IF _team IS NULL THEN
    IF NOT coalesce(h.allows_solo, true) OR tmin > 1 THEN RAISE EXCEPTION 'This hackathon needs a team of % to %. Create or join a team first.', tmin, tmax; END IF;
  ELSE
    SELECT * INTO t FROM public.hackathon_teams WHERE id = _team;
    IF t.id IS NULL OR t.hackathon_id <> _hackathon THEN RAISE EXCEPTION 'That team is not part of this hackathon'; END IF;
    IF t.owner_id <> uid THEN RAISE EXCEPTION 'Only the team owner can register the team'; END IF;
    size := public.team_member_count(_team);
    IF size < tmin OR size > tmax THEN RAISE EXCEPTION 'Your team has % member(s); this hackathon needs % to %', size, tmin, tmax; END IF;
    IF EXISTS (SELECT 1 FROM public.hackathon_team_members tm JOIN public.hackathon_applications ap ON ap.user_id = tm.user_id AND ap.hackathon_id = _hackathon AND ap.status <> 'withdrawn' WHERE tm.team_id = _team) THEN
      RAISE EXCEPTION 'A member of your team has already registered on their own'; END IF;
  END IF;

  IF h.max_participants IS NOT NULL AND public.hackathon_participant_count(_hackathon) + size > h.max_participants THEN RAISE EXCEPTION 'This hackathon is full'; END IF;

  -- answers: only the organizer's own questions, required ones present, choices from the list, sensible lengths
  IF jsonb_typeof(coalesce(_answers, '{}'::jsonb)) <> 'object' THEN RAISE EXCEPTION 'The answers were not understood'; END IF;
  FOR q IN SELECT * FROM jsonb_array_elements(d.custom_questions) LOOP
    v := nullif(btrim(coalesce(_answers ->> (q ->> 'id'), '')), '');
    IF v IS NULL THEN
      IF coalesce((q ->> 'required')::boolean, false) THEN RAISE EXCEPTION 'Please answer: %', q ->> 'label'; END IF;
      CONTINUE;
    END IF;
    lim := CASE WHEN q ->> 'type' = 'long_text' THEN 2000 ELSE 300 END;
    IF char_length(v) > lim THEN RAISE EXCEPTION 'Your answer to "%" is too long', left(q ->> 'label', 40); END IF;
    IF q ->> 'type' = 'choice' AND NOT (q -> 'options') ? v THEN RAISE EXCEPTION 'Pick one of the choices for "%"', left(q ->> 'label', 40); END IF;
    IF q ->> 'type' = 'url' AND v !~* '^https?://[^\s]+$' THEN RAISE EXCEPTION '"%" needs a link starting with http:// or https://', left(q ->> 'label', 40); END IF;
    clean := clean || jsonb_build_object(q ->> 'id', v);
  END LOOP;
  IF _contact IS NOT NULL AND char_length(btrim(_contact)) > 120 THEN RAISE EXCEPTION 'The contact detail is too long'; END IF;

  BEGIN
    INSERT INTO public.hackathon_applications (hackathon_id, user_id, team_id, team_name, participants, answers, contact)
    VALUES (_hackathon, uid, _team, t.name, size, clean, nullif(btrim(coalesce(_contact, '')), '')) RETURNING id INTO aid;
  EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'You are already registered for this hackathon';
  END;

  ttl := h.title;
  FOR rc IN SELECT uid AS user_id UNION SELECT user_id FROM public.hackathon_team_members WHERE team_id = _team LOOP
    PERFORM public.organizer_notify(rc.user_id, 'Registration received', 'You are registered for "' || ttl || '"' || CASE WHEN t.id IS NOT NULL THEN ' with team ' || t.name ELSE '' END || '. The organizers will review it.', 'hackathon', _hackathon, uid);
  END LOOP;
  FOR rc IN SELECT s.owner_id AS user_id FROM public.hackathon_submissions s WHERE s.id = sub UNION SELECT user_id FROM public.hackathon_organizers WHERE submission_id = sub LOOP
    PERFORM public.organizer_notify(rc.user_id, 'New registration', 'Someone registered for "' || ttl || '"' || CASE WHEN t.id IS NOT NULL THEN ' as team ' || t.name ELSE '' END || '.', 'organizer_event', sub, uid);
  END LOOP;
  RETURN aid;
END $$;

CREATE OR REPLACE FUNCTION public.withdraw_hackathon_application(_app uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); a public.hackathon_applications; sub uuid; ttl text; rc record;
BEGIN
  SELECT * INTO a FROM public.hackathon_applications WHERE id = _app FOR UPDATE;
  IF NOT FOUND OR a.user_id <> uid THEN RAISE EXCEPTION 'Registration not found' USING ERRCODE = '42501'; END IF;
  IF a.status = 'withdrawn' THEN RETURN; END IF;
  UPDATE public.hackathon_applications SET status = 'withdrawn', updated_at = now() WHERE id = _app;
  SELECT h.title, s.id INTO ttl, sub FROM public.hackathons h LEFT JOIN public.hackathon_submissions s ON s.published_hackathon_id = h.id WHERE h.id = a.hackathon_id;
  FOR rc IN SELECT s.owner_id AS user_id FROM public.hackathon_submissions s WHERE s.id = sub UNION SELECT user_id FROM public.hackathon_organizers WHERE submission_id = sub LOOP
    PERFORM public.organizer_notify(rc.user_id, 'A registration was withdrawn', 'A participant withdrew from "' || ttl || '".', 'organizer_event', sub, uid);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Admin: review, publish, verify
-- ---------------------------------------------------------------------------------------------------------------------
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
    INSERT INTO public.hackathons (creator_id, title, description, organizer, status, prize, prize_pool_text, start_date, end_date, registration_deadline, location, city, mode, themes, tags,
                                   team_size_min, team_size_max, is_student_only, is_beginner_friendly, allows_solo, registration_url, external_url, website_url, source_slug, max_participants,
                                   eligibility, is_verified, verified_by, verified_at, image_url, hosted_on_platform, lifecycle)
    VALUES (s.owner_id, s.title, s.description, o.org_name, st, s.prize_pool_text, s.prize_pool_text, s.start_date, s.end_date, s.registration_deadline, loc, s.city, s.mode, s.themes, s.themes,
            s.team_size_min, s.team_size_max, s.is_student_only, s.is_beginner_friendly, s.allows_solo, CASE WHEN s.registration_mode = 'external' THEN s.external_url END, s.external_url, o.website, 'user', s.max_participants,
            s.eligibility, true, _admin, now(), img, true, 'active')
    RETURNING id INTO hid;
  ELSE
    UPDATE public.hackathons SET title = s.title, description = s.description, organizer = o.org_name, status = st, prize = s.prize_pool_text, prize_pool_text = s.prize_pool_text,
      start_date = s.start_date, end_date = s.end_date, registration_deadline = s.registration_deadline, location = loc, city = s.city, mode = s.mode, themes = s.themes, tags = s.themes,
      team_size_min = s.team_size_min, team_size_max = s.team_size_max, is_student_only = s.is_student_only, is_beginner_friendly = s.is_beginner_friendly, allows_solo = s.allows_solo,
      registration_url = CASE WHEN s.registration_mode = 'external' THEN s.external_url END, external_url = s.external_url, website_url = o.website, max_participants = s.max_participants,
      eligibility = s.eligibility, is_verified = true, verified_by = _admin, verified_at = now(), image_url = coalesce(img, image_url), lifecycle = 'active', hosted_on_platform = true
    WHERE id = hid;
  END IF;
  INSERT INTO public.hackathon_details AS d (hackathon_id, submission_id, organizer_user, organizer_name, organizer_type, organizer_description, organizer_website, organizer_verified, contact_email,
      tagline, rules, eligibility_text, prizes, problem_statements, faqs, schedule, custom_questions, registration_mode, registration_open, banner_path, document_path, document_name, updated_at)
  VALUES (hid, _sub, s.owner_id, o.org_name, o.org_type, o.description, o.website, o.is_verified, coalesce(s.contact_email, o.contact_email),
      s.tagline, s.rules, s.eligibility_text, s.prizes, s.problem_statements, s.faqs, s.schedule, s.custom_questions, s.registration_mode, true, s.banner_path, s.document_path, s.document_name, now())
  ON CONFLICT (hackathon_id) DO UPDATE SET submission_id = EXCLUDED.submission_id, organizer_user = EXCLUDED.organizer_user, organizer_name = EXCLUDED.organizer_name, organizer_type = EXCLUDED.organizer_type,
      organizer_description = EXCLUDED.organizer_description, organizer_website = EXCLUDED.organizer_website, organizer_verified = EXCLUDED.organizer_verified, contact_email = EXCLUDED.contact_email,
      tagline = EXCLUDED.tagline, rules = EXCLUDED.rules, eligibility_text = EXCLUDED.eligibility_text, prizes = EXCLUDED.prizes, problem_statements = EXCLUDED.problem_statements, faqs = EXCLUDED.faqs,
      schedule = EXCLUDED.schedule, custom_questions = EXCLUDED.custom_questions, registration_mode = EXCLUDED.registration_mode, banner_path = EXCLUDED.banner_path,
      document_path = EXCLUDED.document_path, document_name = EXCLUDED.document_name, updated_at = now();       -- registration_open and results_published are the organizer's live controls: not reset here
  RETURN hid;
END $$;
REVOKE ALL ON FUNCTION public.publish_hackathon_submission(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_hackathon_submission(_id uuid, _decision text, _note text DEFAULT NULL, _banner_base text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); s public.hackathon_submissions; why text; probs text[]; hid uuid; new_status text; msg text; ttl text;
BEGIN
  IF _decision NOT IN ('approve', 'reject', 'request_changes', 'unpublish') THEN RAISE EXCEPTION 'Unknown decision'; END IF;
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  why := public.admin_i_reason(_note, _decision <> 'approve');
  ttl := s.title;
  IF _decision = 'unpublish' THEN
    IF s.published_hackathon_id IS NULL THEN RAISE EXCEPTION 'This event has no public listing to remove'; END IF;
    UPDATE public.hackathons SET is_verified = false, lifecycle = 'archived' WHERE id = s.published_hackathon_id;
    UPDATE public.hackathon_details SET registration_open = false, updated_at = now() WHERE hackathon_id = s.published_hackathon_id;
    new_status := 'unpublished'; msg := '"' || ttl || '" was taken off HackRadar. Reason: ' || why;
  ELSE
    IF s.status <> 'pending_review' THEN RAISE EXCEPTION 'Only an event that is waiting for review can be % (it is %)', _decision, s.status; END IF;
    IF _decision = 'approve' THEN
      probs := public.hackathon_submission_problems(s);
      IF cardinality(probs) > 0 THEN RAISE EXCEPTION 'This event is not ready to publish: %', array_to_string(probs[1:4], '; '); END IF;
      hid := public.publish_hackathon_submission(_id, uid, _banner_base);
      UPDATE public.hackathon_submissions SET published_hackathon_id = hid, published_at = coalesce(published_at, now()) WHERE id = _id;
      new_status := 'approved'; msg := '"' || ttl || '" was approved and is now live on HackRadar.' || coalesce(' Note: ' || why, '');
    ELSIF _decision = 'reject' THEN
      new_status := 'rejected'; msg := '"' || ttl || '" was not approved. Reason: ' || why;
    ELSE
      new_status := 'changes_requested'; msg := 'Changes are needed before "' || ttl || '" can be published: ' || why;
    END IF;
  END IF;
  UPDATE public.hackathon_submissions SET status = new_status, reviewed_by = uid, reviewed_at = now(), review_note = why WHERE id = _id;
  PERFORM public.organizer_notify(s.owner_id,
    CASE _decision WHEN 'approve' THEN 'Your hackathon is live' WHEN 'reject' THEN 'Your hackathon was not approved' WHEN 'request_changes' THEN 'Changes requested on your hackathon' ELSE 'Your hackathon was unpublished' END,
    msg, 'organizer_event', _id, uid);
  PERFORM public.admin_i_log('hackathon_submission.' || _decision, 'hackathon_submission', _id::text, s.owner_id, why, jsonb_build_object('status', s.status, 'title', s.title), jsonb_build_object('status', new_status, 'hackathon_id', coalesce(hid, s.published_hackathon_id)));
  RETURN jsonb_build_object('id', _id, 'status', new_status, 'hackathon_id', coalesce(hid, s.published_hackathon_id));
END $$;

CREATE OR REPLACE FUNCTION public.admin_list_hackathon_submissions(_status text DEFAULT 'pending_review', _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE total integer; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT count(*) INTO total FROM public.hackathon_submissions s WHERE _status IS NULL OR _status = 'all' OR s.status = _status;
  SELECT coalesce(jsonb_agg(r ORDER BY (r ->> 'sort') DESC), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'submitted_at', s.submitted_at, 'updated_at', s.updated_at, 'start_date', s.start_date, 'mode', s.mode,
             'registration_mode', s.registration_mode, 'hackathon_id', s.published_hackathon_id, 'sort', coalesce(s.submitted_at, s.updated_at),
             'owner', jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username),
             'organizer', jsonb_build_object('name', o.org_name, 'type', o.org_type, 'verified', coalesce(o.is_verified, false))) AS r
    FROM public.hackathon_submissions s LEFT JOIN public.profiles p ON p.id = s.owner_id LEFT JOIN public.organizer_profiles o ON o.user_id = s.owner_id
    WHERE (_status IS NULL OR _status = 'all' OR s.status = _status)
    ORDER BY coalesce(s.submitted_at, s.updated_at) DESC LIMIT least(greatest(_limit, 1), 100) OFFSET greatest(_offset, 0)) x;
  RETURN jsonb_build_object('total', total, 'rows', rows);
END $$;

CREATE OR REPLACE FUNCTION public.admin_get_hackathon_submission(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.hackathon_submissions; res jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO s FROM public.hackathon_submissions WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Submission not found'; END IF;
  SELECT jsonb_build_object(
    'submission', to_jsonb(s),
    'problems', to_jsonb(public.hackathon_submission_problems(s)),
    'owner', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'college', p.college, 'is_verified', p.is_verified, 'created_at', p.created_at) FROM public.profiles p WHERE p.id = s.owner_id),
    'organizer', (SELECT to_jsonb(o) FROM public.organizer_profiles o WHERE o.user_id = s.owner_id),
    'other_events', (SELECT count(*) FROM public.hackathon_submissions x WHERE x.owner_id = s.owner_id AND x.id <> s.id AND x.status = 'approved'),
    'managers', (SELECT coalesce(jsonb_agg(jsonb_build_object('full_name', p.full_name, 'username', p.username)), '[]'::jsonb) FROM public.hackathon_organizers m JOIN public.profiles p ON p.id = m.user_id WHERE m.submission_id = s.id),
    'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('action', a.action, 'reason', a.reason, 'at', a.created_at) ORDER BY a.created_at DESC), '[]'::jsonb)
                FROM public.admin_audit_log a WHERE a.target_type = 'hackathon_submission' AND a.target_id = s.id::text)
  ) INTO res;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_organizer_verified(_user uuid, _verified boolean, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); o public.organizer_profiles; why text;
BEGIN
  IF _verified IS NULL THEN RAISE EXCEPTION 'Say whether to verify or remove verification'; END IF;
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = _user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person has no organizer profile'; END IF;
  why := public.admin_i_reason(_note, NOT _verified);
  UPDATE public.organizer_profiles SET is_verified = _verified, verified_by = CASE WHEN _verified THEN uid END, verified_at = CASE WHEN _verified THEN now() END WHERE user_id = _user;
  UPDATE public.hackathon_details SET organizer_verified = _verified, updated_at = now() WHERE organizer_user = _user;
  PERFORM public.organizer_notify(_user, CASE WHEN _verified THEN 'You are a verified organizer' ELSE 'Organizer verification removed' END,
    CASE WHEN _verified THEN 'Your events now carry the Verified organizer badge.' ELSE 'Reason: ' || why END, 'organizer_event', NULL, uid);
  PERFORM public.admin_i_log(CASE WHEN _verified THEN 'organizer.verified' ELSE 'organizer.unverified' END, 'organizer', _user::text, _user, why,
                             jsonb_build_object('is_verified', o.is_verified, 'org_name', o.org_name), jsonb_build_object('is_verified', _verified));
  RETURN jsonb_build_object('user_id', _user, 'is_verified', _verified);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Who may call what
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'submit_hackathon_submission(uuid)', 'withdraw_hackathon_submission(uuid)', 'add_event_manager(uuid,text)', 'remove_event_manager(uuid,uuid)', 'list_event_managers(uuid)',
    'organizer_dashboard()', 'organizer_event_stats(uuid)', 'organizer_list_applications(uuid)', 'organizer_list_teams(uuid)', 'organizer_review_applications(uuid[],text,text)',
    'organizer_update_registration(uuid,timestamptz,boolean,integer)', 'post_hackathon_announcement(uuid,text,text)', 'delete_hackathon_announcement(uuid)',
    'set_hackathon_results(uuid,jsonb,boolean)', 'register_for_hackathon(uuid,uuid,jsonb,text)', 'withdraw_hackathon_application(uuid)',
    'admin_review_hackathon_submission(uuid,text,text,text)', 'admin_list_hackathon_submissions(text,integer,integer)', 'admin_get_hackathon_submission(uuid)', 'admin_set_organizer_verified(uuid,boolean,text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);        -- each one checks who is asking
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.guard_hosted_listing(), public.organizer_profile_guard(), public.hackathon_submission_guard(), public.touch_updated_at() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 12. Storage: banners are public images; documents are private. Both writable only inside your own folder (<your id>/...).
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('hackathon-banners', 'hackathon-banners', true, 5242880, ARRAY['image/png', 'image/jpeg', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET public = true, file_size_limit = 5242880, allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp'];
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('hackathon-documents', 'hackathon-documents', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 10485760, allowed_mime_types = ARRAY['application/pdf'];

DROP POLICY IF EXISTS "hackathon banners: public read" ON storage.objects;
DROP POLICY IF EXISTS "hackathon banners: write own folder" ON storage.objects;
DROP POLICY IF EXISTS "hackathon banners: replace own" ON storage.objects;
DROP POLICY IF EXISTS "hackathon banners: delete own" ON storage.objects;
CREATE POLICY "hackathon banners: public read" ON storage.objects FOR SELECT USING (bucket_id = 'hackathon-banners');
CREATE POLICY "hackathon banners: write own folder" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'hackathon-banners' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "hackathon banners: replace own" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'hackathon-banners' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "hackathon banners: delete own" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'hackathon-banners' AND (storage.foldername(name))[1] = auth.uid()::text);

DROP POLICY IF EXISTS "hackathon documents: read" ON storage.objects;
DROP POLICY IF EXISTS "hackathon documents: write own folder" ON storage.objects;
DROP POLICY IF EXISTS "hackathon documents: replace own" ON storage.objects;
DROP POLICY IF EXISTS "hackathon documents: delete own" ON storage.objects;
-- readable by: its owner, the event's organizers, admins, and (once the event is approved) any signed-in member
CREATE POLICY "hackathon documents: read" ON storage.objects FOR SELECT TO authenticated USING (
  bucket_id = 'hackathon-documents' AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR public.has_role(auth.uid(), 'admin')
    OR EXISTS (SELECT 1 FROM public.hackathon_submissions s WHERE s.document_path = name AND public.can_manage_submission(s.id, auth.uid()))
    OR EXISTS (SELECT 1 FROM public.hackathon_details d JOIN public.hackathons h ON h.id = d.hackathon_id WHERE d.document_path = name AND h.is_verified AND h.lifecycle <> 'archived')));
CREATE POLICY "hackathon documents: write own folder" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'hackathon-documents' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "hackathon documents: replace own" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'hackathon-documents' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY "hackathon documents: delete own" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'hackathon-documents' AND (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------------------------------------------------
-- 14. The admin sidebar badge counts hackathons waiting for review (same function, one more key; only if it is installed)
-- ---------------------------------------------------------------------------------------------------------------------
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
          'hackathons', (SELECT count(*) FROM public.hackathon_submissions WHERE status = 'pending_review'));
      END $body$ $fn$;
    REVOKE ALL ON FUNCTION public.admin_pending_counts() FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.admin_pending_counts() TO authenticated;
  END IF;
END $do$;

-- =====================================================================================================================
-- ROLLBACK NOTES (nothing here deletes existing data; to undo by hand)
--   DROP TRIGGER trg_guard_hosted_listing ON public.hackathons;
--   DROP POLICY "Admins create hackathons" ON public.hackathons;  CREATE POLICY "Authenticated users can create hackathons" ON public.hackathons FOR INSERT WITH CHECK (auth.uid() = creator_id);
--   The new tables / functions can stay; they are harmless when unused.
-- =====================================================================================================================
