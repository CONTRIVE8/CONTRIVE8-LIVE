-- AI provider spending caps. SEPARATE from the per-user request/token quotas (rl_begin): both run, neither replaces the other.
--
--   * ai_spend_limits      one row per scope: 'global' (all providers) or a provider name; daily and monthly limits (UTC) + warning percent
--   * ai_spend_state       one row: emergency spending shutdown, the per-request reservation, optional fallback prices
--   * ai_spend_reservations  money set aside for requests that are still running, so concurrent requests cannot jointly overshoot a cap
--   * ai_spend_alerts      a warning / cap-reached notice per scope+period (once), shown to admins until acknowledged
--   * ai_spend_audit       who changed what and why (cannot be edited)
--
-- Spending is ESTIMATED, never "verified billing": it is the sum of ai_provider_calls.estimated_cost (provider-reported token counts x the price
-- an admin recorded in ai_model_pricing). Calls with tokens but no recorded price are priced at the optional fallback rate and counted as 'estimated (fallback)'.
-- Calls with no token information cannot be priced; they are counted and shown so the gap is visible. The provider's own invoice is the only verified figure.
-- Backward compatible and idempotent; with no limit rows and shutdown off, behaviour is exactly as before.  Rollback at the bottom.

CREATE TABLE IF NOT EXISTS public.ai_spend_limits (
  scope text PRIMARY KEY CHECK (scope = 'global' OR scope ~ '^[a-z0-9][a-z0-9:_.-]{1,59}$'),
  daily_limit numeric(14, 4) CHECK (daily_limit IS NULL OR daily_limit >= 0),
  monthly_limit numeric(14, 4) CHECK (monthly_limit IS NULL OR monthly_limit >= 0),
  warn_percent integer NOT NULL DEFAULT 80 CHECK (warn_percent BETWEEN 1 AND 99),
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.ai_spend_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  shutdown boolean NOT NULL DEFAULT false,
  shutdown_reason text, shutdown_at timestamptz, shutdown_by uuid,
  per_request_reserve numeric(14, 6) NOT NULL DEFAULT 0.02 CHECK (per_request_reserve >= 0),
  fallback_input_per_million numeric(14, 6) CHECK (fallback_input_per_million IS NULL OR fallback_input_per_million >= 0),
  fallback_output_per_million numeric(14, 6) CHECK (fallback_output_per_million IS NULL OR fallback_output_per_million >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency ~ '^[A-Z]{3}$'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.ai_spend_state (id) VALUES (true) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.ai_spend_reservations (
  request_id uuid PRIMARY KEY, provider text NOT NULL, amount numeric(14, 6) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), released_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai_spend_res_open_idx ON public.ai_spend_reservations (created_at) WHERE released_at IS NULL;
CREATE TABLE IF NOT EXISTS public.ai_spend_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  scope text NOT NULL, period text NOT NULL CHECK (period IN ('day', 'month')), period_start timestamptz NOT NULL,
  level text NOT NULL CHECK (level IN ('warning', 'cap_reached')), spent numeric(14, 4) NOT NULL, limit_value numeric(14, 4) NOT NULL,
  acknowledged_at timestamptz, acknowledged_by uuid,
  UNIQUE (scope, period, period_start, level)
);
CREATE TABLE IF NOT EXISTS public.ai_spend_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid, action text NOT NULL, scope text, before jsonb, after jsonb, reason text
);
CREATE OR REPLACE FUNCTION public.ai_spend_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'The spending history cannot be changed'; END $$;
DROP TRIGGER IF EXISTS ai_spend_audit_no_change ON public.ai_spend_audit;
CREATE TRIGGER ai_spend_audit_no_change BEFORE UPDATE OR DELETE ON public.ai_spend_audit FOR EACH ROW EXECUTE FUNCTION public.ai_spend_audit_immutable();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ai_spend_limits', 'ai_spend_state', 'ai_spend_reservations', 'ai_spend_alerts', 'ai_spend_audit'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN EXECUTE format('GRANT ALL ON public.%I TO service_role', t); END IF;
  END LOOP;
END $$;

