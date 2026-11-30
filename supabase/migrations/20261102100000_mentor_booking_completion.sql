-- =====================================================================================================
-- MENTOR BOOKING, COMPLETED
-- =====================================================================================================
-- Inspected first. The mentor platform (20260925100000) already has: weekly hours, generated slots, atomic booking behind an advisory lock
-- plus a database EXCLUDE constraint against overlapping confirmed sessions, approve / decline, cancel, reschedule, LiveKit meeting
-- authorisation, reminders, reviews. This migration adds ONLY what was missing:
--
--   ROOT CAUSE of the disabled "Book a Session" button: the screen disabled the button whenever the mentor had no weekly-hours rows
--   (a newly approved mentor has none), and mentor_available_slots() also answered "not bookable" when the old direct_booking flag was off,
--   although direct_booking stopped mattering for bookings in 20261021100000. Nobody could look at the options or understand why.
--   Fix: the button is always usable; mentor_available_slots() now says WHY there are no times (reason + settings) and the dialog explains it.
--
--   1. Date-specific availability: extra one-off hours, and time off / breaks / holidays (a date, a date range, or a time range).
--      Slots are generated from weekly hours + extras - blocks - confirmed sessions (+ buffer, notice, booking window). Existing confirmed
--      sessions are NEVER changed by editing hours; a block reports how many sessions fall inside it instead.
--   2. Propose another time: the mentor proposes a new time for a pending request OR a confirmed session; the mentee accepts or declines.
--      Availability is re-checked when the mentee accepts. Nothing moves until they accept.
--   3. Competing requests: each request now says whether it overlaps a confirmed session and how many other pending requests want the same time.
--   4. Audit: who decided a request and when.
--   5. Notifications: identical notifications sent within a minute are collapsed (retries), plus a "room is open" notification.
--
-- Status names: the database keeps its existing names; the app labels them  requested = Pending, confirmed = Confirmed, declined = Rejected,
-- cancelled = Cancelled, completed = Completed, no_show = No-show (live / failed are extra, internal states).
-- Safe to run more than once. Nothing is dropped. Rollback notes are at the bottom.
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Date-specific availability and time off
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mentor_availability_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mentor_id uuid NOT NULL REFERENCES public.mentors(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('extra', 'block')),                 -- extra = one-off hours on one date; block = time off / break / holiday
  from_date date NOT NULL,
  to_date date NOT NULL,
  start_minute integer CHECK (start_minute IS NULL OR start_minute BETWEEN 0 AND 1439),   -- minutes after midnight in the MENTOR's time zone
  end_minute integer CHECK (end_minute IS NULL OR end_minute BETWEEN 1 AND 1440),
  note text CHECK (note IS NULL OR char_length(note) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (to_date >= from_date AND to_date - from_date <= 365),
  CHECK ((start_minute IS NULL) = (end_minute IS NULL)),
  CHECK (start_minute IS NULL OR end_minute > start_minute),
  CHECK (kind = 'block' OR (start_minute IS NOT NULL AND from_date = to_date))        -- an extra is always one date with hours
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentor_overrides_same ON public.mentor_availability_overrides (mentor_id, kind, from_date, to_date, coalesce(start_minute, -1), coalesce(end_minute, -1));
CREATE INDEX IF NOT EXISTS idx_mentor_overrides_mentor ON public.mentor_availability_overrides (mentor_id, to_date);
ALTER TABLE public.mentor_availability_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mentor_availability_overrides FROM anon, authenticated;       -- every read and write goes through the functions below

CREATE OR REPLACE FUNCTION public.mentor_i_has_hours(_mentor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.mentor_availability a WHERE a.mentor_id = _mentor)
      OR EXISTS (SELECT 1 FROM public.mentor_availability_overrides o WHERE o.mentor_id = _mentor AND o.kind = 'extra' AND o.to_date >= current_date - 1)
$$;

-- the directory card, the directory "open" filter and the mentor's own dashboard count extra dates as availability too
DO $$
DECLARE fn text; oid_ oid; def text; fixed text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['mentor_i_card', 'mentor_directory', 'mentor_dashboard'] LOOP
    FOR oid_ IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = fn AND p.prokind = 'f' LOOP
      def := pg_get_functiondef(oid_);
      fixed := replace(def, 'EXISTS (SELECT 1 FROM public.mentor_availability a WHERE a.mentor_id = m.id)', 'public.mentor_i_has_hours(m.id)');
      fixed := replace(fixed, 'EXISTS (SELECT 1 FROM public.mentor_availability WHERE mentor_id = m.id)', 'public.mentor_i_has_hours(m.id)');
      IF fixed <> def THEN EXECUTE fixed; END IF;
    END LOOP;
  END LOOP;
END $$;

-- Bookable start times for one duration: weekly hours + one-off extra hours, minus time off, minus confirmed / live sessions (and their buffer),
-- at least `min_notice_hours` from now and inside the booking window. Times are computed per date in the mentor's zone, so daylight saving is right.
CREATE OR REPLACE FUNCTION public.mentor_i_slots(_mentor_id uuid, _from date, _to date, _duration integer)
RETURNS SETOF timestamptz LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors; d date; r record; t integer; s timestamptz; local_ts timestamp; lo timestamptz; hi timestamptz; acc timestamptz[] := '{}';
BEGIN
  SELECT * INTO m FROM public.mentors WHERE id = _mentor_id AND is_verified;
  IF NOT FOUND OR m.availability = 'unavailable' THEN RETURN; END IF;
  lo := now() + make_interval(hours => m.min_notice_hours);
  hi := now() + make_interval(days => m.booking_window_days);
  FOR d IN SELECT g::date FROM generate_series(_from::timestamp, _to::timestamp, interval '1 day') g LOOP
    FOR r IN
      SELECT x.start_minute, x.end_minute FROM (
        SELECT a.start_minute, a.end_minute FROM public.mentor_availability a WHERE a.mentor_id = m.id AND a.weekday = extract(dow FROM d)::integer
        UNION ALL
        SELECT o.start_minute, o.end_minute FROM public.mentor_availability_overrides o WHERE o.mentor_id = m.id AND o.kind = 'extra' AND o.from_date = d
      ) x ORDER BY x.start_minute
    LOOP
      t := r.start_minute;
      WHILE t + _duration <= r.end_minute LOOP
        local_ts := d::timestamp + make_interval(mins => t);
        s := local_ts AT TIME ZONE m.timezone;
        -- a local time skipped by a clock change doesn't exist: the round trip tells us
        IF (s AT TIME ZONE m.timezone) = local_ts AND s >= lo AND s <= hi
           AND NOT EXISTS (SELECT 1 FROM public.mentor_availability_overrides o
                           WHERE o.mentor_id = m.id AND o.kind = 'block' AND d BETWEEN o.from_date AND o.to_date
                             AND (o.start_minute IS NULL OR (t < o.end_minute AND t + _duration > o.start_minute)))
           AND NOT EXISTS (SELECT 1 FROM public.mentor_sessions x WHERE x.mentor_id = m.id AND x.status IN ('confirmed', 'live')
                           AND tstzrange(x.starts_at - make_interval(mins => m.buffer_minutes), x.ends_at + make_interval(mins => m.buffer_minutes), '[)')
                               && tstzrange(s, s + make_interval(mins => _duration), '[)')) THEN
          acc := acc || s;
        END IF;
        t := t + _duration + m.buffer_minutes;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN QUERY SELECT DISTINCT u FROM unnest(acc) u ORDER BY 1;
END $$;

-- The public answer. Never an exception for "no times": it says WHY, so the screen can explain instead of disabling the button.
--   reason: null (there are times) | own | not_accepting | unavailable | no_hours | none_in_range
CREATE OR REPLACE FUNCTION public.mentor_available_slots(_mentor_id uuid, _from date, _to date, _duration integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); m public.mentors; slots jsonb; hours boolean; why text; ok boolean := true;
BEGIN
  SELECT * INTO m FROM public.mentors WHERE id = _mentor_id AND is_verified;
  IF NOT FOUND THEN RAISE EXCEPTION 'That mentor is not available'; END IF;
  IF _to < _from OR _to - _from > 31 THEN RAISE EXCEPTION 'Choose a range of at most 31 days'; END IF;
  IF NOT (_duration = ANY (m.session_durations)) THEN RAISE EXCEPTION 'This mentor does not offer % minute sessions', _duration; END IF;
  hours := public.mentor_i_has_hours(m.id);
  IF m.user_id = uid THEN ok := false; why := 'own';
  ELSIF public.mentor_i_blocked(m.user_id, uid) THEN ok := false; why := 'not_accepting';
  ELSIF m.availability = 'unavailable' THEN ok := false; why := 'unavailable';
  END IF;
  slots := CASE WHEN ok THEN coalesce((SELECT jsonb_agg(s ORDER BY s) FROM public.mentor_i_slots(m.id, _from, _to, _duration) s), '[]'::jsonb) ELSE '[]'::jsonb END;
  IF ok AND NOT hours THEN why := 'no_hours';
  ELSIF ok AND jsonb_array_length(slots) = 0 THEN why := 'none_in_range';
  END IF;
  RETURN jsonb_build_object('timezone', m.timezone, 'bookable', ok, 'duration', _duration, 'slots', slots, 'reason', why, 'has_hours', hours,
    'min_notice_hours', m.min_notice_hours, 'booking_window_days', m.booking_window_days, 'buffer_minutes', m.buffer_minutes,
    'formats', to_jsonb(m.session_formats), 'durations', to_jsonb(m.session_durations));
END $$;

-- ---- time off / extra hours: add, remove, list --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_i_hhmm(_t text) RETURNS integer
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE h integer; mi integer;
BEGIN
  IF _t IS NULL OR _t !~ '^\d{1,2}:\d{2}$' THEN RAISE EXCEPTION 'Times must look like 09:30' USING ERRCODE = '22023'; END IF;
  h := split_part(_t, ':', 1)::integer; mi := split_part(_t, ':', 2)::integer;
  IF mi > 59 OR h > 24 OR (h = 24 AND mi > 0) THEN RAISE EXCEPTION 'Times must look like 09:30' USING ERRCODE = '22023'; END IF;
  RETURN h * 60 + mi;
END $$;

CREATE OR REPLACE FUNCTION public.mentor_add_override(_kind text, _from date, _to date DEFAULT NULL, _start text DEFAULT NULL, _end text DEFAULT NULL, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); s integer; e integer; today date; affected integer := 0; oid uuid; note text := nullif(btrim(coalesce(_note, '')), ''); upto date := coalesce(_to, _from);
BEGIN
  IF _kind IS NULL OR _kind NOT IN ('extra', 'block') THEN RAISE EXCEPTION 'Choose extra hours or time off'; END IF;
  IF _from IS NULL THEN RAISE EXCEPTION 'Choose a date'; END IF;
  IF upto < _from THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  IF upto - _from > 365 THEN RAISE EXCEPTION 'Choose at most a year at a time'; END IF;
  today := (now() AT TIME ZONE m.timezone)::date;
  IF upto < today THEN RAISE EXCEPTION 'That date has already passed'; END IF;
  IF note IS NOT NULL AND char_length(note) > 200 THEN RAISE EXCEPTION 'The note is too long (200 characters at most)'; END IF;
  IF (_start IS NULL) <> (_end IS NULL) THEN RAISE EXCEPTION 'Give both a start and an end time, or neither'; END IF;
  IF _start IS NOT NULL THEN
    s := public.mentor_i_hhmm(_start); e := public.mentor_i_hhmm(_end);
    IF e <= s OR s >= 1440 THEN RAISE EXCEPTION 'The end time must be after the start time'; END IF;
  END IF;
  IF _kind = 'extra' THEN
    IF s IS NULL THEN RAISE EXCEPTION 'Extra hours need a start and an end time'; END IF;
    IF upto <> _from THEN RAISE EXCEPTION 'Extra hours are for one date'; END IF;
    IF _from < today THEN RAISE EXCEPTION 'That date has already passed'; END IF;
  END IF;
  IF (SELECT count(*) FROM public.mentor_availability_overrides WHERE mentor_id = m.id AND to_date >= today) >= 200 THEN RAISE EXCEPTION 'You have 200 upcoming exceptions. Remove some first.'; END IF;
  INSERT INTO public.mentor_availability_overrides (mentor_id, kind, from_date, to_date, start_minute, end_minute, note) VALUES (m.id, _kind, _from, upto, s, e, note) RETURNING id INTO oid;
  IF _kind = 'block' THEN
    -- information only: sessions already agreed inside the blocked time are NOT touched
    SELECT count(*) INTO affected FROM public.mentor_sessions x
     WHERE x.mentor_id = m.id AND x.status IN ('confirmed', 'live', 'requested') AND x.ends_at > now()
       AND (x.starts_at AT TIME ZONE m.timezone)::date BETWEEN _from AND upto
       AND (s IS NULL OR ((extract(hour FROM x.starts_at AT TIME ZONE m.timezone) * 60 + extract(minute FROM x.starts_at AT TIME ZONE m.timezone)) < e
                          AND (extract(hour FROM x.ends_at AT TIME ZONE m.timezone) * 60 + extract(minute FROM x.ends_at AT TIME ZONE m.timezone)) > s));
  END IF;
  RETURN jsonb_build_object('id', oid, 'affected_sessions', affected);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'You already added exactly this';
END $$;

CREATE OR REPLACE FUNCTION public.mentor_remove_override(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  DELETE FROM public.mentor_availability_overrides WHERE id = _id AND mentor_id = m.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Not found'; END IF;
  RETURN jsonb_build_object('removed', true);
END $$;

CREATE OR REPLACE FUNCTION public.mentor_list_overrides() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'kind', o.kind, 'from_date', o.from_date, 'to_date', o.to_date, 'note', o.note,
      'start', CASE WHEN o.start_minute IS NULL THEN NULL ELSE to_char(make_interval(mins => o.start_minute), 'HH24:MI') END,
      'end', CASE WHEN o.end_minute IS NULL THEN NULL WHEN o.end_minute = 1440 THEN '24:00' ELSE to_char(make_interval(mins => o.end_minute), 'HH24:MI') END)
    ORDER BY o.from_date, o.start_minute NULLS FIRST)
    FROM public.mentor_availability_overrides o WHERE o.mentor_id = m.id AND o.to_date >= (now() AT TIME ZONE m.timezone)::date), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 2. Propose another time
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.mentor_sessions
  ADD COLUMN IF NOT EXISTS proposed_starts_at timestamptz,
  ADD COLUMN IF NOT EXISTS proposed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS proposal_note text,
  ADD COLUMN IF NOT EXISTS proposed_at timestamptz,
  ADD COLUMN IF NOT EXISTS decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'mentor_sessions_proposal_note_len') THEN
    ALTER TABLE public.mentor_sessions ADD CONSTRAINT mentor_sessions_proposal_note_len CHECK (proposal_note IS NULL OR char_length(proposal_note) <= 500) NOT VALID;
  END IF;
