-- =====================================================================================================================
-- CONTRIVE8 Learning: mentor-first publishing with report-driven moderation (backward compatible, idempotent)
--
-- POLICY
--   * Mentors publish directly. There is no approval queue and nothing here delays publishing.
--   * Moderation is reactive: users REPORT published content, admins REVIEW reports and may dismiss, request changes,
--     temporarily hide, reject, restore or close a case. Every action is written to an append-only history.
--
-- STATUS MODEL  (publication = learning_content.status, moderation = learning_content.moderation_status)
--     moderation_status   status after the action      who can lift it
--     none                unchanged (draft / published / ...)   -
--     changes_requested   unchanged (stays published)           mentor edits + "changes done", admin "close case"
--     hidden              unpublished                           admin "restore" (mentor can NOT republish)
--     rejected            deleted (soft; kept for history)      admin "restore" (mentor can NOT edit or republish)
--   Existing rows: 'unpublished' -> 'hidden', 'removed' -> 'rejected' (same meaning, clearer names).
--
-- SAFETY: nothing is dropped or deleted except the old 3-argument learning_moderate / 5-argument learning_admin_list
--   (replaced by versions with extra optional arguments). Content, reports and history rows are kept.
-- ROLLBACK: re-run learning_content_guard / learning_moderate / learning_admin_list / learning_get / learning_my_content /
--   learning_admin_get from 20260924100000_learning_platform.sql and 20261022100000_learning_studio_upgrade.sql, then
--   UPDATE learning_content SET moderation_status = CASE moderation_status WHEN 'hidden' THEN 'unpublished' WHEN 'rejected' THEN 'removed' ELSE moderation_status END
--   (after restoring the old CHECK). The new columns can stay.
-- =====================================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Status vocabulary + the "mentor says the changes are done" marker + a richer, append-only history
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.learning_content ADD COLUMN IF NOT EXISTS changes_completed_at timestamptz;
ALTER TABLE public.learning_content ADD COLUMN IF NOT EXISTS changes_completed_note text;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.learning_content'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%moderation_status%'
  LOOP EXECUTE format('ALTER TABLE public.learning_content DROP CONSTRAINT %I', c.conname); END LOOP;
  UPDATE public.learning_content SET moderation_status = 'hidden' WHERE moderation_status = 'unpublished';
  UPDATE public.learning_content SET moderation_status = 'rejected' WHERE moderation_status = 'removed';
  ALTER TABLE public.learning_content ADD CONSTRAINT learning_content_moderation_status_check
    CHECK (moderation_status IN ('none', 'changes_requested', 'hidden', 'rejected'));
END $$;

ALTER TABLE public.learning_moderation_log ADD COLUMN IF NOT EXISTS report_id uuid REFERENCES public.content_reports(id) ON DELETE SET NULL;
ALTER TABLE public.learning_moderation_log ADD COLUMN IF NOT EXISTS from_moderation text;
ALTER TABLE public.learning_moderation_log ADD COLUMN IF NOT EXISTS to_moderation text;
ALTER TABLE public.learning_moderation_log ADD COLUMN IF NOT EXISTS from_status text;
ALTER TABLE public.learning_moderation_log ADD COLUMN IF NOT EXISTS to_status text;
CREATE INDEX IF NOT EXISTS learning_moderation_report_idx ON public.learning_moderation_log (report_id) WHERE report_id IS NOT NULL;

-- history is append-only: the browser roles can never rewrite or delete it (the server functions only ever insert)
CREATE OR REPLACE FUNCTION public.learning_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN RAISE EXCEPTION 'Moderation history cannot be changed'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_learning_log_append_only ON public.learning_moderation_log;
CREATE TRIGGER trg_learning_log_append_only BEFORE UPDATE OR DELETE ON public.learning_moderation_log
  FOR EACH ROW EXECUTE FUNCTION public.learning_log_append_only();
REVOKE INSERT, UPDATE, DELETE ON public.learning_moderation_log FROM anon, authenticated;