-- ---- estimated spend since a moment (one scope: 'global' = every provider) --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ai_spend_since(_scope text, _since timestamptz) RETURNS TABLE (priced numeric, fallback numeric, unpriced_calls bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE fi numeric; fo numeric;
BEGIN
  SELECT fallback_input_per_million, fallback_output_per_million INTO fi, fo FROM public.ai_spend_state WHERE id;
  RETURN QUERY
  SELECT coalesce(sum(c.estimated_cost) FILTER (WHERE c.estimated_cost IS NOT NULL), 0)::numeric,
         coalesce(sum((coalesce(c.input_tokens, 0) * fi + coalesce(c.output_tokens, 0) * fo) / 1000000.0)
                  FILTER (WHERE c.estimated_cost IS NULL AND (c.input_tokens IS NOT NULL OR c.output_tokens IS NOT NULL) AND fi IS NOT NULL AND fo IS NOT NULL), 0)::numeric,
         count(*) FILTER (WHERE c.estimated_cost IS NULL AND NOT (fi IS NOT NULL AND fo IS NOT NULL AND (c.input_tokens IS NOT NULL OR c.output_tokens IS NOT NULL)))
    FROM public.ai_provider_calls c
   WHERE c.started_at >= _since AND (_scope = 'global' OR c.provider = _scope);
END $$;

CREATE OR REPLACE FUNCTION public.ai_spend_reserved(_scope text) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(amount), 0) FROM public.ai_spend_reservations WHERE released_at IS NULL AND created_at > now() - interval '15 minutes' AND (_scope = 'global' OR provider = _scope)
$$;

-- ---- the gate: called by the edge functions for every AI request, AFTER the per-user limiter allowed it ----------------------------------------------------------
-- One advisory lock makes the check-and-reserve atomic: two requests arriving together cannot both squeeze under the same remaining budget.
CREATE OR REPLACE FUNCTION public.ai_spend_begin(_request_id uuid, _provider text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE st public.ai_spend_state; lim public.ai_spend_limits; sc text; per text; since timestamptz; lv numeric; spent numeric; r numeric; p numeric; f numeric; hit text := NULL; hit_period text; hit_limit numeric; hit_spent numeric;
BEGIN
  IF _provider IS NULL OR char_length(_provider) > 60 THEN RAISE EXCEPTION 'Invalid provider' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('ai_spend_gate'));
  SELECT * INTO st FROM public.ai_spend_state WHERE id;
  IF st.shutdown THEN RETURN jsonb_build_object('allowed', false, 'code', 'spend_shutdown'); END IF;
  DELETE FROM public.ai_spend_reservations WHERE created_at < now() - interval '2 days';

  FOREACH sc IN ARRAY ARRAY['global', _provider] LOOP
    SELECT * INTO lim FROM public.ai_spend_limits WHERE scope = sc;
    CONTINUE WHEN NOT FOUND;
    FOREACH per IN ARRAY ARRAY['day', 'month'] LOOP
      lv := CASE per WHEN 'day' THEN lim.daily_limit ELSE lim.monthly_limit END;
      CONTINUE WHEN lv IS NULL;
      since := CASE per WHEN 'day' THEN date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' ELSE date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' END;
      SELECT s.priced, s.fallback INTO p, f FROM public.ai_spend_since(sc, since) s;
      r := public.ai_spend_reserved(sc);
      spent := p + f;
      IF spent + r + st.per_request_reserve > lv THEN
        hit := sc; hit_period := per; hit_limit := lv; hit_spent := spent + r;
        INSERT INTO public.ai_spend_alerts (scope, period, period_start, level, spent, limit_value) VALUES (sc, per, since, 'cap_reached', round(spent, 4), lv) ON CONFLICT DO NOTHING;
        EXIT;
      ELSIF lv > 0 AND spent >= lv * lim.warn_percent / 100.0 THEN
        INSERT INTO public.ai_spend_alerts (scope, period, period_start, level, spent, limit_value) VALUES (sc, per, since, 'warning', round(spent, 4), lv) ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
    EXIT WHEN hit IS NOT NULL;
  END LOOP;

  IF hit IS NOT NULL THEN
    RETURN jsonb_build_object('allowed', false, 'code', 'spend_cap', 'scope', hit, 'period', hit_period);   -- the amounts stay admin-only
  END IF;
  INSERT INTO public.ai_spend_reservations (request_id, provider, amount) VALUES (_request_id, _provider, st.per_request_reserve) ON CONFLICT (request_id) DO NOTHING;
  RETURN jsonb_build_object('allowed', true);
END $$;

CREATE OR REPLACE FUNCTION public.ai_spend_release(_request_id uuid) RETURNS void LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.ai_spend_reservations SET released_at = now() WHERE request_id = _request_id AND released_at IS NULL
$$;
REVOKE ALL ON FUNCTION public.ai_spend_since(text, timestamptz), public.ai_spend_reserved(text), public.ai_spend_begin(uuid, text), public.ai_spend_release(uuid) FROM PUBLIC, anon, authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
  GRANT EXECUTE ON FUNCTION public.ai_spend_since(text, timestamptz), public.ai_spend_reserved(text), public.ai_spend_begin(uuid, text), public.ai_spend_release(uuid) TO service_role;
END IF; END $$;

