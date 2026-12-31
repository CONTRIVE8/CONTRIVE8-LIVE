-- DEV control-path tests. All writes roll back even if the caller autocommits.
-- No user impersonation, synthetic token counts, prices, or successful provider calls.
DO $test$
DECLARE
  f text := 'verify-' || gen_random_uuid()::text;
  provider_name text;
  r jsonb;
  rid uuid;
  cid uuid;
BEGIN
  BEGIN
    INSERT INTO public.rate_limit_policies(name, feature, scope, max_requests, window_seconds)
      VALUES ('Disposable limiter check', f, 'ip', 1, 3600);
    r := public.rl_begin(f, 'ip', NULL, f);
    IF (r->>'allowed')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'First request refused'; END IF;
    rid := (r->>'request_id')::uuid;
    r := public.rl_begin(f, 'ip', NULL, f);
    IF (r->>'allowed')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'Second request was not limited'; END IF;

    IF EXISTS (SELECT FROM public.ai_spend_state WHERE id AND shutdown) THEN
      -- Never lift an active hold, even in a test transaction.
      FOREACH provider_name IN ARRAY ARRAY['google-gemini', 'lovable-gateway'] LOOP
        r := public.ai_spend_begin(rid,provider_name);
        IF (r->>'allowed')::boolean IS DISTINCT FROM FALSE OR r->>'code' IS DISTINCT FROM 'spend_shutdown'
          THEN RAISE EXCEPTION 'Shutdown did not refuse %', provider_name; END IF;
      END LOOP;
      RAISE EXCEPTION USING ERRCODE='ZP001', MESSAGE='rollback shutdown verification';
    END IF;
    IF NOT EXISTS (SELECT FROM public.ai_spend_state WHERE id AND NOT shutdown AND per_request_reserve > 0)
      THEN RAISE EXCEPTION 'Missing reserve or shutdown active'; END IF;
    INSERT INTO public.ai_spend_limits(scope,daily_limit) VALUES (f,0);
    r := public.ai_spend_begin(rid,f);
    IF (r->>'code') IS DISTINCT FROM 'spend_cap' THEN RAISE EXCEPTION 'Budget refusal missing'; END IF;
    UPDATE public.ai_spend_limits SET daily_limit=NULL WHERE scope=f;
    r := public.ai_spend_begin(rid,f);
    IF (r->>'allowed')::boolean IS NOT TRUE OR public.ai_spend_reserved(f)<=0 THEN RAISE EXCEPTION 'Reserve missing'; END IF;
    PERFORM public.ai_spend_release(rid);
    IF public.ai_spend_reserved(f) IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Release failed'; END IF;
    cid := public.rl_provider_call(rid,'google-gemini','gemini-3-flash-preview','cancelled',now(),0);
    IF NOT EXISTS (SELECT FROM public.ai_provider_calls WHERE id=cid AND input_tokens IS NULL
      AND output_tokens IS NULL AND estimated_cost IS NULL AND token_source IS NULL)
      THEN RAISE EXCEPTION 'Unknown usage was incorrectly assigned'; END IF;
    RAISE EXCEPTION USING ERRCODE='ZP001', MESSAGE='rollback verification writes';
  EXCEPTION WHEN SQLSTATE 'ZP001' THEN NULL;
  END;
  IF EXISTS (SELECT FROM public.rate_limit_policies WHERE feature=f)
    OR EXISTS (SELECT FROM public.request_events WHERE id=rid)
    OR EXISTS (SELECT FROM public.ai_provider_calls WHERE id=cid)
    OR EXISTS (SELECT FROM public.ai_spend_limits WHERE scope=f)
    OR EXISTS (SELECT FROM public.ai_spend_reservations WHERE request_id=rid)
    THEN RAISE EXCEPTION 'Control test cleanup failed'; END IF;
END
$test$;
