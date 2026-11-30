-- =====================================================================================================================
-- Organizers are verified TOGETHER with their first hackathon, inside the event review. There is no separate queue and nothing waits for it:
--   * creating an organizer profile no longer sends admins a "verify this organizer" notification,
--   * the sidebar badge counts only hackathons that need a decision,
--   * the approve decision can verify the organizer in the same transaction (_verify_organizer).
-- Safe to run twice. Run AFTER 20261107100000.
-- =====================================================================================================================
CREATE OR REPLACE FUNCTION public.notify_admins_new_organizer() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN RETURN NEW; END $$;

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
          'hackathons', (SELECT count(*) FROM public.hackathon_submissions WHERE status IN ('pending_review', 'under_review')));
      END $body$ $fn$;
    REVOKE ALL ON FUNCTION public.admin_pending_counts() FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.admin_pending_counts() TO authenticated;
  END IF;
END $do$;


DROP FUNCTION IF EXISTS public.admin_review_hackathon_submission(uuid, text, text, text, text[], text);
CREATE OR REPLACE FUNCTION public.admin_review_hackathon_submission(_id uuid, _decision text, _note text DEFAULT NULL, _banner_base text DEFAULT NULL, _sections text[] DEFAULT '{}', _internal_note text DEFAULT NULL, _verify_organizer boolean DEFAULT false) RETURNS jsonb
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
      -- the organizer is verified together with the event, in the same transaction, when the admin ticks the box
      IF _verify_organizer AND NOT o.is_verified THEN
        UPDATE public.organizer_profiles SET is_verified = true, verified_by = uid, verified_at = now() WHERE user_id = s.owner_id;
        UPDATE public.hackathon_details SET organizer_verified = true, updated_at = now() WHERE organizer_user = s.owner_id;
        PERFORM public.admin_i_log('organizer.verified', 'organizer', s.owner_id::text, s.owner_id, 'Verified together with the hackathon "' || s.title || '"', jsonb_build_object('is_verified', false), jsonb_build_object('is_verified', true));
      END IF;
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
REVOKE ALL ON FUNCTION public.admin_review_hackathon_submission(uuid, text, text, text, text[], text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_hackathon_submission(uuid, text, text, text, text[], text, boolean) TO authenticated;
