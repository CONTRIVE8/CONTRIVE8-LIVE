-- A2.3: additive quota accounting. This migration does NOT activate generation,
-- change existing spending holds, create pricing, or grant browser access.
-- All quota writes use one transaction lock, including reservation dispatch and settlement.
CREATE SCHEMA ai_quota_internal;
REVOKE ALL ON SCHEMA ai_quota_internal FROM PUBLIC, anon, authenticated, service_role;

-- Optional narrower ceilings; a missing provider/workload ceiling is not a new entitlement.
-- Model ceilings always come from the versioned control-plane registry.
CREATE TABLE ai_quota_internal.scope_limits (
  scope text NOT NULL CHECK (scope IN ('provider','workload')),
  scope_id text NOT NULL CHECK (length(scope_id) BETWEEN 1 AND 120),
  rpm integer NOT NULL CHECK (rpm >= 0),
  tpm integer NOT NULL CHECK (tpm >= 0),
  rpd integer NOT NULL CHECK (rpd >= 0),
  PRIMARY KEY (scope,scope_id)
);
CREATE TABLE ai_quota_internal.reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Only the database owner can call the core with a synthetic lane.
  -- The service RPCs always use 'live'; a test lane cannot authorize dispatch.
  lane text NOT NULL CHECK (lane = 'live' OR lane ~ '^test:[0-9a-f-]{36}$'),
  request_id uuid NOT NULL,
  user_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  workload text NOT NULL,
  revision bigint NOT NULL CHECK (revision > 0),
  limits jsonb NOT NULL,
  reserved_input integer NOT NULL CHECK (reserved_input > 0),
  reserved_output integer NOT NULL CHECK (reserved_output > 0),
  reserved_tokens bigint GENERATED ALWAYS AS (reserved_input::bigint + reserved_output::bigint) STORED,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  dispatched_at timestamptz,
  closed_at timestamptz,
  status text NOT NULL CHECK (status IN ('reserved','dispatched','released','expired','succeeded','failed','cancelled','unknown')),
  usage_source text CHECK (usage_source IN ('provider','estimated','unknown')),
  prompt_tokens integer CHECK (prompt_tokens >= 0),
  candidate_tokens integer CHECK (candidate_tokens >= 0),
  cached_tokens integer CHECK (cached_tokens >= 0),
  thought_tokens integer CHECK (thought_tokens >= 0),
  total_tokens integer CHECK (total_tokens >= 0),
  estimated_tokens integer CHECK (estimated_tokens >= 0),
  audit jsonb NOT NULL CHECK (jsonb_typeof(audit)='array'),
  UNIQUE(lane,request_id),
  UNIQUE(lane,user_id,idempotency_key),
  CHECK (expires_at > created_at),
  CHECK (cached_tokens IS NULL OR prompt_tokens IS NULL OR cached_tokens <= prompt_tokens),
  CHECK (total_tokens IS NULL OR total_tokens::bigint >= coalesce(prompt_tokens,0)::bigint + coalesce(candidate_tokens,0)::bigint + coalesce(thought_tokens,0)::bigint),
  CHECK (usage_source = 'provider' OR (prompt_tokens IS NULL AND candidate_tokens IS NULL AND cached_tokens IS NULL AND thought_tokens IS NULL AND total_tokens IS NULL)),
  CHECK (usage_source = 'estimated' OR estimated_tokens IS NULL),
  CHECK ((status IN ('reserved','released','expired')) = (dispatched_at IS NULL)),
  CHECK ((status IN ('reserved','dispatched')) = (closed_at IS NULL))
);
CREATE INDEX aq_model ON ai_quota_internal.reservations(lane,provider,model,created_at DESC);
CREATE INDEX aq_provider ON ai_quota_internal.reservations(lane,provider,created_at DESC);
CREATE INDEX aq_workload ON ai_quota_internal.reservations(lane,workload,created_at DESC);
CREATE INDEX aq_pending ON ai_quota_internal.reservations(lane,expires_at) WHERE status IN ('reserved','dispatched');
ALTER TABLE ai_quota_internal.scope_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_quota_internal.reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA ai_quota_internal FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION ai_quota_internal.lock_gate() RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
BEGIN
  -- After the lock is acquired, fresh statement snapshots are essential.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Quota requires read committed isolation' USING ERRCODE='25001';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('contrive8:ai_quota:v1',0));
