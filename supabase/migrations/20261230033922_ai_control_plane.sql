-- Phase A2: candidate configuration only. No credentials, generation, or provider activation.
-- Additive migration; existing capability, rate and spending gates are not replaced.
CREATE TABLE public.ai_control_providers (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  api_interface text NOT NULL,
  endpoint text NOT NULL,
  secret_ref text NOT NULL CHECK (secret_ref IN ('GEMINI_API_KEY','GROQ_API_KEY')),
  adapter_supported boolean NOT NULL
);
CREATE TABLE public.ai_control_models (
  id text PRIMARY KEY,
  provider_id text NOT NULL REFERENCES public.ai_control_providers(id),
  api_model text NOT NULL,
  display_name text NOT NULL,
  streaming boolean NOT NULL,
  structured_json boolean NOT NULL,
  tool_calling boolean NOT NULL,
  input_limit integer NOT NULL CHECK(input_limit>0),
  output_limit integer NOT NULL CHECK(output_limit>0),
  tier text NOT NULL CHECK(tier IN ('free_candidate','paid','unknown')),
  account_verified boolean NOT NULL DEFAULT false,
  verification_note text NOT NULL,
  free_input_usd_million numeric,
  free_output_usd_million numeric,
  rpm integer NOT NULL CHECK(rpm>0),
  tpm integer NOT NULL CHECK(tpm>0),
  rpd integer NOT NULL CHECK(rpd>0),
  UNIQUE(provider_id,api_model)
);
CREATE TABLE public.ai_control_revisions (
  version bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  config jsonb NOT NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rollback_of bigint REFERENCES public.ai_control_revisions(version)
);
CREATE TABLE public.ai_control_state (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  version bigint NOT NULL REFERENCES public.ai_control_revisions(version),
  generation_enabled boolean NOT NULL DEFAULT false CHECK(NOT generation_enabled)
);
ALTER TABLE public.ai_control_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_control_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_control_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_control_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_control_providers, public.ai_control_models, public.ai_control_revisions, public.ai_control_state FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.ai_control_revisions_version_seq FROM PUBLIC, anon, authenticated, service_role;

INSERT INTO public.ai_control_providers VALUES
 ('google-gemini','Google Gemini','Gemini REST v1beta','https://generativelanguage.googleapis.com/v1beta/models/','GEMINI_API_KEY',true),
 ('groq','Groq','OpenAI-compatible REST','https://api.groq.com/openai/v1/chat/completions','GROQ_API_KEY',false);
-- Model cards and project quota screenshots reviewed 2026-12-29/30. These are ceilings,
-- not verified entitlements for the exact DEV secret. Paid pricing is not configured.
INSERT INTO public.ai_control_models VALUES
 ('gemini-3.5-flash-lite','google-gemini','gemini-3.5-flash-lite','Gemini 3.5 Flash Lite',true,true,true,1048576,65536,'free_candidate',false,'Official model card; Free tier dashboard 15 RPM / 250K TPM / 500 RPD. DEV key-specific availability pending.',0,0,15,250000,500),
 ('gemini-3-flash-preview','google-gemini','gemini-3-flash-preview','Gemini 3 Flash Preview',true,true,true,1048576,65536,'free_candidate',false,'User-run metadata 200; Free tier dashboard 5 RPM / 250K TPM / 20 RPD. DEV key and project association pending.',0,0,5,250000,20);

CREATE FUNCTION public.ai_control_workloads() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT ARRAY['general_chat','coding','startup_intelligence','idea_generator','idea_validator','idea_explorer_evolution','pitch_studio','pitch_deck','strategy_builder','role_intelligence','hackradar','admin_intelligence','mentor_ai']::text[]
$$;

