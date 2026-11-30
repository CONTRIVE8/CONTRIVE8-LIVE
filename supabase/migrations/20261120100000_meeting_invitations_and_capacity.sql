-- Live meeting invitations and capacity.
--
-- ROOT CAUSE of "This session is full (1 people besides the mentor)":
--   every session copies its size limit from the mentor's `max_group_size`, which defaults to 1 and which no screen lets a mentor change.
--   The original mentee already uses that one place, so any invitation was refused.
--
-- What this migration does (all additive, safe to run twice):
--   1. Capacity is configurable. New mentors default to 4 attendees besides the mentor (the column's hard limit stays 12, the platform's
--      meeting size limit). Mentors still on the old, never-changeable default of 1 are raised to 4, and their upcoming sessions with it.
--      A mentor can lower it again in Profile > Sessions. The host can also change one session's limit from inside the meeting
--      (mentor_session_settings), never below the people already accepted or invited.
--   2. Invitations are decided person by person and say what happened to each: invited, asked the host, already in the meeting,
--      invitation already pending, no room left, or unavailable. Nothing is reported as sent unless the database stored it.
--   3. The host can allow attendees to (a) invite directly, (b) ask the host to approve, or (c) not invite at all. This extends the
--      existing `allow_invites` switch with one more column; it is not a second permission system.
--   4. Hosts can approve, reject or withdraw requests; the requester is told. Invitations expire when the meeting is over.
--   5. Invitation alerts carry who invited, the meeting, mentor, time and the invited person, and are never created twice.
--
-- The existing locking is kept: every invite / accept / approve first locks the session row (SELECT ... FOR UPDATE), so two people
-- racing for the last place are serialised and exactly one wins.
--
-- Rollback: DROP FUNCTION mentor_session_settings(uuid, integer, boolean, boolean), mentor_i_invite_alert(uuid, text, mentor_sessions, uuid, uuid, timestamptz);
--           ALTER TABLE mentor_sessions DROP COLUMN allow_invite_requests; ALTER TABLE mentors ALTER COLUMN max_group_size SET DEFAULT 1;
--           (functions mentor_session_invite / mentor_session_manage: re-run their definitions from 20260925100000_mentor_platform.sql)

-- ---- 1. columns, defaults, repair -------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.mentor_sessions ADD COLUMN IF NOT EXISTS allow_invite_requests boolean NOT NULL DEFAULT true;
ALTER TABLE public.mentors ALTER COLUMN max_group_size SET DEFAULT 4;

-- The guard stops anyone changing a session's mentor / booker / capacity. Capacity may now change, but only inside the functions
-- below, which switch on a transaction-local flag. Browsers can't update this table at all.
DO $$
DECLARE def text; patched text;
BEGIN
  SELECT pg_get_functiondef('public.mentor_i_session_guard()'::regprocedure) INTO def;
  IF def LIKE '%contrive.capacity_change%' THEN RETURN; END IF;
  patched := replace(def, 'NEW.capacity <> OLD.capacity THEN', '(NEW.capacity <> OLD.capacity AND coalesce(current_setting(''contrive.capacity_change'', true), '''') <> ''on'') THEN');
  IF patched = def THEN RAISE EXCEPTION 'mentor_i_session_guard: expected text not found'; END IF;
  EXECUTE patched;
END $$;

DO $$
BEGIN
  PERFORM set_config('contrive.capacity_change', 'on', true);
  UPDATE public.mentors SET max_group_size = 4 WHERE max_group_size = 1;
  UPDATE public.mentor_sessions SET capacity = 4 WHERE capacity < 4 AND status IN ('requested', 'confirmed', 'live') AND ends_at > now();
  PERFORM set_config('contrive.capacity_change', 'off', true);
END $$;

-- participants JSON also says who asked for each pending person (so the host sees "Asha wants to invite Ravi")
DO $$
DECLARE def text; patched text;
BEGIN
  SELECT pg_get_functiondef('public.mentor_i_session_json(public.mentor_sessions, uuid)'::regprocedure) INTO def;
  IF def LIKE '%''invited_by''%' THEN RETURN; END IF;
  patched := replace(def, '''admitted'', p.admitted)', '''admitted'', p.admitted, ''invited_by'', public.mentor_i_person(p.invited_by))');
  IF patched = def THEN RAISE EXCEPTION 'mentor_i_session_json: expected text not found'; END IF;
  EXECUTE patched;
END $$;

