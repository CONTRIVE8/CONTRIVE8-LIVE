-- =====================================================================================================================
-- Admin dashboard: retire Jobs, Startups and Investor matching.
--
-- SAFE BY DESIGN
--   * No table, column, row or trigger is dropped or changed. public.jobs, public.startups, public.investors,
--     public.match_scores (including any stored investor rows) and ai_settings.match_weights->'investor' are left exactly
--     as they are. The user app and any old data keep working; the admin simply no longer reads or writes them.
--   * Only the admin-only RPCs that served the retired screens are removed. Everything is idempotent (re-runnable).
--   * Admin-only checks (admin_i_require), audit logging and grants are unchanged for every function kept.
--
-- ROLLBACK (if ever needed): re-run the definitions of admin_overview, admin_analytics, admin_success_funnel,
--   admin_update_ai_settings, admin_delete_content and the four dropped functions from 20260926100000_admin_platform.sql.
-- =====================================================================================================================

-- 1. The four admin actions that existed only for the retired Startup / Job management screens.
DROP FUNCTION IF EXISTS public.admin_set_startup_verified(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.admin_set_startup_featured(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.admin_set_job_active(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.admin_delete_job(uuid, text);

-- 2. Overview: no startup / job counts.
CREATE OR REPLACE FUNCTION public.admin_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'generated_at', now(),
    'total_users', (SELECT count(*) FROM public.profiles),
    'new_users_7d', (SELECT count(*) FROM public.profiles WHERE created_at >= now() - interval '7 days'),
    'verified_mentors', (SELECT count(*) FROM public.mentors WHERE is_verified),
    'pending_mentor_applications', (SELECT count(*) FROM public.mentor_applications WHERE status = 'pending'),
    'pending_reports', (SELECT count(*) FROM public.content_reports WHERE status = 'pending'),
    'published_learning', (SELECT count(*) FROM public.learning_content WHERE status = 'published' AND moderation_status = 'none'),
    'open_hackathons', (SELECT count(*) FROM public.hackathons WHERE lifecycle = 'active' AND status <> 'completed' AND coalesce(registration_deadline, end_date) >= now()),
    'suspended_accounts', (SELECT count(*) FROM public.profiles WHERE coalesce(is_banned, false)));
END $$;

-- 3. Analytics: users and ideas only (same date handling and 365-day cap as before).
CREATE OR REPLACE FUNCTION public.admin_analytics(_from date DEFAULT NULL, _to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d1 date := coalesce(_from, current_date - 29); d2 date := coalesce(_to, current_date); res jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF d2 < d1 THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  IF d2 - d1 > 365 THEN RAISE EXCEPTION 'Choose a range of one year or less'; END IF;
  WITH days AS (SELECT generate_series(d1, d2, interval '1 day')::date AS day),
  u AS (SELECT created_at::date AS day, count(*) n FROM public.profiles WHERE created_at >= d1 AND created_at < d2 + 1 GROUP BY 1),
  i AS (SELECT created_at::date AS day, count(*) n FROM public.ideas WHERE created_at >= d1 AND created_at < d2 + 1 GROUP BY 1)
  SELECT jsonb_build_object(
    'from', d1, 'to', d2, 'generated_at', now(),
    'points', (SELECT jsonb_agg(jsonb_build_object('day', days.day, 'users', coalesce(u.n, 0), 'ideas', coalesce(i.n, 0)) ORDER BY days.day)
                 FROM days LEFT JOIN u USING (day) LEFT JOIN i USING (day)),
    'totals_in_range', jsonb_build_object('users', (SELECT coalesce(sum(n), 0) FROM u), 'ideas', (SELECT coalesce(sum(n), 0) FROM i)),
    'totals_all_time', jsonb_build_object('users', (SELECT count(*) FROM public.profiles), 'ideas', (SELECT count(*) FROM public.ideas)),
    'earliest_record', jsonb_build_object('users', (SELECT min(created_at) FROM public.profiles), 'ideas', (SELECT min(created_at) FROM public.ideas)),
    'users_by_role', (SELECT coalesce(jsonb_object_agg(role, n), '{}'::jsonb) FROM (SELECT role::text AS role, count(DISTINCT user_id) n FROM public.user_roles GROUP BY 1) r)
  ) INTO res;
  RETURN res;
END $$;

-- 4. Success tracker: only members and ideas, each counted by a rule stated in the result. No startup / funding / growth.
CREATE OR REPLACE FUNCTION public.admin_success_funnel(_from date DEFAULT NULL, _to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE members bigint; authors bigint; ideas bigint; published bigint; voted bigint;
BEGIN
  PERFORM public.admin_i_require();
  IF _from IS NOT NULL AND _to IS NOT NULL AND _to < _from THEN RAISE EXCEPTION 'The end date is before the start date'; END IF;
  SELECT count(*) INTO members FROM public.profiles WHERE (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to + 1);
  SELECT count(*), count(DISTINCT user_id), count(*) FILTER (WHERE is_published), count(*) FILTER (WHERE coalesce(votes_count, 0) > 0)
    INTO ideas, authors, published, voted FROM public.ideas WHERE (_from IS NULL OR created_at >= _from) AND (_to IS NULL OR created_at < _to + 1);
  RETURN jsonb_build_object('from', _from, 'to', _to, 'generated_at', now(),
    'stages', jsonb_build_array(
      jsonb_build_object('key', 'members', 'label', 'Members joined', 'count', members, 'rule', 'Every account created in the range'),
      jsonb_build_object('key', 'authors', 'label', 'Members who shared an idea', 'count', authors, 'rule', 'Different people who created at least one idea in the range (they may have joined earlier)'),
      jsonb_build_object('key', 'ideas', 'label', 'Ideas created', 'count', ideas, 'rule', 'Every idea created in the range'),
      jsonb_build_object('key', 'published', 'label', 'Ideas published', 'count', published, 'rule', 'Ideas from the range that are currently published'),
      jsonb_build_object('key', 'voted', 'label', 'Ideas with votes', 'count', voted, 'rule', 'Ideas from the range that have at least one vote')),
    'rates', jsonb_build_object('published_of_ideas', CASE WHEN ideas > 0 THEN round(published::numeric / ideas, 3) END,
                                'voted_of_ideas', CASE WHEN ideas > 0 THEN round(voted::numeric / ideas, 3) END));
END $$;

-- 5. AI settings: match weights are mentor + idea only. A leftover "investor" key sent by an old client is ignored (not stored).
CREATE OR REPLACE FUNCTION public.admin_update_ai_settings(_validation_weights jsonb DEFAULT NULL, _modules jsonb DEFAULT NULL, _match_weights jsonb DEFAULT NULL, _reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, false); s public.ai_settings; o public.ai_settings; k text; v jsonb;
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
    IF (SELECT sum((value #>> '{}')::numeric) FROM jsonb_each(_validation_weights)) <= 0 THEN RAISE EXCEPTION 'At least one validation weight must be above 0'; END IF;
  END IF;

  IF _modules IS NOT NULL THEN
    IF jsonb_typeof(_modules) <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_modules) key) IS DISTINCT FROM ARRAY['chat', 'match', 'strategy', 'validation'] THEN
      RAISE EXCEPTION 'Modules need exactly: validation, strategy, chat, match';
    END IF;
    FOR k, v IN SELECT * FROM jsonb_each(_modules) LOOP
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'Module % must be on or off', k; END IF;
    END LOOP;
  END IF;

  IF _match_weights IS NOT NULL THEN
    IF jsonb_typeof(_match_weights) <> 'object' THEN RAISE EXCEPTION 'Match weights are malformed'; END IF;
    _match_weights := _match_weights - 'investor';
    IF jsonb_typeof(_match_weights -> 'mentor') <> 'object' THEN RAISE EXCEPTION 'Missing mentor weights'; END IF;
    IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_match_weights -> 'mentor') key) IS DISTINCT FROM ARRAY['domain', 'experience', 'skill'] THEN RAISE EXCEPTION 'mentor weights need exactly: skill,domain,experience'; END IF;
    FOR k, v IN SELECT * FROM jsonb_each(_match_weights -> 'mentor') LOOP
      IF jsonb_typeof(v) <> 'number' OR (v #>> '{}')::numeric < 0 OR (v #>> '{}')::numeric > 100 OR (v #>> '{}')::numeric <> round((v #>> '{}')::numeric) THEN RAISE EXCEPTION 'mentor.% must be a whole number from 0 to 100', k; END IF;
    END LOOP;
    IF (SELECT sum((value #>> '{}')::numeric) FROM jsonb_each(_match_weights -> 'mentor')) <= 0 THEN RAISE EXCEPTION 'At least one mentor weight must be above 0'; END IF;
    IF jsonb_typeof(_match_weights -> 'idea') <> 'object' OR jsonb_typeof(_match_weights #> '{idea,similarity_threshold}') <> 'number'
       OR (_match_weights #>> '{idea,similarity_threshold}')::numeric NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'The idea similarity threshold must be a number from 0 to 100'; END IF;
  END IF;

  UPDATE public.ai_settings SET validation_weights = coalesce(_validation_weights, validation_weights), modules_enabled = coalesce(_modules, modules_enabled),
         match_weights = coalesce(_match_weights, match_weights), updated_at = now(), updated_by = uid WHERE id = s.id RETURNING * INTO s;
  PERFORM public.admin_i_log('ai.settings_changed', 'ai_settings', s.id::text, NULL, why,
    jsonb_strip_nulls(jsonb_build_object('validation_weights', CASE WHEN _validation_weights IS NOT NULL THEN o.validation_weights END, 'modules', CASE WHEN _modules IS NOT NULL THEN o.modules_enabled END, 'match_weights', CASE WHEN _match_weights IS NOT NULL THEN o.match_weights END)),
    jsonb_strip_nulls(jsonb_build_object('validation_weights', _validation_weights, 'modules', _modules, 'match_weights', _match_weights)));
  RETURN jsonb_build_object('id', s.id, 'validation_weights', s.validation_weights, 'modules_enabled', s.modules_enabled, 'match_weights', s.match_weights, 'updated_at', s.updated_at,
                            'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by));
END $$;

-- 6. Content moderation: the "startup" kind is no longer accepted (posts, ideas and shorts are unchanged).
CREATE OR REPLACE FUNCTION public.admin_delete_content(_kind text, _id uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE why text := public.admin_i_reason(_reason, true); owner uuid; label text;
BEGIN
  PERFORM public.admin_i_require();
  IF _kind = 'post' THEN
    SELECT user_id, left(coalesce(caption, 'Post'), 80) INTO owner, label FROM public.posts WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Post not found'; END IF;
    DELETE FROM public.posts WHERE id = _id;
  ELSIF _kind = 'idea' THEN
    SELECT user_id, left(title, 80) INTO owner, label FROM public.ideas WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Idea not found'; END IF;
    DELETE FROM public.ideas WHERE id = _id;
  ELSIF _kind = 'short' THEN
    SELECT creator_id, left(title, 80) INTO owner, label FROM public.shorts WHERE id = _id FOR UPDATE;
    IF owner IS NULL THEN RAISE EXCEPTION 'Short not found'; END IF;
    DELETE FROM public.shorts WHERE id = _id;
  ELSE
    RAISE EXCEPTION 'Unknown content type';
  END IF;
  PERFORM public.admin_i_log('content.deleted', _kind, _id::text, owner, why, jsonb_build_object('title', label), NULL);
  PERFORM public.admin_i_notify(owner, 'Something you posted was removed', label || ': ' || why);
END $$;

-- 7. Grants for the redefined functions (same as before: signed-in users only; each function checks the admin role itself).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_overview()', 'admin_analytics(date,date)', 'admin_success_funnel(date,date)',
    'admin_update_ai_settings(jsonb,jsonb,jsonb,text)', 'admin_delete_content(text,uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
