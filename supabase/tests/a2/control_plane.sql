-- LOCAL replay only. Synthetic accounts are never created in CONTRIVE8-DEV.
BEGIN;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('aal',current_setting('request.jwt.claim.aal',true)) $$;
INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data)
 VALUES ('00000000-0000-4000-8000-000000000001','local-admin@example.invalid','{}','{}'),
        ('00000000-0000-4000-8000-000000000002','local-member@example.invalid','{}','{}');
INSERT INTO public.user_roles(user_id,role) VALUES ('00000000-0000-4000-8000-000000000001','admin') ON CONFLICT DO NOTHING;
DO $$
DECLARE w text; c jsonb; r jsonb;
BEGIN
 IF EXISTS(SELECT 1 FROM public.ai_control_state WHERE generation_enabled) THEN RAISE EXCEPTION 'generation enabled'; END IF;
 IF EXISTS(SELECT 1 FROM public.ai_control_models WHERE account_verified) THEN RAISE EXCEPTION 'fake verification'; END IF;
 FOREACH w IN ARRAY public.ai_control_workloads() LOOP
  r:=public.ai_control_resolve(w);
  IF r->>'model'<>'gemini-3.5-flash-lite' OR r->'generation_allowed'<>'false'::jsonb THEN RAISE EXCEPTION 'resolution failed'; END IF;
 END LOOP;
 IF has_table_privilege('authenticated','public.ai_control_revisions','SELECT') OR has_table_privilege('service_role','public.ai_control_state','UPDATE') OR has_function_privilege('authenticated','public.ai_control_resolve(text)','EXECUTE') OR has_function_privilege('anon','public.admin_ai_control_get()','EXECUTE') THEN RAISE EXCEPTION 'privilege leak'; END IF;
 BEGIN PERFORM public.ai_control_resolve('unknown'); RAISE EXCEPTION 'unknown workload allowed'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000002',true);
DO $$ BEGIN
 BEGIN PERFORM 1 FROM public.ai_control_revisions; RAISE EXCEPTION 'member direct table read allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.admin_ai_control_get(); RAISE EXCEPTION 'member read allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.admin_ai_control_save(1,'{}'); RAISE EXCEPTION 'member write allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.admin_ai_control_rollback(1,1); RAISE EXCEPTION 'member rollback allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.admin_ai_control_shutdown(); RAISE EXCEPTION 'member shutdown allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000001',true);
SELECT set_config('request.jwt.claim.aal','aal1',true);
DO $$ BEGIN
 BEGIN PERFORM public.admin_ai_control_get(); RAISE EXCEPTION 'AAL1 admin allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT set_config('request.jwt.claim.aal','aal2',true);
DO $$
DECLARE s jsonb; c jsonb; v bigint; new_version bigint; invalid jsonb;
BEGIN
 s:=public.admin_ai_control_get(); c:=s->'config'; v:=(s->>'version')::bigint;
 FOREACH invalid IN ARRAY ARRAY[
  c||'{"secret":"not-a-real-secret"}'::jsonb,
  jsonb_set(c,'{mode}','"paid"'),
  jsonb_set(c,'{providers,groq}','true'),
  jsonb_set(c,'{assignments,coding}','"https://evil.invalid"'),
  jsonb_set(c,'{models,gemini-3.5-flash-lite}','false'),
  jsonb_set(c,'{quotas,gemini-3.5-flash-lite,rpm}','16'),
  jsonb_set(c,'{quotas,gemini-3.5-flash-lite,tpm}','-1'),
  jsonb_set(c,'{quotas,gemini-3.5-flash-lite,rpd}','1.5'),
  jsonb_set(c,'{assignments,coding}','null')||'{"unexpected":true}'::jsonb
 ] LOOP
  BEGIN PERFORM public.admin_ai_control_save(v,invalid); RAISE EXCEPTION 'invalid config accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 END LOOP;
 new_version:=public.admin_ai_control_save(v,jsonb_set(jsonb_set(c,'{assignments,coding}','"gemini-3-flash-preview"'),'{assignments,mentor_ai}','null'));
 IF new_version<=v THEN RAISE EXCEPTION 'version not incremented'; END IF;
 BEGIN PERFORM public.admin_ai_control_save(v,c); RAISE EXCEPTION 'stale write accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF (public.admin_ai_control_get()->'generation_enabled')<>'false'::jsonb THEN RAISE EXCEPTION 'generation unlocked'; END IF;
 IF public.admin_ai_control_shutdown()->'shutdown' <> 'true'::jsonb THEN RAISE EXCEPTION 'shutdown failed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF public.ai_control_resolve('coding')->>'model' IS DISTINCT FROM 'gemini-3-flash-preview' OR public.ai_control_resolve('mentor_ai')->>'reason' <> 'unassigned' OR public.ai_control_resolve('coding')->'generation_allowed' <> 'false'::jsonb THEN RAISE EXCEPTION 'candidate switch or no-fallback mismatch'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ DECLARE v bigint; BEGIN
 v:=(public.admin_ai_control_get()->>'version')::bigint;
 PERFORM public.admin_ai_control_rollback(v,1);
 IF public.admin_ai_control_get()->'config'->'assignments'->>'coding' IS DISTINCT FROM 'gemini-3.5-flash-lite' THEN RAISE EXCEPTION 'rollback failed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.ai_control_revisions WHERE rollback_of=1 AND actor_id='00000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'missing audit attribution'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.admin_audit_log WHERE action='ai.control_rollback') THEN RAISE EXCEPTION 'missing audit log'; END IF;
 IF EXISTS (SELECT 1 FROM public.ai_control_state WHERE generation_enabled) THEN RAISE EXCEPTION 'hold lost'; END IF;
 IF (SELECT count(*) FROM public.ai_provider_calls)<>0 THEN RAISE EXCEPTION 'unexpected provider records'; END IF;
END $$;
ROLLBACK;
