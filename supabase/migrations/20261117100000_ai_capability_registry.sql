-- AI Control & Governance, phase 1: a central AI CAPABILITY REGISTRY enforced by the backend.
--   * ai_capabilities       platform -> module -> (sub-module) -> feature. Each feature row names the request-gate feature (limiter_feature) it guards, i.e. the same names the
--                           rate limiter already uses, so every AI function is covered by ONE check inside beginRequest(), not by per-function flags.
--   * ai_capability_audit   immutable history of every change (who, before, after, why, version).
--   * ai_capability_check() the resolver: platform on? module on? feature on? role allowed? Called by the edge functions with the service role only.
--   * admin_ai_registry_list / admin_ai_capability_set / admin_ai_capability_history: admin-only (checked in the database).
-- The five legacy module switches (ai_settings.modules_enabled: validation, strategy, chat, match, ideas_hub) stay: the registry rows with those keys are kept in step with them
-- in both directions (one truth, no duplicate flags). Pitch Studio benchmarks, the CIOS engine and every existing table are NOT touched; the registry only decides availability.
-- Idempotent and non-destructive. Rollback: DROP TABLE public.ai_capability_audit, public.ai_capabilities CASCADE; DROP TRIGGER ai_settings_sync_registry ON public.ai_settings;

CREATE TABLE IF NOT EXISTS public.ai_capabilities (
  id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9][a-z0-9:_.-]{0,63}$'),
  kind text NOT NULL CHECK (kind IN ('platform', 'module', 'submodule', 'feature')),
  parent_key text REFERENCES public.ai_capabilities(key) ON UPDATE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  description text CHECK (description IS NULL OR char_length(description) <= 600),
  limiter_feature text UNIQUE CHECK (limiter_feature IS NULL OR limiter_feature ~ '^[a-z0-9][a-z0-9:_.-]{1,63}$'),   -- the request-gate feature this row guards
  enabled boolean NOT NULL DEFAULT true,
  allowed_roles text[] CHECK (allowed_roles IS NULL OR (cardinality(allowed_roles) >= 1 AND allowed_roles <@ ARRAY['student','innovator','startup','investor','mentor','admin'])),   -- NULL = every role
  unavailable_message text CHECK (unavailable_message IS NULL OR char_length(unavailable_message) <= 240),
  configuration jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(configuration) = 'object'),
  version integer NOT NULL DEFAULT 1,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CONSTRAINT aicap_parent CHECK ((kind = 'platform') = (parent_key IS NULL)),
  CONSTRAINT aicap_not_self CHECK (parent_key IS DISTINCT FROM key)
);
CREATE INDEX IF NOT EXISTS aicap_parent_idx ON public.ai_capabilities (parent_key);
ALTER TABLE public.ai_capabilities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_capabilities FROM anon, authenticated;
GRANT ALL ON public.ai_capabilities TO service_role;

CREATE TABLE IF NOT EXISTS public.ai_capability_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capability_key text NOT NULL,
  action text NOT NULL CHECK (action IN ('seed', 'update', 'legacy_sync')),
  actor_id uuid,
  before jsonb,
  after jsonb,
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  version integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS aicapa_key_idx ON public.ai_capability_audit (capability_key, created_at DESC);
ALTER TABLE public.ai_capability_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_capability_audit FROM anon, authenticated;
GRANT ALL ON public.ai_capability_audit TO service_role;
CREATE OR REPLACE FUNCTION public.ai_cap_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'The AI capability history cannot be changed'; END $$;
DROP TRIGGER IF EXISTS ai_cap_audit_no_change ON public.ai_capability_audit;
CREATE TRIGGER ai_cap_audit_no_change BEFORE UPDATE OR DELETE ON public.ai_capability_audit FOR EACH ROW EXECUTE FUNCTION public.ai_cap_audit_immutable();

