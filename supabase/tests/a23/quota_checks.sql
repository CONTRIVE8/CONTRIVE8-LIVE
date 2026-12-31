-- Run on an isolated local PostgreSQL replay only. Rollback all fixtures.
BEGIN;
DO $$
<<test_case>>
DECLARE lane text:='test:'||gen_random_uuid(); a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  req uuid:=gen_random_uuid(); k uuid:=gen_random_uuid(); id uuid; r jsonb; rq2 uuid:=gen_random_uuid();
  id2 uuid; c jsonb; m public.ai_control_models; p public.ai_control_providers;
  lim jsonb:='{"model":{"rpm":1,"tpm":20,"rpd":2}}';
  wide jsonb:='{"model":{"rpm":10,"tpm":1000,"rpd":10}}';
  oneDay jsonb:='{"model":{"rpm":10,"tpm":1000,"rpd":1}}';
  oneTpm jsonb:='{"model":{"rpm":10,"tpm":20,"rpd":10}}';
BEGIN
  IF EXISTS(SELECT 1 FROM public.ai_control_state WHERE generation_enabled) THEN RAISE EXCEPTION 'live hold missing'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='ai_quota_internal.reservations'::regclass) THEN RAISE EXCEPTION 'RLS missing'; END IF;
  IF has_schema_privilege('service_role','ai_quota_internal','USAGE') OR
    has_function_privilege('authenticated','public.ai_quota_reserve(uuid,uuid,uuid,text,integer,integer)','EXECUTE') OR
    has_function_privilege('service_role','public.ai_quota_claim(uuid,uuid,uuid,text)','EXECUTE')
  THEN RAISE EXCEPTION 'privilege leak'; END IF;
  RAISE NOTICE 'PASS RLS and service/claim grants';
  r:=ai_quota_internal.reserve(lane,req,a,k,'test-provider','test-model','coding',1,10,10,lim);
  IF r->'allowed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'reserve failed %',r; END IF; id:=(r->>'reservation_id')::uuid;
  IF ai_quota_internal.reserve(lane,rq2,b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,lim)->>'code'<>'rpm' THEN RAISE EXCEPTION 'RPM exceeded'; END IF;
  RAISE NOTICE 'PASS RPM';
  IF ai_quota_internal.reserve(lane,rq2,b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,oneTpm)->>'code'<>'tpm' THEN RAISE EXCEPTION 'TPM exceeded'; END IF;
  RAISE NOTICE 'PASS TPM';
  IF ai_quota_internal.reserve(lane,rq2,b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,oneDay)->>'code'<>'rpd' THEN RAISE EXCEPTION 'RPD exceeded'; END IF;
  RAISE NOTICE 'PASS RPD';
  IF ai_quota_internal.reserve(lane,rq2,a,k,'test-provider','test-model','coding',1,1,1,wide)->>'code'<>'duplicate'
    OR ai_quota_internal.reserve(lane,req,b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,wide)->>'code'<>'duplicate'
  THEN RAISE EXCEPTION 'duplicate accepted'; END IF;
  RAISE NOTICE 'PASS idempotency and cross-user request replay';
  IF ai_quota_internal.release(lane,id,req,b) OR (ai_quota_internal.claim(lane,id,req,b,1,lim)->>'claimed')::boolean
     OR ai_quota_internal.settle(lane,id,req,b,'failed','unknown',NULL,NULL) THEN RAISE EXCEPTION 'cross-user mutation'; END IF;
  IF (ai_quota_internal.claim(lane,id,req,a,2,lim)->>'claimed')::boolean OR
     (ai_quota_internal.claim(lane,id,req,a,1,wide)->>'claimed')::boolean THEN RAISE EXCEPTION 'stale claim'; END IF;
  RAISE NOTICE 'PASS ownership and revision/limit binding';
  IF NOT (ai_quota_internal.claim(lane,id,req,a,1,lim)->>'claimed')::boolean OR
     (ai_quota_internal.claim(lane,id,req,a,1,lim)->>'claimed')::boolean OR ai_quota_internal.release(lane,id,req,a)
  THEN RAISE EXCEPTION 'dispatch or release invalid'; END IF;
  RAISE NOTICE 'PASS one-time claim; no release of dispatched usage';
  IF NOT ai_quota_internal.settle(lane,id,req,a,'failed','unknown',NULL,NULL) THEN RAISE EXCEPTION 'unknown not settled'; END IF;
  IF EXISTS(SELECT 1 FROM ai_quota_internal.reservations WHERE reservations.id=test_case.id AND (total_tokens IS NOT NULL OR prompt_tokens IS NOT NULL OR estimated_tokens IS NOT NULL)) THEN RAISE EXCEPTION 'fabricated usage'; END IF;
  IF ai_quota_internal.reserve(lane,rq2,b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,lim)->>'code'<>'rpm' THEN RAISE EXCEPTION 'failure refunded consumed request'; END IF;
  RAISE NOTICE 'PASS failed/unknown settlement; consumed quota retained';
  BEGIN
    PERFORM ai_quota_internal.settle(lane,id,req,a,'failed','provider','{"promptTokenCount":4,"totalTokenCount":2}',NULL);
    RAISE EXCEPTION 'bad usage accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  IF NOT ai_quota_internal.settle(lane,id,req,a,'failed','provider','{"promptTokenCount":4,"candidatesTokenCount":3,"cachedContentTokenCount":2,"thoughtsTokenCount":1,"totalTokenCount":8}',NULL)
    OR NOT ai_quota_internal.settle(lane,id,req,a,'failed','provider','{"promptTokenCount":4,"candidatesTokenCount":3,"cachedContentTokenCount":2,"thoughtsTokenCount":1,"totalTokenCount":8}',NULL)
    OR ai_quota_internal.settle(lane,id,req,a,'failed','provider','{"totalTokenCount":9}',NULL)
  THEN RAISE EXCEPTION 'late reconcile or repeat mismatch'; END IF;
  IF NOT EXISTS(SELECT 1 FROM ai_quota_internal.reservations x WHERE x.id=test_case.id AND prompt_tokens=4 AND candidate_tokens=3 AND cached_tokens=2 AND thought_tokens=1 AND total_tokens=8 AND jsonb_array_length(audit)=4)
  THEN RAISE EXCEPTION 'exact usage/audit missing'; END IF;
  RAISE NOTICE 'PASS late exact usage and idempotent settlement; invalid usage rolled back';
  r:=ai_quota_internal.reserve(lane,rq2,b,gen_random_uuid(),'test-provider','test-model','coding',1,10,10,wide); id2:=(r->>'reservation_id')::uuid;
  IF NOT ai_quota_internal.release(lane,id2,rq2,b) OR NOT ai_quota_internal.release(lane,id2,rq2,b) THEN RAISE EXCEPTION 'release failed'; END IF;
  RAISE NOTICE 'PASS release before dispatch and idempotent release';
  req:=gen_random_uuid();
  r:=ai_quota_internal.reserve(lane,req,a,gen_random_uuid(),'test-provider','test-model','coding',1,10,10,wide); id2:=(r->>'reservation_id')::uuid;
  -- Only local fixture time adjustment: no wait and no production row modified.
  UPDATE ai_quota_internal.reservations x SET created_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 minute' WHERE x.id=id2;
  r:=ai_quota_internal.claim(lane,id2,req,a,1,wide);
  IF (r->>'claimed')::boolean OR NOT EXISTS(SELECT 1 FROM ai_quota_internal.reservations x WHERE x.id=id2 AND status='expired') THEN RAISE EXCEPTION 'expiry failed'; END IF;
  RAISE NOTICE 'PASS expired leases';
  req:=gen_random_uuid();
  r:=ai_quota_internal.reserve(lane,req,a,gen_random_uuid(),'test-provider','test-other-model','mentor_ai',1,10,10,
    wide||'{"provider":{"rpm":1,"tpm":1000,"rpd":10}}');
  IF r->>'scope'<>'provider' OR r->>'code'<>'rpm' THEN RAISE EXCEPTION 'provider quota escape'; END IF;
  r:=ai_quota_internal.reserve(lane,req,a,gen_random_uuid(),'other-provider','other-model','coding',1,10,10,
    wide||'{"workload":{"rpm":1,"tpm":1000,"rpd":10}}');
  IF r->>'scope'<>'workload' OR r->>'code'<>'rpm' THEN RAISE EXCEPTION 'workload quota escape'; END IF;
  RAISE NOTICE 'PASS aggregate provider and workload limits';
  BEGIN
    PERFORM ai_quota_internal.reserve(lane,req,a,gen_random_uuid(),'test-provider','test-model','coding',1,10,10,wide);
    RAISE EXCEPTION 'synthetic failure' USING ERRCODE='P0002';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  IF EXISTS(SELECT 1 FROM ai_quota_internal.reservations x WHERE x.request_id=req) THEN RAISE EXCEPTION 'rollback leaked row'; END IF;
  RAISE NOTICE 'PASS transaction rollback';
  -- Fully separate fixture lane for an abandoned dispatch and estimated usage.
  lane:='test:'||gen_random_uuid(); req:=gen_random_uuid();
  r:=ai_quota_internal.reserve(lane,req,a,gen_random_uuid(),'test-provider','test-model','coding',1,10,10,wide);
  id2:=(r->>'reservation_id')::uuid;
  IF NOT (ai_quota_internal.claim(lane,id2,req,a,1,wide)->>'claimed')::boolean THEN RAISE EXCEPTION 'claim for recovery failed'; END IF;
  UPDATE ai_quota_internal.reservations x SET dispatched_at=clock_timestamp()-interval '16 minutes' WHERE x.id=id2;
  PERFORM ai_quota_internal.reconcile(lane,clock_timestamp());
  IF NOT EXISTS(SELECT 1 FROM ai_quota_internal.reservations x WHERE x.id=id2 AND status='unknown' AND usage_source='unknown' AND total_tokens IS NULL)
  THEN RAISE EXCEPTION 'abandoned request not reconciled'; END IF;
  IF NOT ai_quota_internal.settle(lane,id2,req,a,'failed','provider','{"totalTokenCount":25}',NULL)
  THEN RAISE EXCEPTION 'late usage not reconciled'; END IF;
  RAISE NOTICE 'PASS abandoned dispatch and late actuals';
  req:=gen_random_uuid();
  r:=ai_quota_internal.reserve(lane,req,a,gen_random_uuid(),'test-provider','test-model','coding',1,10,10,wide); id2:=(r->>'reservation_id')::uuid;
  IF NOT (ai_quota_internal.claim(lane,id2,req,a,1,wide)->>'claimed')::boolean OR
     NOT ai_quota_internal.settle(lane,id2,req,a,'succeeded','estimated',NULL,27) THEN RAISE EXCEPTION 'estimate failed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM ai_quota_internal.reservations x WHERE x.id=id2 AND estimated_tokens=27 AND total_tokens IS NULL AND prompt_tokens IS NULL)
  THEN RAISE EXCEPTION 'estimate treated as actual'; END IF;
  IF ai_quota_internal.reserve(lane,gen_random_uuid(),b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,
    '{"model":{"rpm":10,"tpm":27,"rpd":50}}')->>'code'<>'tpm' THEN RAISE EXCEPTION 'estimate did not conservatively retain capacity'; END IF;
  RAISE NOTICE 'PASS estimated tokens separate; conservative charge';
  IF ai_quota_internal.reserve(lane,gen_random_uuid(),b,gen_random_uuid(),'test-provider','test-model','coding',1,1,1,
    '{"model":{"rpm":0,"tpm":1000,"rpd":50}}')->>'code'<>'rpm' THEN RAISE EXCEPTION 'zero cap accepted'; END IF;
  BEGIN PERFORM ai_quota_internal.reserve(lane,gen_random_uuid(),a,gen_random_uuid(),'test-provider','test-model','coding',1,-1,10,wide);
    RAISE EXCEPTION 'negative input accepted'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
  RAISE NOTICE 'PASS zero quota and invalid bounds';
  SELECT r.config INTO c FROM public.ai_control_revisions r JOIN public.ai_control_state s USING(version) WHERE s.id;
  SELECT * INTO m FROM public.ai_control_models cm WHERE cm.id=c->'assignments'->>'coding';
  SELECT * INTO p FROM public.ai_control_providers cp WHERE cp.id=m.provider_id;
  IF ai_quota_internal.model_eligibility(c,m,p,'coding') IS DISTINCT FROM 'ineligible' THEN RAISE EXCEPTION 'unverified candidate accepted'; END IF;
  m.account_verified:=true; -- local composite value only; catalog record is never changed.
  IF ai_quota_internal.model_eligibility(c,m,p,'coding') IS NOT NULL THEN RAISE EXCEPTION 'synthetic eligible candidate rejected'; END IF;
  IF ai_quota_internal.model_eligibility(jsonb_set(c,ARRAY['providers',p.id],'false'),m,p,'coding') IS DISTINCT FROM 'disabled'
   OR ai_quota_internal.model_eligibility(jsonb_set(c,ARRAY['models',m.id],'false'),m,p,'coding') IS DISTINCT FROM 'disabled'
   OR ai_quota_internal.model_eligibility(jsonb_set(c,'{assignments,coding}','null'),m,p,'coding') IS DISTINCT FROM 'unassigned'
  THEN RAISE EXCEPTION 'disabled or unassigned accepted'; END IF;
  m.tier:='paid';
  IF ai_quota_internal.model_eligibility(c,m,p,'coding') IS DISTINCT FROM 'ineligible' THEN RAISE EXCEPTION 'paid accepted'; END IF;
  RAISE NOTICE 'PASS unverified/paid/disabled/unassigned eligibility';
  IF EXISTS(SELECT 1 FROM ai_quota_internal.reservations WHERE reservations.lane='live') THEN RAISE EXCEPTION 'unexpected live row'; END IF;
