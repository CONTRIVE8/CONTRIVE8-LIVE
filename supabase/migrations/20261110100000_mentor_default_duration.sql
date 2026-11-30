-- Mentor "default session length". The lengths a mentor offers (session_durations), the buffer, the minimum notice, weekly hours,
-- time off / extra hours, per-length slot generation and the server-side overlap + length checks already exist; this adds the one missing setting:
-- which length is pre-selected when a student opens the booking form.
-- Backward compatible: nullable column; NULL means "the shortest length they offer".
ALTER TABLE public.mentors ADD COLUMN IF NOT EXISTS default_duration integer;

CREATE OR REPLACE FUNCTION public.mentor_i_validate_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.mentor_i_tz_ok(NEW.timezone) THEN RAISE EXCEPTION 'Unknown time zone: %', NEW.timezone USING ERRCODE = '22023'; END IF;
  IF NEW.session_formats IS NULL OR cardinality(NEW.session_formats) = 0 OR NOT (NEW.session_formats <@ ARRAY['video','audio']) THEN
    RAISE EXCEPTION 'Session formats must be video and/or audio' USING ERRCODE = '22023'; END IF;
  IF NEW.session_durations IS NULL OR cardinality(NEW.session_durations) = 0 OR NOT (NEW.session_durations <@ ARRAY[15,30,45,60,90,120]) THEN
    RAISE EXCEPTION 'Session durations must be chosen from 15, 30, 45, 60, 90 or 120 minutes' USING ERRCODE = '22023'; END IF;
  -- the default must be one of the lengths on offer; if the mentor stops offering it, fall back to "shortest offered" instead of failing the save
  IF NEW.default_duration IS NOT NULL AND NOT (NEW.default_duration = ANY (NEW.session_durations)) THEN
    IF TG_OP = 'UPDATE' AND NEW.session_durations IS DISTINCT FROM OLD.session_durations AND NEW.default_duration IS NOT DISTINCT FROM OLD.default_duration THEN
      NEW.default_duration := NULL;
    ELSE
      RAISE EXCEPTION 'The default length must be one of the lengths you offer' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.availability IS DISTINCT FROM OLD.availability) AND NEW.availability IS NOT NULL AND NEW.availability NOT IN ('available', 'busy', 'unavailable') THEN
    RAISE EXCEPTION 'Availability must be available, busy or unavailable' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END $$;

GRANT UPDATE (default_duration) ON public.mentors TO authenticated;

-- the public mentor card carries the effective default (the chosen one, else the shortest offered)
CREATE OR REPLACE FUNCTION public.mentor_i_card(m public.mentors) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', m.id, 'user_id', m.user_id, 'name', coalesce(nullif(btrim(p.full_name), ''), 'CONTRIVER mentor'), 'username', p.username,
    'avatar_url', p.avatar_url, 'headline', p.headline, 'location', p.location, 'bio', m.bio, 'expertise', to_jsonb(m.expertise), 'specialization', m.specialization,
    'years_experience', m.years_experience, 'rating', CASE WHEN m.total_reviews > 0 THEN m.rating END, 'total_reviews', m.total_reviews,
    'availability', m.availability, 'accepts_guidance', m.accepts_guidance,
    'accepts_mentees', m.accepts_mentees AND (m.max_active_mentees IS NULL OR (SELECT count(*) FROM public.mentorships x WHERE x.mentor_id = m.id AND x.status = 'active') < m.max_active_mentees),
    'bookable', m.direct_booking AND m.availability <> 'unavailable' AND EXISTS (SELECT 1 FROM public.mentor_availability a WHERE a.mentor_id = m.id),
    'session_formats', to_jsonb(m.session_formats), 'session_durations', to_jsonb(m.session_durations),
    'default_duration', CASE WHEN m.default_duration = ANY (m.session_durations) THEN m.default_duration ELSE (SELECT min(d) FROM unnest(m.session_durations) d) END,
    'timezone', m.timezone, 'verified', m.is_verified)
  FROM public.profiles p WHERE p.id = m.user_id
$$;


-- The booking notifications now say how long the session is, so the mentor sees the agreed length before opening the request.
-- (Same checks as before: length on offer, hours, overlap with confirmed sessions, buffer, notice, advisory lock + exclusion constraint.)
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
    PERFORM public.mentor_i_notify(m.user_id, 'mentor_session', 'New session booked', nm || ' booked "' || btrim(_title) || '" (' || _duration || ' min).', 'mentor_session', sid);
    PERFORM public.mentor_i_notify(uid, 'mentor_session', 'Session confirmed', 'Your ' || _duration || '-minute session "' || btrim(_title) || '" is confirmed.', 'mentor_session', sid);
  ELSE
    PERFORM public.mentor_i_notify(m.user_id, 'mentor_session', 'Session request', nm || ' asked for a ' || _duration || '-minute session: "' || btrim(_title) || '".', 'mentor_session', sid);
  END IF;
  RETURN jsonb_build_object('id', sid, 'status', st);
EXCEPTION WHEN exclusion_violation THEN
  RAISE EXCEPTION 'That time was just taken. Please pick another slot.' USING ERRCODE = '23P01';
END $$;