END $$;

-- audit + housekeeping on every change: who decided and when; a proposal never outlives the change it was about
CREATE OR REPLACE FUNCTION public.mentor_i_session_audit() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status = 'requested' AND NEW.status IN ('confirmed', 'declined') THEN
    NEW.decided_at := now(); NEW.decided_by := auth.uid();
  END IF;
  IF NEW.proposed_starts_at IS NOT NULL
     AND (NEW.status NOT IN ('requested', 'confirmed')
          OR ((NEW.status IS DISTINCT FROM OLD.status OR NEW.starts_at IS DISTINCT FROM OLD.starts_at) AND NEW.proposed_starts_at IS NOT DISTINCT FROM OLD.proposed_starts_at)) THEN
    NEW.proposed_starts_at := NULL; NEW.proposed_by := NULL; NEW.proposal_note := NULL; NEW.proposed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_mentor_session_zaudit ON public.mentor_sessions;
CREATE TRIGGER trg_mentor_session_zaudit BEFORE UPDATE ON public.mentor_sessions FOR EACH ROW EXECUTE FUNCTION public.mentor_i_session_audit();

-- the mentor suggests another time for a waiting request OR a confirmed session. Nothing moves until the mentee accepts.
CREATE OR REPLACE FUNCTION public.mentor_propose_time(_session_id uuid, _new_starts_at timestamptz, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m public.mentors := public.mentor_i_me(); s public.mentor_sessions; dur interval; note text := nullif(btrim(coalesce(_note, '')), ''); p record; msg text;
BEGIN
  IF note IS NOT NULL AND char_length(note) > 500 THEN RAISE EXCEPTION 'Note is too long (500 characters at most)'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-book:' || m.id::text, 0));
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id AND mentor_id = m.id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF s.status NOT IN ('requested', 'confirmed') THEN RAISE EXCEPTION 'This session is already %', s.status USING ERRCODE = '55000'; END IF;
  IF s.status = 'confirmed' AND s.starts_at < now() THEN RAISE EXCEPTION 'This session has already started' USING ERRCODE = '55000'; END IF;
  IF _new_starts_at IS NULL OR _new_starts_at < now() + interval '5 minutes' THEN RAISE EXCEPTION 'Pick a time in the future'; END IF;
  IF _new_starts_at > now() + interval '365 days' THEN RAISE EXCEPTION 'Pick a time within the next year'; END IF;
  IF _new_starts_at = s.starts_at THEN RAISE EXCEPTION 'That is the time already booked'; END IF;
  dur := s.ends_at - s.starts_at;
  IF EXISTS (SELECT 1 FROM public.mentor_sessions x WHERE x.mentor_id = m.id AND x.id <> s.id AND x.status IN ('confirmed', 'live')
             AND tstzrange(x.starts_at - make_interval(mins => m.buffer_minutes), x.ends_at + make_interval(mins => m.buffer_minutes), '[)') && tstzrange(_new_starts_at, _new_starts_at + dur, '[)')) THEN
    RAISE EXCEPTION 'That overlaps another confirmed session' USING ERRCODE = '23P01'; END IF;
  UPDATE public.mentor_sessions SET proposed_starts_at = _new_starts_at, proposed_by = m.user_id, proposal_note = note, proposed_at = now() WHERE id = s.id;
  PERFORM public.mentor_i_log(s.id, m.user_id, 'proposed', jsonb_build_object('from', s.starts_at, 'to', _new_starts_at));
  msg := coalesce(public.mentor_i_person(m.user_id)->>'name', 'Your mentor') || ' suggested ' || to_char(_new_starts_at AT TIME ZONE m.timezone, 'Dy DD Mon, HH24:MI') || ' (' || m.timezone || ') for "' || s.title || '".' || coalesce(' ' || note, '');
  FOR p IN SELECT user_id FROM public.mentor_session_participants WHERE session_id = s.id AND role = 'participant' AND status = 'accepted' LOOP
    PERFORM public.mentor_i_notify(p.user_id, 'mentor_session', 'New time suggested', msg, 'mentor_session', s.id);
  END LOOP;
  RETURN jsonb_build_object('id', s.id, 'status', s.status, 'proposed_starts_at', _new_starts_at);
END $$;

-- the mentee answers. Accepting re-checks the mentor's calendar at that moment; declining leaves a confirmed session as it was.
CREATE OR REPLACE FUNCTION public.mentor_respond_proposal(_session_id uuid, _accept boolean, _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; m public.mentors; dur interval; note text := nullif(btrim(coalesce(_note, '')), ''); mu uuid; res text; who text;
BEGIN
  IF note IS NOT NULL AND char_length(note) > 500 THEN RAISE EXCEPTION 'Note is too long (500 characters at most)'; END IF;
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.user_id = uid AND p.role = 'participant' AND p.status = 'accepted') THEN
    RAISE EXCEPTION 'Session not found'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mentor-book:' || s.mentor_id::text, 0));
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  SELECT * INTO m FROM public.mentors WHERE id = s.mentor_id;
  mu := m.user_id;
  IF s.proposed_starts_at IS NULL OR s.status NOT IN ('requested', 'confirmed') THEN RAISE EXCEPTION 'There is no new time waiting for your answer' USING ERRCODE = '55000'; END IF;
  who := coalesce(public.mentor_i_person(uid)->>'name', 'The student');
  IF _accept THEN
    IF s.proposed_starts_at < now() + interval '5 minutes' THEN RAISE EXCEPTION 'That time has passed. Please ask for another time.' USING ERRCODE = '55000'; END IF;
    dur := s.ends_at - s.starts_at;
    IF EXISTS (SELECT 1 FROM public.mentor_sessions x WHERE x.mentor_id = m.id AND x.id <> s.id AND x.status IN ('confirmed', 'live')
               AND tstzrange(x.starts_at - make_interval(mins => m.buffer_minutes), x.ends_at + make_interval(mins => m.buffer_minutes), '[)') && tstzrange(s.proposed_starts_at, s.proposed_starts_at + dur, '[)')) THEN
      RAISE EXCEPTION 'That time is no longer free. Please message your mentor for another one.' USING ERRCODE = '23P01'; END IF;
    UPDATE public.mentor_sessions SET starts_at = s.proposed_starts_at, ends_at = s.proposed_starts_at + dur, status = 'confirmed',
           meeting_room = coalesce(meeting_room, public.mentor_i_new_room()),
           proposed_starts_at = NULL, proposed_by = NULL, proposal_note = NULL, proposed_at = NULL WHERE id = s.id;
    PERFORM public.mentor_i_log(s.id, uid, 'proposal_accepted', jsonb_build_object('starts_at', s.proposed_starts_at));
    PERFORM public.mentor_i_notify(mu, 'mentor_session', 'New time accepted', who || ' accepted the new time for "' || s.title || '". The session is confirmed.' || coalesce(' ' || note, ''), 'mentor_session', s.id);
    PERFORM public.mentor_i_notify(uid, 'mentor_session', 'Session confirmed', 'Your session "' || s.title || '" is confirmed for the new time.', 'mentor_session', s.id);
    res := 'confirmed';
  ELSE
    IF s.status = 'requested' THEN
      UPDATE public.mentor_sessions SET status = 'cancelled', cancelled_by = uid, cancel_reason = left('Declined the suggested time.' || coalesce(' ' || note, ''), 500),
             proposed_starts_at = NULL, proposed_by = NULL, proposal_note = NULL, proposed_at = NULL WHERE id = s.id;
      res := 'cancelled';
    ELSE
      UPDATE public.mentor_sessions SET proposed_starts_at = NULL, proposed_by = NULL, proposal_note = NULL, proposed_at = NULL WHERE id = s.id;
      res := 'confirmed';
    END IF;
    PERFORM public.mentor_i_log(s.id, uid, 'proposal_declined', '{}');
    PERFORM public.mentor_i_notify(mu, 'mentor_session', 'New time declined', who || ' declined the suggested time for "' || s.title || '".' || CASE WHEN res = 'confirmed' THEN ' The original time stands.' ELSE ' The request was closed.' END || coalesce(' ' || note, ''), 'mentor_session', s.id);
  END IF;
  RETURN jsonb_build_object('id', s.id, 'status', res);
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'That time is no longer free. Please message your mentor for another one.' USING ERRCODE = '23P01';
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 3. What the screens receive for a session: proposal, conflicts, decision details
-- ---------------------------------------------------------------------------------------------------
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
    'proposal', CASE WHEN s.proposed_starts_at IS NULL THEN NULL ELSE jsonb_build_object('starts_at', s.proposed_starts_at, 'ends_at', s.proposed_starts_at + (s.ends_at - s.starts_at),
                     'by', s.proposed_by, 'note', s.proposal_note, 'at', s.proposed_at) END,
    'can_answer_proposal', s.proposed_starts_at IS NOT NULL AND s.status IN ('requested', 'confirmed')
                           AND EXISTS (SELECT 1 FROM public.mentor_session_participants p WHERE p.session_id = s.id AND p.user_id = _uid AND p.role = 'participant' AND p.status = 'accepted'),
    'conflicts_with_confirmed', s.status = 'requested' AND EXISTS (SELECT 1 FROM public.mentor_sessions x WHERE x.mentor_id = s.mentor_id AND x.id <> s.id AND x.status IN ('confirmed', 'live')
                           AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(s.starts_at, s.ends_at, '[)')),
    'competing_requests', CASE WHEN s.status = 'requested' THEN (SELECT count(*) FROM public.mentor_sessions x WHERE x.mentor_id = s.mentor_id AND x.id <> s.id AND x.status = 'requested'
                           AND x.starts_at >= now() AND tstzrange(x.starts_at, x.ends_at, '[)') && tstzrange(s.starts_at, s.ends_at, '[)')) ELSE 0 END,
    'decided_at', s.decided_at, 'cancelled_by', s.cancelled_by,
    'feedback_given', EXISTS (SELECT 1 FROM public.mentor_feedback f WHERE f.session_id = s.id))
  FROM public.mentors m WHERE m.id = s.mentor_id