-- ---- the registry: ONLY capabilities that exist in the code today (each limiter_feature is a real edge-function feature name) ---------------------------------------
-- legacy module switches start from what an admin already saved in ai_settings
CREATE OR REPLACE FUNCTION public.ai_cap_legacy(_k text) RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce((SELECT (modules_enabled ->> _k) IS DISTINCT FROM 'false' FROM public.ai_settings LIMIT 1), true)
$$;
WITH s(key, kind, parent_key, display_name, description, limiter_feature, sort_order, legacy) AS (VALUES
  ('ai',                       'platform',  NULL,          'AI system',                      'Master switch for every AI feature. Switching it off stops all AI requests; non-AI parts of the platform keep working.', NULL, 0, false),
  ('chat',                     'module',    'ai',          'AI Co-Founder & AI Mentor',      'The CONTRIVER AI chat workspace and the AI Mentor.', NULL, 10, true),
  ('ai_chat',                  'submodule', 'chat',        'CONTRIVER AI chat',              'Every mode of the CONTRIVER AI chat.', 'ai-chat', 11, false),
  ('ai_chat.mentor',           'feature',   'ai_chat',     'Co-Founder (mentor mode)',       NULL, 'ai-chat:mentor', 12, false),
  ('ai_chat.explorer',         'feature',   'ai_chat',     'Idea explorer mode',             NULL, 'ai-chat:explorer', 13, false),
  ('ai_chat.ideas',            'feature',   'ai_chat',     'Ideas mode',                     NULL, 'ai-chat:ideas', 14, false),
  ('ai_chat.strategy',         'feature',   'ai_chat',     'Strategy mode',                  NULL, 'ai-chat:strategy', 15, false),
  ('ai_chat.market',           'feature',   'ai_chat',     'Market mode',                    NULL, 'ai-chat:market', 16, false),
  ('ai_chat.ppt',              'feature',   'ai_chat',     'Presentation mode',              NULL, 'ai-chat:ppt', 17, false),
  ('ai_chat.pitch_feedback',   'feature',   'ai_chat',     'Pitch feedback mode (legacy)',   'No longer offered in the app; the server still accepts it, so it can be switched off here.', 'ai-chat:pitch_feedback', 18, false),
  ('ai_mentor',                'feature',   'chat',        'AI Mentor',                      'The AI mentor assistant (also open to signed-out visitors). This is not the human mentor booking system.', 'ai-mentor', 19, false),
  ('validation',               'module',    'ai',          'Idea validation',                'AI scoring of ideas in the idea workspace.', NULL, 20, true),
  ('validation.run',           'feature',   'validation',  'Run idea validation',            NULL, 'idea-validator', 21, false),
  ('ideas_hub',                'module',    'ai',          'Ideas Hub generator',            'AI idea generation and budget estimates in the Ideas Hub. Browsing saved ideas is not affected.', NULL, 30, true),
  ('ideas_hub.generate',       'feature',   'ideas_hub',   'Generate ideas / budget estimate', 'One server function serves both; separate switches need operation-level wiring (not built yet).', 'idea-generator', 31, false),
  ('my_ideas',                 'module',    'ai',          'My Ideas',                       'AI assistance for ideas you own.', NULL, 40, false),
  ('my_ideas.evolution',       'feature',   'my_ideas',    'Idea evolution',                 NULL, 'idea-evolution', 41, false),
  ('explore',                  'module',    'ai',          'Explore',                        'AI insights on ideas in Explore. Ordinary browsing, search and filters are not AI and are not affected.', NULL, 50, false),
  ('explore.insights',         'feature',   'explore',     'AI idea insights',               NULL, 'idea-explorer', 51, false),
  ('strategy',                 'module',    'ai',          'Strategy & execution',           'AI strategy generation.', NULL, 60, true),
  ('strategy.build',           'feature',   'strategy',    'Strategy builder',               NULL, 'strategy-builder', 61, false),
  ('pitch_studio',             'module',    'ai',          'Pitch Studio',                   'Availability and access only. Evaluation criteria, weights and the CIOS engine are managed in Pitch Studio benchmarks and are never changed here.', NULL, 70, false),
  ('pitch_studio.evaluate',    'feature',   'pitch_studio','Pitch evaluation',               NULL, 'pitch-evaluate', 71, false),
  ('pitch_studio.regenerate',  'feature',   'pitch_studio','Improve & regenerate pitch',     NULL, 'pitch-regenerate', 72, false),
  ('pitch_studio.feedback',    'feature',   'pitch_studio','Pitch feedback (earlier tool)',  NULL, 'pitch-feedback', 73, false),
  ('pitch_studio.rewrite',     'feature',   'pitch_studio','Pitch rewrite (earlier tool)',   NULL, 'pitch-regenerator', 74, false),
  ('pitch_studio.deck',        'feature',   'pitch_studio','Pitch deck generator',           NULL, 'pitch-deck-generator', 75, false),
  ('match',                    'module',    'ai',          'Matching',                       'Mentor, idea and investor matching.', NULL, 80, true),
  ('match.engine',             'feature',   'match',       'Match engine',                   NULL, 'match-engine', 81, false),
  ('match.investors',          'feature',   'match',       'Investor matcher',               NULL, 'investor-matcher', 82, false),
  ('insights',                 'module',    'ai',          'Role insights',                  'AI summaries on role dashboards.', NULL, 90, false),
  ('insights.role',            'feature',   'insights',    'Role intelligence',              NULL, 'role-intelligence', 91, false),
  ('admin_ai',                 'module',    'ai',          'Admin intelligence',             'AI assistance inside the admin panel.', NULL, 100, false),
  ('admin_ai.intelligence',    'feature',   'admin_ai',    'Admin intelligence',             NULL, 'admin-intelligence', 101, false)
), ins AS (
  INSERT INTO public.ai_capabilities (key, kind, parent_key, display_name, description, limiter_feature, sort_order, enabled)
  SELECT key, kind, parent_key, display_name, description, limiter_feature, sort_order, CASE WHEN legacy THEN public.ai_cap_legacy(key) ELSE true END FROM s
  ON CONFLICT (key) DO NOTHING RETURNING key
)
SELECT count(*) FROM ins;
INSERT INTO public.ai_capability_audit (capability_key, action, after, reason, version)
SELECT c.key, 'seed', to_jsonb(c) - 'id', 'Registry created by migration', c.version FROM public.ai_capabilities c
WHERE NOT EXISTS (SELECT 1 FROM public.ai_capability_audit a WHERE a.capability_key = c.key);

