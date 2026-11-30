-- Mentor availability that stays put, and instant mentor session-request alerts. EXTENDS the existing mentor booking system and notification table; no second system.
--
-- 1. PERSISTENT AVAILABILITY. The status is the existing column mentors.availability. Audit result: nothing in the database (no cron job, trigger, or function) and nothing in the app ever
--    rewrote it on a schedule or on login; it only changed when a mentor saved it. What was fragile: it travelled with the big "Save settings" button (so a stale form could overwrite it)
--    and there was a third, confusing "busy" value. Now:
--      * two states only: 'available' | 'unavailable' ('busy' rows were already bookable, so they become 'available'; nothing else about them changes)
--      * it changes ONLY through mentor_set_availability_status() (an explicit act by that mentor); the direct column write is closed, so no other save can touch it
--      * mentors.availability_updated_at records when it last changed (informational)
--      * the server refuses new session bookings AND new guidance/mentorship requests while 'unavailable'; accepted and scheduled sessions are untouched
--    Weekly hours, time off, buffers, notice, time zones and conflict checks are not changed: a booking needs BOTH an available status AND a free slot inside the hours.
-- 2. SESSION-REQUEST ALERTS. A new pending booking creates ONE notification of type 'mentor_session_request_received' for that mentor (idempotent per request via a unique key), carrying the
--    student, time, length and format. mentor_request_badge() returns the real counts for the sidebar; mentor_mark_requests_seen() marks request notifications read without changing a request's status.
--    Existing lifecycle notifications (accept, reject, cancel/withdraw, propose time, answer to a proposal) are unchanged and keep their history.
-- Idempotent, backward compatible, non-destructive. Pitch Studio, CIOS and AI Control are not touched.
-- Rollback: DROP FUNCTION mentor_set_availability_status, mentor_request_badge, mentor_mark_requests_seen, mentor_i_request_alert; DROP TRIGGER trg_mentor_request_alert ON mentor_sessions;
--           ALTER TABLE mentors DROP COLUMN availability_updated_at; ALTER TABLE notifications DROP COLUMN data, DROP COLUMN dedupe_key; GRANT UPDATE (availability) ON mentors TO authenticated;

-- ---- 1. availability ---------------------------------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.mentors ADD COLUMN IF NOT EXISTS availability_updated_at timestamptz;
UPDATE public.mentors SET availability = 'available' WHERE availability = 'busy';

CREATE OR REPLACE FUNCTION public.mentor_i_validate_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.mentor_i_tz_ok(NEW.timezone) THEN RAISE EXCEPTION 'Unknown time zone: %', NEW.timezone USING ERRCODE = '22023'; END IF;
  IF NEW.session_formats IS NULL OR cardinality(NEW.session_formats) = 0 OR NOT (NEW.session_formats <@ ARRAY['video','audio']) THEN
    RAISE EXCEPTION 'Session formats must be video and/or audio' USING ERRCODE = '22023'; END IF;
  IF NEW.session_durations IS NULL OR cardinality(NEW.session_durations) = 0 OR NOT (NEW.session_durations <@ ARRAY[15,30,45,60,90,120]) THEN
    RAISE EXCEPTION 'Session durations must be chosen from 15, 30, 45, 60, 90 or 120 minutes' USING ERRCODE = '22023'; END IF;
  IF NEW.default_duration IS NOT NULL AND NOT (NEW.default_duration = ANY (NEW.session_durations)) THEN
    IF TG_OP = 'UPDATE' AND NEW.session_durations IS DISTINCT FROM OLD.session_durations AND NEW.default_duration IS NOT DISTINCT FROM OLD.default_duration THEN
      NEW.default_duration := NULL;
    ELSE
      RAISE EXCEPTION 'The default length must be one of the lengths you offer' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.availability IS DISTINCT FROM OLD.availability) AND NEW.availability IS NOT NULL AND NEW.availability NOT IN ('available', 'unavailable') THEN
    RAISE EXCEPTION 'Availability must be available or unavailable' USING ERRCODE = '22023'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.availability IS DISTINCT FROM OLD.availability THEN NEW.availability_updated_at := now(); END IF;
  RETURN NEW;