-- A mentor reads the decisions about their own content, but not an admin's internal note on a dismissed report.
DROP POLICY IF EXISTS "learning moderation log read" ON public.learning_moderation_log;
CREATE POLICY "learning moderation log read" ON public.learning_moderation_log FOR SELECT TO authenticated
  USING (public.learning_is_admin(auth.uid())
         OR (action <> 'dismiss_report' AND EXISTS (SELECT 1 FROM public.learning_content c WHERE c.id = content_id AND c.creator_id = auth.uid())));

-- ---------------------------------------------------------------------------------------------------
-- 2. The content guard: a mentor can never lift or bypass a moderator's decision
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_content_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE admin boolean;
BEGIN
  NEW.updated_at := now();
  NEW.topics := coalesce(NEW.topics, '{}');
  NEW.skills := coalesce(NEW.skills, '{}');
  NEW.search_text := lower(coalesce(NEW.title, '') || ' ' || coalesce(NEW.description, '') || ' ' ||
                           array_to_string(NEW.topics, ' ') || ' ' || array_to_string(NEW.skills, ' '));
  IF current_user NOT IN ('authenticated', 'anon') THEN RETURN NEW; END IF;

  admin := public.learning_is_admin(auth.uid());
  IF TG_OP = 'INSERT' THEN
    IF NOT public.learning_is_creator(auth.uid()) THEN RAISE EXCEPTION 'Only mentors can create learning content'; END IF;
    NEW.creator_id := auth.uid();
    NEW.status := 'draft'; NEW.views_count := 0; NEW.likes_count := 0; NEW.comments_count := 0; NEW.saves_count := 0;
    NEW.completions_count := 0; NEW.is_featured := false; NEW.is_pinned := false; NEW.moderation_status := 'none';
    NEW.moderation_reason := NULL; NEW.moderated_by := NULL; NEW.moderated_at := NULL; NEW.published_at := NULL; NEW.deleted_at := NULL;
    NEW.changes_completed_at := NULL; NEW.changes_completed_note := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE: these never change from the browser (moderation fields are written only by the server functions)
  NEW.creator_id := OLD.creator_id; NEW.type := OLD.type;
  NEW.views_count := OLD.views_count; NEW.likes_count := OLD.likes_count; NEW.comments_count := OLD.comments_count;
  NEW.saves_count := OLD.saves_count; NEW.completions_count := OLD.completions_count;
  NEW.is_featured := OLD.is_featured; NEW.is_pinned := OLD.is_pinned;
  NEW.moderated_by := OLD.moderated_by; NEW.moderated_at := OLD.moderated_at; NEW.deleted_at := OLD.deleted_at;
  NEW.published_at := OLD.published_at;
  NEW.moderation_status := OLD.moderation_status; NEW.moderation_reason := OLD.moderation_reason;
  NEW.changes_completed_at := OLD.changes_completed_at; NEW.changes_completed_note := OLD.changes_completed_note;

  IF admin AND auth.uid() IS DISTINCT FROM OLD.creator_id THEN
    NEW.status := OLD.status;               -- admins change status through learning_moderate (it needs a reason and is logged)
    RETURN NEW;
  END IF;

  IF OLD.status = 'deleted' OR OLD.moderation_status = 'rejected' THEN
    RAISE EXCEPTION 'This content was rejected by a moderator and can no longer be edited';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status NOT IN ('draft','published','unpublished','archived') THEN RAISE EXCEPTION 'That status can''t be set here'; END IF;
    IF NEW.status = 'published' THEN
      IF OLD.moderation_status = 'hidden' THEN
        RAISE EXCEPTION 'A moderator hid this content. It can be published again only after a moderator restores it';
      END IF;
      PERFORM public.learning_assert_publishable(NEW);
      NEW.published_at := coalesce(OLD.published_at, now());
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Reports: validated in the database (so a direct API call is checked too), deduplicated, rate-limited, admins notified
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_i_notify(_user uuid, _actor uuid, _title text, _message text, _snippet text, _target_type text, _target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _user IS NULL THEN RETURN; END IF;
  BEGIN
    INSERT INTO public.notifications (user_id, actor_id, type, title, message, snippet, target_type, target_id)
    VALUES (_user, _actor, 'learning', left(_title, 120), left(_message, 400), nullif(left(coalesce(_snippet, ''), 150), ''), _target_type, _target);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'learning notification: %', SQLERRM;
  END;
END $$;
REVOKE ALL ON FUNCTION public.learning_i_notify(uuid, uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.learning_report_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.learning_content;
BEGIN
  IF NEW.content_type <> 'learning' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = NEW.content_id;
  IF c.id IS NULL OR c.status <> 'published' THEN RAISE EXCEPTION 'This content is not available to report'; END IF;
  IF c.creator_id = NEW.reporter_id THEN RAISE EXCEPTION 'You can''t report your own content'; END IF;
  NEW.reason := lower(btrim(coalesce(NEW.reason, '')));
  IF NEW.reason NOT IN ('inappropriate', 'misleading', 'spam', 'copyright', 'harmful', 'other') THEN RAISE EXCEPTION 'Choose what is wrong with this content'; END IF;
  NEW.description := nullif(btrim(coalesce(NEW.description, '')), '');
  IF NEW.description IS NOT NULL AND char_length(NEW.description) > 1000 THEN RAISE EXCEPTION 'Please keep the explanation under 1000 characters'; END IF;
  IF NEW.reason = 'other' AND (NEW.description IS NULL OR char_length(NEW.description) < 10) THEN RAISE EXCEPTION 'Please explain the problem (at least a few words)'; END IF;
  IF EXISTS (SELECT 1 FROM public.content_reports r WHERE r.reporter_id = NEW.reporter_id AND r.content_type = 'learning' AND r.content_id = NEW.content_id AND r.status IN ('pending', 'reviewed')) THEN
    RAISE EXCEPTION 'You already reported this content. A moderator will review it';
  END IF;
  IF (SELECT count(*) FROM public.content_reports r WHERE r.reporter_id = NEW.reporter_id AND r.content_type = 'learning' AND r.created_at > now() - interval '24 hours') >= 10 THEN
    RAISE EXCEPTION 'You''ve sent a lot of reports today. Please try again tomorrow';
  END IF;
  NEW.status := 'pending'; NEW.reviewed_by := NULL; NEW.resolution := NULL; NEW.resolved_at := NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_learning_report_guard ON public.content_reports;
CREATE TRIGGER trg_learning_report_guard BEFORE INSERT ON public.content_reports
  FOR EACH ROW WHEN (NEW.content_type = 'learning') EXECUTE FUNCTION public.learning_report_guard();

-- tell the admins (once per content per hour, so a pile-on cannot flood them); the report stays in the queue either way
CREATE OR REPLACE FUNCTION public.learning_report_notify() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; t text;
BEGIN
  SELECT title INTO t FROM public.learning_content WHERE id = NEW.content_id;
  FOR a IN SELECT DISTINCT user_id FROM public.user_roles WHERE role = 'admin' LOOP
    IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = a.user_id AND n.target_type = 'learning_review' AND n.target_id = NEW.content_id AND n.created_at > now() - interval '1 hour') THEN
      PERFORM public.learning_i_notify(a.user_id, NULL, 'Learning content reported',
        '"' || left(coalesce(t, 'Untitled'), 60) || '" was reported: ' || replace(NEW.reason, '_', ' '), NEW.description, 'learning_review', NEW.content_id);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_learning_report_notify ON public.content_reports;
CREATE TRIGGER trg_learning_report_notify AFTER INSERT ON public.content_reports
  FOR EACH ROW WHEN (NEW.content_type = 'learning') EXECUTE FUNCTION public.learning_report_notify();

-- ---------------------------------------------------------------------------------------------------
-- 4. Moderation actions (admin only, reason rules enforced here, every action logged + the mentor told)
-- ---------------------------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.learning_moderate(uuid, text, text);
CREATE OR REPLACE FUNCTION public.learning_moderate(_content uuid, _action text, _reason text DEFAULT NULL, _report uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; r public.content_reports;
        why text := nullif(btrim(coalesce(_reason, '')), ''); act text := lower(btrim(coalesce(_action, '')));
        to_mod text; to_st text; ntitle text; nmsg text; closes text; rep record;
BEGIN
  IF NOT public.learning_is_admin(uid) THEN RAISE EXCEPTION 'Admins only'; END IF;
  act := CASE act WHEN 'unpublish' THEN 'hide' WHEN 'remove' THEN 'reject' ELSE act END;     -- older names still work
  SELECT * INTO c FROM public.learning_content WHERE id = _content FOR UPDATE;
  IF c.id IS NULL THEN RAISE EXCEPTION 'Content not found'; END IF;
  IF _report IS NOT NULL THEN
    SELECT * INTO r FROM public.content_reports WHERE id = _report FOR UPDATE;
    IF r.id IS NULL OR r.content_type <> 'learning' OR r.content_id <> _content THEN RAISE EXCEPTION 'That report is not about this content'; END IF;
  END IF;
  IF why IS NOT NULL AND char_length(why) > 1000 THEN RAISE EXCEPTION 'The reason is too long'; END IF;
  IF act IN ('hide', 'reject') AND (why IS NULL OR char_length(why) < 5) THEN RAISE EXCEPTION 'Please give the mentor a reason (at least a few words)'; END IF;
  IF act = 'request_changes' AND (why IS NULL OR char_length(why) < 10) THEN RAISE EXCEPTION 'Explain what needs to be corrected (at least a few words)'; END IF;
  to_mod := c.moderation_status; to_st := c.status;

  IF act = 'request_changes' THEN
    IF c.status = 'deleted' OR c.moderation_status IN ('rejected', 'hidden') THEN RAISE EXCEPTION 'This content is already restricted; restore it first'; END IF;
    UPDATE public.learning_content SET moderation_status = 'changes_requested', moderation_reason = why, moderated_by = uid, moderated_at = now(),
           changes_completed_at = NULL, changes_completed_note = NULL WHERE id = _content;
    to_mod := 'changes_requested'; closes := 'reviewed';
    ntitle := 'Changes requested: ' || left(c.title, 60); nmsg := 'A moderator asked for changes. Your content stays as it is while you fix it.';
  ELSIF act = 'hide' THEN
    IF c.status = 'deleted' OR c.moderation_status = 'rejected' THEN RAISE EXCEPTION 'This content was already rejected'; END IF;
    UPDATE public.learning_content SET status = 'unpublished', moderation_status = 'hidden', moderation_reason = why, moderated_by = uid, moderated_at = now() WHERE id = _content;
    to_mod := 'hidden'; to_st := 'unpublished'; closes := 'resolved';
    ntitle := 'Temporarily hidden: ' || left(c.title, 60); nmsg := 'A moderator hid your content for now. It is not visible to learners until a moderator restores it.';
  ELSIF act = 'reject' THEN
    IF c.status = 'deleted' AND c.moderation_status = 'rejected' THEN RAISE EXCEPTION 'This content was already rejected'; END IF;
    UPDATE public.learning_content SET status = 'deleted', moderation_status = 'rejected', moderation_reason = why, moderated_by = uid, moderated_at = now(), deleted_at = now() WHERE id = _content;
    to_mod := 'rejected'; to_st := 'deleted'; closes := 'resolved';
    ntitle := 'Content rejected: ' || left(c.title, 60); nmsg := 'A moderator rejected your content. It is no longer public and can''t be edited or republished.';
  ELSIF act = 'restore' THEN
    IF c.moderation_status = 'changes_requested' THEN RAISE EXCEPTION 'Nothing is hidden. Close the case once the changes are done'; END IF;
    IF c.moderation_status = 'none' AND c.status IN ('published', 'draft') THEN RAISE EXCEPTION 'Nothing to restore'; END IF;
    IF c.moderation_status = 'hidden' THEN
      to_st := CASE WHEN c.published_at IS NOT NULL THEN 'published' ELSE 'unpublished' END;
      UPDATE public.learning_content SET status = to_st, moderation_status = 'none', moderation_reason = NULL, moderated_by = uid, moderated_at = now() WHERE id = _content;
      nmsg := CASE WHEN to_st = 'published' THEN 'A moderator lifted the restriction. Your content is visible again.' ELSE 'A moderator lifted the restriction. You can edit and publish it.' END;
    ELSE
      to_st := 'unpublished';
      UPDATE public.learning_content SET status = 'unpublished', moderation_status = 'none', moderation_reason = NULL, deleted_at = NULL, moderated_by = uid, moderated_at = now() WHERE id = _content;
      nmsg := 'A moderator restored your content. You can edit and republish it.';
    END IF;
    to_mod := 'none'; ntitle := 'Restriction lifted: ' || left(c.title, 60);
  ELSIF act = 'resolve' THEN
    IF c.moderation_status <> 'changes_requested' THEN RAISE EXCEPTION 'There is no open changes request on this content'; END IF;
    UPDATE public.learning_content SET moderation_status = 'none', moderation_reason = NULL, moderated_by = uid, moderated_at = now(),
           changes_completed_at = NULL, changes_completed_note = NULL WHERE id = _content;
    to_mod := 'none'; closes := 'resolved';
    ntitle := 'Changes accepted: ' || left(c.title, 60); nmsg := 'A moderator reviewed your changes and closed the case. Thank you.';
  ELSIF act = 'dismiss_report' THEN
    IF r.id IS NULL THEN RAISE EXCEPTION 'Choose the report to dismiss'; END IF;
    IF r.status IN ('resolved', 'dismissed') THEN RAISE EXCEPTION 'This report was already closed (%)', r.status; END IF;
  ELSIF act = 'archive' THEN UPDATE public.learning_content SET status = 'archived', moderated_by = uid, moderated_at = now() WHERE id = _content; to_st := 'archived';
  ELSIF act = 'feature' THEN UPDATE public.learning_content SET is_featured = true WHERE id = _content;
  ELSIF act = 'unfeature' THEN UPDATE public.learning_content SET is_featured = false WHERE id = _content;
  ELSIF act = 'pin' THEN UPDATE public.learning_content SET is_pinned = true WHERE id = _content;
  ELSIF act = 'unpin' THEN UPDATE public.learning_content SET is_pinned = false WHERE id = _content;
  ELSE RAISE EXCEPTION 'Unknown action';
  END IF;

  -- reports: a dismissal closes only that report; the other decisions move every open report about this content
  IF act = 'dismiss_report' THEN
    UPDATE public.content_reports SET status = 'dismissed', resolution = why, reviewed_by = uid, resolved_at = now() WHERE id = _report;
    PERFORM public.learning_i_notify(r.reporter_id, NULL, 'Thanks for your report', 'We reviewed it and decided no action was needed.', NULL, 'learning', _content);
  ELSIF closes = 'reviewed' THEN
    UPDATE public.content_reports SET status = 'reviewed', resolution = left(why, 500), reviewed_by = uid
     WHERE content_type = 'learning' AND content_id = _content AND status = 'pending';
  ELSIF closes = 'resolved' THEN
    FOR rep IN SELECT id, reporter_id FROM public.content_reports WHERE content_type = 'learning' AND content_id = _content AND status IN ('pending', 'reviewed') LOOP
      UPDATE public.content_reports SET status = 'resolved', resolution = left(coalesce(why, 'Case closed'), 500), reviewed_by = uid, resolved_at = now() WHERE id = rep.id;
      PERFORM public.learning_i_notify(rep.reporter_id, NULL, 'Thanks for your report', 'We reviewed it and took action.', NULL, 'learning', _content);
    END LOOP;
  END IF;

  INSERT INTO public.learning_moderation_log (content_id, actor_id, action, reason, report_id, from_moderation, to_moderation, from_status, to_status)
  VALUES (_content, uid, act, why, _report, c.moderation_status, to_mod, c.status, to_st);

  IF ntitle IS NOT NULL AND c.creator_id <> uid THEN
    PERFORM public.learning_i_notify(c.creator_id, uid, ntitle, nmsg, why, 'learning_studio', c.id);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.learning_moderate(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_moderate(uuid, text, text, uuid) TO authenticated;

-- the mentor says "I've made the requested changes" (only the owner, only while changes are requested); admins are told
CREATE OR REPLACE FUNCTION public.learning_mark_changes_done(_content uuid, _note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); c public.learning_content; n text := nullif(btrim(coalesce(_note, '')), ''); a record;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _content FOR UPDATE;
  IF c.id IS NULL OR c.creator_id <> uid THEN RAISE EXCEPTION 'You can only update your own content'; END IF;
  IF c.moderation_status <> 'changes_requested' THEN RAISE EXCEPTION 'No changes have been requested for this content'; END IF;
  IF n IS NOT NULL AND char_length(n) > 500 THEN RAISE EXCEPTION 'Please keep the note under 500 characters'; END IF;
  UPDATE public.learning_content SET changes_completed_at = now(), changes_completed_note = n WHERE id = _content;
  INSERT INTO public.learning_moderation_log (content_id, actor_id, action, reason, from_moderation, to_moderation, from_status, to_status)
  VALUES (_content, uid, 'changes_completed', n, 'changes_requested', 'changes_requested', c.status, c.status);
  FOR a IN SELECT DISTINCT user_id FROM public.user_roles WHERE role = 'admin' LOOP
    PERFORM public.learning_i_notify(a.user_id, uid, 'Changes completed', '"' || left(c.title, 60) || '": the mentor says the requested changes are done.', n, 'learning_review', c.id);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.learning_mark_changes_done(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_mark_changes_done(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 5. Admin read APIs: the report queue, a content list that can include drafts, and the full review record
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_admin_reports(_status text DEFAULT 'pending', _limit integer DEFAULT 50, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE st text := coalesce(nullif(btrim(_status), ''), 'pending');
BEGIN
  IF NOT public.learning_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Admins only'; END IF;
  RETURN jsonb_build_object(
    'counts', (SELECT coalesce(jsonb_object_agg(status, n), '{}'::jsonb) FROM (SELECT status, count(*) n FROM public.content_reports WHERE content_type = 'learning' GROUP BY status) s),
    'total', (SELECT count(*) FROM public.content_reports r WHERE r.content_type = 'learning' AND (st = 'all' OR r.status = st)),
    'items', coalesce((SELECT jsonb_agg(x ORDER BY (x->>'created_at') DESC) FROM (
      SELECT jsonb_build_object('id', r.id, 'reason', r.reason, 'description', r.description, 'status', r.status, 'resolution', r.resolution,
               'created_at', r.created_at, 'resolved_at', r.resolved_at,
               'reporter', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url) FROM public.profiles p WHERE p.id = r.reporter_id),
               'other_reports', (SELECT count(*) FROM public.content_reports o WHERE o.content_type = 'learning' AND o.content_id = r.content_id AND o.id <> r.id),
               'content', (SELECT jsonb_build_object('id', c.id, 'title', c.title, 'type', c.type, 'status', c.status, 'moderation_status', c.moderation_status,
                              'changes_completed_at', c.changes_completed_at,
                              'creator', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url) FROM public.profiles p WHERE p.id = c.creator_id))
                           FROM public.learning_content c WHERE c.id = r.content_id)) AS x
      FROM public.content_reports r WHERE r.content_type = 'learning' AND (st = 'all' OR r.status = st)
      ORDER BY r.created_at DESC LIMIT least(greatest(coalesce(_limit, 50), 1), 200) OFFSET greatest(coalesce(_offset, 0), 0)) q), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.learning_admin_reports(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_admin_reports(text, integer, integer) TO authenticated;

DROP FUNCTION IF EXISTS public.learning_admin_list(text, text, text, integer, integer);
CREATE OR REPLACE FUNCTION public.learning_admin_list(_q text DEFAULT NULL, _status text DEFAULT NULL, _type text DEFAULT NULL, _limit integer DEFAULT 50, _offset integer DEFAULT 0,
                                                      _moderation text DEFAULT NULL, _reported boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); q text := lower(btrim(coalesce(_q, '')));
BEGIN
  IF NOT public.learning_is_admin(uid) THEN RAISE EXCEPTION 'Admins only'; END IF;
  q := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  -- drafts are only listed when asked for (they are private work in progress)
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.learning_content c WHERE (q = '' OR c.search_text LIKE '%' || q || '%') AND (_status IS NULL OR c.status = _status) AND (_type IS NULL OR c.type = _type)
               AND (_status = 'draft' OR c.status <> 'draft') AND (_moderation IS NULL OR c.moderation_status = _moderation)
               AND (NOT coalesce(_reported, false) OR EXISTS (SELECT 1 FROM public.content_reports r WHERE r.content_type = 'learning' AND r.content_id = c.id AND r.status IN ('pending', 'reviewed')))),
    'items', coalesce((SELECT jsonb_agg(public.learning_card(r, uid) || jsonb_build_object('moderation_status', r.moderation_status, 'moderation_reason', r.moderation_reason, 'is_pinned', r.is_pinned, 'updated_at', r.updated_at,
                'changes_completed_at', r.changes_completed_at,
                'open_reports', (SELECT count(*) FROM public.content_reports x WHERE x.content_type = 'learning' AND x.content_id = r.id AND x.status IN ('pending', 'reviewed')))) FROM (
      SELECT * FROM public.learning_content c WHERE (q = '' OR c.search_text LIKE '%' || q || '%') AND (_status IS NULL OR c.status = _status) AND (_type IS NULL OR c.type = _type)
        AND (_status = 'draft' OR c.status <> 'draft') AND (_moderation IS NULL OR c.moderation_status = _moderation)
        AND (NOT coalesce(_reported, false) OR EXISTS (SELECT 1 FROM public.content_reports r WHERE r.content_type = 'learning' AND r.content_id = c.id AND r.status IN ('pending', 'reviewed')))
      ORDER BY c.updated_at DESC LIMIT least(greatest(coalesce(_limit, 50), 1), 200) OFFSET greatest(coalesce(_offset, 0), 0)) r), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.learning_admin_list(text, text, text, integer, integer, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_admin_list(text, text, text, integer, integer, text, boolean) TO authenticated;

-- the review record: also the reports about this item and the decision history with who decided
CREATE OR REPLACE FUNCTION public.learning_admin_get(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.learning_content; base jsonb;
BEGIN
  IF NOT public.learning_is_admin(auth.uid()) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT * INTO c FROM public.learning_content WHERE id = _id;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  base := public.learning_get(_id);
  RETURN coalesce(base, '{}'::jsonb) || jsonb_build_object(
    'creator_status', (SELECT jsonb_build_object('is_mentor', p.is_mentor, 'is_banned', p.is_banned) FROM public.profiles p WHERE p.id = c.creator_id),
    'questions', CASE WHEN c.type IN ('quiz','test') THEN coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', q.id, 'position', q.position, 'section', q.section, 'kind', q.kind, 'prompt', q.prompt,
                 'options', q.options, 'points', q.points, 'correct', k.correct, 'accepted', to_jsonb(k.accepted), 'explanation', k.explanation) ORDER BY q.position, q.created_at)
        FROM public.learning_questions q LEFT JOIN public.learning_question_keys k ON k.question_id = q.id WHERE q.content_id = c.id), '[]'::jsonb) END,
    'attachments', jsonb_strip_nulls(jsonb_build_object('media_path', c.media_path, 'captions_path', c.captions_path, 'thumbnail_path', c.thumbnail_path)),
    'submission_count', (SELECT count(*) FROM public.learning_submissions s WHERE s.content_id = c.id),
    'attempt_count', (SELECT count(*) FROM public.learning_attempts a WHERE a.content_id = c.id),
    'published_at', c.published_at,
    'changes_completed_at', c.changes_completed_at, 'changes_completed_note', c.changes_completed_note,
    'reports', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'reason', r.reason, 'description', r.description, 'status', r.status, 'resolution', r.resolution,
                'created_at', r.created_at, 'resolved_at', r.resolved_at,
                'reporter', (SELECT jsonb_build_object('id', p.id, 'full_name', p.full_name, 'username', p.username, 'avatar_url', p.avatar_url) FROM public.profiles p WHERE p.id = r.reporter_id),
                'reviewed_by', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.reviewed_by)) ORDER BY r.created_at DESC)
              FROM public.content_reports r WHERE r.content_type = 'learning' AND r.content_id = c.id), '[]'::jsonb),
    'moderation_log', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'action', m.action, 'reason', m.reason, 'created_at', m.created_at, 'actor_id', m.actor_id,
                'actor_name', (SELECT p.full_name FROM public.profiles p WHERE p.id = m.actor_id), 'report_id', m.report_id,
                'from_moderation', m.from_moderation, 'to_moderation', m.to_moderation, 'from_status', m.from_status, 'to_status', m.to_status) ORDER BY m.created_at DESC)
              FROM public.learning_moderation_log m WHERE m.content_id = c.id), '[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION public.learning_admin_get(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_admin_get(uuid) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 6. What the mentor sees: the marker + the decisions (without admins' internal notes on dismissed reports)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.learning_my_content(_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT public.learning_is_creator(uid) THEN RAISE EXCEPTION 'Mentors only'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.learning_card(r, uid) || jsonb_build_object('moderation_status', r.moderation_status, 'moderation_reason', r.moderation_reason, 'updated_at', r.updated_at, 'visibility', r.visibility,
                'changes_completed_at', r.changes_completed_at) ORDER BY r.updated_at DESC)
    FROM public.learning_content r WHERE r.creator_id = uid AND (_status IS NULL OR r.status = _status)), '[]'::jsonb);
