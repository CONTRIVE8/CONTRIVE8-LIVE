-- =====================================================================================================
-- ADMIN PLATFORM
-- =====================================================================================================
-- What this fixes (found by reading the code and the migrations):
--   1. assign_admin_role(uuid) had NO admin check and was callable by any signed-in user; the public sign-up page
--      even called it from an "Admin Sign Up" tab. Anyone could make themselves an admin. It is now locked, and the
--      first admin is created from the SQL editor with admin_bootstrap_first_admin(email).
--   2. A founder could set is_verified / is_featured on their own startup, and a hackathon creator is_verified on
--      their own event ("Founders can manage their startups" is FOR ALL with no column rule). A trigger now allows
--      only admins to change those columns. A poster also could re-activate a job an admin had switched off.
--   3. user_roles could be written straight from the browser (role change, onboarding). Browser writes are revoked;
--      admins use admin_set_user_role / admin_remove_admin, everyone else set_my_base_role (student, innovator,
--      startup or investor only).
--   4. The five Settings switches were React state only. They are now stored in platform_settings and enforced.
--   5. ai_settings could not be saved from the browser (only SELECT was granted). admin_update_ai_settings does it,
--      validated, and every change is logged.
--   6. Broadcasts: 'broadcast' was never an allowed notifications.type, the role list offered "founder" (not a role),
--      recipients were silently cut at 5000, and "recipients" was counted before anything was delivered.
--   7. There was no audit trail. admin_audit_log is append-only and written by every admin function.
--
-- Safe to run more than once. Nothing is dropped or deleted (old browser write access to a few tables is revoked).
-- Rollback notes are at the bottom of the file.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 0. Notification types used here
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text; t text;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['broadcast', 'admin_notice'] LOOP
    FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
             WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
               AND pg_get_constraintdef(oid) NOT ILIKE '%''' || t || '''%'
    LOOP
      def := replace(c.d, 'ARRAY[', format('ARRAY[%L::text, ', t));
      IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', format('(\1, %L))', t)); END IF;
      EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
      EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
    END LOOP;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 1. Audit log (append-only)
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid,                       -- no foreign key on purpose: the history must outlive an account
  action text NOT NULL,
  target_type text,
  target_id text,
  target_user uuid,
  reason text,
  before jsonb,
  after jsonb,
  outcome text NOT NULL DEFAULT 'success' CHECK (outcome IN ('success', 'failure')),
  CONSTRAINT admin_audit_reason_len CHECK (reason IS NULL OR char_length(reason) <= 1000)
);
CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON public.admin_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_actor_idx ON public.admin_audit_log (actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_action_idx ON public.admin_audit_log (action, created_at DESC);
CREATE INDEX IF NOT EXISTS admin_audit_target_idx ON public.admin_audit_log (target_type, target_id);
CREATE INDEX IF NOT EXISTS admin_audit_target_user_idx ON public.admin_audit_log (target_user);

ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read audit log" ON public.admin_audit_log;
CREATE POLICY "admins read audit log" ON public.admin_audit_log FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
-- the browser never touches this table: it reads through admin_activity_log() and cannot write at all
REVOKE ALL ON public.admin_audit_log FROM anon, authenticated;
GRANT ALL ON public.admin_audit_log TO service_role;

-- nobody (not even the service role) edits or removes history through normal SQL
CREATE OR REPLACE FUNCTION public.admin_audit_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION 'The audit log is append-only' USING ERRCODE = '42501'; END $$;
DROP TRIGGER IF EXISTS trg_admin_audit_no_update ON public.admin_audit_log;
CREATE TRIGGER trg_admin_audit_no_update BEFORE UPDATE OR DELETE ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.admin_audit_immutable();
DROP TRIGGER IF EXISTS trg_admin_audit_no_truncate ON public.admin_audit_log;
CREATE TRIGGER trg_admin_audit_no_truncate BEFORE TRUNCATE ON public.admin_audit_log FOR EACH STATEMENT EXECUTE FUNCTION public.admin_audit_immutable();

-- ---------------------------------------------------------------------------------------------------
-- 2. Internal helpers (not callable from the browser)
-- ---------------------------------------------------------------------------------------------------
-- returns the admin's id, or refuses
CREATE OR REPLACE FUNCTION public.admin_i_require() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT coalesce(public.has_role(uid, 'admin'), false) THEN
    RAISE EXCEPTION 'Only admins can do this' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN
    RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501';
  END IF;
  RETURN uid;
END $$;

CREATE OR REPLACE FUNCTION public.admin_i_log(_action text, _target_type text, _target_id text, _target_user uuid, _reason text, _before jsonb, _after jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, target_user, reason, before, after)
  VALUES (auth.uid(), _action, _target_type, _target_id, _target_user, left(_reason, 1000), _before, _after)
$$;

-- an in-app notice to one person; failing to create it never cancels the admin action
CREATE OR REPLACE FUNCTION public.admin_i_notify(_user uuid, _title text, _message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _user IS NULL OR _user = auth.uid() THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message) VALUES (_user, auth.uid(), 'admin_notice', left(_title, 120), left(_message, 500));
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'admin notification: %', SQLERRM;
END $$;

-- a reason of at least a few characters
CREATE OR REPLACE FUNCTION public.admin_i_reason(_reason text, _required boolean) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE r text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF r IS NOT NULL AND char_length(r) > 1000 THEN RAISE EXCEPTION 'The reason is too long (1000 characters at most)'; END IF;
  IF _required AND (r IS NULL OR char_length(r) < 3) THEN RAISE EXCEPTION 'Please give a reason (at least 3 characters)'; END IF;
  RETURN r;
END $$;

REVOKE ALL ON FUNCTION public.admin_i_require(), public.admin_i_notify(uuid, text, text), public.admin_i_reason(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_i_log(text, text, text, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 3. Roles: the admin hole, browser writes, onboarding
-- ---------------------------------------------------------------------------------------------------
-- 3a. only an existing admin may add or remove admins (all role changes take one lock so two admins cannot demote
--     each other at the same instant and leave nobody)
CREATE OR REPLACE FUNCTION public.admin_set_user_role(_user_id uuid, _role text, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text; before_roles text[]; after_roles text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  IF _user_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id) THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF _role IS NULL OR _role NOT IN ('admin', 'student', 'innovator', 'startup', 'investor', 'mentor') THEN RAISE EXCEPTION 'Unknown role'; END IF;
  IF _role = 'mentor' THEN RAISE EXCEPTION 'Mentors are approved from Mentor Approvals, which also creates their mentor profile'; END IF;
  why := public.admin_i_reason(_reason, _role = 'admin' OR _user_id = uid);
  SELECT coalesce(array_agg(role::text ORDER BY role::text), '{}') INTO before_roles FROM public.user_roles WHERE user_id = _user_id;

  IF _role = 'admin' THEN
    IF 'admin' = ANY(before_roles) THEN RAISE EXCEPTION 'This account is already an admin'; END IF;
    EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, 'admin');
  ELSE
    -- the chosen role replaces the person's other "everyday" roles; admin and mentor are never touched here
    DELETE FROM public.user_roles WHERE user_id = _user_id AND role::text IN ('student', 'innovator', 'startup', 'investor') AND role::text <> _role;
    IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = _role) THEN
      EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, _role);
    END IF;
  END IF;

  SELECT coalesce(array_agg(role::text ORDER BY role::text), '{}') INTO after_roles FROM public.user_roles WHERE user_id = _user_id;
  PERFORM public.admin_i_log(CASE WHEN _role = 'admin' THEN 'role.admin_granted' ELSE 'role.changed' END, 'user', _user_id::text, _user_id, why,
                             jsonb_build_object('roles', before_roles), jsonb_build_object('roles', after_roles));
  RETURN jsonb_build_object('user_id', _user_id, 'roles', after_roles);
END $$;

CREATE OR REPLACE FUNCTION public.admin_remove_admin(_user_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); admins integer; after_roles text[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin') THEN RAISE EXCEPTION 'This account is not an admin'; END IF;
  SELECT count(DISTINCT user_id) INTO admins FROM public.user_roles WHERE role::text = 'admin';
  IF admins <= 1 THEN RAISE EXCEPTION 'This is the last admin. Make someone else an admin first, so the platform is never left without one'; END IF;
  DELETE FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin';
  -- never leave an account with no role at all
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id) THEN
    EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, 'student');
  END IF;
  SELECT coalesce(array_agg(role::text ORDER BY role::text), '{}') INTO after_roles FROM public.user_roles WHERE user_id = _user_id;
  PERFORM public.admin_i_log('role.admin_removed', 'user', _user_id::text, _user_id, why, jsonb_build_object('roles', after_roles || ARRAY['admin']), jsonb_build_object('roles', after_roles));
  PERFORM public.admin_i_notify(_user_id, 'Your admin access was removed', coalesce(why, ''));
  RETURN jsonb_build_object('user_id', _user_id, 'roles', after_roles, 'was_self', _user_id = uid);
END $$;

-- 3b. the old open door: keep the name (older code mentions it) but only an admin can use it, and only through the function above
CREATE OR REPLACE FUNCTION public.assign_admin_role(_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  PERFORM public.admin_set_user_role(_user_id, 'admin', 'Granted through assign_admin_role');
END $$;
REVOKE ALL ON FUNCTION public.assign_admin_role(uuid) FROM PUBLIC, anon, authenticated;

-- 3c. the very first admin, or recovery if every admin is locked out. Runs ONLY from the SQL editor / service role.
CREATE OR REPLACE FUNCTION public.admin_bootstrap_first_admin(_email text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid;
BEGIN
  SELECT id INTO u FROM auth.users WHERE lower(email) = lower(btrim(_email));
  IF u IS NULL THEN RAISE EXCEPTION 'No account has that email address'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = u AND role::text = 'admin') THEN
    EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', u, 'admin');
  END IF;
  INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, target_user, reason)
  VALUES (NULL, 'role.admin_bootstrap', 'user', u::text, u, 'Granted from the SQL editor');
  RETURN 'ok: ' || u::text || ' is an admin';
END $$;
REVOKE ALL ON FUNCTION public.admin_bootstrap_first_admin(text) FROM PUBLIC, anon, authenticated;

-- 3d. onboarding: a person picks their own everyday role. Never admin, never mentor.
CREATE OR REPLACE FUNCTION public.set_my_base_role(_role text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '28000'; END IF;
  IF _role IS NULL OR _role NOT IN ('student', 'innovator', 'startup', 'investor') THEN RAISE EXCEPTION 'That role cannot be chosen here' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = uid AND coalesce(is_banned, false)) THEN RAISE EXCEPTION 'This account is suspended' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.user_roles WHERE user_id = uid AND role::text IN ('student', 'innovator', 'startup', 'investor') AND role::text <> _role;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND role::text = _role) THEN
    EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', uid, _role);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_my_base_role(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_base_role(text) TO authenticated;

-- 3e. the browser can read roles but never write them
REVOKE INSERT, UPDATE, DELETE ON public.user_roles FROM anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. Columns only an admin may change (verification, featuring, admin-deactivated jobs)
-- ---------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.startups') IS NOT NULL THEN
    ALTER TABLE public.startups ADD COLUMN IF NOT EXISTS verified_by uuid, ADD COLUMN IF NOT EXISTS verified_at timestamptz;
  END IF;
  IF to_regclass('public.hackathons') IS NOT NULL THEN
    ALTER TABLE public.hackathons ADD COLUMN IF NOT EXISTS verified_at timestamptz;
  END IF;
  IF to_regclass('public.jobs') IS NOT NULL THEN
    ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS deactivated_by_admin boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS admin_note text;
  END IF;
END $$;

-- Runs as the caller (SECURITY INVOKER): requests from the browser run as authenticated/anon and are checked;
-- admin functions, the service role and the SQL editor are trusted.
CREATE OR REPLACE FUNCTION public.protect_admin_columns() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE col text; n jsonb := to_jsonb(NEW); o jsonb; changed boolean := false;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  -- not even an admin may change these from the browser: the admin_set_* functions (which run as the owner) are the only way, so every change is audited
  IF TG_OP = 'UPDATE' THEN o := to_jsonb(OLD); END IF;
  FOREACH col IN ARRAY TG_ARGV LOOP
    IF TG_OP = 'INSERT' THEN
      -- a new row can never arrive pre-verified / pre-featured: quietly start from the safe default (as the profile guard does)
      IF n -> col IS NOT NULL AND n -> col NOT IN ('null'::jsonb, 'false'::jsonb) THEN
        n := n || jsonb_build_object(col, CASE WHEN jsonb_typeof(n -> col) = 'boolean' THEN to_jsonb(false) ELSE 'null'::jsonb END);
        changed := true;
      END IF;
    ELSIF (n -> col) IS DISTINCT FROM (o -> col) THEN
      RAISE EXCEPTION 'Only an admin can change %', col USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF changed THEN NEW := jsonb_populate_record(NEW, n); END IF;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF to_regclass('public.startups') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_protect_admin_columns ON public.startups;
    CREATE TRIGGER trg_protect_admin_columns BEFORE INSERT OR UPDATE ON public.startups
      FOR EACH ROW EXECUTE FUNCTION public.protect_admin_columns('is_verified', 'is_featured', 'verified_by', 'verified_at');
  END IF;
  IF to_regclass('public.hackathons') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_protect_admin_columns ON public.hackathons;
    CREATE TRIGGER trg_protect_admin_columns BEFORE INSERT OR UPDATE ON public.hackathons
      FOR EACH ROW EXECUTE FUNCTION public.protect_admin_columns('is_verified', 'verified_by', 'verified_at');
  END IF;
  IF to_regclass('public.jobs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_protect_admin_columns ON public.jobs;
    CREATE TRIGGER trg_protect_admin_columns BEFORE INSERT OR UPDATE ON public.jobs
      FOR EACH ROW EXECUTE FUNCTION public.protect_admin_columns('deactivated_by_admin', 'admin_note');
  END IF;
END $$;

-- a poster cannot re-open a job an admin switched off
CREATE OR REPLACE FUNCTION public.protect_job_admin_state() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND coalesce(public.has_role(auth.uid(), 'admin'), false) THEN RETURN NEW; END IF;
  IF OLD.deactivated_by_admin AND NEW.is_active IS TRUE THEN
    RAISE EXCEPTION 'An admin switched this job off, so it cannot be re-activated here' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.jobs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_protect_job_admin_state ON public.jobs;
    CREATE TRIGGER trg_protect_job_admin_state BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.protect_job_admin_state();
  END IF;
END $$;

-- reports are decided through admin_resolve_report(), not written by the browser
REVOKE UPDATE ON public.content_reports FROM anon, authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 5. Platform settings (one row)
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  registration_enabled boolean NOT NULL DEFAULT true,
  email_notifications_enabled boolean NOT NULL DEFAULT true,
  mentor_applications_enabled boolean NOT NULL DEFAULT true,
  public_api_enabled boolean NOT NULL DEFAULT true,
  maintenance_mode boolean NOT NULL DEFAULT false,
  maintenance_message text CHECK (maintenance_message IS NULL OR char_length(maintenance_message) <= 500),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.platform_settings (singleton) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_settings FROM anon, authenticated;
GRANT ALL ON public.platform_settings TO service_role;

CREATE OR REPLACE FUNCTION public.platform_flag(_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE _key
      WHEN 'registration_enabled' THEN registration_enabled
      WHEN 'email_notifications_enabled' THEN email_notifications_enabled
      WHEN 'mentor_applications_enabled' THEN mentor_applications_enabled
      WHEN 'public_api_enabled' THEN public_api_enabled
      WHEN 'maintenance_mode' THEN maintenance_mode END
    FROM public.platform_settings LIMIT 1),
    _key <> 'maintenance_mode')      -- if the row is somehow missing: everything on, maintenance off
$$;
REVOKE ALL ON FUNCTION public.platform_flag(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_flag(text) TO anon, authenticated, service_role;

-- what the app shell may know before anyone signs in (no secrets, no admin-only detail)
CREATE OR REPLACE FUNCTION public.get_platform_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'registration_enabled', coalesce((SELECT registration_enabled FROM public.platform_settings LIMIT 1), true),
    'mentor_applications_enabled', coalesce((SELECT mentor_applications_enabled FROM public.platform_settings LIMIT 1), true),
    'maintenance_mode', coalesce((SELECT maintenance_mode FROM public.platform_settings LIMIT 1), false),
    'maintenance_message', (SELECT maintenance_message FROM public.platform_settings LIMIT 1))
$$;
REVOKE ALL ON FUNCTION public.get_platform_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_platform_status() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_get_platform_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.platform_settings;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO s FROM public.platform_settings LIMIT 1;
  RETURN jsonb_build_object(
    'registration_enabled', s.registration_enabled, 'email_notifications_enabled', s.email_notifications_enabled,
    'mentor_applications_enabled', s.mentor_applications_enabled, 'public_api_enabled', s.public_api_enabled,
    'maintenance_mode', s.maintenance_mode, 'maintenance_message', s.maintenance_message,
    'version', s.version, 'updated_at', s.updated_at,
    'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by));
END $$;

CREATE OR REPLACE FUNCTION public.admin_update_platform_settings(_changes jsonb, _reason text DEFAULT NULL, _expected_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, false); k text; s public.platform_settings; old jsonb; v jsonb;
  bool_keys text[] := ARRAY['registration_enabled', 'email_notifications_enabled', 'mentor_applications_enabled', 'public_api_enabled', 'maintenance_mode'];
BEGIN
  IF _changes IS NULL OR jsonb_typeof(_changes) <> 'object' OR _changes = '{}'::jsonb THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  SELECT * INTO s FROM public.platform_settings WHERE singleton FOR UPDATE;
  IF s.singleton IS NULL THEN RAISE EXCEPTION 'Platform settings are missing'; END IF;
  IF _expected_version IS NOT NULL AND _expected_version <> s.version THEN RAISE EXCEPTION 'Someone else changed the settings. Reload and try again'; END IF;

  FOR k, v IN SELECT * FROM jsonb_each(_changes) LOOP
    IF k = ANY(bool_keys) THEN
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION '% must be true or false', k; END IF;
    ELSIF k = 'maintenance_message' THEN
      IF jsonb_typeof(v) NOT IN ('string', 'null') THEN RAISE EXCEPTION 'maintenance_message must be text'; END IF;
      IF jsonb_typeof(v) = 'string' AND char_length(v #>> '{}') > 500 THEN RAISE EXCEPTION 'The maintenance message is too long (500 characters at most)'; END IF;
    ELSE
      RAISE EXCEPTION 'Unknown setting: %', k;
    END IF;
  END LOOP;

  old := to_jsonb(s);
  UPDATE public.platform_settings SET
    registration_enabled = coalesce((_changes ->> 'registration_enabled')::boolean, registration_enabled),
    email_notifications_enabled = coalesce((_changes ->> 'email_notifications_enabled')::boolean, email_notifications_enabled),
    mentor_applications_enabled = coalesce((_changes ->> 'mentor_applications_enabled')::boolean, mentor_applications_enabled),
    public_api_enabled = coalesce((_changes ->> 'public_api_enabled')::boolean, public_api_enabled),
    maintenance_mode = coalesce((_changes ->> 'maintenance_mode')::boolean, maintenance_mode),
    maintenance_message = CASE WHEN _changes ? 'maintenance_message' THEN nullif(btrim(coalesce(_changes ->> 'maintenance_message', '')), '') ELSE maintenance_message END,
    version = version + 1, updated_at = now(), updated_by = uid
  WHERE singleton;

  FOR k IN SELECT key FROM jsonb_each(_changes) LOOP
    IF (old -> k) IS DISTINCT FROM (SELECT to_jsonb(p) -> k FROM public.platform_settings p LIMIT 1) THEN
      PERFORM public.admin_i_log('settings.' || k, 'platform_settings', k, NULL, why,
                                 jsonb_build_object('value', old -> k), jsonb_build_object('value', (SELECT to_jsonb(p) -> k FROM public.platform_settings p LIMIT 1)));
    END IF;
  END LOOP;
  RETURN public.admin_get_platform_settings();
END $$;

-- ---- enforcement -----------------------------------------------------------------------------------
-- Registration: a new sign-up is refused when it is off. People who already have an account are not affected.
CREATE OR REPLACE FUNCTION public.enforce_registration_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.platform_flag('registration_enabled') THEN RAISE EXCEPTION 'registrations_closed: New sign-ups are closed right now' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('auth.users') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_registration_gate ON auth.users;
    CREATE TRIGGER trg_registration_gate BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.enforce_registration_open();
  END IF;
END $$;

-- Mentor applications: new ones are refused when it is off. Existing applications and mentors are untouched.
CREATE OR REPLACE FUNCTION public.enforce_mentor_applications_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.platform_flag('mentor_applications_enabled') THEN RAISE EXCEPTION 'Mentor applications are closed right now' USING ERRCODE = 'P0001'; END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.mentor_applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_mentor_applications_gate ON public.mentor_applications;
    CREATE TRIGGER trg_mentor_applications_gate BEFORE INSERT ON public.mentor_applications FOR EACH ROW EXECUTE FUNCTION public.enforce_mentor_applications_open();
  END IF;
END $$;

-- Public API = what a signed-out visitor can read through the shared-link functions (a post or a short).
-- When it is off they get nothing; signed-in people inside the app are not affected.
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
    AND (auth.uid() IS NOT NULL OR public.platform_flag('public_api_enabled'))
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
    AND (auth.uid() IS NOT NULL OR public.platform_flag('public_api_enabled'))
    AND public.can_view_item(s.creator_id, s.visibility, auth.uid())
$$;
REVOKE ALL ON FUNCTION public.get_public_post(uuid), public.get_public_short(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_post(uuid), public.get_public_short(uuid) TO anon, authenticated;

-- Email: CONTRIVER itself sends no email today (account emails come from Supabase Auth and are not affected).
-- Any future sender must call this first.
CREATE OR REPLACE FUNCTION public.platform_email_enabled() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT public.platform_flag('email_notifications_enabled') $$;
REVOKE ALL ON FUNCTION public.platform_email_enabled() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_email_enabled() TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------
-- 6. Suspended accounts and maintenance mode, enforced where content is created
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_banned_user(_u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce((SELECT is_banned FROM public.profiles WHERE id = _u), false) $$;
REVOKE ALL ON FUNCTION public.is_banned_user(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_banned_user(uuid) TO authenticated, service_role;

-- RESTRICTIVE policies are added on top of the ones that exist: both must pass.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('posts', 'user_id'), ('shorts', 'creator_id'), ('comments', 'user_id'), ('ideas', 'user_id'),
                                 ('startups', 'founder_id'), ('jobs', 'posted_by'), ('content_reports', 'reporter_id'),
                                 ('connection_requests', 'sender_id'), ('messages', 'sender_id')) AS v(t, c)
  LOOP
    IF to_regclass('public.' || r.t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "Suspended or maintenance: no new content" ON public.%I', r.t);
      EXECUTE format($p$CREATE POLICY "Suspended or maintenance: no new content" ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated
                        WITH CHECK (NOT public.is_banned_user(%I) AND (NOT public.platform_flag('maintenance_mode') OR coalesce(public.has_role(auth.uid(), 'admin'), false)))$p$, r.t, r.c);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 7. User management
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_users(_search text DEFAULT NULL, _role text DEFAULT NULL, _status text DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE q text := nullif(btrim(coalesce(_search, '')), ''); pat text; lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); total bigint; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF _role IS NOT NULL AND _role NOT IN ('all', 'admin', 'student', 'innovator', 'startup', 'investor', 'mentor') THEN RAISE EXCEPTION 'Unknown role filter'; END IF;
  IF _status IS NOT NULL AND _status NOT IN ('all', 'active', 'banned') THEN RAISE EXCEPTION 'Unknown status filter'; END IF;
  IF q IS NOT NULL THEN pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;

  SELECT count(*) INTO total FROM public.profiles p LEFT JOIN public.profile_private pp ON pp.id = p.id
   WHERE (pat IS NULL OR p.full_name ILIKE pat ESCAPE '\' OR p.username ILIKE pat ESCAPE '\' OR pp.email ILIKE pat ESCAPE '\')
     AND (coalesce(_role, 'all') = 'all' OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role::text = _role))
     AND (coalesce(_status, 'all') = 'all' OR (_status = 'banned') = coalesce(p.is_banned, false));

  SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) INTO rows FROM (
    SELECT p.id, p.full_name, p.username, p.avatar_url, pp.email, coalesce(p.is_banned, false) AS is_banned, p.ban_reason,
           coalesce(p.is_mentor, false) AS is_mentor, p.created_at,
           (SELECT coalesce(array_agg(ur.role::text ORDER BY ur.role::text), '{}') FROM public.user_roles ur WHERE ur.user_id = p.id) AS roles
      FROM public.profiles p LEFT JOIN public.profile_private pp ON pp.id = p.id
     WHERE (pat IS NULL OR p.full_name ILIKE pat ESCAPE '\' OR p.username ILIKE pat ESCAPE '\' OR pp.email ILIKE pat ESCAPE '\')
       AND (coalesce(_role, 'all') = 'all' OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role::text = _role))
       AND (coalesce(_status, 'all') = 'all' OR (_status = 'banned') = coalesce(p.is_banned, false))
     ORDER BY p.created_at DESC NULLS LAST, p.id LIMIT lim OFFSET off) x;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;

-- ban / unban: same name and arguments as before, now with the rules the product needs
CREATE OR REPLACE FUNCTION public.admin_ban_user(_user_id uuid, _banned boolean, _reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text; p public.profiles;
BEGIN
  IF _banned IS NULL THEN RAISE EXCEPTION 'Say whether to ban or unban'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  SELECT * INTO p FROM public.profiles WHERE id = _user_id FOR UPDATE;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF _user_id = uid THEN RAISE EXCEPTION 'You cannot suspend your own account'; END IF;
  why := public.admin_i_reason(_reason, _banned);
  IF _banned THEN
    IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin') THEN RAISE EXCEPTION 'Remove this person''s admin access before suspending them'; END IF;
    IF coalesce(p.is_banned, false) THEN RAISE EXCEPTION 'This account is already suspended'; END IF;
  ELSE
    IF NOT coalesce(p.is_banned, false) THEN RAISE EXCEPTION 'This account is not suspended'; END IF;
  END IF;

  UPDATE public.profiles SET is_banned = _banned, ban_reason = CASE WHEN _banned THEN why END WHERE id = _user_id;

  -- also stop them signing in / refreshing a session (best effort: not every project lets this function write to auth)
  BEGIN
    EXECUTE 'UPDATE auth.users SET banned_until = $1 WHERE id = $2' USING CASE WHEN _banned THEN now() + interval '100 years' END, _user_id;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'could not update the sign-in block for %: %', _user_id, SQLERRM;
  END;

  PERFORM public.admin_i_log(CASE WHEN _banned THEN 'user.banned' ELSE 'user.unbanned' END, 'user', _user_id::text, _user_id, why,
                             jsonb_build_object('is_banned', coalesce(p.is_banned, false), 'ban_reason', p.ban_reason), jsonb_build_object('is_banned', _banned, 'ban_reason', CASE WHEN _banned THEN why END));
  IF NOT _banned THEN PERFORM public.admin_i_notify(_user_id, 'Your account was restored', 'You can use CONTRIVER again.'); END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 8. Reports (Fraud & Quality)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_i_report_preview(_type text, _id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v text; tbl text; expr text;
BEGIN
  SELECT t, e INTO tbl, expr FROM (VALUES ('post', 'posts', 'coalesce(caption, description)'), ('short', 'shorts', 'title'), ('comment', 'comments', 'content'),
        ('story', 'mentor_stories', 'title'), ('job', 'jobs', 'title'), ('startup', 'startups', 'name'), ('mentor_review', 'mentor_reviews', 'body')) AS m(k, t, e) WHERE m.k = _type;
  IF tbl IS NULL OR to_regclass('public.' || tbl) IS NULL THEN RETURN NULL; END IF;
  EXECUTE format('SELECT left(%s, 160) FROM public.%I WHERE id = $1', expr, tbl) INTO v USING _id;
  RETURN v;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_report_preview(text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_reports(_status text DEFAULT 'pending', _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); total bigint; rows jsonb; counts jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF _status IS NOT NULL AND _status NOT IN ('all', 'pending', 'reviewed', 'resolved', 'dismissed') THEN RAISE EXCEPTION 'Unknown status'; END IF;
  SELECT jsonb_build_object('pending', count(*) FILTER (WHERE status = 'pending'), 'reviewed', count(*) FILTER (WHERE status = 'reviewed'),
                            'resolved', count(*) FILTER (WHERE status = 'resolved'), 'dismissed', count(*) FILTER (WHERE status = 'dismissed'),
                            'resolved_last_7_days', count(*) FILTER (WHERE status = 'resolved' AND resolved_at >= now() - interval '7 days'),
                            'total', count(*)) INTO counts FROM public.content_reports;
  SELECT count(*) INTO total FROM public.content_reports WHERE coalesce(_status, 'pending') = 'all' OR status = coalesce(_status, 'pending');
  SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'created_at') DESC), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object('id', r.id, 'content_type', r.content_type, 'content_id', r.content_id, 'reason', r.reason, 'description', r.description,
             'status', r.status, 'resolution', r.resolution, 'created_at', r.created_at, 'resolved_at', r.resolved_at,
             'preview', public.admin_i_report_preview(r.content_type, r.content_id),
             'reporter', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'username', p.username) FROM public.profiles p WHERE p.id = r.reporter_id),
             'reviewer', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = r.reviewed_by)) AS x
      FROM public.content_reports r WHERE coalesce(_status, 'pending') = 'all' OR r.status = coalesce(_status, 'pending')
     ORDER BY r.created_at DESC LIMIT lim OFFSET off) s;
  RETURN jsonb_build_object('counts', counts, 'total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;

CREATE OR REPLACE FUNCTION public.admin_resolve_report(_report uuid, _status text, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); note text; r public.content_reports;
BEGIN
  IF _status IS NULL OR _status NOT IN ('reviewed', 'resolved', 'dismissed') THEN RAISE EXCEPTION 'A report can be marked reviewed, resolved or dismissed'; END IF;
  note := public.admin_i_reason(_note, _status IN ('resolved', 'dismissed'));
  SELECT * INTO r FROM public.content_reports WHERE id = _report FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'Report not found'; END IF;
  IF r.status IN ('resolved', 'dismissed') THEN RAISE EXCEPTION 'This report was already closed (%)', r.status; END IF;
  IF r.status = _status THEN RAISE EXCEPTION 'This report is already marked %', _status; END IF;
  UPDATE public.content_reports SET status = _status, resolution = note, reviewed_by = uid,
         resolved_at = CASE WHEN _status IN ('resolved', 'dismissed') THEN now() ELSE NULL END WHERE id = _report;
  -- the audit row for resolved / dismissed is written by the trigger below (it also covers the mentor-review shortcut)
  IF _status = 'reviewed' THEN
    PERFORM public.admin_i_log('report.reviewed', 'report', _report::text, NULL, note, jsonb_build_object('status', r.status), jsonb_build_object('status', _status));
  ELSE
    PERFORM public.admin_i_notify(r.reporter_id, 'Thanks for your report', CASE WHEN _status = 'resolved' THEN 'We reviewed it and took action.' ELSE 'We reviewed it and decided no action was needed.' END);
  END IF;
  RETURN jsonb_build_object('id', _report, 'status', _status);
END $$;

-- every close of a report, by any path, leaves an audit row
CREATE OR REPLACE FUNCTION public.audit_report_decision() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status IN ('resolved', 'dismissed') AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, reason, before, after)
    VALUES (coalesce(NEW.reviewed_by, auth.uid()), 'report.' || NEW.status, 'report', NEW.id::text, left(NEW.resolution, 1000),
            jsonb_build_object('status', OLD.status, 'content_type', NEW.content_type, 'content_id', NEW.content_id), jsonb_build_object('status', NEW.status));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_audit_report_decision ON public.content_reports;
CREATE TRIGGER trg_audit_report_decision AFTER UPDATE OF status ON public.content_reports FOR EACH ROW EXECUTE FUNCTION public.audit_report_decision();

-- ---------------------------------------------------------------------------------------------------
-- 9. Startups, jobs, talents, hackathons
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_startup_verified(_startup uuid, _verified boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text; s public.startups;
BEGIN
  IF _verified IS NULL THEN RAISE EXCEPTION 'Say whether to verify or un-verify'; END IF;
  SELECT * INTO s FROM public.startups WHERE id = _startup FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Startup not found'; END IF;
  why := public.admin_i_reason(_reason, NOT _verified);
  IF coalesce(s.is_verified, false) = _verified THEN RAISE EXCEPTION 'This startup is already %', CASE WHEN _verified THEN 'verified' ELSE 'not verified' END; END IF;
  UPDATE public.startups SET is_verified = _verified, verified_by = CASE WHEN _verified THEN uid END, verified_at = CASE WHEN _verified THEN now() END WHERE id = _startup;
  PERFORM public.admin_i_log(CASE WHEN _verified THEN 'startup.verified' ELSE 'startup.unverified' END, 'startup', _startup::text, s.founder_id, why,
                             jsonb_build_object('is_verified', coalesce(s.is_verified, false), 'name', s.name), jsonb_build_object('is_verified', _verified));
  PERFORM public.admin_i_notify(s.founder_id, CASE WHEN _verified THEN 'Your startup was verified' ELSE 'Your startup is no longer verified' END, left(s.name, 80) || CASE WHEN why IS NOT NULL AND NOT _verified THEN ': ' || why ELSE '' END);
  RETURN jsonb_build_object('id', _startup, 'is_verified', _verified);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_startup_featured(_startup uuid, _featured boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text; s public.startups;
BEGIN
  PERFORM public.admin_i_require();
  IF _featured IS NULL THEN RAISE EXCEPTION 'Say whether to feature or un-feature'; END IF;
  SELECT * INTO s FROM public.startups WHERE id = _startup FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'Startup not found'; END IF;
  why := public.admin_i_reason(_reason, false);
  IF coalesce(s.is_featured, false) = _featured THEN RAISE EXCEPTION 'This startup is already %', CASE WHEN _featured THEN 'featured' ELSE 'not featured' END; END IF;
  UPDATE public.startups SET is_featured = _featured WHERE id = _startup;
  PERFORM public.admin_i_log(CASE WHEN _featured THEN 'startup.featured' ELSE 'startup.unfeatured' END, 'startup', _startup::text, s.founder_id, why,
                             jsonb_build_object('is_featured', coalesce(s.is_featured, false), 'name', s.name), jsonb_build_object('is_featured', _featured));
  RETURN jsonb_build_object('id', _startup, 'is_featured', _featured);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_job_active(_job uuid, _active boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text; j public.jobs;
BEGIN
  PERFORM public.admin_i_require();
  IF _active IS NULL THEN RAISE EXCEPTION 'Say whether to activate or deactivate'; END IF;
  SELECT * INTO j FROM public.jobs WHERE id = _job FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'Job not found'; END IF;
  why := public.admin_i_reason(_reason, NOT _active);
  IF _active THEN
    IF coalesce(j.is_active, false) THEN RAISE EXCEPTION 'This job is already active'; END IF;
    IF NOT j.deactivated_by_admin THEN RAISE EXCEPTION 'The poster closed this job themselves, so it is not for an admin to re-open'; END IF;
    UPDATE public.jobs SET is_active = true, deactivated_by_admin = false, admin_note = NULL WHERE id = _job;
  ELSE
    IF NOT coalesce(j.is_active, false) AND j.deactivated_by_admin THEN RAISE EXCEPTION 'This job is already deactivated'; END IF;
    UPDATE public.jobs SET is_active = false, deactivated_by_admin = true, admin_note = why WHERE id = _job;
    PERFORM public.admin_i_notify(j.posted_by, 'A job you posted was deactivated', left(j.title, 80) || ': ' || why);
  END IF;
  PERFORM public.admin_i_log(CASE WHEN _active THEN 'job.activated' ELSE 'job.deactivated' END, 'job', _job::text, j.posted_by, why,
                             jsonb_build_object('is_active', coalesce(j.is_active, false), 'title', j.title), jsonb_build_object('is_active', _active));
  RETURN jsonb_build_object('id', _job, 'is_active', _active);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_job(_job uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text := public.admin_i_reason(_reason, true); j public.jobs;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO j FROM public.jobs WHERE id = _job FOR UPDATE;
  IF j.id IS NULL THEN RAISE EXCEPTION 'Job not found'; END IF;
  DELETE FROM public.jobs WHERE id = _job;
  PERFORM public.admin_i_log('job.deleted', 'job', _job::text, j.posted_by, why,
                             jsonb_build_object('title', j.title, 'company_name', j.company_name, 'posted_by', j.posted_by, 'was_active', j.is_active, 'applications_count', j.applications_count), NULL);
  PERFORM public.admin_i_notify(j.posted_by, 'A job you posted was removed', left(j.title, 80) || ': ' || why);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_talent_featured(_talent uuid, _featured boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.talents;
BEGIN
  PERFORM public.admin_i_require();
  IF _featured IS NULL THEN RAISE EXCEPTION 'Say whether to feature or un-feature'; END IF;
  SELECT * INTO t FROM public.talents WHERE id = _talent FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Talent not found'; END IF;
  IF coalesce(t.is_featured, false) = _featured THEN RAISE EXCEPTION 'This talent is already %', CASE WHEN _featured THEN 'featured' ELSE 'not featured' END; END IF;
  UPDATE public.talents SET is_featured = _featured WHERE id = _talent;
  PERFORM public.admin_i_log(CASE WHEN _featured THEN 'talent.featured' ELSE 'talent.unfeatured' END, 'talent', _talent::text, t.user_id, NULL,
                             jsonb_build_object('is_featured', coalesce(t.is_featured, false)), jsonb_build_object('is_featured', _featured));
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_talent(_talent uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text := public.admin_i_reason(_reason, true); t public.talents;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO t FROM public.talents WHERE id = _talent FOR UPDATE;
  IF t.id IS NULL THEN RAISE EXCEPTION 'Talent not found'; END IF;
  DELETE FROM public.talents WHERE id = _talent;
  PERFORM public.admin_i_log('talent.deleted', 'talent', _talent::text, t.user_id, why, jsonb_build_object('title', t.title, 'user_id', t.user_id), NULL);
  PERFORM public.admin_i_notify(t.user_id, 'Your talent profile was removed', why);
END $$;

-- 9b. Moderating a person's posts / ideas / shorts / startups (used by the user content viewer): unpublish, republish, delete.
CREATE OR REPLACE FUNCTION public.admin_set_content_published(_kind text, _id uuid, _published boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text; owner uuid; label text; was boolean;
BEGIN
  PERFORM public.admin_i_require();
  IF _published IS NULL THEN RAISE EXCEPTION 'Say whether to publish or unpublish'; END IF;
  why := public.admin_i_reason(_reason, NOT _published);
  IF _kind = 'post' THEN
    SELECT user_id, left(coalesce(caption, 'Post'), 80), is_published INTO owner, label, was FROM public.posts WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Post not found'; END IF;
    UPDATE public.posts SET is_published = _published WHERE id = _id;
  ELSIF _kind = 'idea' THEN
    SELECT user_id, left(title, 80), is_published INTO owner, label, was FROM public.ideas WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Idea not found'; END IF;
    UPDATE public.ideas SET is_published = _published WHERE id = _id;
  ELSIF _kind = 'short' THEN
    SELECT creator_id, left(title, 80), is_published INTO owner, label, was FROM public.shorts WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Short not found'; END IF;
    UPDATE public.shorts SET is_published = _published WHERE id = _id;
  ELSE
    RAISE EXCEPTION 'Unknown content type';
  END IF;
  IF coalesce(was, false) = _published THEN RAISE EXCEPTION 'It is already %', CASE WHEN _published THEN 'published' ELSE 'unpublished' END; END IF;
  PERFORM public.admin_i_log(CASE WHEN _published THEN 'content.republished' ELSE 'content.unpublished' END, _kind, _id::text, owner, why,
                             jsonb_build_object('is_published', coalesce(was, false), 'title', label), jsonb_build_object('is_published', _published));
  IF NOT _published THEN PERFORM public.admin_i_notify(owner, 'Something you posted was hidden', label || ': ' || why); END IF;
  RETURN jsonb_build_object('id', _id, 'kind', _kind, 'is_published', _published);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_content(_kind text, _id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text := public.admin_i_reason(_reason, true); owner uuid; label text;
BEGIN
  PERFORM public.admin_i_require();
  IF _kind = 'post' THEN
    SELECT user_id, left(coalesce(caption, 'Post'), 80) INTO owner, label FROM public.posts WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Post not found'; END IF;
    DELETE FROM public.posts WHERE id = _id;
  ELSIF _kind = 'idea' THEN
    SELECT user_id, left(title, 80) INTO owner, label FROM public.ideas WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Idea not found'; END IF;
    DELETE FROM public.ideas WHERE id = _id;
  ELSIF _kind = 'short' THEN
    SELECT creator_id, left(title, 80) INTO owner, label FROM public.shorts WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Short not found'; END IF;
    DELETE FROM public.shorts WHERE id = _id;
  ELSIF _kind = 'startup' THEN
    SELECT founder_id, left(name, 80) INTO owner, label FROM public.startups WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Startup not found'; END IF;
    DELETE FROM public.startups WHERE id = _id;
  ELSE
    RAISE EXCEPTION 'Unknown content type';
  END IF;
  PERFORM public.admin_i_log('content.deleted', _kind, _id::text, owner, why, jsonb_build_object('title', label), NULL);
  PERFORM public.admin_i_notify(owner, 'Something you posted was removed', label || ': ' || why);
END $$;

-- Admin changes to jobs and talents go through the functions above (reason + audit). The older "admins may edit/delete
-- any row" table policies would let a signed-in admin bypass that from the browser, so they are removed; admins can still READ everything.
DO $$
BEGIN
  IF to_regclass('public.jobs') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can update jobs" ON public.jobs;
    DROP POLICY IF EXISTS "Admins can delete jobs" ON public.jobs;
  END IF;
  IF to_regclass('public.talents') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can update talents" ON public.talents;
    DROP POLICY IF EXISTS "Admins can delete talents" ON public.talents;
  END IF;
  IF to_regclass('public.startups') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can delete startups" ON public.startups;
  END IF;
  IF to_regclass('public.posts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can update posts" ON public.posts;
    DROP POLICY IF EXISTS "Admins can delete posts" ON public.posts;
  END IF;
  IF to_regclass('public.ideas') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can update ideas" ON public.ideas;
    DROP POLICY IF EXISTS "Admins can delete ideas" ON public.ideas;
  END IF;
  IF to_regclass('public.shorts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "Admins can update shorts" ON public.shorts;
    DROP POLICY IF EXISTS "Admins can delete shorts" ON public.shorts;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_hackathon_verified(_hackathon uuid, _verified boolean, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text; h public.hackathons;
BEGIN
  IF _verified IS NULL THEN RAISE EXCEPTION 'Say whether to verify or un-verify'; END IF;
  SELECT * INTO h FROM public.hackathons WHERE id = _hackathon FOR UPDATE;
  IF h.id IS NULL THEN RAISE EXCEPTION 'Hackathon not found'; END IF;
  why := public.admin_i_reason(_reason, NOT _verified);
  IF coalesce(h.is_verified, false) = _verified THEN RAISE EXCEPTION 'This hackathon is already %', CASE WHEN _verified THEN 'verified' ELSE 'not verified' END; END IF;
  UPDATE public.hackathons SET is_verified = _verified, verified_by = CASE WHEN _verified THEN uid END, verified_at = CASE WHEN _verified THEN now() END WHERE id = _hackathon;
  PERFORM public.admin_i_log(CASE WHEN _verified THEN 'hackathon.verified' ELSE 'hackathon.unverified' END, 'hackathon', _hackathon::text, h.creator_id, why,
                             jsonb_build_object('is_verified', coalesce(h.is_verified, false), 'title', h.title), jsonb_build_object('is_verified', _verified));
  RETURN jsonb_build_object('id', _hackathon, 'is_verified', _verified);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 10. Audit of decisions made through other admin screens (no change to those functions)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_learning_moderation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, reason, after)
  VALUES (coalesce(NEW.actor_id, auth.uid()), 'learning.' || NEW.action, 'learning_content', NEW.content_id::text, left(NEW.reason, 1000), jsonb_build_object('action', NEW.action));
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.audit_mentor_application() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.status = 'pending' AND NEW.status IN ('approved', 'rejected') THEN
    INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, target_user, reason, before, after)
    VALUES (coalesce(NEW.reviewed_by, auth.uid()), 'mentor.application_' || NEW.status, 'mentor_application', NEW.id::text, NEW.user_id, left(NEW.admin_feedback, 1000),
            jsonb_build_object('status', 'pending'), jsonb_build_object('status', NEW.status));
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.audit_mentor_review_visibility() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_hidden IS DISTINCT FROM OLD.is_hidden THEN
    INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, target_user, reason, before, after)
    VALUES (auth.uid(), CASE WHEN NEW.is_hidden THEN 'mentor.review_hidden' ELSE 'mentor.review_restored' END, 'mentor_review', NEW.id::text, NEW.reviewer_id,
            left(NEW.hidden_reason, 1000), jsonb_build_object('is_hidden', OLD.is_hidden), jsonb_build_object('is_hidden', NEW.is_hidden));
  END IF;
  RETURN NEW;
END $$;
DO $$
BEGIN
  IF to_regclass('public.learning_moderation_log') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_audit_learning_moderation ON public.learning_moderation_log;
    CREATE TRIGGER trg_audit_learning_moderation AFTER INSERT ON public.learning_moderation_log FOR EACH ROW EXECUTE FUNCTION public.audit_learning_moderation();
  END IF;
  IF to_regclass('public.mentor_applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_audit_mentor_application ON public.mentor_applications;
    CREATE TRIGGER trg_audit_mentor_application AFTER UPDATE OF status ON public.mentor_applications FOR EACH ROW EXECUTE FUNCTION public.audit_mentor_application();
  END IF;
  IF to_regclass('public.mentor_reviews') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_audit_mentor_review_visibility ON public.mentor_reviews;
    CREATE TRIGGER trg_audit_mentor_review_visibility AFTER UPDATE OF is_hidden ON public.mentor_reviews FOR EACH ROW EXECUTE FUNCTION public.audit_mentor_review_visibility();
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 11. Activity log, sidebar counts, overview, analytics, success funnel
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_activity_log(_search text DEFAULT NULL, _action text DEFAULT NULL, _target text DEFAULT NULL,
                                                     _from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); q text := nullif(btrim(coalesce(_search, '')), ''); pat text; total bigint; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF q IS NOT NULL THEN pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;
  SELECT count(*) INTO total FROM public.admin_audit_log l
   WHERE (_action IS NULL OR _action = 'all' OR l.action = _action OR l.action LIKE _action || '.%')
     AND (_from IS NULL OR l.created_at >= _from) AND (_to IS NULL OR l.created_at < _to)
     AND (_target IS NULL OR l.target_id = _target OR l.target_user::text = _target)
     AND (pat IS NULL OR l.action ILIKE pat ESCAPE '\' OR l.reason ILIKE pat ESCAPE '\' OR l.target_id ILIKE pat ESCAPE '\'
          OR EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = l.actor_id AND a.full_name ILIKE pat ESCAPE '\'));
  SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'created_at') DESC, (x ->> 'id') DESC), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object('id', l.id, 'created_at', l.created_at, 'action', l.action, 'target_type', l.target_type, 'target_id', l.target_id,
             'reason', l.reason, 'before', l.before, 'after', l.after, 'outcome', l.outcome,
             'actor', (SELECT jsonb_build_object('id', a.id, 'name', a.full_name) FROM public.profiles a WHERE a.id = l.actor_id),
             'target_user', (SELECT jsonb_build_object('id', a.id, 'name', a.full_name) FROM public.profiles a WHERE a.id = l.target_user)) AS x
      FROM public.admin_audit_log l
     WHERE (_action IS NULL OR _action = 'all' OR l.action = _action OR l.action LIKE _action || '.%')
       AND (_from IS NULL OR l.created_at >= _from) AND (_to IS NULL OR l.created_at < _to)
       AND (_target IS NULL OR l.target_id = _target OR l.target_user::text = _target)
       AND (pat IS NULL OR l.action ILIKE pat ESCAPE '\' OR l.reason ILIKE pat ESCAPE '\' OR l.target_id ILIKE pat ESCAPE '\'
            OR EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = l.actor_id AND a.full_name ILIKE pat ESCAPE '\'))
     ORDER BY l.created_at DESC, l.id DESC LIMIT lim OFFSET off) s;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;

CREATE OR REPLACE FUNCTION public.admin_pending_counts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'mentor_applications', (SELECT count(*) FROM public.mentor_applications WHERE status = 'pending'),
    'reports', (SELECT count(*) FROM public.content_reports WHERE status = 'pending'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'generated_at', now(),
    'total_users', (SELECT count(*) FROM public.profiles),
    'new_users_7d', (SELECT count(*) FROM public.profiles WHERE created_at >= now() - interval '7 days'),
    'verified_mentors', (SELECT count(*) FROM public.mentors WHERE is_verified),
    'startups', (SELECT count(*) FROM public.startups),
    'active_jobs', (SELECT count(*) FROM public.jobs WHERE is_active),
    'pending_mentor_applications', (SELECT count(*) FROM public.mentor_applications WHERE status = 'pending'),
    'pending_reports', (SELECT count(*) FROM public.content_reports WHERE status = 'pending'),
    'published_learning', (SELECT count(*) FROM public.learning_content WHERE status = 'published' AND moderation_status = 'none'),
    'open_hackathons', (SELECT count(*) FROM public.hackathons WHERE lifecycle = 'active' AND status <> 'completed' AND coalesce(registration_deadline, end_date) >= now()),
    'suspended_accounts', (SELECT count(*) FROM public.profiles WHERE coalesce(is_banned, false)));
END $$;

-- one number per day, from the real created_at of each record. Records that were deleted are not counted (they no longer exist).
CREATE OR REPLACE FUNCTION public.admin_analytics(_from date DEFAULT NULL, _to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d1 date := coalesce(_from, current_date - 29); d2 date := coalesce(_to, current_date); res jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF d2 < d1 THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  IF d2 - d1 > 365 THEN RAISE EXCEPTION 'Choose a range of one year or less'; END IF;
  WITH days AS (SELECT generate_series(d1, d2, interval '1 day')::date AS day),
  u AS (SELECT created_at::date AS day, count(*) n FROM public.profiles WHERE created_at >= d1 AND created_at < d2 + 1 GROUP BY 1),
  s AS (SELECT created_at::date AS day, count(*) n FROM public.startups WHERE created_at >= d1 AND created_at < d2 + 1 GROUP BY 1),
  j AS (SELECT created_at::date AS day, count(*) n FROM public.jobs WHERE created_at >= d1 AND created_at < d2 + 1 GROUP BY 1),
  i AS (SELECT created_at::date AS day, count(*) n FROM public.ideas WHERE created_at >= d1 AND created_at < d2 + 1 GROUP BY 1)
  SELECT jsonb_build_object(
    'from', d1, 'to', d2, 'generated_at', now(),
    'points', (SELECT jsonb_agg(jsonb_build_object('day', days.day, 'users', coalesce(u.n, 0), 'startups', coalesce(s.n, 0), 'jobs', coalesce(j.n, 0), 'ideas', coalesce(i.n, 0)) ORDER BY days.day)
                 FROM days LEFT JOIN u USING (day) LEFT JOIN s USING (day) LEFT JOIN j USING (day) LEFT JOIN i USING (day)),
    'totals_in_range', jsonb_build_object('users', (SELECT coalesce(sum(n), 0) FROM u), 'startups', (SELECT coalesce(sum(n), 0) FROM s), 'jobs', (SELECT coalesce(sum(n), 0) FROM j), 'ideas', (SELECT coalesce(sum(n), 0) FROM i)),
    'totals_all_time', jsonb_build_object('users', (SELECT count(*) FROM public.profiles), 'startups', (SELECT count(*) FROM public.startups), 'jobs', (SELECT count(*) FROM public.jobs), 'ideas', (SELECT count(*) FROM public.ideas)),
    'earliest_record', jsonb_build_object('users', (SELECT min(created_at) FROM public.profiles), 'startups', (SELECT min(created_at) FROM public.startups), 'jobs', (SELECT min(created_at) FROM public.jobs), 'ideas', (SELECT min(created_at) FROM public.ideas)),
    'users_by_role', (SELECT coalesce(jsonb_object_agg(role, n), '{}'::jsonb) FROM (SELECT role::text AS role, count(DISTINCT user_id) n FROM public.user_roles GROUP BY 1) r),
    'startups_by_stage', (SELECT coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) FROM (SELECT stage, count(*) n FROM public.startups GROUP BY 1) r)
  ) INTO res;
  RETURN res;
END $$;

-- The funnel, with the exact rule for each stage. These are separate groups of records (an idea and a startup are not
-- linked in the database), so a "rate" compares the size of two groups; it is not a count of ideas that became startups.
CREATE OR REPLACE FUNCTION public.admin_success_funnel(_from date DEFAULT NULL, _to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE ideas bigint; st bigint; funded bigint; funded_v bigint; growth bigint; growth_v bigint;
BEGIN
  PERFORM public.admin_i_require();
  IF _from IS NOT NULL AND _to IS NOT NULL AND _to < _from THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  SELECT count(*) INTO ideas FROM public.ideas WHERE (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to + 1);
  SELECT count(*), count(*) FILTER (WHERE coalesce(amount_raised, 0) > 0), count(*) FILTER (WHERE coalesce(amount_raised, 0) > 0 AND is_verified),
         count(*) FILTER (WHERE stage IN ('growth', 'scaling')), count(*) FILTER (WHERE stage IN ('growth', 'scaling') AND is_verified)
    INTO st, funded, funded_v, growth, growth_v FROM public.startups WHERE (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to + 1);
  RETURN jsonb_build_object('from', _from, 'to', _to, 'generated_at', now(),
    'stages', jsonb_build_array(
      jsonb_build_object('key', 'ideas', 'label', 'Ideas', 'count', ideas, 'verified', NULL, 'rule', 'Every idea posted in the range'),
      jsonb_build_object('key', 'startups', 'label', 'Startups', 'count', st, 'verified', (SELECT count(*) FROM public.startups WHERE is_verified AND (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to + 1)), 'rule', 'Every startup profile created in the range'),
      jsonb_build_object('key', 'funded', 'label', 'Funding', 'count', funded, 'verified', funded_v, 'rule', 'Startups that report money raised above 0. This is self-reported; "verified" counts the ones an admin verified'),
      jsonb_build_object('key', 'growth', 'label', 'Growth', 'count', growth, 'verified', growth_v, 'rule', 'Startups at the growth or scaling stage (self-reported); "verified" counts the ones an admin verified')),
    'rates', jsonb_build_object('startups_per_idea', CASE WHEN ideas > 0 THEN round(st::numeric / ideas, 3) END,
                                'funded_of_startups', CASE WHEN st > 0 THEN round(funded::numeric / st, 3) END,
                                'growth_of_startups', CASE WHEN st > 0 THEN round(growth::numeric / st, 3) END));
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 12. AI settings: validated saves, and real usage numbers
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_ai_settings(_validation_weights jsonb DEFAULT NULL, _modules jsonb DEFAULT NULL, _match_weights jsonb DEFAULT NULL, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, false); s public.ai_settings; o public.ai_settings; k text; v jsonb; grp text; sub text;
BEGIN
  IF _validation_weights IS NULL AND _modules IS NULL AND _match_weights IS NULL THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  SELECT * INTO s FROM public.ai_settings WHERE singleton FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'AI settings are missing'; END IF;
  o := s;

  IF _validation_weights IS NOT NULL THEN
    IF jsonb_typeof(_validation_weights) <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_validation_weights) key) IS DISTINCT FROM ARRAY['demand', 'feasibility', 'innovation', 'scalability'] THEN
      RAISE EXCEPTION 'Validation weights need exactly: demand, feasibility, innovation, scalability';
    END IF;
    FOR k, v IN SELECT * FROM jsonb_each(_validation_weights) LOOP
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric < 0 OR (v #>> '{}')::numeric > 100 OR (v #>> '{}')::numeric <> round((v #>> '{}')::numeric) THEN RAISE EXCEPTION '% must be a whole number from 0 to 100', k; END IF;
    END LOOP;
    -- the score divides by the total, so any total above zero is meaningful; all zeros would score nothing
    IF (SELECT sum((value #>> '{}')::numeric) FROM jsonb_each(_validation_weights)) <= 0 THEN RAISE EXCEPTION 'At least one validation weight must be above 0'; END IF;
  END IF;

  IF _modules IS NOT NULL THEN
    IF jsonb_typeof(_modules) <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_modules) key) IS DISTINCT FROM ARRAY['chat', 'match', 'strategy', 'validation'] THEN
      RAISE EXCEPTION 'Modules need exactly: validation, strategy, chat, match';
    END IF;
    FOR k, v IN SELECT * FROM jsonb_each(_modules) LOOP
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'Module % must be on or off', k; END IF;
    END LOOP;
  END IF;

  IF _match_weights IS NOT NULL THEN
    IF jsonb_typeof(_match_weights) <> 'object' THEN RAISE EXCEPTION 'Match weights are malformed'; END IF;
    FOR grp, sub IN SELECT * FROM (VALUES ('mentor', 'skill,domain,experience'), ('investor', 'industry,stage,funding')) AS g(a, b) LOOP
      IF jsonb_typeof(_match_weights -> grp) <> 'object' THEN RAISE EXCEPTION 'Missing % weights', grp; END IF;
      IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_match_weights -> grp) key) IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(string_to_array(sub, ',')) x) THEN RAISE EXCEPTION '% weights need exactly: %', grp, sub; END IF;
      FOR k, v IN SELECT * FROM jsonb_each(_match_weights -> grp) LOOP
        IF jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric < 0 OR (v #>> '{}')::numeric > 100 OR (v #>> '{}')::numeric <> round((v #>> '{}')::numeric) THEN RAISE EXCEPTION '%.% must be a whole number from 0 to 100', grp, k; END IF;
      END LOOP;
      IF (SELECT sum((value #>> '{}')::numeric) FROM jsonb_each(_match_weights -> grp)) <= 0 THEN RAISE EXCEPTION 'At least one % weight must be above 0', grp; END IF;
    END LOOP;
    IF jsonb_typeof(_match_weights -> 'idea') <> 'object' OR jsonb_typeof(_match_weights #> '{idea,similarity_threshold}') <> 'number'
       OR (_match_weights #>> '{idea,similarity_threshold}')::numeric NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'The idea similarity threshold must be a number from 0 to 100'; END IF;
  END IF;

  UPDATE public.ai_settings SET validation_weights = coalesce(_validation_weights, validation_weights), modules_enabled = coalesce(_modules, modules_enabled),
         match_weights = coalesce(_match_weights, match_weights), updated_at = now(), updated_by = uid WHERE id = s.id RETURNING * INTO s;
  PERFORM public.admin_i_log('ai.settings_changed', 'ai_settings', s.id::text, NULL, why,
    jsonb_strip_nulls(jsonb_build_object('validation_weights', CASE WHEN _validation_weights IS NOT NULL THEN o.validation_weights END, 'modules', CASE WHEN _modules IS NOT NULL THEN o.modules_enabled END, 'match_weights', CASE WHEN _match_weights IS NOT NULL THEN o.match_weights END)),
    jsonb_strip_nulls(jsonb_build_object('validation_weights', _validation_weights, 'modules', _modules, 'match_weights', _match_weights)));
  RETURN jsonb_build_object('id', s.id, 'validation_weights', s.validation_weights, 'modules_enabled', s.modules_enabled, 'match_weights', s.match_weights, 'updated_at', s.updated_at,
                            'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by));
END $$;
REVOKE INSERT, UPDATE, DELETE ON public.ai_settings FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_ai_usage(_hours integer DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE h integer := least(greatest(coalesce(_hours, 24), 1), 24 * 30); total bigint; hits bigint; tokens bigint; lat numeric; last_at timestamptz; mods jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT count(*), count(*) FILTER (WHERE cache_hit), coalesce(sum(tokens_in + tokens_out), 0), avg(latency_ms) FILTER (WHERE latency_ms > 0), max(created_at)
    INTO total, hits, tokens, lat, last_at FROM public.ai_usage_log WHERE created_at >= now() - make_interval(hours => h);
  SELECT coalesce(jsonb_agg(jsonb_build_object('module', module, 'requests', n, 'tokens', t) ORDER BY n DESC), '[]'::jsonb) INTO mods
    FROM (SELECT module, count(*) n, coalesce(sum(tokens_in + tokens_out), 0) t FROM public.ai_usage_log WHERE created_at >= now() - make_interval(hours => h) GROUP BY module) m;
  RETURN jsonb_build_object('window_hours', h, 'generated_at', now(), 'requests', total, 'cache_hits', hits,
    'cache_hit_rate', CASE WHEN total > 0 THEN round(100.0 * hits / total, 1) END, 'tokens', tokens,
    'avg_latency_ms', CASE WHEN lat IS NOT NULL THEN round(lat) END, 'last_event_at', last_at, 'by_module', mods);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 13. Broadcasts: one all-or-nothing step, no duplicates, honest numbers
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.broadcast_messages
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'legacy',
  ADD COLUMN IF NOT EXISTS delivered_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS idempotency_key uuid,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'broadcast_status_check' AND conrelid = 'public.broadcast_messages'::regclass) THEN
    ALTER TABLE public.broadcast_messages ADD CONSTRAINT broadcast_status_check CHECK (status IN ('sent', 'legacy'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS broadcast_idem_idx ON public.broadcast_messages (sender_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
-- the browser no longer inserts broadcasts itself; it calls admin_send_broadcast()
REVOKE INSERT ON public.broadcast_messages FROM anon, authenticated;

-- who a broadcast to these roles would reach (signed-out / suspended accounts are not counted)
CREATE OR REPLACE FUNCTION public.admin_broadcast_audience(_roles text[]) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r text[] := coalesce(_roles, '{}');
BEGIN
  PERFORM public.admin_i_require();
  IF EXISTS (SELECT 1 FROM unnest(r) x WHERE x NOT IN ('all', 'admin', 'student', 'innovator', 'startup', 'investor', 'mentor')) THEN RAISE EXCEPTION 'Unknown role in the audience'; END IF;
  RETURN (SELECT count(*)::integer FROM public.profiles p WHERE NOT coalesce(p.is_banned, false)
            AND (cardinality(r) = 0 OR 'all' = ANY(r) OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role::text = ANY(r))));
END $$;

CREATE OR REPLACE FUNCTION public.admin_send_broadcast(_title text, _body text, _roles text[], _key uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); t text := btrim(coalesce(_title, '')); b text := btrim(coalesce(_body, '')); r text[] := coalesce(_roles, '{}'); existing public.broadcast_messages; bid uuid; n integer;
BEGIN
  IF _key IS NULL THEN RAISE EXCEPTION 'A broadcast needs a send key (this stops accidental double sends)'; END IF;
  IF char_length(t) < 3 OR char_length(t) > 120 THEN RAISE EXCEPTION 'The title must be 3 to 120 characters'; END IF;
  IF char_length(b) < 3 OR char_length(b) > 2000 THEN RAISE EXCEPTION 'The message must be 3 to 2000 characters'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(r) x WHERE x NOT IN ('all', 'admin', 'student', 'innovator', 'startup', 'investor', 'mentor')) THEN RAISE EXCEPTION 'Unknown role in the audience'; END IF;

  PERFORM pg_advisory_xact_lock(hashtext('contriver.broadcast:' || uid::text || _key::text));
  SELECT * INTO existing FROM public.broadcast_messages WHERE sender_id = uid AND idempotency_key = _key;
  IF existing.id IS NOT NULL THEN
    RETURN jsonb_build_object('id', existing.id, 'delivered', existing.delivered_count, 'status', existing.status, 'duplicate', true);
  END IF;

  INSERT INTO public.broadcast_messages (sender_id, title, body, target_roles, recipients_count, status, delivered_count, idempotency_key, completed_at)
  VALUES (uid, t, b, r, 0, 'sent', 0, _key, now()) RETURNING id INTO bid;

  INSERT INTO public.notifications (user_id, actor_id, type, title, message)
  SELECT p.id, uid, 'broadcast', t, b FROM public.profiles p
   WHERE NOT coalesce(p.is_banned, false)
     AND (cardinality(r) = 0 OR 'all' = ANY(r) OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role::text = ANY(r)));
  GET DIAGNOSTICS n = ROW_COUNT;

  UPDATE public.broadcast_messages SET recipients_count = n, delivered_count = n WHERE id = bid;
  PERFORM public.admin_i_log('broadcast.sent', 'broadcast', bid::text, NULL, NULL, NULL, jsonb_build_object('title', t, 'roles', r, 'delivered', n));
  RETURN jsonb_build_object('id', bid, 'delivered', n, 'status', 'sent', 'duplicate', false);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 14. Who may run what
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_set_user_role(uuid,text,text)', 'admin_remove_admin(uuid,text)', 'admin_get_platform_settings()', 'admin_update_platform_settings(jsonb,text,integer)',
    'admin_list_users(text,text,text,integer,integer)', 'admin_ban_user(uuid,boolean,text)', 'admin_list_reports(text,integer,integer)', 'admin_resolve_report(uuid,text,text)',
    'admin_set_startup_verified(uuid,boolean,text)', 'admin_set_startup_featured(uuid,boolean,text)', 'admin_set_job_active(uuid,boolean,text)', 'admin_delete_job(uuid,text)',
    'admin_set_talent_featured(uuid,boolean)', 'admin_delete_talent(uuid,text)', 'admin_set_content_published(text,uuid,boolean,text)', 'admin_delete_content(text,uuid,text)', 'admin_set_hackathon_verified(uuid,boolean,text)',
    'admin_activity_log(text,text,text,timestamptz,timestamptz,integer,integer)', 'admin_pending_counts()', 'admin_overview()', 'admin_analytics(date,date)', 'admin_success_funnel(date,date)',
    'admin_update_ai_settings(jsonb,jsonb,jsonb,text)', 'admin_ai_usage(integer)', 'admin_broadcast_audience(text[])', 'admin_send_broadcast(text,text,text[],uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);   -- each one checks for the admin role itself
  END LOOP;
END $$;
-- trigger functions are never called directly
REVOKE ALL ON FUNCTION public.audit_learning_moderation(), public.audit_mentor_application(), public.audit_mentor_review_visibility(), public.audit_report_decision(),
  public.enforce_registration_open(), public.enforce_mentor_applications_open(), public.admin_audit_immutable() FROM PUBLIC, anon, authenticated;

-- =====================================================================================================
-- ROLLBACK NOTES (nothing here is destructive; to undo by hand)
--   DROP TRIGGER trg_registration_gate ON auth.users;  DROP TRIGGER trg_mentor_applications_gate ON public.mentor_applications;
--   DROP TRIGGER trg_protect_admin_columns ON public.startups / hackathons / jobs;  DROP POLICY "Suspended or maintenance: no new content" ON <tables>;
--   GRANT INSERT, UPDATE, DELETE ON public.user_roles TO authenticated;  (NOT recommended: it re-opens the privilege hole)
--   The audit table and platform_settings can stay; they are harmless when unused.
-- =====================================================================================================
