CREATE OR REPLACE FUNCTION public.ai_control_write(_expected bigint,_config jsonb,_rollback bigint) RETURNS bigint
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE who uuid:=public.admin_i_require(); old_version bigint; old_config jsonb; new_version bigint;
BEGIN
 SELECT version INTO old_version FROM public.ai_control_state WHERE id FOR UPDATE;
 IF old_version IS NULL OR old_version IS DISTINCT FROM _expected THEN RAISE EXCEPTION 'Configuration changed; reload before saving' USING ERRCODE='40001'; END IF;
 SELECT config INTO old_config FROM public.ai_control_revisions WHERE version=old_version;
 IF _rollback IS NOT NULL THEN
  SELECT config INTO _config FROM public.ai_control_revisions WHERE version=_rollback;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown configuration version' USING ERRCODE='22023'; END IF;
  -- Historical snapshots predate the new catalog key. Restore it disabled.
  IF NOT ((_config->'models') ? 'gemini-3.8-flash') THEN
   _config:=jsonb_set(jsonb_set(_config,'{models,gemini-3.8-flash}','false'),
     '{quotas,gemini-3.8-flash}','{"rpm":0,"tpm":0,"rpd":0}');
  END IF;
 END IF;
 PERFORM public.ai_control_validate(_config);
 INSERT INTO public.ai_control_revisions(config,actor_id,rollback_of) VALUES(_config,who,_rollback) RETURNING version INTO new_version;
 UPDATE public.ai_control_state SET version=new_version WHERE id;
 PERFORM public.admin_i_log(CASE WHEN _rollback IS NULL THEN 'ai.control_save' ELSE 'ai.control_rollback' END,
 'ai_control',new_version::text,NULL,'Phase A2 candidate configuration',old_config,_config);
 RETURN new_version;
END $$;

-- DEV-only system revision. No user identity impersonated. Prior screenshot
-- values are provisional catalog ceilings, never effective account limits.
DO $$
DECLARE c jsonb; v bigint; k constant text:='gemini-3.8-flash';
BEGIN
 PERFORM ai_quota_internal.lock_gate();
 SELECT r.config INTO c FROM public.ai_control_state s JOIN public.ai_control_revisions r USING(version)
 WHERE s.id AND s.version=1 AND NOT s.generation_enabled FOR UPDATE OF s;
 IF c IS NULL OR c->>'primary' IS DISTINCT FROM 'gemini-3.5-flash-lite'
    OR EXISTS(SELECT FROM jsonb_each_text(c->'assignments') WHERE value IS DISTINCT FROM 'gemini-3.5-flash-lite')
    OR NOT EXISTS(SELECT FROM public.ai_spend_state WHERE id AND shutdown)
    OR NOT EXISTS(SELECT FROM public.ai_spend_limits WHERE scope='global' AND daily_limit=0 AND monthly_limit=0)
 THEN RAISE EXCEPTION 'Unexpected baseline or missing shutdown'; END IF;
 INSERT INTO public.ai_control_models
 (id,provider_id,api_model,display_name,streaming,structured_json,tool_calling,input_limit,output_limit,tier,account_verified,verification_note,free_input_usd_million,free_output_usd_million,rpm,tpm,rpd)
 VALUES(k,'google-gemini',k,'Gemini 3.8 Flash',true,true,true,1048576,65536,'free_candidate',false,
 'Google model card. Prior project quota ceilings only. DEV key and current project quotas unverified. Generation blocked.',0,0,5,250000,20);
 c:=c||jsonb_build_object('primary',k,'models',(c->'models')||jsonb_build_object(k,true),
 'quotas',(c->'quotas')||jsonb_build_object(k,jsonb_build_object('rpm',0,'tpm',0,'rpd',0)),
 'assignments',(SELECT jsonb_object_agg(w,k) FROM unnest(public.ai_control_workloads()) w));
 PERFORM public.ai_control_validate(c);
 INSERT INTO public.ai_control_revisions(config) VALUES(c) RETURNING version INTO v;
 UPDATE public.ai_control_state SET version=v WHERE id;
 IF (SELECT count(*) FROM unnest(public.ai_control_workloads()) w
 WHERE public.ai_control_resolve(w) @> jsonb_build_object('model',k,'generation_allowed',false,'account_verified',false,'quotas',c->'quotas'->k)) <> 13
 THEN RAISE EXCEPTION 'Candidate resolution mismatch'; END IF;
END $$;