END $$;
-- Authentic account IDs are not used, and no secret/role change is made in DEV.
INSERT INTO auth.users(id,email,raw_user_meta_data,raw_app_meta_data)
VALUES('00000000-0000-4000-8000-000000000019','quota-local@example.invalid','{}','{}');
INSERT INTO public.request_events(id,feature,user_id)
VALUES('00000000-0000-4000-8000-000000000020','ai-chat','00000000-0000-4000-8000-000000000019');
SET LOCAL ROLE service_role;
DO $$ DECLARE r jsonb; BEGIN
  r:=public.ai_quota_reserve('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000019',gen_random_uuid(),'general_chat',10,10);
  IF r->>'code'<>'generation_hold' THEN RAISE EXCEPTION 'hold did not refuse %',r; END IF;
  r:=public.ai_quota_reserve('00000000-0000-4000-8000-000000000020',gen_random_uuid(),gen_random_uuid(),'general_chat',10,10);
  IF r->>'code'<>'invalid_request' THEN RAISE EXCEPTION 'ownership not enforced'; END IF;
  r:=public.ai_quota_reserve('00000000-0000-4000-8000-000000000020','00000000-0000-4000-8000-000000000019',gen_random_uuid(),'pitch_studio',10,10);
  IF r->>'code'<>'invalid_workload' THEN RAISE EXCEPTION 'workload not enforced'; END IF;
  RAISE NOTICE 'PASS live shutdown; request binding; workload authorization';
  BEGIN PERFORM 1 FROM ai_quota_internal.reservations; RAISE EXCEPTION 'service read core'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM public.ai_quota_reserve(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'coding',10,10); RAISE EXCEPTION 'client reserve'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM ai_quota_internal.reservations; RAISE EXCEPTION 'client read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS authenticated role denied (SQL role restriction, not real JWT)';
END $$;
RESET ROLE;
ROLLBACK;