END $$;

CREATE FUNCTION ai_quota_internal.reconcile(_lane text, _at timestamptz) RETURNS integer
LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE n integer;
BEGIN
  -- No release of consumed usage on lost responses. Late provider usage may reconcile unknown.
  UPDATE ai_quota_internal.reservations
  SET status=CASE WHEN status='reserved' THEN 'expired' ELSE 'unknown' END,
      closed_at=_at,
      usage_source=CASE WHEN status='dispatched' THEN 'unknown' ELSE NULL END,
      audit=audit||jsonb_build_array(jsonb_build_object('event',CASE WHEN status='reserved' THEN 'expired' ELSE 'unknown' END,'at',_at))
  WHERE lane=_lane AND ((status='reserved' AND expires_at<=_at)
      OR (status='dispatched' AND dispatched_at<=_at-interval '15 minutes'));
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END $$;

-- This owner-only core can be tested with synthetic, isolated lanes without lifting any
-- application/global spending hold. No browser or service role can invoke it directly.
CREATE FUNCTION ai_quota_internal.reserve(
  _lane text,_request uuid,_user uuid,_key uuid,_provider text,_model text,_workload text,
  _revision bigint,_input integer,_output integer,_limits jsonb
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE t timestamptz; day_start timestamptz; s text; lim jsonb; r record; made uuid;
BEGIN
  IF _lane IS NULL OR (_lane<>'live' AND _lane !~ '^test:[0-9a-f-]{36}$')
    OR _request IS NULL OR _user IS NULL OR _key IS NULL OR _provider IS NULL OR _model IS NULL OR _workload IS NULL
    OR _revision IS NULL OR _revision<=0 OR _input IS NULL OR _output IS NULL OR _input<=0 OR _output<=0
    OR jsonb_typeof(_limits) IS DISTINCT FROM 'object' OR NOT (_limits ? 'model')
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(_limits) k WHERE k NOT IN ('model','provider','workload'))
  THEN RAISE EXCEPTION 'Invalid reservation' USING ERRCODE='22023'; END IF;
  FOR s,lim IN SELECT key,value FROM jsonb_each(_limits) LOOP
    IF jsonb_typeof(lim) IS DISTINCT FROM 'object' OR
       (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(lim) k) IS DISTINCT FROM ARRAY['rpd','rpm','tpm']::text[]
       OR EXISTS(SELECT 1 FROM jsonb_each(lim) v WHERE jsonb_typeof(v.value)<>'number' OR v.value::text !~ '^[0-9]{1,9}$')
    THEN RAISE EXCEPTION 'Invalid quota limits' USING ERRCODE='22023'; END IF;
  END LOOP;
  PERFORM ai_quota_internal.lock_gate();
  t:=clock_timestamp();
  -- Gemini project quotas reset at midnight Pacific. A pending lease is counted
  -- on both sides of a boundary until dispatched/released/expired.
  day_start:=date_trunc('day',t AT TIME ZONE 'America/Los_Angeles') AT TIME ZONE 'America/Los_Angeles';
  PERFORM ai_quota_internal.reconcile(_lane,t);
  -- Never return another user's reservation identifier; duplicates never grant execution again.
  IF EXISTS(SELECT 1 FROM ai_quota_internal.reservations
    WHERE lane=_lane AND (request_id=_request OR (user_id=_user AND idempotency_key=_key)))
  THEN RETURN jsonb_build_object('allowed',false,'code','duplicate'); END IF;
  FOR s,lim IN SELECT key,value FROM jsonb_each(_limits) LOOP
    SELECT count(*) FILTER (WHERE status='reserved' OR dispatched_at>t-interval '60 seconds') AS rpm,
       coalesce(sum(greatest(reserved_tokens,coalesce(total_tokens::bigint,0),
           coalesce(prompt_tokens::bigint,0)+coalesce(candidate_tokens::bigint,0)+coalesce(thought_tokens::bigint,0),
           coalesce(cached_tokens::bigint,0),coalesce(estimated_tokens::bigint,0))) FILTER (WHERE status='reserved' OR dispatched_at>t-interval '60 seconds'),0) AS tpm,
       count(*) FILTER (WHERE status='reserved' OR dispatched_at>=day_start) AS rpd
    INTO r FROM ai_quota_internal.reservations
    WHERE lane=_lane AND (status='reserved' OR dispatched_at>=least(day_start,t-interval '60 seconds'))
      AND CASE s WHEN 'provider' THEN provider=_provider WHEN 'model' THEN provider=_provider AND model=_model ELSE workload=_workload END;
    -- Total reserved tokens are deliberately stricter than Google's input TPM.
    -- No estimate is ever stored as actual usage, and underestimates never refund quota.
    IF r.rpm+1>(lim->>'rpm')::bigint THEN RETURN jsonb_build_object('allowed',false,'code','rpm','scope',s); END IF;
    IF r.tpm+_input::bigint+_output::bigint>(lim->>'tpm')::bigint THEN RETURN jsonb_build_object('allowed',false,'code','tpm','scope',s); END IF;
    IF r.rpd+1>(lim->>'rpd')::bigint THEN RETURN jsonb_build_object('allowed',false,'code','rpd','scope',s); END IF;
  END LOOP;
  INSERT INTO ai_quota_internal.reservations(lane,request_id,user_id,idempotency_key,provider,model,workload,revision,limits,reserved_input,reserved_output,created_at,expires_at,status,audit)
  VALUES(_lane,_request,_user,_key,_provider,_model,_workload,_revision,_limits,_input,_output,t,t+interval '30 seconds','reserved',
    jsonb_build_array(jsonb_build_object('event','reserved','at',t))) RETURNING id INTO made;
  RETURN jsonb_build_object('allowed',true,'reservation_id',made,'expires_at',t+interval '30 seconds');
