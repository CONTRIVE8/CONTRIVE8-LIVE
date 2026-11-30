-- =====================================================================================================================
-- Removing an organizer profile.
--   * A person can withdraw / delete their OWN organizer profile (delete_my_organizer_profile).
--   * An admin can remove any organizer (admin_delete_organizer, reason required, audited, the person is told).
--   * Both refuse while the organizer has an event that is LIVE on HackRadar (suspend or finish it first), so participants never lose a running event.
--   * Events waiting in review are pulled back to drafts (history kept). Drafts, past events, applications and the review history are never deleted;
--     the person can create a new organizer profile later and carry on.
--   * admin_get_organizer: everything an admin needs to see about one organizer (details, private document, events).
-- Safe to run twice. Run AFTER 20261107100000.
-- =====================================================================================================================
CREATE OR REPLACE FUNCTION public.organizer_i_remove(_user uuid, _actor uuid, _admin boolean, _reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; pulled integer := 0; live integer;
BEGIN
  PERFORM 1 FROM public.organizer_profiles WHERE user_id = _user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no organizer profile to remove'; END IF;
  SELECT count(*) INTO live FROM public.hackathon_submissions s JOIN public.hackathons h ON h.id = s.published_hackathon_id
   WHERE s.owner_id = _user AND h.is_verified AND h.lifecycle <> 'archived';
  IF live > 0 THEN
    RAISE EXCEPTION '% hackathon(s) are live on HackRadar. %', live, CASE WHEN _admin THEN 'Suspend them first, then remove the organizer.' ELSE 'Ask an admin to take them down first, or wait until they finish.' END;
  END IF;
  FOR r IN SELECT id, status, version FROM public.hackathon_submissions WHERE owner_id = _user AND status IN ('pending_review', 'under_review') FOR UPDATE LOOP
    UPDATE public.hackathon_submissions SET status = 'draft', reviewer_id = NULL WHERE id = r.id;
    PERFORM public.hackathon_i_history(r.id, _actor, CASE WHEN _admin THEN 'admin' ELSE 'organizer' END, 'withdrawn', r.status, 'draft',
      CASE WHEN _admin THEN 'Pulled back to draft because the organizer profile was removed. ' || coalesce(_reason, '') ELSE 'Pulled back to draft because the organizer profile was deleted.' END, NULL, '{}', r.version);
    pulled := pulled + 1;
  END LOOP;
  DELETE FROM public.organizer_profiles WHERE user_id = _user;
  RETURN pulled;
END $$;
REVOKE ALL ON FUNCTION public.organizer_i_remove(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.delete_my_organizer_profile() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); pulled integer; o public.organizer_profiles;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = uid;
  pulled := public.organizer_i_remove(uid, uid, false, NULL);
  RETURN jsonb_build_object('removed', true, 'pulled_back', pulled, 'supporting_doc_path', o.supporting_doc_path, 'logo_path', o.logo_path);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_organizer(_user uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); o public.organizer_profiles; pulled integer;
BEGIN
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'That person has no organizer profile'; END IF;
  pulled := public.organizer_i_remove(_user, uid, true, why);
  PERFORM public.organizer_notify(_user, 'Your organizer profile was removed', 'An admin removed your organizer profile. Reason: ' || why || '. You can create a new one at any time.', 'organizer_event', NULL, uid);
  PERFORM public.admin_i_log('organizer.deleted', 'organizer', _user::text, _user, why, jsonb_build_object('org_name', o.org_name, 'org_type', o.org_type, 'is_verified', o.is_verified), jsonb_build_object('pulled_back_events', pulled));
  RETURN jsonb_build_object('removed', true, 'pulled_back', pulled);
END $$;

CREATE OR REPLACE FUNCTION public.admin_get_organizer(_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE o public.organizer_profiles;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO o FROM public.organizer_profiles WHERE user_id = _user;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organizer not found'; END IF;
  RETURN jsonb_build_object('organizer', to_jsonb(o), 'problems', to_jsonb(public.organizer_profile_problems(o)),
    'owner', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'college', p.college, 'created_at', p.created_at) FROM public.profiles p WHERE p.id = _user),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'start_date', s.start_date, 'hackathon_id', s.published_hackathon_id,
                 'live', coalesce(h.is_verified AND h.lifecycle <> 'archived', false)) ORDER BY s.updated_at DESC), '[]'::jsonb)
               FROM public.hackathon_submissions s LEFT JOIN public.hackathons h ON h.id = s.published_hackathon_id WHERE s.owner_id = _user));
END $$;

REVOKE ALL ON FUNCTION public.delete_my_organizer_profile(), public.admin_delete_organizer(uuid, text), public.admin_get_organizer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_organizer_profile(), public.admin_delete_organizer(uuid, text), public.admin_get_organizer(uuid) TO authenticated;      -- each one checks who is asking