-- Exact keys and catalog-only values. Neither arbitrary secrets nor URLs can enter history.
CREATE FUNCTION public.ai_control_validate(_config jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE p record; m record; w text; q text; n jsonb; selected text;
BEGIN
 IF jsonb_typeof(_config) IS DISTINCT FROM 'object' OR
    (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_config) k) IS DISTINCT FROM ARRAY['assignments','mode','models','primary','providers','quotas']::text[]
    OR _config->>'mode' IS DISTINCT FROM 'free_only'
    OR jsonb_typeof(_config->'providers') IS DISTINCT FROM 'object'
    OR jsonb_typeof(_config->'models') IS DISTINCT FROM 'object'
    OR jsonb_typeof(_config->'assignments') IS DISTINCT FROM 'object'
    OR jsonb_typeof(_config->'quotas') IS DISTINCT FROM 'object'
    THEN RAISE EXCEPTION 'Invalid candidate configuration' USING ERRCODE='22023'; END IF;
 IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_config->'providers') k) IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM public.ai_control_providers)
 OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_config->'models') k) IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM public.ai_control_models)
 OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_config->'quotas') k) IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM public.ai_control_models)
 OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(_config->'assignments') k) IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM unnest(public.ai_control_workloads()) x)
 THEN RAISE EXCEPTION 'Unknown or missing catalog entries' USING ERRCODE='22023'; END IF;
 FOR p IN SELECT * FROM public.ai_control_providers LOOP
  IF jsonb_typeof(_config->'providers'->p.id) IS DISTINCT FROM 'boolean'
     OR (NOT p.adapter_supported AND _config->'providers'->p.id = 'true'::jsonb)
  THEN RAISE EXCEPTION 'Unsupported provider' USING ERRCODE='22023'; END IF;
 END LOOP;
 FOR m IN SELECT * FROM public.ai_control_models LOOP
  IF jsonb_typeof(_config->'models'->m.id) IS DISTINCT FROM 'boolean'
     OR (_config->'models'->m.id = 'true'::jsonb AND (m.tier <> 'free_candidate' OR _config->'providers'->m.provider_id <> 'true'::jsonb))
  THEN RAISE EXCEPTION 'Unavailable candidate model' USING ERRCODE='22023'; END IF;
  n := _config->'quotas'->m.id;
  IF jsonb_typeof(n) IS DISTINCT FROM 'object' OR
     (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(n) k) IS DISTINCT FROM ARRAY['rpd','rpm','tpm']::text[]
  THEN RAISE EXCEPTION 'Invalid quota fields' USING ERRCODE='22023'; END IF;
  FOREACH q IN ARRAY ARRAY['rpm','tpm','rpd'] LOOP
   IF jsonb_typeof(n->q) IS DISTINCT FROM 'number' OR (n->>q) !~ '^[0-9]{1,9}$'
      OR (n->>q)::numeric > (CASE q WHEN 'rpm' THEN m.rpm WHEN 'tpm' THEN m.tpm ELSE m.rpd END)
   THEN RAISE EXCEPTION 'Quota outside approved ceiling' USING ERRCODE='22023'; END IF;
  END LOOP;
 END LOOP;
 -- Null means intentionally unassigned. No implicit fallback to the primary.
 FOREACH w IN ARRAY array_prepend('primary',public.ai_control_workloads()) LOOP
  n := CASE WHEN w='primary' THEN _config->'primary' ELSE _config->'assignments'->w END;
  IF n = 'null'::jsonb THEN CONTINUE; END IF;
  IF jsonb_typeof(n) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Invalid assignment' USING ERRCODE='22023'; END IF;
  selected := n #>> '{}';
  IF NOT EXISTS(SELECT 1 FROM public.ai_control_models x
    WHERE x.id=selected AND _config->'models'->x.id='true'::jsonb
      AND x.structured_json AND (w NOT IN ('general_chat','coding','startup_intelligence','mentor_ai') OR x.streaming))
  THEN RAISE EXCEPTION 'Disabled, unknown or incompatible model assignment' USING ERRCODE='22023'; END IF;
 END LOOP;
END $$;

WITH seed AS (
 INSERT INTO public.ai_control_revisions(config)
 SELECT jsonb_build_object(
  'primary','gemini-3.5-flash-lite','mode','free_only',
  'providers',jsonb_build_object('google-gemini',true,'groq',false),
  'models',jsonb_build_object('gemini-3.5-flash-lite',true,'gemini-3-flash-preview',true),
  'assignments',(SELECT jsonb_object_agg(w,'gemini-3.5-flash-lite'::text) FROM unnest(public.ai_control_workloads()) w),
  'quotas',(SELECT jsonb_object_agg(id,jsonb_build_object('rpm',rpm,'tpm',tpm,'rpd',rpd)) FROM public.ai_control_models)
 ) RETURNING version
) INSERT INTO public.ai_control_state(id,version) SELECT true,version FROM seed;
SELECT public.ai_control_validate(r.config) FROM public.ai_control_revisions r;

CREATE FUNCTION public.admin_ai_control_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.admin_i_require();
 RETURN (SELECT jsonb_build_object(
  'version',s.version,'config',r.config,'generation_enabled',s.generation_enabled,
  'database_shutdown',coalesce((SELECT shutdown FROM public.ai_spend_state WHERE id),true),
  'providers',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.ai_control_providers p),
  'models',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM public.ai_control_models m),
  'workloads',public.ai_control_workloads(),
  'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY version DESC) FROM
    (SELECT version,actor_id,created_at,rollback_of FROM public.ai_control_revisions ORDER BY version DESC LIMIT 50) h),
  'usage',(SELECT jsonb_build_object('calls',count(*),'input_tokens',sum(input_tokens),'output_tokens',sum(output_tokens),
     'avg_latency_ms',round(avg(duration_ms)),'recorded_cost',sum(estimated_cost),'unknown_cost_calls',count(*) FILTER(WHERE estimated_cost IS NULL))
    FROM public.ai_provider_calls WHERE created_at >= now()-interval '24 hours')
 ) FROM public.ai_control_state s JOIN public.ai_control_revisions r USING(version) WHERE s.id);