$$;

-- ---------------------------------------------------------------------------------------------------
-- 4. Notifications: collapse retries, and tell people when the room opens
-- ---------------------------------------------------------------------------------------------------
-- an identical notification (same person, kind, target, title and text) sent within a minute of the last one is a retry, not a new event
CREATE OR REPLACE FUNCTION public.mentor_i_notify(_to uuid, _type text, _title text, _message text, _target_type text, _target_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _to IS NULL THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = _to AND n.type = _type AND n.title = _title AND n.message = left(_message, 300)
             AND n.target_id IS NOT DISTINCT FROM _target_id AND n.created_at > now() - interval '60 seconds') THEN RETURN; END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id)
  VALUES (_to, CASE WHEN auth.uid() = _to THEN NULL ELSE auth.uid() END, _type, _title, left(_message, 300), _target_type, _target_id);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mentor notification failed: %', SQLERRM;
END $$;

-- "starts within the hour" and "the room is open", once per person per session (created when the person opens the app)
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
  FOR s IN SELECT x.id, x.title FROM public.mentor_sessions x JOIN public.mentor_session_participants p ON p.session_id = x.id AND p.user_id = _uid AND p.status = 'accepted'
           WHERE x.status IN ('confirmed', 'live') AND now() BETWEEN x.starts_at - interval '10 minutes' AND x.ends_at
             AND NOT EXISTS (SELECT 1 FROM public.mentor_session_events e WHERE e.session_id = x.id AND e.user_id = _uid AND e.event = 'room_open') LOOP
    PERFORM public.mentor_i_log(s.id, _uid, 'room_open', '{}');
    INSERT INTO public.notifications (user_id, type, title, message, target_type, target_id)
    VALUES (_uid, 'mentor_session', 'Your meeting room is open', 'You can join "' || s.title || '" now.', 'mentor_session', s.id);
  END LOOP;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'mentor reminders failed: %', SQLERRM;