-- ---- the resolver ------------------------------------------------------------------------------------------------------------------------------------------------
-- Order of checks: platform switch -> module -> sub-module -> feature -> the person's role. A switch that is off at ANY level blocks. Role limits are cumulative (every level that
-- names roles must allow one of the person's roles); admins are exempt from role limits only, never from an off switch.
-- A request the registry does not know is allowed only if it is not an AI request, or if the platform switch is on (so an emergency stop also covers a newly added AI function).
CREATE OR REPLACE FUNCTION public.ai_capability_check(_feature text, _also text[] DEFAULT '{}', _user uuid DEFAULT NULL, _kind text DEFAULT 'ai')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE keys text[] := array_append(coalesce(_also, '{}'), _feature); r record; roles text[] := '{}'; is_admin boolean; seen boolean := false;
  dflt constant text := 'This AI feature is currently unavailable.';
BEGIN
  IF _user IS NOT NULL THEN SELECT coalesce(array_agg(role::text), '{}') INTO roles FROM public.user_roles WHERE user_id = _user; END IF;
  is_admin := 'admin' = ANY (roles);
  FOR r IN
    WITH RECURSIVE chain AS (
      SELECT c.key, c.parent_key, c.enabled, c.allowed_roles, c.unavailable_message FROM public.ai_capabilities c WHERE c.limiter_feature = ANY (keys)
      UNION
      SELECT p.key, p.parent_key, p.enabled, p.allowed_roles, p.unavailable_message FROM public.ai_capabilities p JOIN chain ch ON p.key = ch.parent_key
    ) SELECT key, enabled, allowed_roles, unavailable_message FROM chain ORDER BY key
  LOOP
    seen := true;
    IF NOT r.enabled THEN RETURN jsonb_build_object('allowed', false, 'code', 'capability_disabled', 'message', coalesce(r.unavailable_message, dflt), 'blocked_by', r.key); END IF;
  END LOOP;
  IF NOT seen THEN
    IF _kind <> 'ai' THEN RETURN jsonb_build_object('allowed', true); END IF;
    SELECT key, enabled, unavailable_message INTO r FROM public.ai_capabilities WHERE kind = 'platform';
    IF FOUND AND NOT r.enabled THEN RETURN jsonb_build_object('allowed', false, 'code', 'capability_disabled', 'message', coalesce(r.unavailable_message, dflt), 'blocked_by', r.key); END IF;
    RETURN jsonb_build_object('allowed', true);
  END IF;
  IF NOT is_admin THEN
    FOR r IN
      WITH RECURSIVE chain AS (
        SELECT c.key, c.parent_key, c.allowed_roles FROM public.ai_capabilities c WHERE c.limiter_feature = ANY (keys)
        UNION
        SELECT p.key, p.parent_key, p.allowed_roles FROM public.ai_capabilities p JOIN chain ch ON p.key = ch.parent_key
      ) SELECT key, allowed_roles FROM chain WHERE allowed_roles IS NOT NULL ORDER BY key
    LOOP
      IF NOT (roles && r.allowed_roles) THEN
        RETURN jsonb_build_object('allowed', false, 'code', 'capability_role', 'message', 'Your account does not have access to this AI feature.', 'blocked_by', r.key);
      END IF;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('allowed', true);