END $$;
CREATE FUNCTION public.ai_control_write(_expected bigint,_config jsonb,_rollback bigint) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE who uuid:=public.admin_i_require(); old_version bigint; old_config jsonb; new_version bigint;
BEGIN
 SELECT version INTO old_version FROM public.ai_control_state WHERE id FOR UPDATE;
 IF old_version IS NULL OR old_version IS DISTINCT FROM _expected THEN RAISE EXCEPTION 'Configuration changed; reload before saving' USING ERRCODE='40001'; END IF;
 SELECT config INTO old_config FROM public.ai_control_revisions WHERE version=old_version;
 IF _rollback IS NOT NULL THEN
  SELECT config INTO _config FROM public.ai_control_revisions WHERE version=_rollback;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown configuration version' USING ERRCODE='22023'; END IF;
 END IF;
 PERFORM public.ai_control_validate(_config);
 INSERT INTO public.ai_control_revisions(config,actor_id,rollback_of) VALUES(_config,who,_rollback) RETURNING version INTO new_version;
 UPDATE public.ai_control_state SET version=new_version WHERE id;
 PERFORM public.admin_i_log(CASE WHEN _rollback IS NULL THEN 'ai.control_save' ELSE 'ai.control_rollback' END,
 'ai_control',new_version::text,NULL,'Phase A2 candidate configuration',old_config,_config);
 RETURN new_version;
END $$;
CREATE FUNCTION public.admin_ai_control_save(_expected bigint,_config jsonb) RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT public.ai_control_write(_expected,_config,NULL) $$;
CREATE FUNCTION public.admin_ai_control_rollback(_expected bigint,_version bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF _version IS NULL THEN RAISE EXCEPTION 'Select a configuration version' USING ERRCODE='22023'; END IF;
 RETURN public.ai_control_write(_expected,NULL,_version);
END $$;
CREATE FUNCTION public.admin_ai_control_shutdown() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM public.admin_i_require();
 RETURN public.admin_ai_spend_shutdown_set(true,'AI Control Center emergency shutdown');
END $$;

-- Service-only lookup; candidate selection does not confer permission to perform a request.
-- Runtime generation is prohibited in A2 even if another existing admin interface changes spending.
CREATE FUNCTION public.ai_control_resolve(_workload text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE c jsonb; v bigint; m public.ai_control_models; p public.ai_control_providers;
BEGIN
 IF _workload IS NULL OR NOT (_workload=ANY(public.ai_control_workloads())) THEN RAISE EXCEPTION 'Unknown workload' USING ERRCODE='22023'; END IF;
 SELECT r.config,s.version INTO c,v FROM public.ai_control_state s JOIN public.ai_control_revisions r USING(version) WHERE s.id;
 IF c IS NULL THEN RAISE EXCEPTION 'Configuration unavailable'; END IF;
 SELECT * INTO m FROM public.ai_control_models WHERE id=c->'assignments'->>_workload;
 IF NOT FOUND THEN RETURN jsonb_build_object('version',v,'workload',_workload,'generation_allowed',false,'reason','unassigned'); END IF;
 SELECT * INTO p FROM public.ai_control_providers WHERE id=m.provider_id;
 IF c->'models'->m.id IS DISTINCT FROM 'true'::jsonb OR c->'providers'->p.id IS DISTINCT FROM 'true'::jsonb OR NOT p.adapter_supported THEN
  RETURN jsonb_build_object('version',v,'workload',_workload,'generation_allowed',false,'reason','disabled');
 END IF;
 RETURN jsonb_build_object('version',v,'workload',_workload,'provider',p.id,'model',m.api_model,
 'streaming',m.streaming,'structured_json',m.structured_json,'tool_calling',m.tool_calling,'input_limit',m.input_limit,'output_limit',m.output_limit,
 'account_verified',m.account_verified,'quotas',c->'quotas'->m.id,'generation_allowed',false,'reason','phase_a2_hold');
END $$;

REVOKE ALL ON FUNCTION public.ai_control_workloads(),public.ai_control_validate(jsonb),public.ai_control_write(bigint,jsonb,bigint),public.ai_control_resolve(text),public.admin_ai_control_get(),public.admin_ai_control_save(bigint,jsonb),public.admin_ai_control_rollback(bigint,bigint),public.admin_ai_control_shutdown() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ai_control_resolve(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_ai_control_get(),public.admin_ai_control_save(bigint,jsonb),public.admin_ai_control_rollback(bigint,bigint),public.admin_ai_control_shutdown() TO authenticated;