-- the session detail also reports the invite policy and how many places are taken (accepted + reserved by an open invitation)
DO $$
DECLARE def text; patched text;
BEGIN
  SELECT pg_get_functiondef('public.mentor_session_get(uuid)'::regprocedure) INTO def;
  IF def LIKE '%allow_invite_requests%' THEN RETURN; END IF;
  patched := replace(def, '''allow_invites'', s.allow_invites,',
    '''allow_invites'', s.allow_invites, ''allow_invite_requests'', s.allow_invite_requests, ''capacity_used'', (SELECT count(*) FROM public.mentor_session_participants q WHERE q.session_id = s.id AND q.role <> ''host'' AND q.status IN (''accepted'', ''invited'')),');
  IF patched = def THEN RAISE EXCEPTION 'mentor_session_get: expected text not found'; END IF;
  EXECUTE patched;
END $$;

-- ---- 2. one alert shape for every invitation event, never created twice -----------------------------------------------------------------------------
-- _kind: invitation (to the invitee) | invite_request (to the host) | invite_approved / invite_rejected (to the requester)
CREATE OR REPLACE FUNCTION public.mentor_i_invite_alert(_to uuid, _kind text, _s public.mentor_sessions, _actor uuid, _subject uuid, _cycle timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE mu uuid; mname text; aname text; sname text; when_txt text; ttl text; msg text;
BEGIN
  IF _to IS NULL THEN RETURN; END IF;
  SELECT m.user_id INTO mu FROM public.mentors m WHERE m.id = _s.mentor_id;
  mname := coalesce(public.mentor_i_person(mu)->>'name', 'the mentor');
  aname := coalesce(public.mentor_i_person(_actor)->>'name', 'Someone');
  sname := coalesce(public.mentor_i_person(_subject)->>'name', 'someone');
  when_txt := to_char(_s.starts_at AT TIME ZONE _s.timezone, 'Dy DD Mon, HH24:MI') || ' (' || _s.timezone || ')';
  IF _kind = 'invitation' THEN
    ttl := 'You are invited to a mentoring session';
    msg := aname || ' invited you to "' || _s.title || '" with ' || mname || ' on ' || when_txt || '.';
  ELSIF _kind = 'invite_request' THEN
    ttl := 'Approve a guest?';
    msg := aname || ' wants to invite ' || sname || ' to "' || _s.title || '" on ' || when_txt || '.';
  ELSIF _kind = 'invite_approved' THEN
    ttl := 'Your guest was approved';
    msg := mname || ' approved ' || sname || ' for "' || _s.title || '".';
  ELSIF _kind = 'invite_rejected' THEN
    ttl := 'Your guest was not approved';
    msg := mname || ' did not approve ' || sname || ' for "' || _s.title || '".';
  ELSE RETURN; END IF;
  INSERT INTO public.notifications (user_id, actor_id, type, title, message, target_type, target_id, data, dedupe_key)
  VALUES (_to, CASE WHEN _actor = _to THEN NULL ELSE _actor END, 'mentor_session', ttl, left(msg, 300), 'mentor_session', _s.id,
          jsonb_build_object('kind', _kind, 'session_id', _s.id, 'title', _s.title, 'mentor', public.mentor_i_person(mu),
                             'starts_at', _s.starts_at, 'timezone', _s.timezone, 'inviter', public.mentor_i_person(_actor), 'subject', public.mentor_i_person(_subject)),
          'mentor_invite:' || _kind || ':' || _s.id::text || ':' || coalesce(_subject::text, '') || ':' || (extract(epoch FROM coalesce(_cycle, now())) * 1000)::bigint::text)
  ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'mentor invite alert failed: %', SQLERRM;   -- an alert problem never undoes an invitation
END $$;
REVOKE ALL ON FUNCTION public.mentor_i_invite_alert(uuid, text, public.mentor_sessions, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- ---- 3. invite: decided person by person ------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mentor_session_invite(_session_id uuid, _user_ids uuid[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; v_role text; u uuid; used integer; mu uuid; added integer := 0; st text;
        res jsonb := '[]'::jsonb; r text; cur public.mentor_session_participants; ids uuid[]; ts timestamptz;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;       -- serialises racing invitations for the last place
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  v_role := public.mentor_i_session_role(s.id, uid);
  IF v_role IS NULL THEN RAISE EXCEPTION 'You are not part of this session' USING ERRCODE = '42501'; END IF;
  IF s.status NOT IN ('requested', 'confirmed', 'live') OR now() > s.ends_at + interval '15 minutes' THEN
    RAISE EXCEPTION 'This meeting has ended' USING ERRCODE = '55000'; END IF;
  IF _user_ids IS NULL OR cardinality(_user_ids) = 0 THEN RAISE EXCEPTION 'Choose at least one person'; END IF;
  SELECT array_agg(DISTINCT x) INTO ids FROM unnest(_user_ids) x WHERE x IS NOT NULL;
  IF cardinality(ids) > 12 THEN RAISE EXCEPTION 'Invite up to 12 people at a time'; END IF;
  IF v_role = 'participant' THEN
    IF s.allow_invites THEN st := 'invited';
    ELSIF s.allow_invite_requests THEN st := 'requested';           -- the host must approve first
    ELSE RAISE EXCEPTION 'You do not have permission to invite participants' USING ERRCODE = '42501'; END IF;
  ELSE st := 'invited'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = s.mentor_id;
  FOREACH u IN ARRAY ids LOOP
    IF u = uid OR u = mu THEN r := 'already_in';
    ELSIF public.mentor_i_blocked(mu, u) OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = u AND NOT coalesce(is_banned, false)) THEN r := 'unavailable';
    ELSE
      SELECT * INTO cur FROM public.mentor_session_participants WHERE session_id = s.id AND user_id = u;
      IF FOUND AND cur.status = 'accepted' THEN r := 'already_in';
      ELSIF FOUND AND (cur.status = 'invited' OR (cur.status = 'requested' AND st = 'requested')) THEN r := 'already_pending';
      ELSE
        SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status IN ('accepted', 'invited');
        IF st = 'invited' AND used >= s.capacity THEN r := 'full';
        ELSE
          ts := now();
          INSERT INTO public.mentor_session_participants (session_id, user_id, role, status, admitted, invited_by, updated_at)
          VALUES (s.id, u, 'participant', st, false, uid, ts)
          ON CONFLICT (session_id, user_id) DO UPDATE SET status = EXCLUDED.status, invited_by = EXCLUDED.invited_by, updated_at = EXCLUDED.updated_at
            WHERE public.mentor_session_participants.status IN ('declined', 'removed') OR (public.mentor_session_participants.status = 'requested' AND EXCLUDED.status = 'invited');
          added := added + 1;
          r := CASE WHEN st = 'invited' THEN 'invited' ELSE 'requested' END;
          PERFORM public.mentor_i_log(s.id, uid, CASE WHEN st = 'invited' THEN 'invited' ELSE 'invite_requested' END, jsonb_build_object('user', u));
          IF st = 'invited' THEN PERFORM public.mentor_i_invite_alert(u, 'invitation', s, uid, u, ts);
          ELSE PERFORM public.mentor_i_invite_alert(mu, 'invite_request', s, uid, u, ts); END IF;
        END IF;
      END IF;
    END IF;
    res := res || jsonb_build_object('user_id', u, 'name', coalesce(public.mentor_i_person(u)->>'name', 'Someone'), 'result', r);
  END LOOP;
  SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status IN ('accepted', 'invited');
  RETURN jsonb_build_object('added', added, 'status', st, 'results', res, 'capacity', s.capacity, 'used', used);
END $$;

-- ---- 4. answer / approve / reject / withdraw / remove ---------------------------------------------------------------------------------------------
-- _action: accept | decline (the invitee) -- cancel | approve | reject (the host) -- remove | cohost | admit | share_on | share_off
CREATE OR REPLACE FUNCTION public.mentor_session_manage(_session_id uuid, _user_id uuid, _action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; myrole text; target public.mentor_session_participants; used integer; mu uuid; ts timestamptz;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  SELECT user_id INTO mu FROM public.mentors WHERE id = s.mentor_id;
  IF _action IN ('accept', 'decline') THEN
    IF _user_id IS DISTINCT FROM uid THEN RAISE EXCEPTION 'You can only answer your own invitation' USING ERRCODE = '42501'; END IF;
    SELECT * INTO target FROM public.mentor_session_participants WHERE session_id = s.id AND user_id = uid AND status = 'invited';
    IF NOT FOUND THEN RAISE EXCEPTION 'No invitation found'; END IF;          -- a second accept finds nothing: an invitation is answered once
    IF s.status NOT IN ('requested', 'confirmed', 'live') OR now() > s.ends_at + interval '15 minutes' THEN
      RAISE EXCEPTION 'This invitation has expired because the meeting is over' USING ERRCODE = '55000'; END IF;
    IF _action = 'accept' THEN
      SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status = 'accepted';
      IF used >= s.capacity THEN RAISE EXCEPTION 'This session is full' USING ERRCODE = '53400'; END IF;
      UPDATE public.mentor_session_participants SET status = 'accepted', updated_at = now(),
        admitted = target.admitted OR NOT s.waiting_room OR coalesce(public.mentor_i_session_role(s.id, target.invited_by) IN ('host', 'cohost'), false)
      WHERE session_id = s.id AND user_id = uid;
    ELSE
      UPDATE public.mentor_session_participants SET status = 'declined', updated_at = now() WHERE session_id = s.id AND user_id = uid;
    END IF;
    PERFORM public.mentor_i_log(s.id, uid, CASE WHEN _action = 'accept' THEN 'accepted' ELSE 'declined' END, '{}');       -- (the old code built "declineed")
    PERFORM public.mentor_i_notify(mu, 'mentor_session', CASE WHEN _action = 'accept' THEN 'Invitation accepted' ELSE 'Invitation declined' END,
      coalesce(public.mentor_i_person(uid)->>'name', 'A guest') || CASE WHEN _action = 'accept' THEN ' accepted' ELSE ' declined' END || ' the invitation to "' || s.title || '".', 'mentor_session', s.id);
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
    IF s.status NOT IN ('requested', 'confirmed', 'live') OR now() > s.ends_at + interval '15 minutes' THEN RAISE EXCEPTION 'This meeting has ended' USING ERRCODE = '55000'; END IF;
    SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status IN ('accepted', 'invited');
    IF used >= s.capacity THEN RAISE EXCEPTION 'This session is full' USING ERRCODE = '53400'; END IF;
    ts := now();
    UPDATE public.mentor_session_participants SET status = 'invited', admitted = true, updated_at = ts WHERE session_id = s.id AND user_id = _user_id;   -- approved by the host: no waiting room
    PERFORM public.mentor_i_invite_alert(_user_id, 'invitation', s, coalesce(target.invited_by, uid), _user_id, ts);
    IF target.invited_by IS NOT NULL AND target.invited_by <> uid THEN PERFORM public.mentor_i_invite_alert(target.invited_by, 'invite_approved', s, uid, _user_id, ts); END IF;
  ELSIF _action = 'reject' THEN
    IF target.status <> 'requested' THEN RAISE EXCEPTION 'Nothing to reject'; END IF;
    ts := now();
    UPDATE public.mentor_session_participants SET status = 'removed', updated_at = ts WHERE session_id = s.id AND user_id = _user_id;
    IF target.invited_by IS NOT NULL AND target.invited_by <> uid THEN PERFORM public.mentor_i_invite_alert(target.invited_by, 'invite_rejected', s, uid, _user_id, ts); END IF;
  ELSIF _action = 'remove' THEN
    UPDATE public.mentor_session_participants SET status = 'removed', updated_at = now() WHERE session_id = s.id AND user_id = _user_id;   -- one person leaves; the meeting carries on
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

-- ---- 5. the mentor's meeting settings: capacity and who may invite -----------------------------------------------------------------------------------
-- Host only (the mentor). Any argument left NULL stays as it is. The capacity can never go below the people already accepted or holding an open invitation.
CREATE OR REPLACE FUNCTION public.mentor_session_settings(_session_id uuid, _capacity integer DEFAULT NULL, _allow_invites boolean DEFAULT NULL, _allow_invite_requests boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.mentor_i_uid(); s public.mentor_sessions; used integer;
BEGIN
  SELECT * INTO s FROM public.mentor_sessions WHERE id = _session_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session not found'; END IF;
  IF coalesce(public.mentor_i_session_role(s.id, uid), '') <> 'host' THEN RAISE EXCEPTION 'Only the mentor can change these settings' USING ERRCODE = '42501'; END IF;
  IF s.status NOT IN ('requested', 'confirmed', 'live') OR now() > s.ends_at + interval '15 minutes' THEN RAISE EXCEPTION 'This meeting has ended' USING ERRCODE = '55000'; END IF;
  IF _capacity IS NOT NULL THEN
    IF _capacity < 1 OR _capacity > 12 THEN RAISE EXCEPTION 'The number of attendees must be between 1 and 12 (besides the mentor)'; END IF;
    SELECT count(*) INTO used FROM public.mentor_session_participants WHERE session_id = s.id AND role <> 'host' AND status IN ('accepted', 'invited');
    IF _capacity < used THEN RAISE EXCEPTION 'Already % people have joined or hold an invitation. Remove or withdraw some first.', used; END IF;
    PERFORM set_config('contrive.capacity_change', 'on', true);
    UPDATE public.mentor_sessions SET capacity = _capacity WHERE id = s.id;
    PERFORM set_config('contrive.capacity_change', 'off', true);
  END IF;
  IF _allow_invites IS NOT NULL THEN UPDATE public.mentor_sessions SET allow_invites = _allow_invites WHERE id = s.id; END IF;
  IF _allow_invite_requests IS NOT NULL THEN UPDATE public.mentor_sessions SET allow_invite_requests = _allow_invite_requests WHERE id = s.id; END IF;
  SELECT * INTO s FROM public.mentor_sessions WHERE id = s.id;
  PERFORM public.mentor_i_log(s.id, uid, 'settings', jsonb_build_object('capacity', s.capacity, 'allow_invites', s.allow_invites, 'allow_invite_requests', s.allow_invite_requests));
  RETURN jsonb_build_object('capacity', s.capacity, 'allow_invites', s.allow_invites, 'allow_invite_requests', s.allow_invite_requests);
END $$;
REVOKE ALL ON FUNCTION public.mentor_session_settings(uuid, integer, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mentor_session_settings(uuid, integer, boolean, boolean) TO authenticated;