END $$;
REVOKE ALL ON FUNCTION public.ai_capability_check(text, text[], uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_capability_check(text, text[], uuid, text) TO service_role;

-- ---- legacy sync: an admin who still saves the older module switches moves the matching registry rows too ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_settings_sync_registry() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text; want boolean; c public.ai_capabilities;
BEGIN
  FOREACH k IN ARRAY ARRAY['validation', 'strategy', 'chat', 'match', 'ideas_hub'] LOOP
    want := (NEW.modules_enabled ->> k) IS DISTINCT FROM 'false';
    SELECT * INTO c FROM public.ai_capabilities WHERE key = k FOR UPDATE;
    IF FOUND AND c.enabled IS DISTINCT FROM want THEN
      UPDATE public.ai_capabilities SET enabled = want, version = version + 1, updated_at = now(), updated_by = auth.uid() WHERE key = k;
      INSERT INTO public.ai_capability_audit (capability_key, action, actor_id, before, after, reason, version)
      VALUES (k, 'legacy_sync', auth.uid(), jsonb_build_object('enabled', c.enabled), jsonb_build_object('enabled', want), 'Changed through the older AI module switches', c.version + 1);
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ai_settings_sync_registry ON public.ai_settings;
CREATE TRIGGER ai_settings_sync_registry AFTER INSERT OR UPDATE OF modules_enabled ON public.ai_settings FOR EACH ROW EXECUTE FUNCTION public.ai_settings_sync_registry();

-- ---- admin RPCs ---------------------------------------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_ai_registry_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require();
BEGIN
  RETURN jsonb_build_object('capabilities', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'key', c.key, 'kind', c.kind, 'parent_key', c.parent_key, 'display_name', c.display_name, 'description', c.description, 'limiter_feature', c.limiter_feature,
      'enabled', c.enabled, 'allowed_roles', c.allowed_roles, 'unavailable_message', c.unavailable_message, 'version', c.version, 'sort_order', c.sort_order, 'updated_at', c.updated_at,
      'updated_by', (SELECT p.full_name FROM public.profiles p WHERE p.id = c.updated_by),
      'requests_24h', CASE WHEN c.limiter_feature IS NULL THEN NULL ELSE (SELECT count(*) FROM public.request_events e WHERE e.feature = c.limiter_feature AND e.created_at > now() - interval '24 hours') END,
      'failed_24h', CASE WHEN c.limiter_feature IS NULL THEN NULL ELSE (SELECT count(*) FROM public.request_events e WHERE e.feature = c.limiter_feature AND e.status = 'failed' AND e.created_at > now() - interval '24 hours') END
    ) ORDER BY c.sort_order, c.key) FROM public.ai_capabilities c), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_capability_set(
  _key text, _enabled boolean DEFAULT NULL, _allowed_roles text[] DEFAULT NULL, _all_roles boolean DEFAULT false, _message text DEFAULT NULL, _clear_message boolean DEFAULT false,
  _reason text DEFAULT NULL, _expected_version integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text; c public.ai_capabilities; n public.ai_capabilities;
BEGIN
  IF _enabled IS NULL AND _allowed_roles IS NULL AND NOT _all_roles AND _message IS NULL AND NOT _clear_message THEN RAISE EXCEPTION 'Nothing to change'; END IF;
  SELECT * INTO c FROM public.ai_capabilities WHERE key = _key FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That AI capability does not exist'; END IF;
  -- switching the whole AI system off is the emergency stop: it needs a reason
  why := public.admin_i_reason(_reason, c.kind = 'platform' AND _enabled IS NOT DISTINCT FROM false);
  IF _expected_version IS NOT NULL AND _expected_version <> c.version THEN RAISE EXCEPTION 'This setting changed while you were editing it. Reload and try again.'; END IF;
  IF _allowed_roles IS NOT NULL AND (cardinality(_allowed_roles) < 1 OR NOT (_allowed_roles <@ ARRAY['student','innovator','startup','investor','mentor','admin'])) THEN RAISE EXCEPTION 'Choose at least one valid role'; END IF;
  IF _message IS NOT NULL AND char_length(btrim(_message)) > 240 THEN RAISE EXCEPTION 'The unavailable message is too long (240 characters at most)'; END IF;
  UPDATE public.ai_capabilities SET
    enabled = coalesce(_enabled, enabled),
    allowed_roles = CASE WHEN _all_roles THEN NULL WHEN _allowed_roles IS NOT NULL THEN (SELECT array_agg(DISTINCT r ORDER BY r) FROM unnest(_allowed_roles) r) ELSE allowed_roles END,
    unavailable_message = CASE WHEN _clear_message THEN NULL WHEN _message IS NOT NULL THEN nullif(btrim(_message), '') ELSE unavailable_message END,
    version = version + 1, updated_at = now(), updated_by = uid
  WHERE key = _key RETURNING * INTO n;
  INSERT INTO public.ai_capability_audit (capability_key, action, actor_id, before, after, reason, version)
  VALUES (_key, 'update', uid, to_jsonb(c) - 'id', to_jsonb(n) - 'id', why, n.version);
  PERFORM public.admin_i_log(CASE WHEN n.enabled AND NOT c.enabled THEN 'ai.capability_enabled' WHEN NOT n.enabled AND c.enabled THEN 'ai.capability_disabled' ELSE 'ai.capability_updated' END,
    'ai_capability', _key, NULL, why, jsonb_build_object('enabled', c.enabled, 'allowed_roles', c.allowed_roles), jsonb_build_object('enabled', n.enabled, 'allowed_roles', n.allowed_roles));
  -- the five older module switches stay one truth with the registry
  IF c.enabled IS DISTINCT FROM n.enabled AND _key IN ('validation', 'strategy', 'chat', 'match', 'ideas_hub') THEN
    UPDATE public.ai_settings SET modules_enabled = modules_enabled || jsonb_build_object(_key, n.enabled), updated_at = now(), updated_by = uid;
  END IF;
  RETURN jsonb_build_object('key', _key, 'version', n.version, 'enabled', n.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_capability_history(_key text, _limit integer DEFAULT 50) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(x ORDER BY (x->>'created_at') DESC) FROM (
    SELECT jsonb_build_object('id', a.id, 'capability_key', a.capability_key, 'action', a.action, 'actor', (SELECT p.full_name FROM public.profiles p WHERE p.id = a.actor_id),
      'before', a.before - 'configuration', 'after', a.after - 'configuration', 'reason', a.reason, 'version', a.version, 'created_at', a.created_at) x
    FROM public.ai_capability_audit a WHERE (_key IS NULL OR a.capability_key = _key) ORDER BY a.created_at DESC LIMIT least(greatest(coalesce(_limit, 50), 1), 200)) q), '[]'::jsonb);
END $$;

REVOKE ALL ON FUNCTION public.admin_ai_registry_list(), public.admin_ai_capability_set(text, boolean, text[], boolean, text, boolean, text, integer), public.admin_ai_capability_history(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_ai_registry_list(), public.admin_ai_capability_set(text, boolean, text[], boolean, text, boolean, text, integer), public.admin_ai_capability_history(text, integer) TO authenticated;
