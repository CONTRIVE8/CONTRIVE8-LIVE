-- Realtime Monitor + Match Engine Control (backward compatible; safe to run more than once).
--
-- WHAT WAS WRONG
--   * Realtime Monitor: the page listened to EVERY public table from the browser and only showed "table + kind of change". There was no stored event
--     feed, no filters, no history, and nothing an admin could rely on after a page refresh.
--   * Match Engine: weights were saved straight into ai_settings and read by the match-engine edge function (that part was real), but there was no
--     version history, no way to roll back, no protection against two admins overwriting each other, no preview, and no availability criterion.
--   * A bug in OUR earlier migration (20261105100000): it re-created admin_update_ai_settings from an old copy that required an "investor" weights
--     group again, so saving match weights from the current screen was refused. This migration puts the correct rules back.
--
-- WHAT THIS ADDS
--   1. match_i_validate(): ONE validator for the match settings. Used by the legacy save path and by publish/rollback.
--   2. ai_settings.match_version + match_config_history (append-only): every change of the active match settings is versioned and recorded.
--   3. admin_match_config / admin_match_config_history / admin_publish_match_config / admin_rollback_match_config (admin only, compare-and-set on the
--      version so two admins cannot silently overwrite each other, atomic, audited as critical).
--   4. match_record_run (service role only): the match-engine edge function records every recompute in the audit log.
--   5. platform_events: a small append-only feed of important events, written ONLY by database triggers (no browser write path), readable by admins
--      only. admin_monitor_events / admin_monitor_summary read it. Critical admin-audit entries are copied in unconditionally (never sampled).
--      Low-priority profile edits are collapsed to one event per person per hour.