END $$;

DO $$
DECLARE def text; old1 text := '''moderation_reason'', CASE WHEN owner OR adm THEN c.moderation_reason END,';
        old2 text := 'FROM public.learning_moderation_log m WHERE m.content_id = c.id)';
BEGIN
  SELECT pg_get_functiondef('public.learning_get(uuid)'::regprocedure) INTO def;
  IF position('changes_completed_at' IN def) = 0 THEN
    def := replace(def, old1, old1 || ' ''changes_completed_at'', CASE WHEN owner OR adm THEN c.changes_completed_at END, ''changes_completed_note'', CASE WHEN owner OR adm THEN c.changes_completed_note END,');
    def := replace(def, old2, 'FROM public.learning_moderation_log m WHERE m.content_id = c.id AND (adm OR m.action <> ''dismiss_report''))');
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 7. Overview numbers for the moderation dashboard
-- ---------------------------------------------------------------------------------------------------
DO $$
DECLARE def text; old text := '''open_reports'',';
BEGIN
  SELECT pg_get_functiondef('public.learning_admin_overview()'::regprocedure) INTO def;
  IF position('by_moderation' IN def) = 0 AND position(old IN def) > 0 THEN
    def := replace(def, old, '''by_moderation'', coalesce((SELECT jsonb_object_agg(moderation_status, n) FROM (SELECT moderation_status, count(*) n FROM public.learning_content WHERE moderation_status <> ''none'' GROUP BY 1) s), ''{}''::jsonb), ' || old);
    EXECUTE def;
  END IF;
END $$;