END $$;

-- Core claim consumes the lease once. A reserved slot is counted until this
-- transition; afterwards its rolling window is anchored to dispatch time.
CREATE FUNCTION ai_quota_internal.claim(_lane text,_id uuid,_request uuid,_user uuid,_revision bigint,_limits jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE t timestamptz; n integer;
BEGIN
  PERFORM ai_quota_internal.lock_gate(); t:=clock_timestamp();
  PERFORM ai_quota_internal.reconcile(_lane,t);
  UPDATE ai_quota_internal.reservations
  SET status='dispatched',dispatched_at=t,audit=audit||jsonb_build_array(jsonb_build_object('event','dispatched','at',t))
  WHERE lane=_lane AND id=_id AND request_id=_request AND user_id=_user AND status='reserved'
    AND revision=_revision AND limits=_limits AND expires_at>t;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN jsonb_build_object('claimed',n=1);
END $$;

CREATE FUNCTION ai_quota_internal.release(_lane text,_id uuid,_request uuid,_user uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE t timestamptz; n integer;
BEGIN
  PERFORM ai_quota_internal.lock_gate(); t:=clock_timestamp();
  PERFORM ai_quota_internal.reconcile(_lane,t);
  UPDATE ai_quota_internal.reservations SET status='released',closed_at=t,
    audit=audit||jsonb_build_array(jsonb_build_object('event','released','at',t))
  WHERE lane=_lane AND id=_id AND request_id=_request AND user_id=_user AND status='reserved';
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n=1 OR EXISTS(SELECT 1 FROM ai_quota_internal.reservations
    WHERE lane=_lane AND id=_id AND request_id=_request AND user_id=_user AND status='released');
END $$;

CREATE FUNCTION ai_quota_internal.settle(_lane text,_id uuid,_request uuid,_user uuid,_status text,_source text,_usage jsonb,_estimate integer)
RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE t timestamptz; n integer; keys text[]:=ARRAY['promptTokenCount','candidatesTokenCount','cachedContentTokenCount','thoughtsTokenCount','totalTokenCount'];
BEGIN
  IF _status IS NULL OR _status NOT IN ('succeeded','failed','cancelled') OR _source IS NULL OR _source NOT IN ('provider','estimated','unknown')
     OR (_source='provider' AND (jsonb_typeof(_usage) IS DISTINCT FROM 'object' OR _usage='{}'::jsonb OR _estimate IS NOT NULL))
     OR (_source<>'provider' AND _usage IS NOT NULL)
     OR (_source='estimated' AND (_estimate IS NULL OR _estimate<0))
     OR (_source='unknown' AND _estimate IS NOT NULL)
  THEN RAISE EXCEPTION 'Invalid usage attribution' USING ERRCODE='22023'; END IF;
  IF _source='provider' AND EXISTS(SELECT 1 FROM jsonb_each(_usage) x
    WHERE NOT(x.key=ANY(keys)) OR jsonb_typeof(x.value)<>'number' OR x.value::text !~ '^[0-9]{1,10}$' OR (x.value::text)::numeric>2147483647)
  THEN RAISE EXCEPTION 'Invalid reported token field' USING ERRCODE='22023'; END IF;
  PERFORM ai_quota_internal.lock_gate(); t:=clock_timestamp();
  PERFORM ai_quota_internal.reconcile(_lane,t);
  UPDATE ai_quota_internal.reservations
  SET status=_status,closed_at=t,usage_source=_source,
      prompt_tokens=(_usage->>'promptTokenCount')::integer,candidate_tokens=(_usage->>'candidatesTokenCount')::integer,
      cached_tokens=(_usage->>'cachedContentTokenCount')::integer,thought_tokens=(_usage->>'thoughtsTokenCount')::integer,
      total_tokens=(_usage->>'totalTokenCount')::integer,estimated_tokens=_estimate,
      audit=audit||jsonb_build_array(jsonb_build_object('event','settled','at',t,'status',_status,'source',_source))
  WHERE lane=_lane AND id=_id AND request_id=_request AND user_id=_user
    AND (status='dispatched' OR (status='unknown' AND _source='provider')
         OR (status IN ('succeeded','failed','cancelled') AND status=_status AND usage_source IN ('unknown','estimated') AND _source='provider'));
  GET DIAGNOSTICS n=ROW_COUNT;
  -- Identical repeated settlements are safe; conflicting ones cannot overwrite provider data.
  RETURN n=1 OR EXISTS(SELECT 1 FROM ai_quota_internal.reservations
    WHERE lane=_lane AND id=_id AND request_id=_request AND user_id=_user AND status=_status AND usage_source=_source
      AND prompt_tokens IS NOT DISTINCT FROM (_usage->>'promptTokenCount')::integer
      AND candidate_tokens IS NOT DISTINCT FROM (_usage->>'candidatesTokenCount')::integer
      AND cached_tokens IS NOT DISTINCT FROM (_usage->>'cachedContentTokenCount')::integer
      AND thought_tokens IS NOT DISTINCT FROM (_usage->>'thoughtsTokenCount')::integer
      AND total_tokens IS NOT DISTINCT FROM (_usage->>'totalTokenCount')::integer AND estimated_tokens IS NOT DISTINCT FROM _estimate);
END $$;

-- Pure eligibility decision, separately testable without lifting generation/spend holds.
CREATE FUNCTION ai_quota_internal.model_eligibility(c jsonb,m public.ai_control_models,p public.ai_control_providers,w text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
  IF p.id IS NULL OR m.id IS NULL OR m.provider_id IS DISTINCT FROM p.id OR
    p.adapter_supported IS DISTINCT FROM true OR c->'providers'->p.id IS DISTINCT FROM 'true'::jsonb
    OR c->'models'->m.id IS DISTINCT FROM 'true'::jsonb THEN RETURN 'disabled'; END IF;
  IF c->'assignments'->>w IS DISTINCT FROM m.id THEN RETURN 'unassigned'; END IF;
  IF c->>'mode' IS DISTINCT FROM 'free_only' OR m.tier IS DISTINCT FROM 'free_candidate' OR m.account_verified IS DISTINCT FROM true
    OR m.free_input_usd_million IS DISTINCT FROM 0::numeric OR m.free_output_usd_million IS DISTINCT FROM 0::numeric
    OR p.id IS DISTINCT FROM 'google-gemini' OR p.endpoint IS DISTINCT FROM 'https://generativelanguage.googleapis.com/v1beta/models/'
    OR p.secret_ref IS DISTINCT FROM 'GEMINI_API_KEY' OR m.structured_json IS DISTINCT FROM true
    OR (w IN ('general_chat','coding','startup_intelligence','mentor_ai') AND m.streaming IS DISTINCT FROM true)
  THEN RETURN 'ineligible'; END IF;
  RETURN NULL;
END $$;

-- Bind exactly to the existing request_events row produced by authenticated
-- beginRequest/rl_begin. No user-supplied endpoint/model/price/ceiling is trusted.
CREATE FUNCTION ai_quota_internal.resolve_eligible(_request uuid,_user uuid,_workload text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path='' AS $$
DECLARE req public.request_events; st public.ai_control_state; spend public.ai_spend_state; c jsonb; cap jsonb;
  m public.ai_control_models; p public.ai_control_providers; lim jsonb; q record; permitted text[]; eligibility text;
BEGIN
  PERFORM ai_quota_internal.lock_gate();
  SELECT * INTO req FROM public.request_events WHERE id=_request FOR SHARE;
  IF _user IS NULL OR NOT FOUND OR req.user_id IS DISTINCT FROM _user OR req.scope<>'user'
    OR req.kind<>'ai' OR req.status<>'started' OR req.rate_limited OR
    NOT EXISTS(SELECT 1 FROM auth.users WHERE id=_user)
  THEN RETURN jsonb_build_object('allowed',false,'code','invalid_request'); END IF;
  permitted:=CASE req.feature
    WHEN 'ai-chat' THEN ARRAY['general_chat','coding','startup_intelligence']
    WHEN 'idea-generator' THEN ARRAY['idea_generator'] WHEN 'idea-validator' THEN ARRAY['idea_validator']
    WHEN 'idea-explorer' THEN ARRAY['idea_explorer_evolution'] WHEN 'idea-evolution' THEN ARRAY['idea_explorer_evolution']
    WHEN 'pitch-evaluate' THEN ARRAY['pitch_studio'] WHEN 'pitch-feedback' THEN ARRAY['pitch_studio']
    WHEN 'pitch-regenerate' THEN ARRAY['pitch_studio'] WHEN 'pitch-regenerator' THEN ARRAY['pitch_studio']
    WHEN 'pitch-deck-generator' THEN ARRAY['pitch_deck'] WHEN 'strategy-builder' THEN ARRAY['strategy_builder']
    WHEN 'role-intelligence' THEN ARRAY['role_intelligence'] WHEN 'hackradar-ingest' THEN ARRAY['hackradar']
    WHEN 'admin-intelligence' THEN ARRAY['admin_intelligence'] WHEN 'ai-mentor' THEN ARRAY['mentor_ai']
    ELSE ARRAY[]::text[] END;
  IF _workload IS NULL OR NOT(_workload=ANY(permitted)) THEN RETURN jsonb_build_object('allowed',false,'code','invalid_workload'); END IF;
  SELECT * INTO st FROM public.ai_control_state WHERE id FOR SHARE;
  SELECT * INTO spend FROM public.ai_spend_state WHERE id FOR SHARE;
  IF st.generation_enabled IS DISTINCT FROM true OR spend.shutdown IS DISTINCT FROM false
  THEN RETURN jsonb_build_object('allowed',false,'code','generation_hold'); END IF;
  SELECT config INTO c FROM public.ai_control_revisions WHERE version=st.version;
  SELECT * INTO m FROM public.ai_control_models WHERE id=c->'assignments'->>_workload FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed',false,'code','unassigned'); END IF;
  SELECT * INTO p FROM public.ai_control_providers WHERE id=m.provider_id FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('allowed',false,'code','disabled'); END IF;
  eligibility:=ai_quota_internal.model_eligibility(c,m,p,_workload);
  IF eligibility IS NOT NULL THEN RETURN jsonb_build_object('allowed',false,'code',eligibility); END IF;
  cap:=public.ai_capability_check(req.feature,ARRAY['all-ai'],_user,'ai');
  IF cap->'allowed' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('allowed',false,'code','capability'); END IF;
  -- Require the independently acquired zero-money reservation and explicit zero global caps.
  -- No paid reservation is ever made here. The existing spending subsystem remains authoritative.
  IF NOT EXISTS(SELECT 1 FROM public.ai_spend_limits WHERE scope='global' AND daily_limit=0 AND monthly_limit=0)
     OR NOT EXISTS(SELECT 1 FROM public.ai_spend_reservations WHERE request_id=_request AND provider=p.id AND amount=0
       AND released_at IS NULL AND created_at>clock_timestamp()-interval '15 minutes')
  THEN RETURN jsonb_build_object('allowed',false,'code','spend_hold'); END IF;
  IF jsonb_typeof(c->'quotas'->m.id) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('allowed',false,'code','invalid_quota'); END IF;
  lim:=jsonb_build_object('model',jsonb_build_object(
    'rpm',least(m.rpm,(c->'quotas'->m.id->>'rpm')::integer),
    'tpm',least(m.tpm,(c->'quotas'->m.id->>'tpm')::integer),
    'rpd',least(m.rpd,(c->'quotas'->m.id->>'rpd')::integer)));
  FOR q IN SELECT * FROM ai_quota_internal.scope_limits
    WHERE (scope='provider' AND scope_id=p.id) OR (scope='workload' AND scope_id=_workload)
  LOOP lim:=lim||jsonb_build_object(q.scope,jsonb_build_object('rpm',q.rpm,'tpm',q.tpm,'rpd',q.rpd)); END LOOP;
  RETURN jsonb_build_object('allowed',true,'revision',st.version,'provider',p.id,'model',m.id,
    'input_limit',m.input_limit,'output_limit',m.output_limit,'limits',lim);
END $$;

-- These RPCs are service-only. No JWT supplied by the browser can call them.
-- The actual route remains BLOCKED by the existing immutable A2 constraint and code.
CREATE FUNCTION public.ai_quota_reserve(_request uuid,_user uuid,_key uuid,_workload text,_input integer,_output integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb;
BEGIN
  r:=ai_quota_internal.resolve_eligible(_request,_user,_workload);
  IF r->'allowed' IS DISTINCT FROM 'true'::jsonb THEN RETURN r; END IF;
  IF _input IS NULL OR _input<=0 OR _input>(r->>'input_limit')::integer OR _output IS NULL OR _output<=0 OR _output>(r->>'output_limit')::integer
  THEN RETURN jsonb_build_object('allowed',false,'code','token_bounds'); END IF;
  RETURN ai_quota_internal.reserve('live',_request,_user,_key,r->>'provider',r->>'model',_workload,(r->>'revision')::bigint,_input,_output,r->'limits');
END $$;
CREATE FUNCTION public.ai_quota_claim(_id uuid,_request uuid,_user uuid,_workload text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb;
BEGIN
  r:=ai_quota_internal.resolve_eligible(_request,_user,_workload);
  IF r->'allowed' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('claimed',false,'code',r->>'code'); END IF;
  IF NOT EXISTS(SELECT 1 FROM ai_quota_internal.reservations WHERE id=_id AND lane='live' AND request_id=_request
    AND user_id=_user AND workload=_workload AND provider=r->>'provider' AND model=r->>'model')
  THEN RETURN jsonb_build_object('claimed',false,'code','invalid_reservation'); END IF;
  RETURN ai_quota_internal.claim('live',_id,_request,_user,(r->>'revision')::bigint,r->'limits');
END $$;
CREATE FUNCTION public.ai_quota_release(_id uuid,_request uuid,_user uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT ai_quota_internal.release('live',_id,_request,_user)
$$;
CREATE FUNCTION public.ai_quota_settle(_id uuid,_request uuid,_user uuid,_status text,_source text,_usage jsonb,_estimate integer)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT ai_quota_internal.settle('live',_id,_request,_user,_status,_source,_usage,_estimate)
$$;
CREATE FUNCTION public.ai_quota_reconcile() RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
BEGIN PERFORM ai_quota_internal.lock_gate(); RETURN ai_quota_internal.reconcile('live',clock_timestamp()); END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ai_quota_internal FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.ai_quota_reserve(uuid,uuid,uuid,text,integer,integer),public.ai_quota_claim(uuid,uuid,uuid,text),
  public.ai_quota_release(uuid,uuid,uuid),public.ai_quota_settle(uuid,uuid,uuid,text,text,jsonb,integer),public.ai_quota_reconcile()
FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ai_quota_reserve(uuid,uuid,uuid,text,integer,integer),public.ai_quota_release(uuid,uuid,uuid),
  public.ai_quota_settle(uuid,uuid,uuid,text,text,jsonb,integer),public.ai_quota_reconcile() TO service_role;
-- Claim is intentionally owner-only until activation is separately reviewed and approved.