-- ---------------------------------------------------------------------------------------------------
-- 0. Audit severity: match settings are production configuration, so they are critical
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_audit_severity(_action text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _action = 'match.recompute' THEN 'notice'                      -- a routine run; publishing/rolling back settings (match.config_*) is critical
    WHEN _action ~ '^(role\.|security\.|settings\.|ai\.|export\.|admin\.|match\.)' THEN 'critical'
    WHEN _action ~ '^(user\.|content\.|learning\.|moderation\.|mentor\.|hackathon\.|talent\.|report\.|broadcast)' THEN 'notice'
    ELSE 'info' END
$$;

-- ---------------------------------------------------------------------------------------------------
-- 1. Match settings: validation
-- ---------------------------------------------------------------------------------------------------
-- Returns the settings in their canonical shape (retired keys such as "investor" are dropped, availability defaults to 0 so the algorithm behaves
-- exactly as before until an admin gives it a weight). Raises a plain-language error for anything invalid.
CREATE OR REPLACE FUNCTION public.match_i_validate(_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE m jsonb; i jsonb; k text; v jsonb; t numeric; total numeric := 0; thr numeric;
BEGIN
  IF _cfg IS NULL OR jsonb_typeof(_cfg) <> 'object' THEN RAISE EXCEPTION 'The match settings are malformed'; END IF;
  m := _cfg -> 'mentor';
  IF m IS NULL OR jsonb_typeof(m) <> 'object' THEN RAISE EXCEPTION 'Missing mentor weights'; END IF;
  FOR k IN SELECT jsonb_object_keys(m) LOOP
    IF k NOT IN ('skill', 'domain', 'experience', 'availability') THEN RAISE EXCEPTION 'Unknown mentor criterion "%"', left(k, 40); END IF;
  END LOOP;
  IF NOT (m ? 'skill' AND m ? 'domain' AND m ? 'experience') THEN RAISE EXCEPTION 'Mentor weights need skill, domain and experience'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(m) LOOP
    IF jsonb_typeof(v) <> 'number' THEN RAISE EXCEPTION 'The % weight must be a number', k; END IF;
    t := (v #>> '{}')::numeric;
    IF t < 0 OR t > 100 OR t <> round(t) THEN RAISE EXCEPTION 'The % weight must be a whole number from 0 to 100', k; END IF;
    total := total + t;
  END LOOP;
  IF total <= 0 THEN RAISE EXCEPTION 'At least one mentor weight must be above 0'; END IF;
  i := _cfg -> 'idea';
  IF i IS NULL OR jsonb_typeof(i) <> 'object' THEN RAISE EXCEPTION 'Missing idea settings'; END IF;
  FOR k IN SELECT jsonb_object_keys(i) LOOP
    IF k <> 'similarity_threshold' THEN RAISE EXCEPTION 'Unknown idea setting "%"', left(k, 40); END IF;
  END LOOP;
  IF jsonb_typeof(i -> 'similarity_threshold') <> 'number' THEN RAISE EXCEPTION 'The idea similarity threshold must be a number from 0 to 100'; END IF;
  thr := (i ->> 'similarity_threshold')::numeric;
  IF thr < 0 OR thr > 100 THEN RAISE EXCEPTION 'The idea similarity threshold must be a number from 0 to 100'; END IF;
  RETURN jsonb_build_object(
    'mentor', jsonb_build_object('skill', m -> 'skill', 'domain', m -> 'domain', 'experience', m -> 'experience', 'availability', coalesce(m -> 'availability', '0'::jsonb)),
    'idea', jsonb_build_object('similarity_threshold', thr));
END $$;
REVOKE ALL ON FUNCTION public.match_i_validate(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_i_validate(jsonb) TO service_role;

-- ---------------------------------------------------------------------------------------------------
-- 2. Version + history (every path that changes ai_settings.match_weights is recorded)
-- ---------------------------------------------------------------------------------------------------
ALTER TABLE public.ai_settings ADD COLUMN IF NOT EXISTS match_version integer NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS public.match_config_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('baseline', 'publish', 'rollback', 'change')),
  config jsonb NOT NULL,
  previous jsonb,
  from_version integer,
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.match_config_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.match_config_history FROM anon, authenticated;     -- read only through admin_match_config_history()
GRANT SELECT, INSERT ON public.match_config_history TO service_role;

CREATE OR REPLACE FUNCTION public.match_history_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION 'The match settings history is append-only' USING ERRCODE = '42501'; END $$;
DROP TRIGGER IF EXISTS match_history_immutable ON public.match_config_history;
CREATE TRIGGER match_history_immutable BEFORE UPDATE OR DELETE ON public.match_config_history FOR EACH ROW EXECUTE FUNCTION public.match_history_immutable();

-- The first row is the settings that are active right now, so there is always something to go back to.
INSERT INTO public.match_config_history (version, kind, config)
SELECT s.match_version, 'baseline', s.match_weights FROM public.ai_settings s
WHERE NOT EXISTS (SELECT 1 FROM public.match_config_history) LIMIT 1;

CREATE OR REPLACE FUNCTION public.ai_settings_match_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text := coalesce(nullif(current_setting('contriver.match_kind', true), ''), 'change');
        fv integer := nullif(current_setting('contriver.match_from', true), '')::integer;
        why text := nullif(current_setting('contriver.match_reason', true), '');
BEGIN
  IF NEW.match_weights IS NOT DISTINCT FROM OLD.match_weights THEN RETURN NEW; END IF;
  NEW.match_version := OLD.match_version + 1;
  INSERT INTO public.match_config_history (version, kind, config, previous, from_version, changed_by, reason)
  VALUES (NEW.match_version, k, NEW.match_weights, OLD.match_weights, fv, auth.uid(), why);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ai_settings_match_history() FROM PUBLIC;
DROP TRIGGER IF EXISTS ai_settings_match_history ON public.ai_settings;
CREATE TRIGGER ai_settings_match_history BEFORE UPDATE OF match_weights ON public.ai_settings FOR EACH ROW EXECUTE FUNCTION public.ai_settings_match_history();

-- Engine rows remember which settings produced them, so the admin can see which stored matches are out of date.
DO $$ BEGIN
  IF to_regclass('public.match_scores') IS NOT NULL THEN
    ALTER TABLE public.match_scores ADD COLUMN IF NOT EXISTS config_version integer;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 3. The legacy save path (AI Control / older screens) keeps working, with the CORRECT match rules (no "investor" group)
-- ---------------------------------------------------------------------------------------------------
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
    IF jsonb_typeof(_modules) <> 'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(_modules - 'ideas_hub') key) IS DISTINCT FROM ARRAY['chat', 'match', 'strategy', 'validation'] THEN
      RAISE EXCEPTION 'Modules need: validation, strategy, chat, match (and optionally ideas_hub)';
    END IF;
    FOR k, v IN SELECT * FROM jsonb_each(_modules) LOOP
      IF jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'Module % must be on or off', k; END IF;
    END LOOP;
  END IF;

  IF _match_weights IS NOT NULL THEN _match_weights := public.match_i_validate(_match_weights); END IF;

  PERFORM set_config('contriver.match_kind', 'change', true);
  PERFORM set_config('contriver.match_reason', coalesce(why, ''), true);
  PERFORM set_config('contriver.match_from', '', true);
  UPDATE public.ai_settings SET validation_weights = coalesce(_validation_weights, validation_weights), modules_enabled = CASE WHEN _modules IS NULL THEN modules_enabled ELSE _modules || CASE WHEN _modules ? 'ideas_hub' THEN '{}'::jsonb ELSE jsonb_build_object('ideas_hub', coalesce(modules_enabled -> 'ideas_hub', 'true'::jsonb)) END END,
         match_weights = coalesce(_match_weights, match_weights), updated_at = now(), updated_by = uid WHERE id = s.id RETURNING * INTO s;
  IF _modules IS NOT NULL AND coalesce(o.modules_enabled ->> 'ideas_hub', 'true') IS DISTINCT FROM coalesce(_modules ->> 'ideas_hub', coalesce(o.modules_enabled ->> 'ideas_hub', 'true')) THEN
    PERFORM public.admin_i_log(CASE WHEN (_modules ->> 'ideas_hub')::boolean THEN 'ai.ideas_hub_enabled' ELSE 'ai.ideas_hub_disabled' END, 'ai_settings', s.id::text, NULL, why,
      jsonb_build_object('ideas_hub', coalesce((o.modules_enabled ->> 'ideas_hub')::boolean, true)), jsonb_build_object('ideas_hub', (_modules ->> 'ideas_hub')::boolean));
  END IF;
  IF _validation_weights IS NOT NULL OR _match_weights IS NOT NULL
     OR (_modules IS NOT NULL AND (_modules - 'ideas_hub') IS DISTINCT FROM (o.modules_enabled - 'ideas_hub')) THEN
    PERFORM public.admin_i_log('ai.settings_changed', 'ai_settings', s.id::text, NULL, why,
      jsonb_strip_nulls(jsonb_build_object('validation_weights', CASE WHEN _validation_weights IS NOT NULL THEN o.validation_weights END, 'modules', CASE WHEN _modules IS NOT NULL THEN o.modules_enabled - 'ideas_hub' END, 'match_weights', CASE WHEN _match_weights IS NOT NULL THEN o.match_weights END)),
      jsonb_strip_nulls(jsonb_build_object('validation_weights', _validation_weights, 'modules', _modules - 'ideas_hub', 'match_weights', _match_weights)));
  END IF;
  RETURN jsonb_build_object('id', s.id, 'validation_weights', s.validation_weights, 'modules_enabled', s.modules_enabled, 'match_weights', s.match_weights, 'updated_at', s.updated_at,
                            'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by));
END $$;
REVOKE ALL ON FUNCTION public.admin_update_ai_settings(jsonb, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_ai_settings(jsonb, jsonb, jsonb, text) TO authenticated;

-- ---------------------------------------------------------------------------------------------------
-- 4. Match settings: read, publish, roll back
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_match_config() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.ai_settings; stored bigint := 0; newest timestamptz; stale bigint := 0;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO s FROM public.ai_settings WHERE singleton;
  IF s.id IS NULL THEN RAISE EXCEPTION 'AI settings are missing'; END IF;
  IF to_regclass('public.match_scores') IS NOT NULL THEN
    EXECUTE $q$SELECT count(*), max(computed_at), count(*) FILTER (WHERE config_version IS DISTINCT FROM $1)
                FROM public.match_scores WHERE target_type IN ('mentor', 'idea')$q$ INTO stored, newest, stale USING s.match_version;
  END IF;
  RETURN jsonb_build_object(
    'version', s.match_version,
    'config', public.match_i_validate(s.match_weights),
    'updated_at', s.updated_at,
    'updated_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = s.updated_by),
    'defaults', jsonb_build_object('mentor', jsonb_build_object('skill', 50, 'domain', 30, 'experience', 20, 'availability', 0), 'idea', jsonb_build_object('similarity_threshold', 75)),
    'matches', jsonb_build_object('stored', stored, 'newest_at', newest, 'outdated', stale));
END $$;

CREATE OR REPLACE FUNCTION public.admin_match_config_history(_limit integer DEFAULT 20, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lim integer := least(greatest(coalesce(_limit, 20), 1), 50); off integer := greatest(coalesce(_offset, 0), 0);
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.match_config_history),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('version', h.version, 'kind', h.kind, 'config', h.config, 'previous', h.previous, 'from_version', h.from_version,
                       'reason', h.reason, 'created_at', h.created_at, 'changed_by', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name) FROM public.profiles p WHERE p.id = h.changed_by)) ORDER BY h.version DESC)
                      FROM (SELECT * FROM public.match_config_history ORDER BY version DESC LIMIT lim OFFSET off) h), '[]'::jsonb));
