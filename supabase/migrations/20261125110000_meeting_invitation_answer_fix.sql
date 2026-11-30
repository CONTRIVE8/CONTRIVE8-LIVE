-- Meeting invitations: the invitee could not accept or decline from the session page ("You can only answer your own invitation").
--
-- Root cause: the session page's Accept / Decline buttons called mentor_session_manage with no person (_user_id = NULL). The function compared that
-- value to the signed-in person with IS DISTINCT FROM, and NULL is "distinct" from every real id, so even the rightful invitee was refused.
-- (The in-app alert buttons sent the person's id, which is why only some paths failed.)
--
-- Fix, with the security rule kept: for accept / decline the answer is always about the signed-in person. A missing id now means "me"; an id that
-- belongs to anyone else is still refused. Nothing is compared with the host or the inviter.
-- Also: a host who rejects an attendee's invitation request records it as "declined" (the row stays for history) instead of "removed".
-- The session detail gains requested_at, so the People panel can say when an invitation was requested.
-- Safe to run more than once.

DO $$
DECLARE def text; patched text;
BEGIN
  SELECT pg_get_functiondef('public.mentor_session_manage(uuid, uuid, text)'::regprocedure) INTO def;
  IF def LIKE '%_user_id IS NOT NULL AND _user_id IS DISTINCT FROM uid%' THEN RETURN; END IF;
  patched := replace(def, 'IF _user_id IS DISTINCT FROM uid THEN RAISE EXCEPTION ''You can only answer your own invitation''',
                          'IF _user_id IS NOT NULL AND _user_id IS DISTINCT FROM uid THEN RAISE EXCEPTION ''You can only answer your own invitation''');
  IF patched = def THEN RAISE EXCEPTION 'mentor_session_manage: expected text not found'; END IF;
  -- a rejected invitation request is kept as "declined"
  IF position('status = ''removed'', updated_at = ts' IN patched) = 0 THEN RAISE EXCEPTION 'mentor_session_manage: reject branch not found'; END IF;
  patched := replace(patched, 'status = ''removed'', updated_at = ts', 'status = ''declined'', updated_at = ts');
  EXECUTE patched;
END $$;

DO $$
DECLARE def text; patched text;
BEGIN
  SELECT pg_get_functiondef('public.mentor_i_session_json(public.mentor_sessions, uuid)'::regprocedure) INTO def;
  IF def LIKE '%requested_at%' THEN RETURN; END IF;
  patched := replace(def, '''invited_by'', public.mentor_i_person(p.invited_by))', '''invited_by'', public.mentor_i_person(p.invited_by), ''requested_at'', p.updated_at)');
  IF patched = def THEN RAISE EXCEPTION 'mentor_i_session_json: expected text not found'; END IF;
  EXECUTE patched;
END $$;

-- (No new tables or indexes: PRIMARY KEY (session_id, user_id) already prevents duplicate invitations and idx_mentor_session_participants_user covers (user, status).)
