-- =====================================================================================================
-- ADMIN IMPROVEMENTS: Ideas Hub switch, secure CSV export, admin privilege safeguards, audit tuning,
-- hackathon / talent lists with bulk actions, content moderation, email notification settings, backend maintenance mode.
-- =====================================================================================================
-- What this changes (found by reading the code and the earlier migrations):
--   * Maintenance mode was enforced by RESTRICTIVE insert policies on a few tables only. SECURITY DEFINER functions skip RLS and
--     the policies never covered learning content, workspaces, mentor booking or availability. A trigger (which every write passes,
--     whoever wrote it) now enforces one central rule: platform_assert_writable().
--   * CONTRIVER sent no email at all: the "Email notifications" switch was a flag nobody read. There is now an email queue (email_outbox),
--     one gate that every email passes (email_enqueue / email_category_allowed) and a dispatcher API for the email-dispatch edge function.
--   * Granting admin needed only a reason. It now also needs the target's id repeated (confirmation) and a recent sign-in (step-up).
--   * Ideas Hub generation could not be switched off: it is now an AI module, enforced in claim_idea_ai_call() and in the edge function.
--
-- Safe to run more than once. Nothing is dropped or deleted. Rollback notes are at the bottom.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 0. Notification type used for security notices
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE c record; def text; t text;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['admin_security'] LOOP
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
-- 1. Maintenance mode, enforced where data is written
-- ---------------------------------------------------------------------------------------------------
-- true when the caller is the operator (SQL editor / migrations): no signed-in user and no API role in the request
CREATE OR REPLACE FUNCTION public.platform_i_operator() RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE r text;
BEGIN
  IF auth.uid() IS NOT NULL THEN RETURN false; END IF;
  r := nullif(current_setting('request.jwt.claim.role', true), '');
  IF r IS NULL THEN
    BEGIN r := nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', ''); EXCEPTION WHEN OTHERS THEN r := NULL; END;
  END IF;
  RETURN r IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.platform_i_operator() FROM PUBLIC;

-- the one rule: while maintenance is on, only admins (and the operator) may write. Everybody else gets the same error.
CREATE OR REPLACE FUNCTION public.platform_assert_writable() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE msg text;
BEGIN
  IF NOT public.platform_flag('maintenance_mode') THEN RETURN; END IF;
  IF public.platform_i_operator() OR coalesce(public.has_role(auth.uid(), 'admin'), false) THEN RETURN; END IF;
  SELECT coalesce(maintenance_message, 'CONTRIVE8 is under maintenance. Please try again soon.') INTO msg FROM public.platform_settings LIMIT 1;
  -- one consistent refusal everywhere: the message is the admin's own text (what people read), the SQLSTATE MT001 and the hint say what it is (what code reads)
  RAISE EXCEPTION '%', msg USING ERRCODE = 'MT001', HINT = 'maintenance_mode', DETAIL = 'maintenance_mode';
END $$;
REVOKE ALL ON FUNCTION public.platform_assert_writable() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.platform_assert_writable() TO anon, authenticated, service_role;

-- Trigger. TG_ARGV[0]: insert (new rows only) | write (any change) | cols (new rows, or a change to the listed columns) | ignore (new rows, or a change to any column NOT listed)
CREATE OR REPLACE FUNCTION public.enforce_maintenance_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE mode text := coalesce(TG_ARGV[0], 'insert'); cols text[] := string_to_array(coalesce(TG_ARGV[1], ''), ','); c text; changed boolean := false;
BEGIN
  IF NOT public.platform_flag('maintenance_mode') THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;     -- the common case costs one cheap read
  IF TG_OP = 'UPDATE' AND mode IN ('cols', 'ignore') THEN
    IF mode = 'cols' THEN
      FOREACH c IN ARRAY cols LOOP
        IF to_jsonb(NEW) -> c IS DISTINCT FROM to_jsonb(OLD) -> c THEN changed := true; EXIT; END IF;
      END LOOP;
    ELSE
      changed := (to_jsonb(NEW) - cols) IS DISTINCT FROM (to_jsonb(OLD) - cols);
    END IF;
    IF NOT changed THEN RETURN NEW; END IF;                                  -- counters, timestamps and other bookkeeping keep working
  END IF;
  PERFORM public.platform_assert_writable();
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE ALL ON FUNCTION public.enforce_maintenance_write() FROM PUBLIC;

-- Which writes maintenance blocks (viewing, sign-in, password recovery, messages already blocked by the older policy, likes, progress and other
-- everyday reads/writes stay available):
--   creating posts, shorts, comments, ideas, stories; editing / publishing them; learning content and its questions; workspaces and their
--   members, invitations and tasks; mentor booking requests and sessions; mentor availability.
DO $$
DECLARE r record; ev text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('learning_content',        'cols',   'title,description,body,status,visibility,media_path,captions_path,thumbnail_path,external_url,data,type'),
      ('learning_questions',      'write',  ''),
      ('posts',                   'cols',   'caption,description,media_url,visibility,is_published'),
      ('shorts',                  'cols',   'title,description,video_url,visibility,is_published'),
      ('comments',                'cols',   'content'),
      ('ideas',                   'cols',   'title,description,problem_statement,solution,target_market,domain,is_published'),
      ('mentor_stories',          'cols',   'title,content,media_url,is_published'),
      ('idea_workspaces',         'ignore', 'updated_at,progress_percent,health_score,progress_breakdown,last_activity_at'),
      ('workspace_members',       'insert', ''),
      ('workspace_invitations',   'insert', ''),
      ('idea_tasks',              'insert', ''),
      ('idea_notes',              'insert', ''),
      ('idea_documents',          'insert', ''),
      ('mentor_requests',         'insert', ''),
      ('mentor_sessions',         'insert', ''),
      ('mentor_availability',     'write',  ''),
      ('mentor_availability_overrides', 'write', '')) AS v(t, mode, cols)
  LOOP
    IF to_regclass('public.' || r.t) IS NULL THEN CONTINUE; END IF;
    ev := CASE r.mode WHEN 'write' THEN 'INSERT OR UPDATE OR DELETE' WHEN 'insert' THEN 'INSERT' ELSE 'INSERT OR UPDATE' END;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_maintenance_gate ON public.%I', r.t);
    EXECUTE format('DROP TRIGGER IF EXISTS aa_maintenance_gate ON public.%I', r.t);   -- "aa_": BEFORE triggers fire in name order, so maintenance is answered before any other check
    EXECUTE format('CREATE TRIGGER aa_maintenance_gate BEFORE %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.enforce_maintenance_write(%L, %L)', ev, r.t, r.mode, r.cols);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 2. Platform settings: email categories (one row, admin only)
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS email_general_enabled  boolean NOT NULL DEFAULT true;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS email_mentor_enabled   boolean NOT NULL DEFAULT true;
ALTER TABLE public.platform_settings ADD COLUMN IF NOT EXISTS email_learning_enabled boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.admin_get_platform_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.platform_settings;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO s FROM public.platform_settings LIMIT 1;
  RETURN jsonb_build_object(
    'registration_enabled', s.registration_enabled, 'email_notifications_enabled', s.email_notifications_enabled,
    'email_general_enabled', s.email_general_enabled, 'email_mentor_enabled', s.email_mentor_enabled, 'email_learning_enabled', s.email_learning_enabled,
    'mentor_applications_enabled', s.mentor_applications_enabled, 'public_api_enabled', s.public_api_enabled,
    'maintenance_mode', s.maintenance_mode, 'maintenance_message', s.maintenance_message,
    'version', s.version, 'updated_at', s.updated_at,
    'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by));
END $$;

CREATE OR REPLACE FUNCTION public.admin_update_platform_settings(_changes jsonb, _reason text DEFAULT NULL, _expected_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, false); k text; s public.platform_settings; old jsonb; v jsonb;
  bool_keys text[] := ARRAY['registration_enabled', 'email_notifications_enabled', 'email_general_enabled', 'email_mentor_enabled', 'email_learning_enabled',
                            'mentor_applications_enabled', 'public_api_enabled', 'maintenance_mode'];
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
    email_general_enabled = coalesce((_changes ->> 'email_general_enabled')::boolean, email_general_enabled),
    email_mentor_enabled = coalesce((_changes ->> 'email_mentor_enabled')::boolean, email_mentor_enabled),
    email_learning_enabled = coalesce((_changes ->> 'email_learning_enabled')::boolean, email_learning_enabled),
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

-- what the signed-out app shell may know (adds nothing secret)
CREATE OR REPLACE FUNCTION public.platform_flag(_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE _key
      WHEN 'registration_enabled' THEN registration_enabled
      WHEN 'email_notifications_enabled' THEN email_notifications_enabled
      WHEN 'email_general_enabled' THEN email_general_enabled
      WHEN 'email_mentor_enabled' THEN email_mentor_enabled
      WHEN 'email_learning_enabled' THEN email_learning_enabled
      WHEN 'mentor_applications_enabled' THEN mentor_applications_enabled
      WHEN 'public_api_enabled' THEN public_api_enabled
      WHEN 'maintenance_mode' THEN maintenance_mode END
    FROM public.platform_settings LIMIT 1),
    _key <> 'maintenance_mode')      -- if the row is somehow missing: everything on, maintenance off
$$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Email: a queue, one gate, a dispatcher API
-- ---------------------------------------------------------------------------------------------------
-- Which emails each switch controls:
--   email_notifications_enabled  master switch for everything below except security
--   email_general_enabled        admin announcements and notices (notification types admin_notice, broadcast)
--   email_mentor_enabled         mentor booking, session and application updates (also needs the person's own "mentor updates" preference)
--   email_learning_enabled       learning moderation notices to mentors (changes requested, hidden, rejected, restored) and "changes done" to admins
--   security (always on)         admin-privilege changes. Not controlled by any switch above.
-- Account emails (confirm address, reset password, magic link) are sent by Supabase Auth and are not part of this queue.
-- In-app notifications are a separate system: switching email off never removes an in-app notification.
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,                          -- the address is read from auth.users at send time, never copied here
  category text NOT NULL CHECK (category IN ('general', 'mentor', 'learning', 'security')),
  subject text NOT NULL CHECK (char_length(subject) <= 200),
  body text NOT NULL CHECK (char_length(body) <= 2000),
  path text CHECK (path IS NULL OR (char_length(path) <= 300 AND path LIKE '/%')),
  dedupe_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'suppressed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_dedupe_idx ON public.email_outbox (dedupe_key);
CREATE INDEX IF NOT EXISTS email_outbox_due_idx ON public.email_outbox (next_attempt_at) WHERE status IN ('pending', 'sending');
CREATE INDEX IF NOT EXISTS email_outbox_status_idx ON public.email_outbox (status, created_at DESC);
ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_outbox FROM anon, authenticated;
GRANT ALL ON public.email_outbox TO service_role;

CREATE TABLE IF NOT EXISTS public.email_dispatch_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_claim_at timestamptz, last_sent_at timestamptz, last_failure_at timestamptz, last_error text
);
INSERT INTO public.email_dispatch_state (singleton) VALUES (true) ON CONFLICT DO NOTHING;
ALTER TABLE public.email_dispatch_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_dispatch_state FROM anon, authenticated;
GRANT ALL ON public.email_dispatch_state TO service_role;