END $$;

-- Shared by publish and rollback: compare-and-set on the version, one atomic UPDATE, one critical audit row.
CREATE OR REPLACE FUNCTION public.match_i_apply(_uid uuid, _norm jsonb, _expected integer, _reason text, _kind text, _from integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.ai_settings;
BEGIN
  IF _expected IS NULL THEN RAISE EXCEPTION 'The settings version is missing. Reload the page and try again.'; END IF;
  SELECT * INTO s FROM public.ai_settings WHERE singleton FOR UPDATE;          -- two admins publishing at once are serialised here
  IF s.id IS NULL THEN RAISE EXCEPTION 'AI settings are missing'; END IF;
  IF s.match_version <> _expected THEN
    RAISE EXCEPTION 'Another admin changed the match settings after you opened this page (they are now version %). Reload and review before publishing.', s.match_version USING ERRCODE = '40001';
  END IF;
  IF public.match_i_validate(s.match_weights) = _norm THEN RAISE EXCEPTION 'Nothing to change: these settings are already active' USING ERRCODE = '55000'; END IF;
  PERFORM set_config('contriver.match_kind', _kind, true);
  PERFORM set_config('contriver.match_reason', _reason, true);
  PERFORM set_config('contriver.match_from', coalesce(_from::text, ''), true);
  UPDATE public.ai_settings SET match_weights = _norm, updated_at = now(), updated_by = _uid WHERE id = s.id;
  PERFORM set_config('contriver.match_kind', '', true); PERFORM set_config('contriver.match_reason', '', true); PERFORM set_config('contriver.match_from', '', true);
  PERFORM public.admin_i_log(CASE WHEN _kind = 'rollback' THEN 'match.config_rolled_back' ELSE 'match.config_published' END, 'ai_settings', s.id::text, NULL, _reason,
    jsonb_build_object('version', s.match_version, 'config', public.match_i_validate(s.match_weights)),
    jsonb_build_object('version', s.match_version + 1, 'config', _norm) || CASE WHEN _from IS NOT NULL THEN jsonb_build_object('restored_from', _from) ELSE '{}'::jsonb END);
END $$;
REVOKE ALL ON FUNCTION public.match_i_apply(uuid, jsonb, integer, text, text, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_publish_match_config(_config jsonb, _expected_version integer, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); norm jsonb := public.match_i_validate(_config);
BEGIN
  IF char_length(why) < 5 THEN RAISE EXCEPTION 'Please give a reason (at least 5 characters)'; END IF;
  PERFORM public.match_i_apply(uid, norm, _expected_version, why, 'publish', NULL);
  RETURN public.admin_match_config();
END $$;

CREATE OR REPLACE FUNCTION public.admin_rollback_match_config(_to_version integer, _expected_version integer, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); h public.match_config_history; norm jsonb;
BEGIN
  IF char_length(why) < 5 THEN RAISE EXCEPTION 'Please give a reason (at least 5 characters)'; END IF;
  SELECT * INTO h FROM public.match_config_history WHERE version = _to_version;
  IF h.id IS NULL THEN RAISE EXCEPTION 'That version does not exist'; END IF;
  BEGIN
    norm := public.match_i_validate(h.config);
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Version % is no longer a valid configuration and cannot be restored', _to_version;
  END;
  PERFORM public.match_i_apply(uid, norm, _expected_version, why, 'rollback', _to_version);
  RETURN public.admin_match_config();
END $$;

-- Called by the match-engine edge function (service role) after a recompute. The caller is re-checked here: only an admin's run is recorded.
CREATE OR REPLACE FUNCTION public.match_record_run(_caller uuid, _type text, _processed integer, _written integer, _version integer, _offset integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF _caller IS NULL OR NOT coalesce(public.has_role(_caller, 'admin'), false) THEN RAISE EXCEPTION 'Only admins can record a match run' USING ERRCODE = '42501'; END IF;
  IF _type NOT IN ('mentor', 'idea') THEN RAISE EXCEPTION 'Unknown match type'; END IF;
  INSERT INTO public.admin_audit_log (actor_id, action, target_type, target_id, after)
  VALUES (_caller, 'match.recompute', 'match_scores', _type,
          jsonb_build_object('processed', _processed, 'matches_written', _written, 'config_version', _version, 'offset', _offset));
END $$;
REVOKE ALL ON FUNCTION public.match_record_run(uuid, text, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_record_run(uuid, text, integer, integer, integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_match_config(), public.admin_match_config_history(integer, integer), public.admin_publish_match_config(jsonb, integer, text),
  public.admin_rollback_match_config(integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_match_config(), public.admin_match_config_history(integer, integer), public.admin_publish_match_config(jsonb, integer, text),
  public.admin_rollback_match_config(integer, integer, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------
-- 5. Realtime Monitor: the event feed
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  category text NOT NULL CHECK (category IN ('account', 'idea', 'mentor', 'workspace', 'learning', 'moderation', 'email', 'security', 'system', 'admin')),
  event text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'notice', 'warning', 'critical')),
  status text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'failed', 'pending')),
  actor_id uuid,                                  -- no foreign key: the feed must survive account deletion
  entity_type text,
  entity_id text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,       -- small, hand-picked, non-sensitive facts only (set by the triggers below, never by a user)
  dedupe_key text UNIQUE
);
CREATE INDEX IF NOT EXISTS platform_events_time_idx ON public.platform_events (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS platform_events_cat_idx ON public.platform_events (category, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_events_sev_idx ON public.platform_events (severity, created_at DESC) WHERE severity <> 'info';
ALTER TABLE public.platform_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read platform events" ON public.platform_events;
CREATE POLICY "Admins read platform events" ON public.platform_events FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.platform_events FROM anon, authenticated;
GRANT SELECT ON public.platform_events TO authenticated;      -- RLS limits this to admins (and Realtime applies the same policy)
GRANT SELECT, INSERT, DELETE ON public.platform_events TO service_role;

-- Nobody edits history; only the retention function below may delete, and only routine rows.
CREATE OR REPLACE FUNCTION public.platform_events_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('contriver.monitor_prune', true) = '1' THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'Platform events are append-only' USING ERRCODE = '42501';
END $$;
DROP TRIGGER IF EXISTS platform_events_immutable ON public.platform_events;
CREATE TRIGGER platform_events_immutable BEFORE UPDATE OR DELETE ON public.platform_events FOR EACH ROW EXECUTE FUNCTION public.platform_events_immutable();

-- The ONLY writer. Not callable from the browser. A failure here never stops the real action (it is logged as a warning).
CREATE OR REPLACE FUNCTION public.monitor_i_emit(_category text, _event text, _severity text, _status text, _actor uuid, _etype text, _eid text, _detail jsonb, _dedupe text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d jsonb := coalesce(_detail, '{}'::jsonb);
BEGIN
  IF octet_length(d::text) > 2000 THEN d := jsonb_build_object('truncated', true); END IF;
  INSERT INTO public.platform_events (category, event, severity, status, actor_id, entity_type, entity_id, detail, dedupe_key)
  VALUES (_category, left(_event, 80), _severity, _status, _actor, left(_etype, 40), left(_eid, 80), d, left(_dedupe, 200))
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'monitor event not recorded: %', SQLERRM;
END $$;
REVOKE ALL ON FUNCTION public.monitor_i_emit(text, text, text, text, uuid, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;

-- ---- triggers that feed it (all AFTER, row level, never raise) -----------------------------------
CREATE OR REPLACE FUNCTION public.monitor_t_profiles() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.monitor_i_emit('account', 'user.registered', 'info', 'ok', NEW.id, 'profile', NEW.id::text, '{}', 'reg:' || NEW.id::text);
  ELSE
    IF coalesce(NEW.is_banned, false) IS DISTINCT FROM coalesce(OLD.is_banned, false) THEN
      PERFORM public.monitor_i_emit('account', CASE WHEN NEW.is_banned THEN 'user.suspended' ELSE 'user.reinstated' END, 'notice', 'ok', NEW.id, 'profile', NEW.id::text, '{}', NULL);
    END IF;
    -- many small edits are collapsed: at most ONE profile-update event per person per hour
    PERFORM public.monitor_i_emit('account', 'user.profile_updated', 'info', 'ok', NEW.id, 'profile', NEW.id::text, '{}',
      'profupd:' || NEW.id::text || ':' || to_char(date_trunc('hour', now()), 'YYYYMMDDHH24'));
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_profiles: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_ideas() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pub boolean := coalesce((to_jsonb(NEW) ->> 'is_published')::boolean, false);
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.monitor_i_emit('idea', 'idea.created', 'info', 'ok', (to_jsonb(NEW) ->> 'user_id')::uuid, 'idea', NEW.id::text, jsonb_build_object('published', pub), 'idea:' || NEW.id::text || ':created');
    IF pub THEN PERFORM public.monitor_i_emit('idea', 'idea.published', 'info', 'ok', (to_jsonb(NEW) ->> 'user_id')::uuid, 'idea', NEW.id::text, '{}', 'idea:' || NEW.id::text || ':published'); END IF;
  ELSIF pub AND NOT coalesce((to_jsonb(OLD) ->> 'is_published')::boolean, false) THEN
    PERFORM public.monitor_i_emit('idea', 'idea.published', 'info', 'ok', (to_jsonb(NEW) ->> 'user_id')::uuid, 'idea', NEW.id::text, '{}', 'idea:' || NEW.id::text || ':published');
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_ideas: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_mentor_applications() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Status changes (approved / rejected / suspended ...) already reach the feed through the admin audit mirror, so only the submission is emitted here.
  PERFORM public.monitor_i_emit('mentor', 'mentor.application_submitted', 'info', 'ok', NEW.user_id, 'mentor_application', NEW.id::text, '{}', 'mapp:' || NEW.id::text || ':new');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_mentor_applications: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_mentor_requests() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.monitor_i_emit('mentor', 'mentor.request_created', 'info', 'ok', NEW.requester_id, 'mentor_request', NEW.id::text, '{}', 'mreq:' || NEW.id::text);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_mentor_requests: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_mentor_sessions() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.monitor_i_emit('mentor', 'mentor.session_' || NEW.status, 'info', 'ok', NULL, 'mentor_session', NEW.id::text, '{}', 'msess:' || NEW.id::text || ':' || NEW.status);
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.monitor_i_emit('mentor', 'mentor.session_' || NEW.status, CASE WHEN NEW.status IN ('failed', 'no_show') THEN 'warning' ELSE 'info' END,
      CASE WHEN NEW.status = 'failed' THEN 'failed' ELSE 'ok' END, NULL, 'mentor_session', NEW.id::text, '{}', 'msess:' || NEW.id::text || ':' || NEW.status);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_mentor_sessions: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_workspaces() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'idea_workspaces' THEN
    PERFORM public.monitor_i_emit('workspace', 'workspace.created', 'info', 'ok', (to_jsonb(NEW) ->> 'user_id')::uuid, 'workspace', NEW.id::text, '{}', 'ws:' || NEW.id::text);
  ELSE
    PERFORM public.monitor_i_emit('workspace', 'workspace.member_added', 'info', 'ok', (to_jsonb(NEW) ->> 'user_id')::uuid, 'workspace', (to_jsonb(NEW) ->> 'workspace_id'), '{}', 'wsm:' || NEW.id::text);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_workspaces: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_reports() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- the reporter is deliberately NOT recorded
  PERFORM public.monitor_i_emit('moderation', 'moderation.report_filed', 'notice', 'ok', NULL, 'report', NEW.id::text,
    jsonb_build_object('content_type', NEW.content_type, 'reason', NEW.reason), 'rep:' || NEW.id::text);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_reports: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_learning() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'published' AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.monitor_i_emit('learning', 'learning.published', 'info', 'ok', NULL, 'learning_content', NEW.id::text, '{}', 'lrn:' || NEW.id::text || ':pub:' || extract(epoch FROM now())::bigint::text);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_learning: %', SQLERRM; RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.monitor_t_email() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'failed' AND NEW.status IS DISTINCT FROM OLD.status THEN
    -- no address, subject or body: only the category and how many tries it had
    PERFORM public.monitor_i_emit('email', 'email.failed', 'warning', 'failed', NULL, 'email', NEW.id::text,
      jsonb_build_object('category', NEW.category, 'attempts', NEW.attempts), 'mail:' || NEW.id::text || ':failed');
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_email: %', SQLERRM; RETURN NULL;
END $$;

-- Every admin audit entry is mirrored here, ALWAYS and unsampled; this is how critical events reach the live feed. Nothing about the entry's
-- before/after/reason is copied, only what happened and to what kind of thing.
CREATE OR REPLACE FUNCTION public.monitor_t_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE sev text := public.admin_audit_severity(NEW.action); head text := split_part(NEW.action, '.', 1);
BEGIN
  PERFORM public.monitor_i_emit(
    CASE WHEN head IN ('security', 'role', 'admin') THEN 'security' WHEN head IN ('moderation', 'report', 'export') THEN 'moderation'
         WHEN head IN ('ai', 'settings', 'match', 'platform') THEN 'system' ELSE 'admin' END,
    NEW.action, sev, CASE WHEN NEW.outcome = 'failure' THEN 'failed' ELSE 'ok' END, NEW.actor_id, NEW.target_type, NEW.target_id,
    '{}', 'audit:' || NEW.id::text);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'monitor_t_audit: %', SQLERRM; RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.monitor_t_profiles(), public.monitor_t_ideas(), public.monitor_t_mentor_applications(), public.monitor_t_mentor_requests(),
  public.monitor_t_mentor_sessions(), public.monitor_t_workspaces(), public.monitor_t_reports(), public.monitor_t_learning(), public.monitor_t_email(), public.monitor_t_audit() FROM PUBLIC;

-- Install the triggers only on tables / columns that exist in this database.
DO $$
DECLARE cols text;
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_profiles_ins ON public.profiles; DROP TRIGGER IF EXISTS monitor_profiles_upd ON public.profiles;
    CREATE TRIGGER monitor_profiles_ins AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.monitor_t_profiles();
    SELECT string_agg(quote_ident(c), ', ') INTO cols FROM unnest(ARRAY['full_name', 'headline', 'bio', 'skills', 'interests', 'avatar_url', 'is_banned']) c
      WHERE EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = c);
    IF cols IS NOT NULL THEN   -- column-specific, so counters and timestamps never fire it
      EXECUTE format('CREATE TRIGGER monitor_profiles_upd AFTER UPDATE OF %s ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.monitor_t_profiles()', cols);
    END IF;
  END IF;
  IF to_regclass('public.ideas') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_ideas ON public.ideas;
    CREATE TRIGGER monitor_ideas AFTER INSERT OR UPDATE OF is_published ON public.ideas FOR EACH ROW EXECUTE FUNCTION public.monitor_t_ideas();
  END IF;
  IF to_regclass('public.mentor_applications') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_mentor_applications ON public.mentor_applications;
    CREATE TRIGGER monitor_mentor_applications AFTER INSERT ON public.mentor_applications FOR EACH ROW EXECUTE FUNCTION public.monitor_t_mentor_applications();
  END IF;
  IF to_regclass('public.mentor_requests') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_mentor_requests ON public.mentor_requests;
    CREATE TRIGGER monitor_mentor_requests AFTER INSERT ON public.mentor_requests FOR EACH ROW EXECUTE FUNCTION public.monitor_t_mentor_requests();
  END IF;
  IF to_regclass('public.mentor_sessions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_mentor_sessions ON public.mentor_sessions;
    CREATE TRIGGER monitor_mentor_sessions AFTER INSERT OR UPDATE OF status ON public.mentor_sessions FOR EACH ROW EXECUTE FUNCTION public.monitor_t_mentor_sessions();
  END IF;
  IF to_regclass('public.idea_workspaces') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_workspaces ON public.idea_workspaces;
    CREATE TRIGGER monitor_workspaces AFTER INSERT ON public.idea_workspaces FOR EACH ROW EXECUTE FUNCTION public.monitor_t_workspaces();
  END IF;
  IF to_regclass('public.workspace_members') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_workspace_members ON public.workspace_members;
    CREATE TRIGGER monitor_workspace_members AFTER INSERT ON public.workspace_members FOR EACH ROW EXECUTE FUNCTION public.monitor_t_workspaces();
  END IF;
  IF to_regclass('public.content_reports') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_reports ON public.content_reports;
    CREATE TRIGGER monitor_reports AFTER INSERT ON public.content_reports FOR EACH ROW EXECUTE FUNCTION public.monitor_t_reports();
  END IF;
  IF to_regclass('public.learning_content') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_learning ON public.learning_content;
    CREATE TRIGGER monitor_learning AFTER UPDATE OF status ON public.learning_content FOR EACH ROW EXECUTE FUNCTION public.monitor_t_learning();
  END IF;
  IF to_regclass('public.email_outbox') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_email ON public.email_outbox;
    CREATE TRIGGER monitor_email AFTER UPDATE OF status ON public.email_outbox FOR EACH ROW EXECUTE FUNCTION public.monitor_t_email();
  END IF;
  IF to_regclass('public.admin_audit_log') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS monitor_audit ON public.admin_audit_log;
    CREATE TRIGGER monitor_audit AFTER INSERT ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.monitor_t_audit();
  END IF;
END $$;

-- Realtime: ONE table is published for the monitor (rows are filtered by the admin-only policy above).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'platform_events') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.platform_events;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------
-- 6. Reading the feed (admin only, filtered and paged in the database)
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_monitor_events(_filters jsonb DEFAULT '{}'::jsonb, _limit integer DEFAULT 50, _offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE f jsonb := coalesce(_filters, '{}'::jsonb); lim integer := least(greatest(coalesce(_limit, 50), 1), 100); off integer := greatest(coalesce(_offset, 0), 0);
        t_from timestamptz; t_to timestamptz; cat text := nullif(f ->> 'category', 'all'); sev text := nullif(f ->> 'severity', 'all'); st text := nullif(f ->> 'status', 'all');
        qq text := nullif(btrim(coalesce(f ->> 'q', '')), ''); pat text; total bigint; items jsonb;
BEGIN
  PERFORM public.admin_i_require();
  IF cat IS NOT NULL AND cat NOT IN ('account', 'idea', 'mentor', 'workspace', 'learning', 'moderation', 'email', 'security', 'system', 'admin') THEN RAISE EXCEPTION 'Unknown category'; END IF;
  IF sev IS NOT NULL AND sev NOT IN ('info', 'notice', 'warning', 'critical') THEN RAISE EXCEPTION 'Unknown severity'; END IF;
  IF st IS NOT NULL AND st NOT IN ('ok', 'failed', 'pending') THEN RAISE EXCEPTION 'Unknown status'; END IF;
  BEGIN t_from := (f ->> 'from')::timestamptz; t_to := (f ->> 'to')::timestamptz;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'The time range is not valid'; END;
  t_to := coalesce(t_to, now() + interval '1 minute');
  t_from := greatest(coalesce(t_from, now() - interval '24 hours'), now() - interval '90 days');      -- the feed is only kept for a limited time
  IF t_from >= t_to THEN RAISE EXCEPTION 'The end of the time range is before its start'; END IF;
  IF qq IS NOT NULL THEN pat := '%' || replace(replace(replace(left(qq, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%'; END IF;

  SELECT count(*) INTO total FROM public.platform_events e
   WHERE e.created_at >= t_from AND e.created_at < t_to AND (cat IS NULL OR e.category = cat) AND (sev IS NULL OR e.severity = sev) AND (st IS NULL OR e.status = st)
     AND (pat IS NULL OR e.event ILIKE pat OR e.category ILIKE pat OR e.entity_type ILIKE pat);

  SELECT coalesce(jsonb_agg(jsonb_build_object('uid', 'e' || r.id, 'id', r.id, 'created_at', r.created_at, 'category', r.category, 'event', r.event, 'severity', r.severity,
           'status', r.status, 'entity_type', r.entity_type, 'entity_id', r.entity_id, 'detail', r.detail,
           'actor', CASE WHEN r.actor_id IS NULL THEN NULL ELSE jsonb_build_object('id', r.actor_id, 'name', (SELECT p.full_name FROM public.profiles p WHERE p.id = r.actor_id)) END
         ) ORDER BY r.created_at DESC, r.id DESC), '[]'::jsonb) INTO items
  FROM (SELECT e.* FROM public.platform_events e
         WHERE e.created_at >= t_from AND e.created_at < t_to AND (cat IS NULL OR e.category = cat) AND (sev IS NULL OR e.severity = sev) AND (st IS NULL OR e.status = st)
           AND (pat IS NULL OR e.event ILIKE pat OR e.category ILIKE pat OR e.entity_type ILIKE pat)
         ORDER BY e.created_at DESC, e.id DESC LIMIT lim OFFSET off) r;
  RETURN jsonb_build_object('rows', items, 'total', total, 'generated_at', now(), 'from', t_from, 'to', t_to);
END $$;

-- Headline numbers. Anything that cannot be measured reliably is returned as NULL / listed under "unavailable", never as 0.
CREATE OR REPLACE FUNCTION public.admin_monitor_summary(_hours integer DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE h integer := least(greatest(coalesce(_hours, 24), 1), 720); since timestamptz; by_cat jsonb; signins bigint; mail jsonb := NULL; first_at timestamptz;
BEGIN
  PERFORM public.admin_i_require();
  since := now() - make_interval(hours => h);
  SELECT min(created_at) INTO first_at FROM public.platform_events;
  SELECT coalesce(jsonb_object_agg(category, n), '{}'::jsonb) INTO by_cat FROM (SELECT category, count(*) n FROM public.platform_events WHERE created_at >= since GROUP BY category) c;
  BEGIN
    SELECT count(*) INTO signins FROM auth.users u WHERE (to_jsonb(u) ->> 'last_sign_in_at')::timestamptz >= since;
  EXCEPTION WHEN OTHERS THEN signins := NULL; END;
  IF to_regclass('public.email_outbox') IS NOT NULL THEN
    mail := jsonb_build_object(
      'waiting', (SELECT count(*) FROM public.email_outbox WHERE status IN ('pending', 'sending')),
      'failed', (SELECT count(*) FROM public.email_outbox WHERE status = 'failed' AND created_at >= since),
      'sender_last_seen', CASE WHEN to_regclass('public.email_dispatch_state') IS NOT NULL THEN (SELECT last_claim_at FROM public.email_dispatch_state LIMIT 1) END);
  END IF;
  RETURN jsonb_build_object(
    'window_hours', h, 'generated_at', now(), 'recording_since', first_at,
    'events', jsonb_build_object('total', (SELECT count(*) FROM public.platform_events WHERE created_at >= since), 'by_category', by_cat,
                                 'failed', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND status = 'failed'),
                                 'critical', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND severity = 'critical')),
    'registrations', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND event = 'user.registered'),
    'ideas_created', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND event = 'idea.created'),
    'mentor_activity', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND category = 'mentor'),
    'workspace_activity', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND category = 'workspace'),
    'profile_updates', (SELECT count(*) FROM public.platform_events WHERE created_at >= since AND event = 'user.profile_updated'),
    'signed_in', signins,
    'email', mail,
    'unavailable', jsonb_build_array('active_sessions', 'background_jobs', 'api_errors', 'ai_failures'));
END $$;

REVOKE ALL ON FUNCTION public.admin_monitor_events(jsonb, integer, integer), public.admin_monitor_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_monitor_events(jsonb, integer, integer), public.admin_monitor_summary(integer) TO authenticated, service_role;

-- Retention (service role / scheduled job): routine events are kept 30 days, warnings 90, critical ones 1 year. The permanent record of
-- critical admin actions is admin_audit_log, which this never touches.
CREATE OR REPLACE FUNCTION public.monitor_prune_events() RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n bigint;
BEGIN
  PERFORM set_config('contriver.monitor_prune', '1', true);
  DELETE FROM public.platform_events WHERE (severity IN ('info', 'notice') AND created_at < now() - interval '30 days')
     OR (severity = 'warning' AND created_at < now() - interval '90 days') OR (severity = 'critical' AND created_at < now() - interval '365 days');
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('contriver.monitor_prune', '0', true);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.monitor_prune_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.monitor_prune_events() TO service_role;

-- ---------------------------------------------------------------------------------------------------
-- ROLLBACK NOTES (manual): DROP TRIGGER monitor_* ; DROP TABLE platform_events; DROP TRIGGER ai_settings_match_history ON ai_settings;
-- DROP TABLE match_config_history; ALTER TABLE ai_settings DROP COLUMN match_version; ALTER TABLE match_scores DROP COLUMN config_version.
-- The active settings themselves live in ai_settings.match_weights and are untouched by dropping the history.