END $$;

-- Reschedule: an unavailable time and an overlapping time are different problems and now say so
-- (both are 23P01; the old outer handler rewrote the first into the second).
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
  BEGIN
    UPDATE public.mentor_sessions SET starts_at = _new_starts_at, ends_at = _new_starts_at + make_interval(mins => dur), status = newstatus WHERE id = s.id;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'That overlaps another confirmed session.' USING ERRCODE = '23P01';
  END;
  PERFORM public.mentor_i_log(s.id, uid, 'rescheduled', jsonb_build_object('from', s.starts_at, 'to', _new_starts_at));
  FOR p IN SELECT user_id FROM public.mentor_session_participants WHERE session_id = s.id AND status = 'accepted' AND user_id <> uid LOOP
    PERFORM public.mentor_i_notify(p.user_id, 'mentor_session', 'Session moved', '"' || s.title || '" has a new time' || CASE WHEN newstatus = 'requested' THEN ' and needs confirmation.' ELSE '.' END, 'mentor_session', s.id);
  END LOOP;
  RETURN jsonb_build_object('id', s.id, 'status', newstatus, 'starts_at', _new_starts_at);
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 5. Access: new callable functions are listed; the helpers stay private
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('mentor_i_has_hours', 'mentor_i_hhmm', 'mentor_i_session_audit') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname IN ('mentor_add_override', 'mentor_remove_override', 'mentor_list_overrides', 'mentor_propose_time', 'mentor_respond_proposal') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
  END LOOP;
END $$;

-- rollback:  DROP TRIGGER trg_mentor_session_zaudit ON public.mentor_sessions;  DROP FUNCTION public.mentor_propose_time(uuid, timestamptz, text), public.mentor_respond_proposal(uuid, boolean, text),
--            public.mentor_add_override(text, date, date, text, text, text), public.mentor_remove_override(uuid), public.mentor_list_overrides();  (the table and the new columns are harmless to leave)
--            Re-apply 20260925100000_mentor_platform.sql to restore mentor_i_slots / mentor_available_slots / mentor_i_session_json / mentor_i_notify / mentor_i_reminders.