CREATE OR REPLACE FUNCTION public.email_category_allowed(_category text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE _category
    WHEN 'security' THEN true                                    -- governed by its own policy: no general switch turns security mail off
    WHEN 'general'  THEN public.platform_flag('email_notifications_enabled') AND public.platform_flag('email_general_enabled')
    WHEN 'mentor'   THEN public.platform_flag('email_notifications_enabled') AND public.platform_flag('email_mentor_enabled')
    WHEN 'learning' THEN public.platform_flag('email_notifications_enabled') AND public.platform_flag('email_learning_enabled')
    ELSE false END
$$;
REVOKE ALL ON FUNCTION public.email_category_allowed(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.email_category_allowed(text) TO authenticated, service_role;

-- The only way an email enters the queue. Returns what happened; nothing is stored unless it is allowed.
CREATE OR REPLACE FUNCTION public.email_enqueue(_user uuid, _category text, _subject text, _body text, _path text, _dedupe text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  IF _category IS NULL OR _category NOT IN ('general', 'mentor', 'learning', 'security') THEN RETURN 'unknown_category'; END IF;
  IF NOT public.email_category_allowed(_category) THEN RETURN 'suppressed_setting'; END IF;
  IF _category = 'mentor' AND to_regprocedure('public.notification_enabled(uuid,text)') IS NOT NULL AND NOT public.notification_enabled(_user, 'mentor_updates') THEN RETURN 'suppressed_preference'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = _user AND nullif(u.email, '') IS NOT NULL) THEN RETURN 'no_address'; END IF;
  IF _category <> 'security' AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _user AND coalesce(p.is_banned, false)) THEN RETURN 'suppressed_account'; END IF;
  INSERT INTO public.email_outbox (user_id, category, subject, body, path, dedupe_key)
  VALUES (_user, _category, left(coalesce(_subject, ''), 200), left(coalesce(_body, ''), 2000), CASE WHEN _path LIKE '/%' THEN left(_path, 300) END, _dedupe)
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN CASE WHEN n = 1 THEN 'queued' ELSE 'duplicate' END;
END $$;
REVOKE ALL ON FUNCTION public.email_enqueue(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;

-- Every in-app notification of an emailed kind also asks for an email. Likes, comments, follows and the like stay in-app only.
-- A failure here never stops the in-app notification.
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
    ELSE NULL END;
  IF cat IS NULL THEN RETURN NEW; END IF;
  p := CASE NEW.target_type
    WHEN 'learning_studio' THEN '/dashboard/learning/studio/' || NEW.target_id::text || '?step=6'
    WHEN 'learning_review' THEN '/admin/learning/review/' || NEW.target_id::text
    WHEN 'mentor_session' THEN '/dashboard/session/' || NEW.target_id::text
    WHEN 'mentor_request_in' THEN '/dashboard/mentor/requests'
    WHEN 'mentor_request_out' THEN '/dashboard/mentors/sessions'
    ELSE NULL END;
  BEGIN
    PERFORM public.email_enqueue(NEW.user_id, cat, NEW.title, trim(both E'\n ' FROM coalesce(NEW.message, '') || coalesce(E'\n\n' || NEW.snippet, '')), p, 'notification:' || NEW.id::text);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'email queue: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_email_from_notification ON public.notifications;
CREATE TRIGGER trg_email_from_notification AFTER INSERT ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.email_from_notification();

-- Dispatcher API (service role only). Settings are checked AGAIN at send time, so a switch turned off after queueing still stops the email.
CREATE OR REPLACE FUNCTION public.email_claim_batch(_limit integer DEFAULT 20)
RETURNS TABLE (id uuid, to_email text, category text, subject text, body text, path text, attempts integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.email_outbox o SET status = 'suppressed', last_error = 'category switched off before sending'
   WHERE o.status IN ('pending', 'sending') AND NOT public.email_category_allowed(o.category);
  UPDATE public.email_outbox o SET status = 'pending' WHERE o.status = 'sending' AND o.next_attempt_at < now() - interval '10 minutes';   -- a crashed sender
  UPDATE public.email_dispatch_state SET last_claim_at = now();
  RETURN QUERY
    WITH due AS (
      SELECT o.id FROM public.email_outbox o WHERE o.status = 'pending' AND o.next_attempt_at <= now()
       ORDER BY o.next_attempt_at, o.created_at LIMIT least(greatest(coalesce(_limit, 20), 1), 100) FOR UPDATE SKIP LOCKED),
    taken AS (
      UPDATE public.email_outbox o SET status = 'sending', attempts = o.attempts + 1, next_attempt_at = now()
        FROM due WHERE o.id = due.id RETURNING o.id, o.user_id, o.category, o.subject, o.body, o.path, o.attempts)
    SELECT t.id, u.email::text, t.category, t.subject, t.body, t.path, t.attempts FROM taken t JOIN auth.users u ON u.id = t.user_id;
END $$;
REVOKE ALL ON FUNCTION public.email_claim_batch(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_claim_batch(integer) TO service_role;

-- success, or failure with a retry schedule (1 min, 5 min, 30 min, 2 h) and a final 'failed' after 5 tries. Errors are scrubbed of anything token-like.
CREATE OR REPLACE FUNCTION public.email_mark_result(_id uuid, _ok boolean, _error text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.email_outbox; err text := left(regexp_replace(coalesce(_error, ''), '[A-Za-z0-9_\-\.=+/]{24,}', '[removed]', 'g'), 200);
BEGIN
  SELECT * INTO o FROM public.email_outbox WHERE email_outbox.id = _id FOR UPDATE;
  IF o.id IS NULL OR o.status <> 'sending' THEN RETURN; END IF;
  IF _ok THEN
    UPDATE public.email_outbox SET status = 'sent', sent_at = now(), last_error = NULL WHERE email_outbox.id = _id;
    UPDATE public.email_dispatch_state SET last_sent_at = now();
  ELSE
    UPDATE public.email_outbox SET last_error = err,
      status = CASE WHEN o.attempts >= 5 THEN 'failed' ELSE 'pending' END,
      next_attempt_at = now() + CASE o.attempts WHEN 1 THEN interval '1 minute' WHEN 2 THEN interval '5 minutes' WHEN 3 THEN interval '30 minutes' ELSE interval '2 hours' END
     WHERE email_outbox.id = _id;
    UPDATE public.email_dispatch_state SET last_failure_at = now(), last_error = err;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.email_mark_result(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_mark_result(uuid, boolean, text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_email_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d public.email_dispatch_state;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO d FROM public.email_dispatch_state LIMIT 1;
  RETURN jsonb_build_object(
    'last_7_days', coalesce((SELECT jsonb_object_agg(status, n) FROM (SELECT status, count(*) n FROM public.email_outbox WHERE created_at > now() - interval '7 days' GROUP BY status) s), '{}'::jsonb),
    'by_category', coalesce((SELECT jsonb_object_agg(category, n) FROM (SELECT category, count(*) n FROM public.email_outbox WHERE created_at > now() - interval '7 days' GROUP BY category) s), '{}'::jsonb),
    'waiting', (SELECT count(*) FROM public.email_outbox WHERE status IN ('pending', 'sending')),
    'last_claim_at', d.last_claim_at, 'last_sent_at', d.last_sent_at, 'last_failure_at', d.last_failure_at, 'last_error', d.last_error);
END $$;
REVOKE ALL ON FUNCTION public.admin_email_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_email_overview() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. AI Control Panel: the Ideas Hub generator is an AI module with its own switch
-- ---------------------------------------------------------------------------------------------------
-- A missing key means "on" (as for the other modules); only an admin saving exactly false switches it off.
CREATE OR REPLACE FUNCTION public.ai_module_enabled(_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (modules_enabled ->> _module) IS DISTINCT FROM 'false' FROM public.ai_settings LIMIT 1), true)
$$;
REVOKE ALL ON FUNCTION public.ai_module_enabled(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ai_module_enabled(text) TO anon, authenticated, service_role;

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
    IF jsonb_typeof(_modules) <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_modules - 'ideas_hub') key) IS DISTINCT FROM ARRAY['chat', 'match', 'strategy', 'validation'] THEN
      RAISE EXCEPTION 'Modules need: validation, strategy, chat, match (and optionally ideas_hub)';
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

  UPDATE public.ai_settings SET validation_weights = coalesce(_validation_weights, validation_weights), modules_enabled = CASE WHEN _modules IS NULL THEN modules_enabled ELSE _modules || CASE WHEN _modules ? 'ideas_hub' THEN '{}'::jsonb ELSE jsonb_build_object('ideas_hub', coalesce(modules_enabled -> 'ideas_hub', 'true'::jsonb)) END END,
         match_weights = coalesce(_match_weights, match_weights), updated_at = now(), updated_by = uid WHERE id = s.id RETURNING * INTO s;
  IF _modules IS NOT NULL AND coalesce(o.modules_enabled ->> 'ideas_hub', 'true') IS DISTINCT FROM coalesce(_modules ->> 'ideas_hub', coalesce(o.modules_enabled ->> 'ideas_hub', 'true')) THEN
    PERFORM public.admin_i_log(CASE WHEN (_modules ->> 'ideas_hub')::boolean THEN 'ai.ideas_hub_enabled' ELSE 'ai.ideas_hub_disabled' END, 'ai_settings', s.id::text, NULL, why,
      jsonb_build_object('ideas_hub', coalesce((o.modules_enabled ->> 'ideas_hub')::boolean, true)), jsonb_build_object('ideas_hub', (_modules ->> 'ideas_hub')::boolean));
  END IF;
  IF _validation_weights IS NOT NULL OR _match_weights IS NOT NULL
     OR (_modules IS NOT NULL AND (_modules - 'ideas_hub') IS DISTINCT FROM (o.modules_enabled - 'ideas_hub')) THEN
  PERFORM public.admin_i_log('ai.settings_changed', 'ai_settings', s.id::text, NULL, why,
      jsonb_strip_nulls(jsonb_build_object('validation_weights', CASE WHEN _validation_weights IS NOT NULL THEN o.validation_weights END, 'modules', CASE WHEN _modules IS NOT NULL THEN o.modules_enabled - 'ideas_hub' END, 'match_weights', CASE WHEN _match_weights IS NOT NULL THEN o.match_weights END)),
      jsonb_strip_nulls(jsonb_build_object('validation_weights', _validation_weights, 'modules', _modules - 'ideas_hub', 'match_weights', _match_weights)));
  END IF;
  RETURN jsonb_build_object('id', s.id, 'validation_weights', s.validation_weights, 'modules_enabled', s.modules_enabled, 'match_weights', s.match_weights, 'updated_at', s.updated_at,
                            'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by));
END $$;

-- Every generation request first claims an allowance. The claim now also refuses when the generator is off, so the switch holds for any caller
-- of the database, not just the edge function. A request that already passed the claim finishes normally (nothing is cancelled half way).
CREATE OR REPLACE FUNCTION public.claim_idea_ai_call(_kind text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); cap int; used int;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in to use AI ideas' USING ERRCODE = '28000'; END IF;
  IF _kind NOT IN ('generate', 'estimate') THEN RAISE EXCEPTION 'Unknown AI request' USING ERRCODE = '22023'; END IF;
  IF NOT public.ai_module_enabled('ideas_hub') THEN
    RAISE EXCEPTION 'ideas_hub_disabled: The AI ideas generator is temporarily unavailable. Please try again later.' USING ERRCODE = '55000';
  END IF;
  cap := CASE _kind WHEN 'generate' THEN 12 ELSE 30 END;
  PERFORM pg_advisory_xact_lock(hashtextextended('idea_ai:' || uid::text, 0));
  DELETE FROM public.idea_ai_usage WHERE user_id = uid AND created_at < now() - interval '2 days';
  SELECT count(*)::int INTO used FROM public.idea_ai_usage WHERE user_id = uid AND kind = _kind AND created_at > now() - interval '1 hour';
  IF used >= cap THEN RAISE EXCEPTION 'You have used your AI idea requests for this hour. Please try again later.' USING ERRCODE = '54000'; END IF;
  INSERT INTO public.idea_ai_usage (user_id, kind) VALUES (uid, _kind);
  RETURN jsonb_build_object('used', used + 1, 'cap', cap);
END $$;
REVOKE ALL ON FUNCTION public.claim_idea_ai_call(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_idea_ai_call(text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 5. Audit log: severity, once-only entries, retention. Nothing is rewritten; history stays append-only.
-- ---------------------------------------------------------------------------------------------------
-- critical = security and configuration; notice = decisions about people and content; info = everything else
CREATE OR REPLACE FUNCTION public.admin_audit_severity(_action text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _action ~ '^(role\.|security\.|settings\.|ai\.|export\.|admin\.)' THEN 'critical'
    WHEN _action ~ '^(user\.|content\.|learning\.|moderation\.|mentor\.|hackathon\.|talent\.|report\.|broadcast)' THEN 'notice'
    ELSE 'info' END
$$;

-- log an event unless the same actor already logged the same action on the same target inside the window
-- (keeps repeated failed attempts or repeated exports from filling the table). Never use it for a decision that must be recorded each time.
CREATE OR REPLACE FUNCTION public.admin_i_log_once(_action text, _target_type text, _target_id text, _target_user uuid, _reason text, _before jsonb, _after jsonb,
                                                    _outcome text DEFAULT 'success', _window interval DEFAULT interval '10 minutes') RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.admin_audit_log l WHERE l.actor_id IS NOT DISTINCT FROM auth.uid() AND l.action = _action AND l.target_id IS NOT DISTINCT FROM _target_id
                AND l.outcome = _outcome AND l.created_at > now() - _window AND coalesce(l.after, 'null'::jsonb) = coalesce(_after, 'null'::jsonb)) THEN
    RETURN false;
  END IF;
  INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, target_user, reason, before, after, outcome)
  VALUES (auth.uid(), _action, _target_type, _target_id, _target_user, left(_reason, 1000), _before, _after, _outcome);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_log_once(text, text, text, uuid, text, jsonb, jsonb, text, interval) FROM PUBLIC, anon, authenticated;

-- one audit row per learning decision (learning_moderate writes the moderation log, which writes the audit row). The older report trigger
-- would add a second row for every report that decision closes, so learning reports are skipped there.
CREATE OR REPLACE FUNCTION public.audit_report_decision() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.content_type = 'learning' AND current_setting('contriver.learning_moderation', true) = '1' THEN RETURN NEW; END IF;
  IF NEW.status IN ('resolved', 'dismissed') AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, reason, before, after)
    VALUES (coalesce(NEW.reviewed_by, auth.uid()), 'report.' || NEW.status, 'report', NEW.id::text, left(NEW.resolution, 1000),
            jsonb_build_object('status', OLD.status, 'content_type', NEW.content_type, 'content_id', NEW.content_id), jsonb_build_object('status', NEW.status));
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.learning_moderate(uuid,text,text,uuid)') IS NULL THEN RETURN; END IF;
  SELECT pg_get_functiondef('public.learning_moderate(uuid,text,text,uuid)'::regprocedure) INTO def;
  IF position('contriver.learning_moderation' IN def) = 0 THEN
    def := replace(def, E'BEGIN\n  IF NOT public.learning_is_admin(uid)', E'BEGIN\n  PERFORM set_config(''contriver.learning_moderation'', ''1'', true);\n  IF NOT public.learning_is_admin(uid)');
    IF position('contriver.learning_moderation' IN def) > 0 THEN EXECUTE def; END IF;
  END IF;
END $$;

-- retention: only routine ("info") entries older than a year can ever be removed, and only by this function (service role). Security,
-- configuration and moderation decisions are kept for good.
CREATE OR REPLACE FUNCTION public.admin_audit_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('contriver.audit_prune', true) = '1'
     AND public.admin_audit_severity(OLD.action) = 'info' AND OLD.created_at < now() - interval '365 days' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'The audit log is append-only' USING ERRCODE = '42501';
END $$;
CREATE OR REPLACE FUNCTION public.admin_audit_prune() RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('contriver.audit_prune', '1', true);
  DELETE FROM public.admin_audit_log WHERE created_at < now() - interval '365 days' AND public.admin_audit_severity(action) = 'info';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('contriver.audit_prune', '0', true);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.admin_audit_prune() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_audit_prune() TO service_role;

-- searchable by severity too (the old 7-argument version is replaced)
DROP FUNCTION IF EXISTS public.admin_activity_log(text, text, text, timestamptz, timestamptz, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_activity_log(_search text DEFAULT NULL, _action text DEFAULT NULL, _target text DEFAULT NULL,
                                                     _from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0,
                                                     _severity text DEFAULT NULL, _outcome text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); q text := nullif(btrim(coalesce(_search, '')), ''); pat text; total bigint; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF q IS NOT NULL THEN pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;
  IF _severity IS NOT NULL AND _severity NOT IN ('all', 'critical', 'notice', 'info') THEN RAISE EXCEPTION 'Unknown severity'; END IF;
  IF _outcome IS NOT NULL AND _outcome NOT IN ('all', 'success', 'failure') THEN RAISE EXCEPTION 'Unknown outcome'; END IF;
  SELECT count(*) INTO total FROM public.admin_audit_log l
   WHERE (_action IS NULL OR _action = 'all' OR l.action = _action OR l.action LIKE _action || '.%')
     AND (_severity IS NULL OR _severity = 'all' OR public.admin_audit_severity(l.action) = _severity)
     AND (_outcome IS NULL OR _outcome = 'all' OR l.outcome = _outcome)
     AND (_from IS NULL OR l.created_at >= _from) AND (_to IS NULL OR l.created_at < _to)
     AND (_target IS NULL OR l.target_id = _target OR l.target_user::text = _target)
     AND (pat IS NULL OR l.action ILIKE pat ESCAPE '\' OR l.reason ILIKE pat ESCAPE '\' OR l.target_id ILIKE pat ESCAPE '\'
          OR EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = l.actor_id AND a.full_name ILIKE pat ESCAPE '\'));
  SELECT coalesce(jsonb_agg(x ORDER BY (x ->> 'created_at') DESC, (x ->> 'id') DESC), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object('id', l.id, 'created_at', l.created_at, 'action', l.action, 'severity', public.admin_audit_severity(l.action), 'target_type', l.target_type, 'target_id', l.target_id,
             'reason', l.reason, 'before', l.before, 'after', l.after, 'outcome', l.outcome,
             'actor', (SELECT jsonb_build_object('id', a.id, 'name', a.full_name) FROM public.profiles a WHERE a.id = l.actor_id),
             'target_user', (SELECT jsonb_build_object('id', a.id, 'name', a.full_name) FROM public.profiles a WHERE a.id = l.target_user)) AS x
      FROM public.admin_audit_log l
     WHERE (_action IS NULL OR _action = 'all' OR l.action = _action OR l.action LIKE _action || '.%')
       AND (_severity IS NULL OR _severity = 'all' OR public.admin_audit_severity(l.action) = _severity)
       AND (_outcome IS NULL OR _outcome = 'all' OR l.outcome = _outcome)
       AND (_from IS NULL OR l.created_at >= _from) AND (_to IS NULL OR l.created_at < _to)
       AND (_target IS NULL OR l.target_id = _target OR l.target_user::text = _target)
       AND (pat IS NULL OR l.action ILIKE pat ESCAPE '\' OR l.reason ILIKE pat ESCAPE '\' OR l.target_id ILIKE pat ESCAPE '\'
            OR EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = l.actor_id AND a.full_name ILIKE pat ESCAPE '\'))
     ORDER BY l.created_at DESC, l.id DESC LIMIT lim OFFSET off) s;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;
REVOKE ALL ON FUNCTION public.admin_activity_log(text, text, text, timestamptz, timestamptz, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activity_log(text, text, text, timestamptz, timestamptz, integer, integer, text, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 6. Administrator privileges: confirmation + recent sign-in + protected operations
-- ---------------------------------------------------------------------------------------------------
-- Granting, suspending, reinstating and revoking admin access now go through four functions that ALL require:
--   1. a signed-in, non-suspended admin           (otherwise ok:false, error not_authorized)
--   2. the target's id repeated as a confirmation  (otherwise ok:false, error confirmation_mismatch)
--   3. a recent sign-in: the session's authentication method (password, magic link, OAuth or MFA) must be less than 5 minutes old
--      (otherwise ok:false, error step_up_required). The app asks for the password again and signs in, which creates exactly that.
-- Refusals at these three steps are written to the activity log as failures (once per 10 minutes per case). The old entry points
-- (admin_set_user_role to 'admin', admin_remove_admin) now refuse, so nothing bypasses the new flow. Other roles are changed as before.
-- A suspended admin is moved out of user_roles into admin_suspensions, so has_role() stops being true at once for every request.
-- Recovery if every admin is locked out: admin_bootstrap_first_admin(email) from the SQL editor (also lifts a suspension).
CREATE TABLE IF NOT EXISTS public.admin_suspensions (
  user_id uuid PRIMARY KEY,
  suspended_at timestamptz NOT NULL DEFAULT now(),
  suspended_by uuid,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 1000)
);
ALTER TABLE public.admin_suspensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_suspensions FROM anon, authenticated;
GRANT ALL ON public.admin_suspensions TO service_role;

CREATE OR REPLACE FUNCTION public.admin_i_recent_auth(_max_age integer DEFAULT 300) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE claims jsonb; ts bigint; nowts bigint := extract(epoch FROM now())::bigint;
BEGIN
  BEGIN claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb; EXCEPTION WHEN OTHERS THEN claims := NULL; END;
  IF claims IS NULL OR jsonb_typeof(claims -> 'amr') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  SELECT max((e ->> 'timestamp')::bigint) INTO ts FROM jsonb_array_elements(claims -> 'amr') e WHERE (e ->> 'timestamp') ~ '^[0-9]{1,12}$';
  RETURN ts IS NOT NULL AND ts >= nowts - least(greatest(coalesce(_max_age, 300), 30), 900) AND ts <= nowts + 120;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_recent_auth(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_i_recent_auth(integer) TO authenticated, service_role;
-- the app asks this before showing the confirmation dialog, so it can ask for the password first
CREATE OR REPLACE FUNCTION public.admin_has_recent_auth() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.admin_i_recent_auth(300) $$;
REVOKE ALL ON FUNCTION public.admin_has_recent_auth() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_has_recent_auth() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_i_notify_security(_user uuid, _title text, _message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _user IS NULL THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message) VALUES (_user, NULL, 'admin_security', left(_title, 120), left(_message, 400));
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'security notification: %', SQLERRM;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_notify_security(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_i_priv_gate(_action text, _target uuid, _confirm uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); err text;
BEGIN
  IF uid IS NULL OR NOT coalesce(public.has_role(uid, 'admin'), false) OR coalesce((SELECT is_banned FROM public.profiles WHERE id = uid), false) THEN err := 'not_authorized';
  ELSIF _target IS NULL OR _confirm IS DISTINCT FROM _target THEN err := 'confirmation_mismatch';
  ELSIF NOT public.admin_i_recent_auth(300) THEN err := 'step_up_required';
  END IF;
  IF err IS NULL THEN RETURN NULL; END IF;
  PERFORM public.admin_i_log_once('security.' || _action || '_denied', 'user', _target::text, _target, err, NULL, jsonb_build_object('error', err), 'failure', interval '10 minutes');
  RETURN jsonb_build_object('ok', false, 'error', err);
END $$;
REVOKE ALL ON FUNCTION public.admin_i_priv_gate(text, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- people to tell besides the target and the actor: the other active admins (there is no separate "security contact" in the data)
CREATE OR REPLACE FUNCTION public.admin_i_tell_admins(_except1 uuid, _except2 uuid, _title text, _message text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record;
BEGIN
  FOR a IN SELECT DISTINCT user_id FROM public.user_roles WHERE role::text = 'admin' AND user_id IS DISTINCT FROM _except1 AND user_id IS DISTINCT FROM _except2 LOOP
    PERFORM public.admin_i_notify_security(a.user_id, _title, _message);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_tell_admins(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_i_active_admins() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(DISTINCT r.user_id)::integer FROM public.user_roles r WHERE r.role::text = 'admin' AND NOT coalesce((SELECT is_banned FROM public.profiles p WHERE p.id = r.user_id), false)
$$;
REVOKE ALL ON FUNCTION public.admin_i_active_admins() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_i_name(_u uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(nullif(full_name, ''), nullif(username, ''), 'A member') FROM public.profiles WHERE id = _u
$$;
REVOKE ALL ON FUNCTION public.admin_i_name(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_i_roles(_u uuid) RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(role::text ORDER BY role::text), '{}') FROM public.user_roles WHERE user_id = _u
$$;
REVOKE ALL ON FUNCTION public.admin_i_roles(uuid) FROM PUBLIC, anon, authenticated;

-- a reason of at least 5 characters for privilege changes
CREATE OR REPLACE FUNCTION public.admin_i_priv_reason(_reason text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE r text := nullif(btrim(coalesce(_reason, '')), '');
BEGIN
  IF r IS NULL OR char_length(r) < 5 THEN RAISE EXCEPTION 'Please give a reason (at least 5 characters)'; END IF;
  IF char_length(r) > 1000 THEN RAISE EXCEPTION 'The reason is too long (1000 characters at most)'; END IF;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.admin_i_priv_reason(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_grant_admin(_user_id uuid, _confirm_user uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE gate jsonb := public.admin_i_priv_gate('admin_grant', _user_id, _confirm_user); uid uuid := auth.uid(); why text; before_roles text[];
BEGIN
  IF gate IS NOT NULL THEN RETURN gate; END IF;
  why := public.admin_i_priv_reason(_reason);
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id) THEN RAISE EXCEPTION 'Account not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin') THEN RAISE EXCEPTION 'This account is already an admin'; END IF;
  IF EXISTS (SELECT 1 FROM public.admin_suspensions WHERE user_id = _user_id) THEN RAISE EXCEPTION 'This administrator is suspended. Reinstate them instead'; END IF;
  IF coalesce((SELECT is_banned FROM public.profiles WHERE id = _user_id), false) THEN RAISE EXCEPTION 'A suspended account cannot be made an admin'; END IF;
  before_roles := public.admin_i_roles(_user_id);
  EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, 'admin');
  PERFORM public.admin_i_log('role.admin_granted', 'user', _user_id::text, _user_id, why, jsonb_build_object('roles', before_roles), jsonb_build_object('roles', public.admin_i_roles(_user_id)));
  PERFORM public.admin_i_notify_security(_user_id, 'Administrator access granted', 'You were given administrator access on CONTRIVE8. If you did not expect this, contact another administrator.');
  PERFORM public.admin_i_tell_admins(uid, _user_id, 'Administrator access granted', public.admin_i_name(_user_id) || ' was given administrator access by ' || public.admin_i_name(uid) || '.');
  RETURN jsonb_build_object('ok', true, 'user_id', _user_id, 'roles', public.admin_i_roles(_user_id));
END $$;

CREATE OR REPLACE FUNCTION public.admin_suspend_admin(_user_id uuid, _confirm_user uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE gate jsonb := public.admin_i_priv_gate('admin_suspend', _user_id, _confirm_user); uid uuid := auth.uid(); why text;
BEGIN
  IF gate IS NOT NULL THEN RETURN gate; END IF;
  why := public.admin_i_priv_reason(_reason);
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin') THEN RAISE EXCEPTION 'This account is not an active admin'; END IF;
  IF public.admin_i_active_admins() <= 1 THEN RAISE EXCEPTION 'This is the last active admin. Make someone else an admin first, so the platform is never left without one'; END IF;
  DELETE FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin';
  INSERT INTO public.admin_suspensions (user_id, suspended_by, reason) VALUES (_user_id, uid, why) ON CONFLICT (user_id) DO UPDATE SET suspended_at = now(), suspended_by = uid, reason = why;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id) THEN EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, 'student'); END IF;
  PERFORM public.admin_i_log('role.admin_suspended', 'user', _user_id::text, _user_id, why, jsonb_build_object('admin', true), jsonb_build_object('admin', false, 'status', 'suspended'));
  PERFORM public.admin_i_notify_security(_user_id, 'Administrator access suspended', 'Your administrator access on CONTRIVE8 was suspended. Contact another administrator if you have questions.');
  PERFORM public.admin_i_tell_admins(uid, _user_id, 'Administrator access suspended', public.admin_i_name(_user_id) || '''s administrator access was suspended by ' || public.admin_i_name(uid) || '.');
  RETURN jsonb_build_object('ok', true, 'user_id', _user_id, 'roles', public.admin_i_roles(_user_id));
END $$;

CREATE OR REPLACE FUNCTION public.admin_reinstate_admin(_user_id uuid, _confirm_user uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE gate jsonb := public.admin_i_priv_gate('admin_reinstate', _user_id, _confirm_user); uid uuid := auth.uid(); why text;
BEGIN
  IF gate IS NOT NULL THEN RETURN gate; END IF;
  why := public.admin_i_priv_reason(_reason);
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  IF NOT EXISTS (SELECT 1 FROM public.admin_suspensions WHERE user_id = _user_id) THEN RAISE EXCEPTION 'This administrator is not suspended'; END IF;
  IF coalesce((SELECT is_banned FROM public.profiles WHERE id = _user_id), false) THEN RAISE EXCEPTION 'This account is suspended; lift that first'; END IF;
  DELETE FROM public.admin_suspensions WHERE user_id = _user_id;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin') THEN EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, 'admin'); END IF;
  PERFORM public.admin_i_log('role.admin_reinstated', 'user', _user_id::text, _user_id, why, jsonb_build_object('admin', false, 'status', 'suspended'), jsonb_build_object('admin', true));
  PERFORM public.admin_i_notify_security(_user_id, 'Administrator access restored', 'Your administrator access on CONTRIVE8 was restored.');
  PERFORM public.admin_i_tell_admins(uid, _user_id, 'Administrator access restored', public.admin_i_name(_user_id) || '''s administrator access was restored by ' || public.admin_i_name(uid) || '.');
  RETURN jsonb_build_object('ok', true, 'user_id', _user_id, 'roles', public.admin_i_roles(_user_id));
END $$;

CREATE OR REPLACE FUNCTION public.admin_revoke_admin(_user_id uuid, _confirm_user uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE gate jsonb := public.admin_i_priv_gate('admin_revoke', _user_id, _confirm_user); uid uuid := auth.uid(); why text; was_active boolean; was_suspended boolean;
BEGIN
  IF gate IS NOT NULL THEN RETURN gate; END IF;
  why := public.admin_i_priv_reason(_reason);
  PERFORM pg_advisory_xact_lock(hashtext('contriver.admin_roles'));
  was_active := EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin');
  was_suspended := EXISTS (SELECT 1 FROM public.admin_suspensions WHERE user_id = _user_id);
  IF NOT was_active AND NOT was_suspended THEN RAISE EXCEPTION 'This account is not an admin'; END IF;
  IF was_active AND public.admin_i_active_admins() <= 1 THEN RAISE EXCEPTION 'This is the last active admin. Make someone else an admin first, so the platform is never left without one'; END IF;
  DELETE FROM public.user_roles WHERE user_id = _user_id AND role::text = 'admin';
  DELETE FROM public.admin_suspensions WHERE user_id = _user_id;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id) THEN EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', _user_id, 'student'); END IF;
  PERFORM public.admin_i_log('role.admin_revoked', 'user', _user_id::text, _user_id, why, jsonb_build_object('admin', true, 'was_suspended', was_suspended), jsonb_build_object('admin', false));
  PERFORM public.admin_i_notify_security(_user_id, 'Administrator access removed', 'Your administrator access on CONTRIVE8 was removed.');
  PERFORM public.admin_i_tell_admins(uid, _user_id, 'Administrator access removed', public.admin_i_name(_user_id) || '''s administrator access was removed by ' || public.admin_i_name(uid) || '.');
  RETURN jsonb_build_object('ok', true, 'user_id', _user_id, 'roles', public.admin_i_roles(_user_id), 'was_self', _user_id = uid);
END $$;

REVOKE ALL ON FUNCTION public.admin_grant_admin(uuid, uuid, text), public.admin_suspend_admin(uuid, uuid, text), public.admin_reinstate_admin(uuid, uuid, text), public.admin_revoke_admin(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_grant_admin(uuid, uuid, text), public.admin_suspend_admin(uuid, uuid, text), public.admin_reinstate_admin(uuid, uuid, text), public.admin_revoke_admin(uuid, uuid, text) TO authenticated;

-- the old doors now refuse (they only asked for a reason)
DO $$
DECLARE def text;
BEGIN
  SELECT pg_get_functiondef('public.admin_set_user_role(uuid,text,text)'::regprocedure) INTO def;
  IF position('admin_grant_admin' IN def) = 0 THEN
    def := replace(def, E'BEGIN\n  PERFORM pg_advisory_xact_lock(hashtext(''contriver.admin_roles''));', E'BEGIN\n  IF _role = ''admin'' THEN RAISE EXCEPTION ''Granting admin needs a confirmation and a recent sign-in (admin_grant_admin)'' USING ERRCODE = ''42501''; END IF;\n  PERFORM pg_advisory_xact_lock(hashtext(''contriver.admin_roles''));');
    IF position('admin_grant_admin' IN def) > 0 THEN EXECUTE def; END IF;
  END IF;
  SELECT pg_get_functiondef('public.admin_remove_admin(uuid,text)'::regprocedure) INTO def;
  IF position('admin_revoke_admin' IN def) = 0 THEN
    def := replace(def, E'BEGIN\n  PERFORM pg_advisory_xact_lock(hashtext(''contriver.admin_roles''));', E'BEGIN\n  RAISE EXCEPTION ''Removing admin access needs a confirmation and a recent sign-in (admin_revoke_admin)'' USING ERRCODE = ''42501'';\n  PERFORM pg_advisory_xact_lock(hashtext(''contriver.admin_roles''));');
    IF position('admin_revoke_admin' IN def) > 0 THEN EXECUTE def; END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.admin_bootstrap_first_admin(_email text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid;
BEGIN
  SELECT id INTO u FROM auth.users WHERE lower(email) = lower(btrim(_email));
  IF u IS NULL THEN RAISE EXCEPTION 'No account has that email address'; END IF;
  DELETE FROM public.admin_suspensions WHERE user_id = u;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = u AND role::text = 'admin') THEN
    EXECUTE format('INSERT INTO public.user_roles (user_id, role) VALUES (%L, %L)', u, 'admin');
  END IF;
  INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, target_user, reason)
  VALUES (NULL, 'role.admin_bootstrap', 'user', u::text, u, 'Granted from the SQL editor');
  RETURN 'ok: ' || u::text || ' is an admin';
END $$;
REVOKE ALL ON FUNCTION public.admin_bootstrap_first_admin(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_admins() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require();
BEGIN
  RETURN jsonb_build_object(
    'me', uid,
    'admins', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'username', p.username, 'is_banned', coalesce(p.is_banned, false)) ORDER BY p.full_name)
                          FROM public.profiles p WHERE p.id IN (SELECT user_id FROM public.user_roles WHERE role::text = 'admin')), '[]'::jsonb),
    'suspended', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'username', p.username, 'reason', s.reason, 'suspended_at', s.suspended_at) ORDER BY s.suspended_at DESC)
                          FROM public.admin_suspensions s JOIN public.profiles p ON p.id = s.user_id), '[]'::jsonb),
    'active_admins', public.admin_i_active_admins());
END $$;
REVOKE ALL ON FUNCTION public.admin_list_admins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_admins() TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 7. Hackathons and talents: search / filter / sort / paginate in the database, bulk actions with per-record results
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_i_like(_q text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN nullif(btrim(coalesce(_q, '')), '') IS NULL THEN NULL
              ELSE '%' || replace(replace(replace(btrim(_q), '\', '\\'), '%', '\%'), '_', '\_') || '%' END
$$;
REVOKE ALL ON FUNCTION public.admin_i_like(text) FROM PUBLIC, anon, authenticated;

-- ids of hackathons matching the filters. Used by the list AND the export, so "export what I see" is exact.
-- filters: q (title, organizer, city, country, source, tags, themes), status, verified (true/false), lifecycle, mode, theme
CREATE OR REPLACE FUNCTION public.admin_i_hackathon_ids(_f jsonb) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE pat text := public.admin_i_like(_f ->> 'q'); st text := nullif(_f ->> 'status', 'all'); lc text := nullif(_f ->> 'lifecycle', 'all'); md text := nullif(_f ->> 'mode', 'all');
        th text := nullif(btrim(coalesce(_f ->> 'theme', '')), ''); vf boolean := CASE WHEN _f ->> 'verified' IN ('true', 'false') THEN (_f ->> 'verified')::boolean END;
BEGIN
  RETURN QUERY SELECT h.id FROM public.hackathons h
   WHERE (pat IS NULL OR h.title ILIKE pat ESCAPE '\' OR h.organizer ILIKE pat ESCAPE '\' OR h.city ILIKE pat ESCAPE '\' OR h.country ILIKE pat ESCAPE '\'
          OR h.source_slug ILIKE pat ESCAPE '\' OR EXISTS (SELECT 1 FROM unnest(coalesce(h.tags, '{}') || coalesce(h.themes, '{}')) t WHERE t ILIKE pat ESCAPE '\'))
     AND (st IS NULL OR h.status = st) AND (lc IS NULL OR h.lifecycle = lc) AND (md IS NULL OR h.mode = md)
     AND (vf IS NULL OR coalesce(h.is_verified, false) = vf)
     AND (th IS NULL OR th = ANY(coalesce(h.themes, '{}')) OR th = ANY(coalesce(h.tags, '{}')));
END $$;
REVOKE ALL ON FUNCTION public.admin_i_hackathon_ids(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_hackathons_list(_filters jsonb DEFAULT '{}', _sort text DEFAULT 'created_at', _dir text DEFAULT 'desc', _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); f jsonb := coalesce(_filters, '{}'::jsonb);
        col text; d text; total bigint; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  col := CASE _sort WHEN 'title' THEN 'lower(h.title)' WHEN 'organizer' THEN 'lower(h.organizer)' WHEN 'start_date' THEN 'h.start_date' WHEN 'end_date' THEN 'h.end_date'
                    WHEN 'updated_at' THEN 'h.updated_at' WHEN 'status' THEN 'h.status' WHEN 'created_at' THEN 'h.created_at' ELSE NULL END;
  IF col IS NULL THEN RAISE EXCEPTION 'Unknown sort column'; END IF;
  d := CASE lower(coalesce(_dir, 'desc')) WHEN 'asc' THEN 'ASC' WHEN 'desc' THEN 'DESC' ELSE NULL END;
  IF d IS NULL THEN RAISE EXCEPTION 'Sort direction must be asc or desc'; END IF;
  SELECT count(*) INTO total FROM public.admin_i_hackathon_ids(f);
  EXECUTE format($q$SELECT coalesce(jsonb_agg(x ORDER BY ord), '[]'::jsonb) FROM (
      SELECT row_number() OVER (ORDER BY %1$s %2$s NULLS LAST, h.id) AS ord, jsonb_build_object('id', h.id, 'title', h.title, 'organizer', h.organizer, 'status', h.status, 'lifecycle', h.lifecycle,
             'is_verified', coalesce(h.is_verified, false), 'mode', h.mode, 'city', h.city, 'country', h.country, 'start_date', h.start_date, 'end_date', h.end_date,
             'registration_deadline', h.registration_deadline, 'source', h.source_slug, 'themes', coalesce(h.themes, '{}'), 'created_at', h.created_at, 'updated_at', h.updated_at) AS x
        FROM public.hackathons h WHERE h.id IN (SELECT * FROM public.admin_i_hackathon_ids($1))
       ORDER BY %1$s %2$s NULLS LAST, h.id LIMIT $2 OFFSET $3) s$q$, col, d) INTO rows USING f, lim, off;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;
REVOKE ALL ON FUNCTION public.admin_hackathons_list(jsonb, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_hackathons_list(jsonb, text, text, integer, integer) TO authenticated;

-- filters: q (name, username, headline title, skills, work type), availability, featured (true/false), work_type
CREATE OR REPLACE FUNCTION public.admin_i_talent_ids(_f jsonb) RETURNS SETOF uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE pat text := public.admin_i_like(_f ->> 'q'); av text := nullif(_f ->> 'availability', 'all'); wt text := nullif(btrim(coalesce(_f ->> 'work_type', '')), '');
        ft boolean := CASE WHEN _f ->> 'featured' IN ('true', 'false') THEN (_f ->> 'featured')::boolean END;
BEGIN
  RETURN QUERY SELECT t.id FROM public.talents t LEFT JOIN public.profiles p ON p.id = t.user_id
   WHERE (pat IS NULL OR p.full_name ILIKE pat ESCAPE '\' OR p.username ILIKE pat ESCAPE '\' OR t.title ILIKE pat ESCAPE '\'
          OR EXISTS (SELECT 1 FROM unnest(coalesce(t.skills, '{}') || coalesce(t.preferred_work_type, '{}')) s WHERE s ILIKE pat ESCAPE '\'))
     AND (av IS NULL OR t.availability = av) AND (ft IS NULL OR coalesce(t.is_featured, false) = ft)
     AND (wt IS NULL OR wt = ANY(coalesce(t.preferred_work_type, '{}')));
END $$;
REVOKE ALL ON FUNCTION public.admin_i_talent_ids(jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_talents_list(_filters jsonb DEFAULT '{}', _sort text DEFAULT 'created_at', _dir text DEFAULT 'desc', _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); f jsonb := coalesce(_filters, '{}'::jsonb);
        col text; d text; total bigint; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  col := CASE _sort WHEN 'name' THEN 'lower(p.full_name)' WHEN 'title' THEN 'lower(t.title)' WHEN 'experience' THEN 't.experience_years' WHEN 'updated_at' THEN 't.updated_at'
                    WHEN 'availability' THEN 't.availability' WHEN 'created_at' THEN 't.created_at' ELSE NULL END;
  IF col IS NULL THEN RAISE EXCEPTION 'Unknown sort column'; END IF;
  d := CASE lower(coalesce(_dir, 'desc')) WHEN 'asc' THEN 'ASC' WHEN 'desc' THEN 'DESC' ELSE NULL END;
  IF d IS NULL THEN RAISE EXCEPTION 'Sort direction must be asc or desc'; END IF;
  SELECT count(*) INTO total FROM public.admin_i_talent_ids(f);
  EXECUTE format($q$SELECT coalesce(jsonb_agg(x ORDER BY ord), '[]'::jsonb) FROM (
      SELECT row_number() OVER (ORDER BY %1$s %2$s NULLS LAST, t.id) AS ord, jsonb_build_object('id', t.id, 'user_id', t.user_id, 'name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url,
             'title', t.title, 'skills', coalesce(t.skills, '{}'), 'availability', t.availability, 'work_types', coalesce(t.preferred_work_type, '{}'), 'experience_years', t.experience_years,
             'is_featured', coalesce(t.is_featured, false), 'created_at', t.created_at, 'updated_at', t.updated_at) AS x
        FROM public.talents t LEFT JOIN public.profiles p ON p.id = t.user_id WHERE t.id IN (SELECT * FROM public.admin_i_talent_ids($1))
       ORDER BY %1$s %2$s NULLS LAST, t.id LIMIT $2 OFFSET $3) s$q$, col, d) INTO rows USING f, lim, off;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;
REVOKE ALL ON FUNCTION public.admin_talents_list(jsonb, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_talents_list(jsonb, text, text, integer, integer) TO authenticated;

-- Bulk actions. Every record is its own small transaction: one failure never undoes the others, and the answer lists each record.
-- The same functions and rules as the single actions run for each record (they check the admin again, log, and notify).
CREATE OR REPLACE FUNCTION public.admin_bulk_hackathons(_ids uuid[], _action text, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); ids uuid[]; i uuid; res jsonb := '[]'::jsonb; ok_n integer := 0; why text; h public.hackathons;
BEGIN
  IF _action IS NULL OR _action NOT IN ('verify', 'unverify', 'archive', 'restore') THEN RAISE EXCEPTION 'Unknown bulk action'; END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO ids FROM unnest(coalesce(_ids, '{}')) x WHERE x IS NOT NULL;
  IF coalesce(array_length(ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Select at least one hackathon'; END IF;
  IF array_length(ids, 1) > 100 THEN RAISE EXCEPTION 'Select at most 100 hackathons at a time'; END IF;
  why := public.admin_i_reason(_reason, _action IN ('unverify', 'archive'));
  FOREACH i IN ARRAY ids LOOP
    BEGIN
      IF _action IN ('verify', 'unverify') THEN
        PERFORM public.admin_set_hackathon_verified(i, _action = 'verify', why);
      ELSE
        SELECT * INTO h FROM public.hackathons WHERE id = i FOR UPDATE;
        IF h.id IS NULL THEN RAISE EXCEPTION 'Hackathon not found'; END IF;
        IF _action = 'archive' AND h.lifecycle = 'archived' THEN RAISE EXCEPTION 'Already archived'; END IF;
        IF _action = 'restore' AND h.lifecycle <> 'archived' THEN RAISE EXCEPTION 'Not archived'; END IF;
        UPDATE public.hackathons SET lifecycle = CASE WHEN _action = 'archive' THEN 'archived' ELSE 'active' END WHERE id = i;
        PERFORM public.admin_i_log(CASE WHEN _action = 'archive' THEN 'hackathon.archived' ELSE 'hackathon.restored' END, 'hackathon', i::text, h.creator_id, why,
                                   jsonb_build_object('lifecycle', h.lifecycle, 'title', h.title), jsonb_build_object('lifecycle', CASE WHEN _action = 'archive' THEN 'archived' ELSE 'active' END));
      END IF;
      res := res || jsonb_build_object('id', i, 'ok', true); ok_n := ok_n + 1;
    EXCEPTION WHEN OTHERS THEN
      res := res || jsonb_build_object('id', i, 'ok', false, 'error', left(SQLERRM, 200));
    END;
  END LOOP;
  RETURN jsonb_build_object('action', _action, 'requested', array_length(ids, 1), 'succeeded', ok_n, 'failed', array_length(ids, 1) - ok_n, 'results', res);
END $$;

CREATE OR REPLACE FUNCTION public.admin_bulk_talents(_ids uuid[], _action text, _reason text DEFAULT NULL, _confirm text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); ids uuid[]; i uuid; res jsonb := '[]'::jsonb; ok_n integer := 0; why text; mx integer;
BEGIN
  IF _action IS NULL OR _action NOT IN ('feature', 'unfeature', 'delete') THEN RAISE EXCEPTION 'Unknown bulk action'; END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO ids FROM unnest(coalesce(_ids, '{}')) x WHERE x IS NOT NULL;
  IF coalesce(array_length(ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Select at least one talent'; END IF;
  mx := CASE WHEN _action = 'delete' THEN 25 ELSE 100 END;
  IF array_length(ids, 1) > mx THEN RAISE EXCEPTION 'Select at most % talents at a time for this action', mx; END IF;
  IF _action = 'delete' AND _confirm IS DISTINCT FROM 'DELETE' THEN RAISE EXCEPTION 'Type DELETE to confirm removing talents'; END IF;
  why := public.admin_i_reason(_reason, _action = 'delete');
  FOREACH i IN ARRAY ids LOOP
    BEGIN
      IF _action = 'delete' THEN PERFORM public.admin_delete_talent(i, why);
      ELSE PERFORM public.admin_set_talent_featured(i, _action = 'feature');
      END IF;
      res := res || jsonb_build_object('id', i, 'ok', true); ok_n := ok_n + 1;
    EXCEPTION WHEN OTHERS THEN
      res := res || jsonb_build_object('id', i, 'ok', false, 'error', left(SQLERRM, 200));
    END;
  END LOOP;
  RETURN jsonb_build_object('action', _action, 'requested', array_length(ids, 1), 'succeeded', ok_n, 'failed', array_length(ids, 1) - ok_n, 'results', res);
END $$;
REVOKE ALL ON FUNCTION public.admin_bulk_hackathons(uuid[], text, text), public.admin_bulk_talents(uuid[], text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_bulk_hackathons(uuid[], text, text), public.admin_bulk_talents(uuid[], text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 8. CSV export (data for the file comes one page at a time; the file is built in the browser)
-- ---------------------------------------------------------------------------------------------------
-- Admin only. Each dataset exposes a fixed list of columns: no email, phone, password, token, salary, resume link or private message.
-- Pages of at most 1000 rows are read by key (stable while data changes). One activity-log entry per export run records WHO exported WHICH
-- dataset with WHICH filters and how many rows; row values are never logged. A single export is capped at 50,000 rows.
CREATE OR REPLACE FUNCTION public.admin_export_page(_dataset text, _filters jsonb DEFAULT '{}', _after uuid DEFAULT NULL, _limit integer DEFAULT 1000) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); f jsonb := coalesce(_filters, '{}'::jsonb); lim integer := least(greatest(coalesce(_limit, 1000), 1), 1000);
        cap constant integer := 50000; total bigint; cols text[]; rows jsonb; n integer; nxt uuid; pat text := public.admin_i_like(f ->> 'search');
        qpat text := public.admin_i_like(f ->> 'q'); ids uuid[];
BEGIN
  IF _dataset IS NULL OR _dataset NOT IN ('users', 'activity_log', 'reports', 'hackathons', 'talents', 'learning') THEN RAISE EXCEPTION 'Unknown dataset'; END IF;
  IF jsonb_typeof(f) <> 'object' THEN RAISE EXCEPTION 'Filters must be an object'; END IF;

  -- the matching ids (same predicates as the screens), counted once and capped
  IF _dataset = 'users' THEN
    SELECT array_agg(p.id) INTO ids FROM public.profiles p LEFT JOIN public.profile_private pp ON pp.id = p.id
     WHERE (qpat IS NULL OR p.full_name ILIKE qpat ESCAPE '\' OR p.username ILIKE qpat ESCAPE '\' OR pp.email ILIKE qpat ESCAPE '\')
       AND (coalesce(nullif(f ->> 'role', 'all'), '') = '' OR EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id AND ur.role::text = f ->> 'role'))
       AND (coalesce(nullif(f ->> 'status', 'all'), '') = '' OR ((f ->> 'status') = 'banned') = coalesce(p.is_banned, false));
  ELSIF _dataset = 'activity_log' THEN
    SELECT array_agg(l.id) INTO ids FROM public.admin_audit_log l
     WHERE (coalesce(nullif(f ->> 'action', 'all'), '') = '' OR l.action = f ->> 'action' OR l.action LIKE (f ->> 'action') || '.%')
       AND (coalesce(nullif(f ->> 'severity', 'all'), '') = '' OR public.admin_audit_severity(l.action) = f ->> 'severity')
       AND (coalesce(nullif(f ->> 'outcome', 'all'), '') = '' OR l.outcome = f ->> 'outcome')
       AND (nullif(f ->> 'from', '') IS NULL OR l.created_at >= (f ->> 'from')::timestamptz) AND (nullif(f ->> 'to', '') IS NULL OR l.created_at < (f ->> 'to')::timestamptz)
       AND (pat IS NULL OR l.action ILIKE pat ESCAPE '\' OR l.reason ILIKE pat ESCAPE '\' OR l.target_id ILIKE pat ESCAPE '\'
            OR EXISTS (SELECT 1 FROM public.profiles a WHERE a.id = l.actor_id AND a.full_name ILIKE pat ESCAPE '\'));
  ELSIF _dataset = 'reports' THEN
    SELECT array_agg(r.id) INTO ids FROM public.content_reports r
     WHERE (coalesce(nullif(f ->> 'status', 'all'), '') = '' OR r.status = f ->> 'status')
       AND (coalesce(nullif(f ->> 'content_type', 'all'), '') = '' OR r.content_type = f ->> 'content_type');
  ELSIF _dataset = 'hackathons' THEN SELECT array_agg(x) INTO ids FROM public.admin_i_hackathon_ids(f) x;
  ELSIF _dataset = 'talents' THEN SELECT array_agg(x) INTO ids FROM public.admin_i_talent_ids(f) x;
  ELSE
    SELECT array_agg(c.id) INTO ids FROM public.learning_content c
     WHERE (qpat IS NULL OR c.title ILIKE qpat ESCAPE '\')
       AND (coalesce(nullif(f ->> 'status', 'all'), '') = '' OR c.status = f ->> 'status')
       AND (coalesce(nullif(f ->> 'type', 'all'), '') = '' OR c.type = f ->> 'type')
       AND (coalesce(nullif(f ->> 'moderation', 'all'), '') = '' OR c.moderation_status = f ->> 'moderation')
       AND (coalesce(f ->> 'reported', 'false') <> 'true' OR EXISTS (SELECT 1 FROM public.content_reports r WHERE r.content_type = 'learning' AND r.content_id = c.id AND r.status IN ('pending', 'reviewed')))
       AND c.status <> 'draft';
  END IF;
  ids := coalesce(ids, '{}');
  total := cardinality(ids);
  IF total > cap THEN RAISE EXCEPTION 'This export has % rows. Narrow the filters to at most % rows', total, cap; END IF;

  -- who / what / filters, once per run (a caller who skips the first page is still logged once every 30 minutes)
  IF _after IS NULL THEN
    PERFORM public.admin_i_log('export.' || _dataset, 'export', _dataset, NULL, NULL, NULL, jsonb_build_object('filters', f, 'rows', total));
  ELSIF NOT EXISTS (SELECT 1 FROM public.admin_audit_log l WHERE l.actor_id = uid AND l.action = 'export.' || _dataset AND l.created_at > now() - interval '30 minutes') THEN
    PERFORM public.admin_i_log('export.' || _dataset, 'export', _dataset, NULL, NULL, NULL, jsonb_build_object('filters', f, 'rows', total, 'resumed', true));
  END IF;

  IF _dataset = 'users' THEN
    cols := ARRAY['id', 'full_name', 'username', 'roles', 'is_mentor', 'is_verified', 'status', 'created_at'];
    SELECT coalesce(jsonb_agg(r ORDER BY k), '[]'::jsonb), count(*) INTO rows, n FROM (
      SELECT p.id AS k, jsonb_build_array(p.id, p.full_name, p.username, (SELECT string_agg(ur.role::text, ' ' ORDER BY ur.role::text) FROM public.user_roles ur WHERE ur.user_id = p.id),
             coalesce(p.is_mentor, false), coalesce(p.is_verified, false), CASE WHEN coalesce(p.is_banned, false) THEN 'suspended' ELSE 'active' END, p.created_at) AS r
        FROM public.profiles p WHERE p.id = ANY(ids) AND (_after IS NULL OR p.id > _after) ORDER BY p.id LIMIT lim + 1) s;
  ELSIF _dataset = 'activity_log' THEN
    cols := ARRAY['id', 'created_at', 'severity', 'action', 'outcome', 'target_type', 'target_id', 'actor_id', 'actor_name', 'target_user_id', 'reason'];
    SELECT coalesce(jsonb_agg(r ORDER BY k), '[]'::jsonb), count(*) INTO rows, n FROM (
      SELECT l.id AS k, jsonb_build_array(l.id, l.created_at, public.admin_audit_severity(l.action), l.action, l.outcome, l.target_type, l.target_id, l.actor_id,
             (SELECT a.full_name FROM public.profiles a WHERE a.id = l.actor_id), l.target_user, l.reason) AS r
        FROM public.admin_audit_log l WHERE l.id = ANY(ids) AND (_after IS NULL OR l.id > _after) ORDER BY l.id LIMIT lim + 1) s;
  ELSIF _dataset = 'reports' THEN
    cols := ARRAY['id', 'content_type', 'content_id', 'category', 'explanation', 'status', 'decision_note', 'content_moderation', 'created_at', 'resolved_at'];
    SELECT coalesce(jsonb_agg(r ORDER BY k), '[]'::jsonb), count(*) INTO rows, n FROM (
      SELECT rp.id AS k, jsonb_build_array(rp.id, rp.content_type, rp.content_id, rp.reason, rp.description, rp.status, rp.resolution,
             CASE WHEN rp.content_type = 'learning' THEN (SELECT c.moderation_status FROM public.learning_content c WHERE c.id = rp.content_id) END, rp.created_at, rp.resolved_at) AS r
        FROM public.content_reports rp WHERE rp.id = ANY(ids) AND (_after IS NULL OR rp.id > _after) ORDER BY rp.id LIMIT lim + 1) s;
  ELSIF _dataset = 'hackathons' THEN
    cols := ARRAY['id', 'title', 'organizer', 'status', 'lifecycle', 'verified', 'mode', 'city', 'country', 'start_date', 'end_date', 'registration_deadline', 'source', 'created_at', 'updated_at'];
    SELECT coalesce(jsonb_agg(r ORDER BY k), '[]'::jsonb), count(*) INTO rows, n FROM (
      SELECT h.id AS k, jsonb_build_array(h.id, h.title, h.organizer, h.status, h.lifecycle, coalesce(h.is_verified, false), h.mode, h.city, h.country, h.start_date, h.end_date,
             h.registration_deadline, h.source_slug, h.created_at, h.updated_at) AS r
        FROM public.hackathons h WHERE h.id = ANY(ids) AND (_after IS NULL OR h.id > _after) ORDER BY h.id LIMIT lim + 1) s;
  ELSIF _dataset = 'talents' THEN
    cols := ARRAY['id', 'user_id', 'name', 'username', 'title', 'skills', 'availability', 'work_types', 'experience_years', 'featured', 'created_at', 'updated_at'];
    SELECT coalesce(jsonb_agg(r ORDER BY k), '[]'::jsonb), count(*) INTO rows, n FROM (
      SELECT t.id AS k, jsonb_build_array(t.id, t.user_id, p.full_name, p.username, t.title, array_to_string(t.skills, '; '), t.availability, array_to_string(t.preferred_work_type, '; '),
             t.experience_years, coalesce(t.is_featured, false), t.created_at, t.updated_at) AS r
        FROM public.talents t LEFT JOIN public.profiles p ON p.id = t.user_id WHERE t.id = ANY(ids) AND (_after IS NULL OR t.id > _after) ORDER BY t.id LIMIT lim + 1) s;
  ELSE
    cols := ARRAY['id', 'title', 'type', 'publication_status', 'moderation_status', 'creator_id', 'creator_name', 'published_at', 'created_at', 'updated_at', 'open_reports'];
    SELECT coalesce(jsonb_agg(r ORDER BY k), '[]'::jsonb), count(*) INTO rows, n FROM (
      SELECT c.id AS k, jsonb_build_array(c.id, c.title, c.type, c.status, c.moderation_status, c.creator_id, (SELECT a.full_name FROM public.profiles a WHERE a.id = c.creator_id),
             c.published_at, c.created_at, c.updated_at,
             (SELECT count(*) FROM public.content_reports r WHERE r.content_type = 'learning' AND r.content_id = c.id AND r.status IN ('pending', 'reviewed'))) AS r
        FROM public.learning_content c WHERE c.id = ANY(ids) AND (_after IS NULL OR c.id > _after) ORDER BY c.id LIMIT lim + 1) s;
  END IF;

  IF n > lim THEN   -- one more than asked for: there is a next page; drop the extra row
    nxt := (rows -> (lim - 1) ->> 0)::uuid;
    rows := (SELECT coalesce(jsonb_agg(e ORDER BY o), '[]'::jsonb) FROM jsonb_array_elements(rows) WITH ORDINALITY AS t(e, o) WHERE o <= lim);
  END IF;
  RETURN jsonb_build_object('dataset', _dataset, 'columns', to_jsonb(cols), 'rows', rows, 'next', nxt, 'total', total);
END $$;
REVOKE ALL ON FUNCTION public.admin_export_page(text, jsonb, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_export_page(text, jsonb, uuid, integer) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 9. Content moderation for ideas, posts, comments, SeedShorts and mentor stories
-- ---------------------------------------------------------------------------------------------------
-- "Hide" and "remove" are soft: the row stays (so it can be restored and audited) and the database stops showing it to everyone except admins
-- (and, for a hidden item, its owner). The owner cannot change the moderation state; only an admin action or the service role can.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['posts', 'shorts', 'comments', 'ideas', 'mentor_stories'] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS moderation_status text NOT NULL DEFAULT %L', t, 'none');
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS moderation_reason text', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS moderated_at timestamptz', t);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_moderation_status_check');
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (moderation_status IN (%L, %L, %L)) NOT VALID', t, t || '_moderation_status_check', 'none', 'hidden', 'removed');
  END LOOP;
END $$;

-- the report table must accept every item type we can moderate (a superset of what was allowed before; nothing existing is rejected)
DO $$
DECLARE def text; t text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint WHERE conrelid = 'public.content_reports'::regclass AND conname = 'content_reports_content_type_check';
  IF def IS NULL THEN RETURN; END IF;
  FOREACH t IN ARRAY ARRAY['post', 'short', 'comment', 'story', 'idea'] LOOP
    IF position(quote_literal(t) || '::text' IN def) = 0 THEN def := replace(def, 'ARRAY[', 'ARRAY[' || quote_literal(t) || '::text, '); END IF;
  END LOOP;
  EXECUTE 'ALTER TABLE public.content_reports DROP CONSTRAINT content_reports_content_type_check';
  EXECUTE 'ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_content_type_check ' || def || ' NOT VALID';
END $$;

CREATE OR REPLACE FUNCTION public.protect_moderation_columns() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL AND current_user NOT IN ('anon', 'authenticated') THEN RETURN NEW; END IF;   -- service role / database owner
  IF public.has_role(auth.uid(), 'admin') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.moderation_status := 'none'; NEW.moderation_reason := NULL; NEW.moderated_at := NULL;
  ELSIF NEW.moderation_status IS DISTINCT FROM OLD.moderation_status OR NEW.moderation_reason IS DISTINCT FROM OLD.moderation_reason OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at THEN
    RAISE EXCEPTION 'Only moderators can change moderation state' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.protect_moderation_columns() FROM PUBLIC, anon, authenticated;

-- the owner column of each table, as SQL (used by the policy, the notifications and the queue)
CREATE OR REPLACE FUNCTION public.admin_i_mod_cfg(_type text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE _type
    WHEN 'post'    THEN jsonb_build_object('tbl', 'posts',          'owner', 't.user_id',    'label', 'post',        'text', 'coalesce(t.caption, t.description)')
    WHEN 'short'   THEN jsonb_build_object('tbl', 'shorts',         'owner', 't.creator_id', 'label', 'SeedShort',   'text', 'coalesce(t.title, t.description)')
    WHEN 'comment' THEN jsonb_build_object('tbl', 'comments',       'owner', 't.user_id',    'label', 'comment',     'text', 't.content')
    WHEN 'idea'    THEN jsonb_build_object('tbl', 'ideas',          'owner', 't.user_id',    'label', 'idea',        'text', 't.title')
    WHEN 'story'   THEN jsonb_build_object('tbl', 'mentor_stories', 'owner', '(SELECT m.user_id FROM public.mentors m WHERE m.id = t.mentor_id)', 'label', 'story', 'text', 't.title')
  END
$$;

DO $$
DECLARE r record; own text;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('posts', 'user_id'), ('shorts', 'creator_id'), ('comments', 'user_id'), ('ideas', 'user_id'), ('mentor_stories', NULL)) v(t, c) LOOP
    IF to_regclass('public.' || r.t) IS NULL THEN CONTINUE; END IF;
    own := CASE WHEN r.c IS NOT NULL THEN format('%I = auth.uid()', r.c)
                ELSE 'EXISTS (SELECT 1 FROM public.mentors m WHERE m.id = mentor_stories.mentor_id AND m.user_id = auth.uid())' END;
    EXECUTE format('DROP TRIGGER IF EXISTS trg_protect_moderation ON public.%I', r.t);
    EXECUTE format('CREATE TRIGGER trg_protect_moderation BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.protect_moderation_columns()', r.t);
    -- RESTRICTIVE: it is ANDed with every existing read policy, so no old policy can show a hidden / removed row to the public
    EXECUTE format('DROP POLICY IF EXISTS "Moderated content is hidden" ON public.%I', r.t);
    EXECUTE format('CREATE POLICY "Moderated content is hidden" ON public.%I AS RESTRICTIVE FOR SELECT USING (moderation_status = %L OR public.has_role(auth.uid(), %L) OR (moderation_status = %L AND %s))',
                   r.t, 'none', 'admin', 'hidden', own);
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.content_moderation_log (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type text NOT NULL CHECK (content_type IN ('post', 'short', 'comment', 'idea', 'story')),
  content_id   uuid NOT NULL,
  action       text NOT NULL CHECK (action IN ('hide', 'remove', 'restore', 'dismiss', 'resolve')),
  reason       text,
  report_id    uuid,
  actor_id     uuid,
  owner_id     uuid,
  status_before text,
  status_after  text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS content_moderation_log_item_idx ON public.content_moderation_log (content_type, content_id, created_at DESC);
ALTER TABLE public.content_moderation_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_moderation_log FROM PUBLIC, anon, authenticated;   -- read and written only by the admin functions below
CREATE OR REPLACE FUNCTION public.content_moderation_log_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The moderation history cannot be changed' USING ERRCODE = '42501'; END $$;
DROP TRIGGER IF EXISTS trg_content_moderation_log_immutable ON public.content_moderation_log;
CREATE TRIGGER trg_content_moderation_log_immutable BEFORE UPDATE OR DELETE ON public.content_moderation_log FOR EACH ROW EXECUTE FUNCTION public.content_moderation_log_immutable();

-- A bulk "resolve all reports" write must not also write one audit row per report (the moderation action writes a single row)
CREATE OR REPLACE FUNCTION public.audit_report_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('contriver.moderation_handled', true) = '1' THEN RETURN NEW; END IF;
  IF NEW.content_type = 'learning' AND current_setting('contriver.learning_moderation', true) = '1' THEN RETURN NEW; END IF;
  IF NEW.status IN ('resolved', 'dismissed') AND NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, reason, before, after)
    VALUES (coalesce(NEW.reviewed_by, auth.uid()), 'report.' || NEW.status, 'report', NEW.id::text, left(NEW.resolution, 1000),
            jsonb_build_object('status', OLD.status, 'content_type', NEW.content_type, 'content_id', NEW.content_id), jsonb_build_object('status', NEW.status));
  END IF;
  RETURN NEW;
END $$;

-- (EXECUTE does not set FOUND, so a missing row is detected by the NULL status)
-- Reporting posts / SeedShorts / comments / stories: the item must be visible to the reporter, not their own, one report each, 20 reports a day
CREATE OR REPLACE FUNCTION public.validate_content_report_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cfg jsonb := public.admin_i_mod_cfg(NEW.content_type); owner uuid; st text;
BEGIN
  IF cfg IS NULL OR auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF NEW.reporter_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'You can only report as yourself' USING ERRCODE = '42501'; END IF;
  IF char_length(coalesce(NEW.description, '')) > 1000 THEN RAISE EXCEPTION 'Keep the details under 1000 characters' USING ERRCODE = '22023'; END IF;
  IF char_length(btrim(coalesce(NEW.reason, ''))) NOT BETWEEN 2 AND 80 THEN RAISE EXCEPTION 'Choose a reason for the report' USING ERRCODE = '22023'; END IF;
  EXECUTE format('SELECT %s, t.moderation_status FROM public.%I t WHERE t.id = $1', cfg ->> 'owner', cfg ->> 'tbl') INTO owner, st USING NEW.content_id;
  IF st IS NULL OR st <> 'none' THEN RAISE EXCEPTION 'This % is not available', cfg ->> 'label' USING ERRCODE = 'P0002'; END IF;
  IF owner = NEW.reporter_id THEN RAISE EXCEPTION 'You cannot report your own %', cfg ->> 'label' USING ERRCODE = '23514'; END IF;
  IF EXISTS (SELECT 1 FROM public.content_reports r WHERE r.reporter_id = NEW.reporter_id AND r.content_type = NEW.content_type AND r.content_id = NEW.content_id) THEN
    RAISE EXCEPTION 'You have already reported this %', cfg ->> 'label' USING ERRCODE = '23505';
  END IF;
  IF (SELECT count(*) FROM public.content_reports r WHERE r.reporter_id = NEW.reporter_id AND r.created_at > now() - interval '24 hours') >= 20 THEN
    RAISE EXCEPTION 'You have sent many reports today. Please try again tomorrow' USING ERRCODE = '54000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.validate_content_report_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_content_report_guard ON public.content_reports;
CREATE TRIGGER trg_content_report_guard BEFORE INSERT ON public.content_reports FOR EACH ROW EXECUTE FUNCTION public.validate_content_report_guard();

-- Public single-item readers are SECURITY DEFINER, so row policies do not reach them: add the same rule here
DO $$
DECLARE d text;
BEGIN
  FOREACH d IN ARRAY ARRAY['get_public_post(uuid)', 'get_public_short(uuid)'] LOOP
    IF to_regprocedure('public.' || d) IS NULL THEN CONTINUE; END IF;
    d := pg_get_functiondef(to_regprocedure('public.' || d));
    IF d NOT LIKE '%moderation_status%' THEN
      d := replace(d, 'AND NOT coalesce(a.is_banned, false)', 'AND NOT coalesce(a.is_banned, false) AND ' || CASE WHEN d LIKE '%FROM public.posts p%' THEN 'p' ELSE 's' END || '.moderation_status = ''none''');
      EXECUTE d;
    END IF;
  END LOOP;
END $$;

-- one flat view of every moderatable item (admins only, through the functions below)
CREATE OR REPLACE VIEW public.moderation_content_v AS
  SELECT 'post'::text AS content_type, t.id AS content_id, t.user_id AS owner_id, left(coalesce(t.caption, t.description, ''), 160) AS snippet, t.moderation_status, t.moderation_reason, t.moderated_at, t.created_at FROM public.posts t
  UNION ALL SELECT 'short', t.id, t.creator_id, left(coalesce(t.title, t.description, ''), 160), t.moderation_status, t.moderation_reason, t.moderated_at, t.created_at FROM public.shorts t
  UNION ALL SELECT 'comment', t.id, t.user_id, left(coalesce(t.content, ''), 160), t.moderation_status, t.moderation_reason, t.moderated_at, t.created_at FROM public.comments t
  UNION ALL SELECT 'idea', t.id, t.user_id, left(coalesce(t.title, ''), 160), t.moderation_status, t.moderation_reason, t.moderated_at, t.created_at FROM public.ideas t
  UNION ALL SELECT 'story', t.id, (SELECT m.user_id FROM public.mentors m WHERE m.id = t.mentor_id), left(coalesce(t.title, ''), 160), t.moderation_status, t.moderation_reason, t.moderated_at, t.created_at FROM public.mentor_stories t;
REVOKE ALL ON public.moderation_content_v FROM PUBLIC, anon, authenticated;

-- Queue: one row per item. Filters: content_type, status (open | closed | all), moderation (none | hidden | removed), reason, q, only_reported (default true)
CREATE OR REPLACE FUNCTION public.admin_moderation_queue(_filters jsonb DEFAULT '{}', _sort text DEFAULT 'latest_report', _dir text DEFAULT 'desc', _limit integer DEFAULT 25, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE f jsonb := coalesce(_filters, '{}'::jsonb); lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0);
        pat text := public.admin_i_like(f ->> 'q'); ct text := nullif(f ->> 'content_type', 'all'); mo text := nullif(f ->> 'moderation', 'all'); rs text := nullif(f ->> 'reason', 'all');
        stt text := coalesce(nullif(f ->> 'status', ''), 'open'); only_rep boolean := coalesce((f ->> 'only_reported')::boolean, true);
        col text; d text; total bigint; rows jsonb; base_sql text;
BEGIN
  PERFORM public.admin_i_require();
  col := CASE _sort WHEN 'latest_report' THEN 'latest_report' WHEN 'reports' THEN 'report_count' WHEN 'created_at' THEN 'created_at' WHEN 'moderated_at' THEN 'moderated_at' ELSE NULL END;
  IF col IS NULL THEN RAISE EXCEPTION 'Unknown sort column'; END IF;
  d := CASE lower(coalesce(_dir, 'desc')) WHEN 'asc' THEN 'ASC' WHEN 'desc' THEN 'DESC' ELSE NULL END;
  IF d IS NULL THEN RAISE EXCEPTION 'Sort direction must be asc or desc'; END IF;
  IF stt NOT IN ('open', 'closed', 'all') THEN RAISE EXCEPTION 'Unknown status filter'; END IF;
  IF ct IS NOT NULL AND ct NOT IN ('post', 'short', 'comment', 'idea', 'story') THEN RAISE EXCEPTION 'Unknown content type'; END IF;
  IF mo IS NOT NULL AND mo NOT IN ('none', 'hidden', 'removed') THEN RAISE EXCEPTION 'Unknown moderation filter'; END IF;

  base_sql := $b$WITH rep AS (
      SELECT r.content_type, r.content_id, count(*) AS report_count, count(*) FILTER (WHERE r.status IN ('pending', 'reviewed')) AS open_count,
             max(r.created_at) AS latest_report, (array_agg(r.reason ORDER BY r.created_at DESC))[1] AS latest_reason, bool_or($6::text IS NOT NULL AND r.reason = $6::text) AS has_reason
        FROM public.content_reports r WHERE r.content_type IN ('post', 'short', 'comment', 'idea', 'story') GROUP BY r.content_type, r.content_id),
    base AS (
      SELECT v.*, coalesce(rep.report_count, 0) AS report_count, coalesce(rep.open_count, 0) AS open_count, rep.latest_report, rep.latest_reason
        FROM public.moderation_content_v v LEFT JOIN rep ON rep.content_type = v.content_type AND rep.content_id = v.content_id
       WHERE ($1::text IS NULL OR v.content_type = $1) AND ($2::text IS NULL OR v.moderation_status = $2)
         AND ($3::text IS NULL OR v.snippet ILIKE $3 ESCAPE '\' OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v.owner_id AND p.full_name ILIKE $3 ESCAPE '\'))
         AND ($6::text IS NULL OR coalesce(rep.has_reason, false))
         AND CASE $4 WHEN 'open' THEN coalesce(rep.open_count, 0) > 0 WHEN 'closed' THEN coalesce(rep.report_count, 0) > 0 AND coalesce(rep.open_count, 0) = 0 ELSE true END
         AND (NOT $5 OR coalesce(rep.report_count, 0) > 0 OR v.moderation_status <> 'none'))$b$;
  EXECUTE base_sql || ' SELECT count(*) FROM base' INTO total USING ct, mo, pat, stt, only_rep, rs;
  EXECUTE base_sql || format($q$ SELECT coalesce(jsonb_agg(jsonb_build_object('content_type', b.content_type, 'content_id', b.content_id, 'snippet', b.snippet, 'owner_id', b.owner_id,
             'owner_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = b.owner_id), 'moderation_status', b.moderation_status, 'moderation_reason', b.moderation_reason,
             'moderated_at', b.moderated_at, 'created_at', b.created_at, 'report_count', b.report_count, 'open_reports', b.open_count, 'latest_report', b.latest_report, 'latest_reason', b.latest_reason)
             ORDER BY b.%1$I %2$s NULLS LAST, b.content_id), '[]'::jsonb)
      FROM (SELECT * FROM base ORDER BY %1$I %2$s NULLS LAST, content_id LIMIT $7 OFFSET $8) b$q$, col, d)
    INTO rows USING ct, mo, pat, stt, only_rep, rs, lim, off;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'rows', rows);
END $$;
REVOKE ALL ON FUNCTION public.admin_moderation_queue(jsonb, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderation_queue(jsonb, text, text, integer, integer) TO authenticated;

-- One item with its reports and history. Reports show the reason, the details and the status only: the reporter is never returned.
CREATE OR REPLACE FUNCTION public.admin_moderation_item(_type text, _id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE item jsonb; cfg jsonb := public.admin_i_mod_cfg(_type); body text;
BEGIN
  PERFORM public.admin_i_require();
  IF cfg IS NULL THEN RAISE EXCEPTION 'Unknown content type'; END IF;
  SELECT to_jsonb(v) INTO item FROM public.moderation_content_v v WHERE v.content_type = _type AND v.content_id = _id;
  IF item IS NULL THEN RAISE EXCEPTION 'This item no longer exists' USING ERRCODE = 'P0002'; END IF;
  EXECUTE format('SELECT left(%s, 4000) FROM public.%I t WHERE t.id = $1', cfg ->> 'text', cfg ->> 'tbl') INTO body USING _id;
  RETURN item || jsonb_build_object('body', body, 'owner_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = (item ->> 'owner_id')::uuid),
    'reports', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'details', r.description, 'status', r.status, 'resolution', r.resolution, 'created_at', r.created_at) ORDER BY r.created_at DESC)
                          FROM public.content_reports r WHERE r.content_type = _type AND r.content_id = _id), '[]'::jsonb),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'action', l.action, 'reason', l.reason, 'status_before', l.status_before, 'status_after', l.status_after,
                          'actor_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = l.actor_id), 'created_at', l.created_at) ORDER BY l.created_at DESC)
                          FROM public.content_moderation_log l WHERE l.content_type = _type AND l.content_id = _id), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.admin_moderation_item(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderation_item(text, uuid) TO authenticated;

-- hide | remove | restore change the content's visibility (reason required); dismiss | resolve only close reports (note required)
CREATE OR REPLACE FUNCTION public.admin_moderate_content(_type text, _id uuid, _action text, _reason text, _report uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); cfg jsonb := public.admin_i_mod_cfg(_type); why text; before_s text; after_s text; owner uuid; n integer := 0;
        closing text; label text;
BEGIN
  IF cfg IS NULL THEN RAISE EXCEPTION 'Unknown content type'; END IF;
  IF _action IS NULL OR _action NOT IN ('hide', 'remove', 'restore', 'dismiss', 'resolve') THEN RAISE EXCEPTION 'Unknown moderation action'; END IF;
  label := cfg ->> 'label';
  why := public.admin_i_reason(_reason, true);
  IF _action IN ('hide', 'remove') AND char_length(why) < 5 THEN RAISE EXCEPTION 'Please give a reason of at least 5 characters'; END IF;

  EXECUTE format('SELECT t.moderation_status, %s FROM public.%I t WHERE t.id = $1 FOR UPDATE', cfg ->> 'owner', cfg ->> 'tbl') INTO before_s, owner USING _id;
  IF before_s IS NULL THEN RAISE EXCEPTION 'This % no longer exists', label USING ERRCODE = 'P0002'; END IF;

  after_s := before_s;
  IF _action = 'hide' THEN
    IF before_s <> 'none' THEN RAISE EXCEPTION 'This % is already %', label, before_s; END IF;
    after_s := 'hidden';
  ELSIF _action = 'remove' THEN
    IF before_s = 'removed' THEN RAISE EXCEPTION 'This % is already removed', label; END IF;
    after_s := 'removed';
  ELSIF _action = 'restore' THEN
    IF before_s = 'none' THEN RAISE EXCEPTION 'This % is not hidden or removed', label; END IF;
    after_s := 'none';
  END IF;

  PERFORM set_config('contriver.moderation_handled', '1', true);   -- the single audit row below replaces the per-report rows
  IF _action IN ('hide', 'remove', 'restore') THEN
    EXECUTE format('UPDATE public.%I SET moderation_status = $2, moderation_reason = $3, moderated_at = now() WHERE id = $1', cfg ->> 'tbl')
      USING _id, after_s, CASE WHEN after_s = 'none' THEN NULL ELSE why END;
    IF _type = 'idea' THEN   -- the Ideas Hub already filters on admin_hidden
      BEGIN EXECUTE 'UPDATE public.ideas SET admin_hidden = $2 WHERE id = $1' USING _id, after_s <> 'none';
      EXCEPTION WHEN undefined_column THEN NULL; END;
    END IF;
  END IF;

  -- reports: hide / remove resolve every open report on the item; dismiss / resolve close one report (or all open ones); restore leaves reports alone
  closing := CASE WHEN _action = 'dismiss' THEN 'dismissed' ELSE 'resolved' END;
  IF _action <> 'restore' THEN
    UPDATE public.content_reports SET status = closing, reviewed_by = uid, resolved_at = now(),
           resolution = left(CASE _action WHEN 'hide' THEN 'Content hidden: ' WHEN 'remove' THEN 'Content removed: ' ELSE '' END || why, 1000)
     WHERE content_type = _type AND content_id = _id AND status IN ('pending', 'reviewed') AND (_report IS NULL OR id = _report OR _action IN ('hide', 'remove'));
    GET DIAGNOSTICS n = ROW_COUNT;
    IF _action IN ('dismiss', 'resolve') AND _report IS NOT NULL AND n = 0 THEN RAISE EXCEPTION 'That report is already closed or does not belong to this item'; END IF;
  END IF;
  PERFORM set_config('contriver.moderation_handled', '0', true);

  INSERT INTO public.content_moderation_log (content_type, content_id, action, reason, report_id, actor_id, owner_id, status_before, status_after)
  VALUES (_type, _id, _action, why, _report, uid, owner, before_s, after_s);
  PERFORM public.admin_i_log('moderation.' || _type || '.' || _action, _type, _id::text, owner, why,
                             jsonb_build_object('moderation_status', before_s), jsonb_build_object('moderation_status', after_s, 'reports_closed', n));

  -- tell the owner what happened to their content (never who reported it)
  IF owner IS NOT NULL AND _action IN ('hide', 'remove', 'restore') THEN
    PERFORM public.admin_i_notify(owner,
      CASE _action WHEN 'hide' THEN 'Your ' || label || ' was hidden' WHEN 'remove' THEN 'Your ' || label || ' was removed' ELSE 'Your ' || label || ' is visible again' END,
      CASE _action WHEN 'restore' THEN 'A moderator reviewed your ' || label || ' and restored it.' ELSE 'A moderator ' || CASE _action WHEN 'hide' THEN 'hid' ELSE 'removed' END || ' your ' || label || '. Reason: ' || left(why, 300) END);
  END IF;
  RETURN jsonb_build_object('ok', true, 'content_type', _type, 'content_id', _id, 'action', _action, 'moderation_status', after_s, 'reports_closed', n);
END $$;
REVOKE ALL ON FUNCTION public.admin_moderate_content(text, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_moderate_content(text, uuid, text, text, uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- ROLLBACK NOTES (nothing here deletes user data; run only if you must undo this migration)
--   Maintenance:  DROP TRIGGER aa_maintenance_gate ON <each table listed in section 1>;  DROP FUNCTION enforce_maintenance_write, platform_assert_writable.
--   Moderation:   DROP POLICY "Moderated content is hidden" ON posts, shorts, comments, ideas, mentor_stories;  DROP TRIGGER trg_protect_moderation ON the same tables.
--                 Hidden / removed rows stay in the tables with moderation_status set; set it back to 'none' first if you want them visible again.
--   Email:        DROP TRIGGER email_from_notification ON notifications;  email_outbox may be kept (it only holds queue rows).
--   Admin access: functions admin_grant_admin / admin_suspend_admin / admin_reinstate_admin / admin_revoke_admin can be dropped; the old
--                 admin_set_user_role / admin_remove_admin must then be restored from migration 20260926100000_admin_platform.sql.
--   The audit log and content_moderation_log are append-only by design and are never dropped.
-- ---------------------------------------------------------------------------------------------------