-- ---- admin functions (the browser's only door; each checks the caller is an admin in the database) -------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_ai_spend_overview() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); st public.ai_spend_state; d timestamptz; m timestamptz; scopes text[]; sc text; out jsonb := '[]'::jsonb; lim public.ai_spend_limits; pd record; pm record;
BEGIN
  SELECT * INTO st FROM public.ai_spend_state WHERE id;
  d := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'; m := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  SELECT array_agg(DISTINCT s ORDER BY s) INTO scopes FROM (SELECT 'global' AS s UNION SELECT scope FROM public.ai_spend_limits UNION SELECT DISTINCT provider FROM public.ai_provider_calls WHERE started_at >= m) x;
  FOREACH sc IN ARRAY scopes LOOP
    SELECT * INTO lim FROM public.ai_spend_limits WHERE scope = sc;
    SELECT * INTO pd FROM public.ai_spend_since(sc, d); SELECT * INTO pm FROM public.ai_spend_since(sc, m);
    out := out || jsonb_build_object('scope', sc, 'daily_limit', lim.daily_limit, 'monthly_limit', lim.monthly_limit, 'warn_percent', coalesce(lim.warn_percent, 80),
      'day_spent', round(pd.priced + pd.fallback, 4), 'day_fallback', round(pd.fallback, 4), 'day_unpriced_calls', pd.unpriced_calls,
      'month_spent', round(pm.priced + pm.fallback, 4), 'month_fallback', round(pm.fallback, 4), 'month_unpriced_calls', pm.unpriced_calls,
      'reserved', round(public.ai_spend_reserved(sc), 4));
  END LOOP;
  RETURN jsonb_build_object('shutdown', st.shutdown, 'shutdown_reason', st.shutdown_reason, 'shutdown_at', st.shutdown_at, 'currency', st.currency,
    'per_request_reserve', st.per_request_reserve, 'fallback_input_per_million', st.fallback_input_per_million, 'fallback_output_per_million', st.fallback_output_per_million,
    'basis', 'estimated', 'scopes', out,
    'alerts', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC) FROM (SELECT * FROM public.ai_spend_alerts WHERE acknowledged_at IS NULL ORDER BY created_at DESC LIMIT 20) a), '[]'::jsonb),
    'recent_changes', coalesce((SELECT jsonb_agg(jsonb_build_object('at', h.created_at, 'action', h.action, 'scope', h.scope, 'reason', h.reason) ORDER BY h.created_at DESC) FROM (SELECT * FROM public.ai_spend_audit ORDER BY created_at DESC LIMIT 15) h), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_spend_limit_set(_scope text, _daily numeric, _monthly numeric, _warn integer, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.ai_spend_limits; n public.ai_spend_limits;
BEGIN
  IF _scope IS NULL OR NOT (_scope = 'global' OR _scope ~ '^[a-z0-9][a-z0-9:_.-]{1,59}$') THEN RAISE EXCEPTION 'Choose "global" or a provider name'; END IF;
  IF _daily IS NOT NULL AND _daily < 0 OR _monthly IS NOT NULL AND _monthly < 0 THEN RAISE EXCEPTION 'A limit cannot be negative'; END IF;
  IF _daily IS NOT NULL AND _monthly IS NOT NULL AND _daily > _monthly THEN RAISE EXCEPTION 'The daily limit cannot be higher than the monthly limit'; END IF;
  IF coalesce(_warn, 80) NOT BETWEEN 1 AND 99 THEN RAISE EXCEPTION 'The warning threshold must be between 1 and 99 percent'; END IF;
  SELECT * INTO old FROM public.ai_spend_limits WHERE scope = _scope;
  INSERT INTO public.ai_spend_limits (scope, daily_limit, monthly_limit, warn_percent, updated_by, updated_at) VALUES (_scope, _daily, _monthly, coalesce(_warn, 80), uid, now())
  ON CONFLICT (scope) DO UPDATE SET daily_limit = EXCLUDED.daily_limit, monthly_limit = EXCLUDED.monthly_limit, warn_percent = EXCLUDED.warn_percent, updated_by = uid, updated_at = now()
  RETURNING * INTO n;
  INSERT INTO public.ai_spend_audit (actor_id, action, scope, before, after, reason) VALUES (uid, 'limit_set', _scope, to_jsonb(old), to_jsonb(n), why);
  PERFORM public.admin_i_log('ai.spend_limit_set', 'ai_spend', _scope, NULL, why, to_jsonb(old), to_jsonb(n));
  RETURN to_jsonb(n);
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_spend_limit_clear(_scope text, _reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.ai_spend_limits;
BEGIN
  DELETE FROM public.ai_spend_limits WHERE scope = _scope RETURNING * INTO old;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.ai_spend_audit (actor_id, action, scope, before, reason) VALUES (uid, 'limit_cleared', _scope, to_jsonb(old), why);
  PERFORM public.admin_i_log('ai.spend_limit_cleared', 'ai_spend', _scope, NULL, why, to_jsonb(old), NULL);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_spend_settings_set(_reserve numeric, _fallback_in numeric, _fallback_out numeric, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.ai_spend_state; n public.ai_spend_state;
BEGIN
  IF _reserve IS NULL OR _reserve < 0 OR _reserve > 100 THEN RAISE EXCEPTION 'The per-request reservation must be between 0 and 100'; END IF;
  IF (_fallback_in IS NULL) <> (_fallback_out IS NULL) THEN RAISE EXCEPTION 'Set both fallback prices, or neither'; END IF;
  IF _fallback_in < 0 OR _fallback_out < 0 THEN RAISE EXCEPTION 'A price cannot be negative'; END IF;
  SELECT * INTO old FROM public.ai_spend_state WHERE id;
  UPDATE public.ai_spend_state SET per_request_reserve = _reserve, fallback_input_per_million = _fallback_in, fallback_output_per_million = _fallback_out, updated_at = now() WHERE id RETURNING * INTO n;
  INSERT INTO public.ai_spend_audit (actor_id, action, before, after, reason) VALUES (uid, 'settings_set', to_jsonb(old), to_jsonb(n), why);
  PERFORM public.admin_i_log('ai.spend_settings_set', 'ai_spend', 'settings', NULL, why, to_jsonb(old), to_jsonb(n));
  RETURN to_jsonb(n);
END $$;

-- emergency spending shutdown (and restore). A reason is required both ways.
CREATE OR REPLACE FUNCTION public.admin_ai_spend_shutdown_set(_on boolean, _reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.ai_spend_state; n public.ai_spend_state;
BEGIN
  IF _on IS NULL THEN RAISE EXCEPTION 'Choose on or off'; END IF;
  SELECT * INTO old FROM public.ai_spend_state WHERE id;
  UPDATE public.ai_spend_state SET shutdown = _on, shutdown_reason = CASE WHEN _on THEN why ELSE NULL END, shutdown_at = CASE WHEN _on THEN now() ELSE NULL END,
         shutdown_by = CASE WHEN _on THEN uid ELSE NULL END, updated_at = now() WHERE id RETURNING * INTO n;
  INSERT INTO public.ai_spend_audit (actor_id, action, before, after, reason) VALUES (uid, CASE WHEN _on THEN 'shutdown_on' ELSE 'shutdown_off' END, to_jsonb(old), to_jsonb(n), why);
  PERFORM public.admin_i_log(CASE WHEN _on THEN 'ai.spend_shutdown' ELSE 'ai.spend_restored' END, 'ai_spend', 'shutdown', NULL, why, to_jsonb(old), to_jsonb(n));
  RETURN jsonb_build_object('shutdown', n.shutdown);
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_spend_alert_ack(_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require();
BEGIN
  UPDATE public.ai_spend_alerts SET acknowledged_at = now(), acknowledged_by = uid WHERE id = _id AND acknowledged_at IS NULL;
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.admin_ai_spend_overview(), public.admin_ai_spend_limit_set(text, numeric, numeric, integer, text), public.admin_ai_spend_limit_clear(text, text),
  public.admin_ai_spend_settings_set(numeric, numeric, numeric, text), public.admin_ai_spend_shutdown_set(boolean, text), public.admin_ai_spend_alert_ack(uuid) FROM PUBLIC, anon;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
  GRANT EXECUTE ON FUNCTION public.admin_ai_spend_overview(), public.admin_ai_spend_limit_set(text, numeric, numeric, integer, text), public.admin_ai_spend_limit_clear(text, text),
    public.admin_ai_spend_settings_set(numeric, numeric, numeric, text), public.admin_ai_spend_shutdown_set(boolean, text), public.admin_ai_spend_alert_ack(uuid) TO authenticated;
END IF; END $$;

-- ROLLBACK (manual; nothing else depends on these objects):
--   DROP FUNCTION IF EXISTS public.admin_ai_spend_overview(), public.admin_ai_spend_limit_set(text, numeric, numeric, integer, text), public.admin_ai_spend_limit_clear(text, text),
--     public.admin_ai_spend_settings_set(numeric, numeric, numeric, text), public.admin_ai_spend_shutdown_set(boolean, text), public.admin_ai_spend_alert_ack(uuid),
--     public.ai_spend_begin(uuid, text), public.ai_spend_release(uuid), public.ai_spend_since(text, timestamptz), public.ai_spend_reserved(text);
--   DROP TABLE IF EXISTS public.ai_spend_audit, public.ai_spend_alerts, public.ai_spend_reservations, public.ai_spend_state, public.ai_spend_limits;