END $$;

-- the only way a mentor changes it: an explicit call. (Column grant removed, so a settings save can never carry a stale value.)
REVOKE UPDATE (availability) ON public.mentors FROM authenticated;
CREATE OR REPLACE FUNCTION public.mentor_set_availability_status(_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  IF _status IS NULL OR _status NOT IN ('available', 'unavailable') THEN RAISE EXCEPTION 'Choose Available or Unavailable' USING ERRCODE = '22023'; END IF;
  UPDATE public.mentors SET availability = _status WHERE id = m.id RETURNING * INTO m;
  RETURN jsonb_build_object('availability', m.availability, 'updated_at', m.availability_updated_at);
END $$;
REVOKE ALL ON FUNCTION public.mentor_set_availability_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_set_availability_status(text) TO authenticated;

-- the settings the mentor sees also say when the status last changed
CREATE OR REPLACE FUNCTION public.mentor_availability_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN RETURN jsonb_build_object('availability', m.availability, 'updated_at', m.availability_updated_at); END $$;
REVOKE ALL ON FUNCTION public.mentor_availability_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_availability_status() TO authenticated;

-- guidance / mentorship requests honour the same persisted status (booking already did)
DO $$
DECLARE def text; fixed text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'mentor_create_request';
  IF def IS NOT NULL AND def NOT LIKE '%not accepting new requests right now%' THEN
    fixed := replace(def, 'IF _kind NOT IN (''guidance'', ''mentorship'') THEN RAISE EXCEPTION ''Unknown request type''; END IF;',
      'IF _kind NOT IN (''guidance'', ''mentorship'') THEN RAISE EXCEPTION ''Unknown request type''; END IF;' || E'\n  ' ||
      'IF m.availability = ''unavailable'' THEN RAISE EXCEPTION ''This mentor is not accepting new requests right now''; END IF;');
    IF fixed <> def THEN EXECUTE fixed; END IF;
  END IF;
END $$;

-- ---- 2. request alerts -------------------------------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS data jsonb;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS dedupe_key text;
DO $$ BEGIN
  ALTER TABLE public.notifications ADD CONSTRAINT notifications_data_size CHECK (data IS NULL OR pg_column_size(data) <= 2048) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_uidx ON public.notifications (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;

DO $$
DECLARE c record; def text;
BEGIN
  FOR c IN SELECT conname, pg_get_constraintdef(oid) AS d FROM pg_constraint
           WHERE conrelid = 'public.notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ '\mtype\M'
                 AND pg_get_constraintdef(oid) NOT ILIKE '%''mentor_session_request_received''%'
  LOOP
    def := replace(c.d, 'ARRAY[', 'ARRAY[''mentor_session_request_received''::text, ');
    IF def = c.d THEN def := regexp_replace(c.d, '\(([^()]*)\)\)$', '(\1, ''mentor_session_request_received''))'); END IF;
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', c.conname);
    EXECUTE format('ALTER TABLE public.notifications ADD CONSTRAINT %I %s', c.conname, def);
  END LOOP;
END $$;

-- a recipient can still change nothing but the read flag
CREATE OR REPLACE FUNCTION public.guard_notification_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
     OR NEW.type IS DISTINCT FROM OLD.type OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.message IS DISTINCT FROM OLD.message OR NEW.snippet IS DISTINCT FROM OLD.snippet
     OR NEW.target_type IS DISTINCT FROM OLD.target_type OR NEW.target_id IS DISTINCT FROM OLD.target_id
     OR NEW.data IS DISTINCT FROM OLD.data OR NEW.dedupe_key IS DISTINCT FROM OLD.dedupe_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only the read state of a notification can be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- one notification per new pending booking, created by the database in the same transaction as the booking (so it cannot be missed, and cannot be forged by a client)
CREATE OR REPLACE FUNCTION public.mentor_i_request_alert() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors; nm text; un text; av text; mins integer;
BEGIN
  IF NEW.status <> 'requested' THEN RETURN NEW; END IF;
  SELECT * INTO m FROM public.mentors WHERE id = NEW.mentor_id;
  IF NOT FOUND OR NEW.created_by IS NULL OR NEW.created_by = m.user_id THEN RETURN NEW; END IF;
  SELECT coalesce(nullif(btrim(full_name), ''), 'Someone'), username, avatar_url INTO nm, un, av FROM public.profiles WHERE id = NEW.created_by;
  mins := (extract(epoch FROM (NEW.ends_at - NEW.starts_at)) / 60)::integer;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id, data, dedupe_key)
  VALUES (m.user_id, NEW.created_by, 'mentor_session_request_received', 'New mentoring request',
          nm || ' has requested a ' || mins || '-minute mentoring session with you.', 'mentor_request', NEW.id,
          jsonb_build_object('session_id', NEW.id, 'starts_at', NEW.starts_at, 'duration_minutes', mins, 'format', NEW.format,
                             'student', jsonb_build_object('id', NEW.created_by, 'name', nm, 'username', un, 'avatar_url', av)),
          'mentor_request:' || NEW.id::text)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mentor request alert failed: %', SQLERRM;   -- an alert problem never cancels the booking
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_mentor_request_alert ON public.mentor_sessions;
CREATE TRIGGER trg_mentor_request_alert AFTER INSERT ON public.mentor_sessions FOR EACH ROW EXECUTE FUNCTION public.mentor_i_request_alert();

-- the old plain "Session request" notification is replaced by the richer one above (one alert per request, never two)
DO $$
DECLARE def text; fixed text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'mentor_book_session';
  IF def IS NOT NULL THEN
    fixed := regexp_replace(def, 'PERFORM public\.mentor_i_notify\(m\.user_id, ''mentor_session'', ''Session request'',[^;]*;', 'NULL;');
    IF fixed <> def THEN EXECUTE fixed; END IF;
  END IF;
END $$;

-- the sidebar badge: REAL counts from the database. pending_unread = requests still waiting whose alert has not been opened.
CREATE OR REPLACE FUNCTION public.mentor_request_badge() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'pending_unread',
      (SELECT count(*) FROM public.notifications n JOIN public.mentor_sessions s ON s.id = n.target_id JOIN public.mentors m ON m.id = s.mentor_id
        WHERE n.user_id = uid AND n.type = 'mentor_session_request_received' AND NOT n.is_read AND s.status = 'requested' AND m.user_id = uid)
      + (SELECT count(*) FROM public.notifications n JOIN public.mentor_requests r ON r.id = n.target_id JOIN public.mentors m ON m.id = r.mentor_id
        WHERE n.user_id = uid AND n.type = 'mentor_request' AND NOT n.is_read AND r.status = 'pending' AND m.user_id = uid),
    'pending',
      (SELECT count(*) FROM public.mentor_sessions s JOIN public.mentors m ON m.id = s.mentor_id WHERE m.user_id = uid AND s.status = 'requested')
      + (SELECT count(*) FROM public.mentor_requests r JOIN public.mentors m ON m.id = r.mentor_id WHERE m.user_id = uid AND r.status = 'pending'));
END $$;
REVOKE ALL ON FUNCTION public.mentor_request_badge() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_request_badge() TO authenticated;

-- opening the requests page (or one request) marks the alerts read. The request itself stays pending.
CREATE OR REPLACE FUNCTION public.mentor_mark_requests_seen(_target uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); n integer;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  UPDATE public.notifications SET is_read = true
   WHERE user_id = uid AND NOT is_read AND type IN ('mentor_session_request_received', 'mentor_request') AND (_target IS NULL OR target_id = _target);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.mentor_mark_requests_seen(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_mark_requests_seen(uuid) TO authenticated;
