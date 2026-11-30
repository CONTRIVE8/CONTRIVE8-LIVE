-- =====================================================================================================
-- CONTRIVE8 Learning Studio upgrade (backward compatible, idempotent)
--  1. learning_is_creator also accepts a verified mentors row (fixes approved mentors who still saw the
--     "only approved mentors" screen because profiles.is_mentor had not been set); backfills the flag.
--  2. learning_my_content now includes content a moderator removed, so the creator sees status + reason.
--  3. learning_admin_get: admin-only full view (content, attachments, quiz structure WITH answer keys).
--  4. Learner search also matches the mentor's name.
-- Rollback: re-create learning_is_creator / learning_my_content from 20260924100000_learning_platform.sql
--           and DROP FUNCTION public.learning_admin_get(uuid).
-- =====================================================================================================

CREATE OR REPLACE FUNCTION public.learning_is_creator(_u uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _u IS NOT NULL AND (
    public.learning_is_admin(_u)
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = _u AND NOT coalesce(p.is_banned, false)
               AND (coalesce(p.is_mentor, false)
                    OR EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = p.id AND coalesce(m.is_verified, false))))
  )
$$;

-- backfill: an approved (verified) mentor is a mentor
UPDATE public.profiles p SET is_mentor = true
 WHERE NOT coalesce(p.is_mentor, false) AND EXISTS (SELECT 1 FROM public.mentors m WHERE m.user_id = p.id AND coalesce(m.is_verified, false));

CREATE OR REPLACE FUNCTION public.learning_my_content(_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT public.learning_is_creator(uid) THEN RAISE EXCEPTION 'Mentors only'; END IF;
  RETURN coalesce((SELECT jsonb_agg(public.learning_card(r, uid) || jsonb_build_object('moderation_status', r.moderation_status, 'moderation_reason', r.moderation_reason, 'updated_at', r.updated_at, 'visibility', r.visibility) ORDER BY r.updated_at DESC)
    FROM public.learning_content r WHERE r.creator_id = uid AND (_status IS NULL OR r.status = _status)), '[]'::jsonb);
END $$;

-- admin: the complete content of one item, any status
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
    'attempt_count', (SELECT count(*) FROM public.learning_attempts a WHERE a.content_id = c.id)
  );
END $$;
REVOKE ALL ON FUNCTION public.learning_admin_get(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_admin_get(uuid) TO authenticated;

-- learner search also matches the mentor's name
DO $$
DECLARE def text; old text := '(q = '''' OR c.search_text LIKE ''%'' || q || ''%'')';
        new text := '(q = '''' OR c.search_text LIKE ''%'' || q || ''%'' OR EXISTS (SELECT 1 FROM public.profiles cp WHERE cp.id = c.creator_id AND lower(coalesce(cp.full_name, '''') || '' '' || coalesce(cp.username, '''')) LIKE ''%'' || q || ''%''))';
BEGIN
  SELECT pg_get_functiondef('public.learning_list(text,text[],uuid,text,integer,integer,uuid,text,text,integer,integer)'::regprocedure) INTO def;
  IF position('cp.full_name' IN def) = 0 AND position(old IN def) > 0 THEN
    EXECUTE replace(def, old, new);
  END IF;
END $$;
