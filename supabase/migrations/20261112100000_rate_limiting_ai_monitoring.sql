-- =====================================================================================================
-- Rate limiting and AI usage monitoring
--
--   1. rate_limit_policies  admin-editable limits (per feature and scope), seeded with conservative defaults
--   2. rate_limit_windows   atomic counters (one row per key and window); a single INSERT .. ON CONFLICT .. WHERE count < max
--                           decides allow/deny, so two requests at the same instant cannot both squeeze under the limit
--   3. request_events       ONE row per logical request (AI or other protected endpoint), written only by the trusted backend
--   4. ai_provider_calls    the individual provider calls behind a logical request (with provider-reported tokens)
--   5. ai_model_pricing     versioned prices; cost is calculated only when tokens are provider-reported AND a price exists
--   6. rate_limit_policy_audit  append-only history of every policy change
--   7. admin_* functions    the only way the browser reads this data or changes policies (admin check inside each function)
--
-- Nothing here is readable or writable by the browser directly. The edge functions (service role) call the rl_* functions.
-- Safe to run more than once. Nothing existing is dropped (ai_usage_log and its readers keep working).
-- Rollback: DROP the objects above (functions rl_*, admin_rl_*, admin_ai_*, admin_*_pricing, tables in reverse order).
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------------------
-- 1. Policies
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  feature text NOT NULL,
  scope text NOT NULL DEFAULT 'user',
  role_scope text,                                  -- NULL = everyone; otherwise only people holding this role
  max_requests integer NOT NULL,
  window_seconds integer NOT NULL,
  burst_limit integer,                              -- most requests allowed inside one burst window
  burst_window_seconds integer NOT NULL DEFAULT 10,
  daily_quota integer,                              -- UTC calendar day
  monthly_quota integer,                            -- UTC calendar month
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rlp_feature_fmt CHECK (feature ~ '^[a-z0-9][a-z0-9:_.-]{1,63}$'),
  CONSTRAINT rlp_scope CHECK (scope IN ('user', 'ip')),
  CONSTRAINT rlp_role CHECK (role_scope IS NULL OR role_scope IN ('student', 'innovator', 'startup', 'investor', 'mentor', 'admin')),
  CONSTRAINT rlp_max CHECK (max_requests BETWEEN 1 AND 100000),
  CONSTRAINT rlp_window CHECK (window_seconds BETWEEN 10 AND 86400),
  CONSTRAINT rlp_burst CHECK (burst_limit IS NULL OR (burst_limit BETWEEN 1 AND max_requests)),
  CONSTRAINT rlp_burst_window CHECK (burst_window_seconds BETWEEN 1 AND 300),
  CONSTRAINT rlp_daily CHECK (daily_quota IS NULL OR daily_quota BETWEEN 1 AND 1000000),
  CONSTRAINT rlp_monthly CHECK (monthly_quota IS NULL OR (monthly_quota BETWEEN 1 AND 10000000 AND (daily_quota IS NULL OR monthly_quota >= daily_quota))),
  CONSTRAINT rlp_name CHECK (char_length(name) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX IF NOT EXISTS rlp_unique_idx ON public.rate_limit_policies (feature, scope, coalesce(role_scope, ''));
CREATE INDEX IF NOT EXISTS rlp_enabled_idx ON public.rate_limit_policies (feature) WHERE enabled;
ALTER TABLE public.rate_limit_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_policies FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.rate_limit_policies TO service_role;

CREATE TABLE IF NOT EXISTS public.rate_limit_policy_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  policy_id uuid NOT NULL,
  action text NOT NULL,
  actor_id uuid,
  old_values jsonb,
  new_values jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rlpa_action CHECK (action IN ('create', 'update', 'seed'))
);
CREATE INDEX IF NOT EXISTS rlpa_policy_idx ON public.rate_limit_policy_audit (policy_id, created_at DESC);
ALTER TABLE public.rate_limit_policy_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_policy_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.rate_limit_policy_audit TO service_role;
CREATE OR REPLACE FUNCTION public.rl_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The policy history cannot be changed' USING ERRCODE = '42501'; END $$;
DROP TRIGGER IF EXISTS rlpa_immutable ON public.rate_limit_policy_audit;
CREATE TRIGGER rlpa_immutable BEFORE UPDATE OR DELETE ON public.rate_limit_policy_audit FOR EACH ROW EXECUTE FUNCTION public.rl_audit_immutable();

-- Built-in limits used when NO enabled policy row matches. A disabled or missing policy therefore never means "unlimited".
-- (max per window, window seconds, burst per 10 s, daily quota)
CREATE OR REPLACE FUNCTION public.rl_builtin(_feature text)
RETURNS TABLE (max_requests integer, window_seconds integer, burst_limit integer, daily_quota integer)
LANGUAGE sql IMMUTABLE AS $$
  WITH t(f, m, w, b, d) AS (VALUES
    ('ai-chat',               90, 3600, 12, 500),
    ('ai-chat:mentor',        30, 3600, 8,  NULL),
    ('ai-chat:explorer',      30, 3600, 8,  NULL),
    ('ai-chat:ideas',         30, 3600, 8,  NULL),
    ('ai-chat:strategy',      30, 3600, 8,  NULL),
    ('ai-chat:market',        30, 3600, 8,  NULL),
    ('ai-chat:pitch_feedback',30, 3600, 8,  NULL),
    ('ai-chat:ppt',          30, 3600, 8,  NULL),
    ('ai-mentor',             30, 3600, 6,  200),
    ('idea-explorer',         30, 3600, 6,  200),
    ('idea-generator',        20, 3600, 4,  120),
    ('idea-validator',        20, 3600, 4,  120),
    ('idea-evolution',        20, 3600, 4,  120),
    ('investor-matcher',      30, 3600, 6,  200),
    ('pitch-deck-generator',  20, 3600, 4,  100),
    ('pitch-feedback',        20, 3600, 4,  100),
    ('pitch-regenerator',     20, 3600, 4,  100),
    ('strategy-builder',      20, 3600, 4,  100),
    ('role-intelligence',     30, 3600, 6,  200),
    ('lesson-verifier',       30, 3600, 6,  200),
    ('admin-intelligence',    20, 3600, 4,  100),
    ('match-engine',          30, 3600, 6,  200),
    ('mentor-meeting',        60, 3600, 10, 300),
    ('delete-account',        3,  3600, 2,  5)
  
  )
  SELECT m, w, b, d FROM t WHERE f = _feature
  UNION ALL
  -- any feature not listed above: conservative generic limit
  SELECT 20, 3600, 5, 100 WHERE NOT EXISTS (SELECT 1 FROM t WHERE f = _feature)
$$;

-- Seed one editable policy per built-in feature (user scope), so admins have something to see and tune. Never overwrites an edit.
INSERT INTO public.rate_limit_policies (name, feature, scope, max_requests, window_seconds, burst_limit, daily_quota)
SELECT f || ' (per user)', f, 'user', b.max_requests, b.window_seconds, b.burst_limit, b.daily_quota
FROM unnest(ARRAY['ai-chat','ai-chat:mentor','ai-chat:explorer','ai-chat:ideas','ai-chat:strategy','ai-chat:market','ai-chat:pitch_feedback','ai-chat:ppt','ai-mentor','idea-explorer','idea-generator','idea-validator','idea-evolution','investor-matcher','pitch-deck-generator','pitch-feedback','pitch-regenerator','strategy-builder','role-intelligence','lesson-verifier','admin-intelligence','match-engine','mentor-meeting','delete-account']) AS f
CROSS JOIN LATERAL public.rl_builtin(f) b
ON CONFLICT DO NOTHING;
-- signed-out callers (only ai-mentor allows them today) get a much tighter per-network limit
INSERT INTO public.rate_limit_policies (name, feature, scope, max_requests, window_seconds, burst_limit, daily_quota)
VALUES ('ai-mentor (per network, signed out)', 'ai-mentor', 'ip', 10, 3600, 3, 40)
ON CONFLICT DO NOTHING;
INSERT INTO public.rate_limit_policy_audit (policy_id, action, actor_id, new_values, reason)
SELECT p.id, 'seed', NULL, to_jsonb(p), 'Default policy created by the migration'
FROM public.rate_limit_policies p WHERE NOT EXISTS (SELECT 1 FROM public.rate_limit_policy_audit a WHERE a.policy_id = p.id);

-- ---------------------------------------------------------------------------------------------------
-- 2. Counters
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rate_limit_windows (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS rlw_expires_idx ON public.rate_limit_windows (expires_at);
ALTER TABLE public.rate_limit_windows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_windows FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limit_windows TO service_role;

-- one atomic step: add 1 unless the window is already full. Returns the new count, or NULL when full.
CREATE OR REPLACE FUNCTION public.rl_hit(_key text, _start timestamptz, _max integer, _expires timestamptz) RETURNS integer
LANGUAGE sql VOLATILE AS $$
  INSERT INTO public.rate_limit_windows AS w (key, window_start, count, expires_at) VALUES (_key, _start, 1, _expires)
  ON CONFLICT (key, window_start) DO UPDATE SET count = w.count + 1 WHERE w.count < _max
  RETURNING count
$$;

-- ---------------------------------------------------------------------------------------------------
-- 3. Request telemetry
-- ---------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.request_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),     -- the request id
  correlation_id uuid,
  kind text NOT NULL DEFAULT 'ai',
  feature text NOT NULL,
  operation text,
  user_id uuid,                                      -- no foreign key on purpose: usage history outlives an account
  scope text NOT NULL DEFAULT 'user',
  subject_hash text,                                 -- hashed network address for signed-out callers; never a raw address
  status text NOT NULL DEFAULT 'started',
  rate_limited boolean NOT NULL DEFAULT false,
  retry_after_seconds integer,
  limit_max integer,
  provider text,
  model text,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at timestamptz,
  duration_ms integer,
  error_category text,
  provider_call_count integer NOT NULL DEFAULT 0,
  input_tokens integer,
  output_tokens integer,
  cached_input_tokens integer,
  total_tokens integer,
  token_source text,                                 -- 'provider' (reported by the provider) | 'estimated' (our approximation) | NULL (unknown)
  estimated_cost numeric(14, 8),
  cost_currency text,
  cost_partial boolean NOT NULL DEFAULT false,   -- true when some successful calls had no price or no token data, so estimated_cost covers only part of the request
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT re_kind CHECK (kind IN ('ai', 'api')),
  CONSTRAINT re_status CHECK (status IN ('started', 'succeeded', 'failed', 'rate_limited', 'cancelled')),
  CONSTRAINT re_scope CHECK (scope IN ('user', 'ip')),
  CONSTRAINT re_tokens CHECK (coalesce(input_tokens, 0) >= 0 AND coalesce(output_tokens, 0) >= 0 AND coalesce(cached_input_tokens, 0) >= 0 AND coalesce(total_tokens, 0) >= 0),
  CONSTRAINT re_token_source CHECK (token_source IS NULL OR token_source IN ('provider', 'estimated')),
  CONSTRAINT re_cost CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
  CONSTRAINT re_meta_size CHECK (pg_column_size(metadata) <= 4096),
  CONSTRAINT re_limited_status CHECK (NOT rate_limited OR status = 'rate_limited')
);
ALTER TABLE public.request_events ADD COLUMN IF NOT EXISTS cost_partial boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS re_created_idx ON public.request_events (created_at DESC);
CREATE INDEX IF NOT EXISTS re_feature_idx ON public.request_events (feature, created_at DESC);
CREATE INDEX IF NOT EXISTS re_status_idx ON public.request_events (status, created_at DESC);
CREATE INDEX IF NOT EXISTS re_user_idx ON public.request_events (user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS re_model_idx ON public.request_events (provider, model, created_at DESC) WHERE provider IS NOT NULL;
CREATE INDEX IF NOT EXISTS re_limited_idx ON public.request_events (created_at DESC) WHERE rate_limited;
CREATE INDEX IF NOT EXISTS re_corr_idx ON public.request_events (correlation_id) WHERE correlation_id IS NOT NULL;
ALTER TABLE public.request_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.request_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.request_events TO service_role;

CREATE TABLE IF NOT EXISTS public.ai_model_pricing (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  model text NOT NULL,
  currency text NOT NULL DEFAULT 'USD',
  input_per_million numeric(14, 6) NOT NULL,
  output_per_million numeric(14, 6) NOT NULL,
  cached_input_per_million numeric(14, 6),
  effective_from timestamptz NOT NULL,
  effective_to timestamptz,
  source text NOT NULL,                              -- where the price was read (a link or note), required
  verified_at timestamptz NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT amp_prices CHECK (input_per_million >= 0 AND output_per_million >= 0 AND coalesce(cached_input_per_million, 0) >= 0),
  CONSTRAINT amp_currency CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT amp_range CHECK (effective_to IS NULL OR effective_to > effective_from),
  CONSTRAINT amp_source CHECK (char_length(btrim(source)) BETWEEN 3 AND 500)
);
CREATE INDEX IF NOT EXISTS amp_lookup_idx ON public.ai_model_pricing (provider, model, effective_from DESC);
ALTER TABLE public.ai_model_pricing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_model_pricing FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.ai_model_pricing TO service_role;
-- NOTE: no prices are seeded. Cost shows "unavailable" until an admin records a verified price.

CREATE TABLE IF NOT EXISTS public.ai_provider_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.request_events(id) ON DELETE CASCADE,
  seq integer NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  status text NOT NULL,
  started_at timestamptz NOT NULL,
  duration_ms integer,
  input_tokens integer,
  output_tokens integer,
  cached_input_tokens integer,
  token_source text,
  provider_request_id text,
  error_category text,
  estimated_cost numeric(14, 8),
  cost_currency text,
  pricing_id uuid REFERENCES public.ai_model_pricing(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT apc_status CHECK (status IN ('succeeded', 'failed', 'cancelled')),
  CONSTRAINT apc_tokens CHECK (coalesce(input_tokens, 0) >= 0 AND coalesce(output_tokens, 0) >= 0 AND coalesce(cached_input_tokens, 0) >= 0),
  CONSTRAINT apc_token_source CHECK (token_source IS NULL OR token_source IN ('provider', 'estimated')),
  CONSTRAINT apc_source_needs_tokens CHECK (token_source IS NULL OR input_tokens IS NOT NULL OR output_tokens IS NOT NULL),
  CONSTRAINT apc_unique_seq UNIQUE (request_id, seq)
);
CREATE INDEX IF NOT EXISTS apc_request_idx ON public.ai_provider_calls (request_id);
ALTER TABLE public.ai_provider_calls ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_provider_calls FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.ai_provider_calls TO service_role;

-- ---------------------------------------------------------------------------------------------------
-- 4. Backend functions (service role only)
-- ---------------------------------------------------------------------------------------------------
-- the policy that applies to one feature + scope + person: a matching enabled policy (role-specific first), else the built-in limit
CREATE OR REPLACE FUNCTION public.rl_resolve(_feature text, _scope text, _user uuid)
RETURNS TABLE (policy_id uuid, source text, max_requests integer, window_seconds integer, burst_limit integer, burst_window_seconds integer, daily_quota integer, monthly_quota integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p public.rate_limit_policies; b record;
BEGIN
  SELECT * INTO p FROM public.rate_limit_policies r
   WHERE r.feature = _feature AND r.scope = _scope AND r.enabled
     AND (r.role_scope IS NULL OR (_user IS NOT NULL AND EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = _user AND ur.role::text = r.role_scope)))
   ORDER BY (r.role_scope IS NULL), r.max_requests LIMIT 1;
  IF FOUND THEN
    RETURN QUERY SELECT p.id, 'policy'::text, p.max_requests, p.window_seconds, p.burst_limit, p.burst_window_seconds, p.daily_quota, p.monthly_quota; RETURN;
  END IF;
  SELECT * INTO b FROM public.rl_builtin(_feature) LIMIT 1;
  IF _scope = 'ip' THEN   -- the built-in numbers are per signed-in person; a shared network address gets a tighter limit
    RETURN QUERY SELECT NULL::uuid, 'builtin'::text, greatest(1, b.max_requests / 3), b.window_seconds, greatest(1, coalesce(b.burst_limit, 3) / 2), 10, b.daily_quota, NULL::integer;
  ELSE
    RETURN QUERY SELECT NULL::uuid, 'builtin'::text, b.max_requests, b.window_seconds, b.burst_limit, 10, b.daily_quota, NULL::integer;
  END IF;
END $$;

-- Check the limit(s) AND record the request, in one transaction.
-- _features: the first is the main feature; any others are extra counters that must ALL have room (nothing is consumed unless all do).
CREATE OR REPLACE FUNCTION public.rl_begin(
  _feature text, _scope text, _user uuid, _subject_hash text, _operation text DEFAULT NULL,
  _also text[] DEFAULT '{}', _correlation uuid DEFAULT NULL, _kind text DEFAULT 'ai'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  feats text[]; f text; pol record; subj text; k text; ws timestamptz; c integer;
  rid uuid := gen_random_uuid(); limited boolean := false; retry integer := NULL; lim integer := NULL; rem integer := NULL;
  hit_feature text := NULL; main_max integer := NULL; main_remaining integer := NULL; main_policy uuid := NULL; src text := NULL;
  day_start timestamptz; month_start timestamptz; r integer;
BEGIN
  IF _feature IS NULL OR _feature !~ '^[a-z0-9][a-z0-9:_.-]{1,63}$' THEN RAISE EXCEPTION 'Invalid feature' USING ERRCODE = '22023'; END IF;
  IF _scope NOT IN ('user', 'ip') THEN RAISE EXCEPTION 'Invalid scope' USING ERRCODE = '22023'; END IF;
  IF _kind NOT IN ('ai', 'api') THEN RAISE EXCEPTION 'Invalid kind' USING ERRCODE = '22023'; END IF;
  IF _scope = 'user' AND _user IS NULL THEN RAISE EXCEPTION 'A user is required for a per-user limit' USING ERRCODE = '22023'; END IF;
  IF _scope = 'ip' AND (_subject_hash IS NULL OR char_length(_subject_hash) NOT BETWEEN 8 AND 128) THEN RAISE EXCEPTION 'A network key is required for a per-network limit' USING ERRCODE = '22023'; END IF;
  IF coalesce(array_length(_also, 1), 0) > 5 THEN RAISE EXCEPTION 'Too many extra limits' USING ERRCODE = '22023'; END IF;
  feats := ARRAY[_feature] || coalesce(_also, '{}');
  FOREACH f IN ARRAY feats LOOP
    IF f !~ '^[a-z0-9][a-z0-9:_.-]{1,63}$' THEN RAISE EXCEPTION 'Invalid feature' USING ERRCODE = '22023'; END IF;
  END LOOP;
  subj := CASE _scope WHEN 'user' THEN _user::text ELSE _subject_hash END;
  day_start := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  month_start := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

  BEGIN  -- a sub-transaction: if any counter is full, every increment made above it is undone
    FOREACH f IN ARRAY feats LOOP
      SELECT * INTO pol FROM public.rl_resolve(f, _scope, _user);
      k := f || '|' || _scope || '|' || subj;
      IF f = _feature THEN main_max := pol.max_requests; main_policy := pol.policy_id; src := pol.source; END IF;
      IF pol.burst_limit IS NOT NULL THEN
        ws := to_timestamp(floor(extract(epoch FROM now()) / pol.burst_window_seconds) * pol.burst_window_seconds);
        c := public.rl_hit(k || '|b', ws, pol.burst_limit, ws + make_interval(secs => pol.burst_window_seconds + 3600));
        IF c IS NULL THEN
          hit_feature := f; lim := pol.burst_limit; retry := greatest(1, ceil(extract(epoch FROM (ws + make_interval(secs => pol.burst_window_seconds) - now())))::int);
          RAISE EXCEPTION 'burst' USING ERRCODE = 'RL001';
        END IF;
      END IF;
      ws := to_timestamp(floor(extract(epoch FROM now()) / pol.window_seconds) * pol.window_seconds);
      c := public.rl_hit(k || '|w', ws, pol.max_requests, ws + make_interval(secs => pol.window_seconds + 3600));
      IF c IS NULL THEN
        hit_feature := f; lim := pol.max_requests; retry := greatest(1, ceil(extract(epoch FROM (ws + make_interval(secs => pol.window_seconds) - now())))::int);
        RAISE EXCEPTION 'window' USING ERRCODE = 'RL001';
      END IF;
      IF f = _feature THEN main_remaining := pol.max_requests - c; END IF;
      IF pol.daily_quota IS NOT NULL THEN
        c := public.rl_hit(k || '|d', day_start, pol.daily_quota, day_start + interval '2 days');
        IF c IS NULL THEN
          hit_feature := f; lim := pol.daily_quota; retry := greatest(1, ceil(extract(epoch FROM (day_start + interval '1 day' - now())))::int);
          RAISE EXCEPTION 'daily' USING ERRCODE = 'RL001';
        END IF;
      END IF;
      IF pol.monthly_quota IS NOT NULL THEN
        c := public.rl_hit(k || '|m', month_start, pol.monthly_quota, month_start + interval '62 days');
        IF c IS NULL THEN
          hit_feature := f; lim := pol.monthly_quota; retry := greatest(1, ceil(extract(epoch FROM ((month_start + interval '1 month') - now())))::int);
          RAISE EXCEPTION 'monthly' USING ERRCODE = 'RL001';
        END IF;
      END IF;
    END LOOP;
  EXCEPTION WHEN SQLSTATE 'RL001' THEN
    limited := true;
  END;

  INSERT INTO public.request_events (id, correlation_id, kind, feature, operation, user_id, scope, subject_hash, status, rate_limited, retry_after_seconds, limit_max, completed_at, duration_ms, error_category)
  VALUES (rid, _correlation, _kind, _feature, left(_operation, 80), CASE WHEN _scope = 'user' THEN _user ELSE NULL END, _scope,
          CASE WHEN _scope = 'ip' THEN _subject_hash ELSE NULL END,
          CASE WHEN limited THEN 'rate_limited' ELSE 'started' END, limited, retry, CASE WHEN limited THEN lim ELSE main_max END,
          CASE WHEN limited THEN clock_timestamp() ELSE NULL END, CASE WHEN limited THEN 0 ELSE NULL END,
          CASE WHEN limited THEN 'rate_limited' ELSE NULL END);

  -- housekeeping that needs no scheduler: drop dead counters, and close requests that never reported back
  IF random() < 0.02 THEN
    DELETE FROM public.rate_limit_windows WHERE expires_at < now() - interval '1 hour';
    UPDATE public.request_events SET status = 'failed', error_category = 'abandoned', completed_at = clock_timestamp()
     WHERE status = 'started' AND started_at < now() - interval '30 minutes';
  END IF;

  RETURN jsonb_build_object('allowed', NOT limited, 'request_id', rid, 'retry_after_seconds', retry, 'limit', CASE WHEN limited THEN lim ELSE main_max END,
    'remaining', CASE WHEN limited THEN 0 ELSE main_remaining END, 'limited_feature', hit_feature, 'policy_id', main_policy, 'policy_source', src);
END $$;

-- Recompute a request's token, provider and cost totals from its provider calls. Used when a request finishes and when a late call
-- (for example a memory update after a streamed reply) is added to a request that has already finished.
CREATE OR REPLACE FUNCTION public.rl_recompute_totals(_request_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; pin integer; pout integer; pcache integer; sources integer; src text; cost numeric; curs integer; cur text; unpriced integer; prov text; mdl text;
BEGIN
  SELECT count(*), sum(input_tokens), sum(output_tokens), sum(cached_input_tokens), count(DISTINCT token_source) FILTER (WHERE token_source IS NOT NULL),
         CASE WHEN count(DISTINCT token_source) FILTER (WHERE token_source IS NOT NULL) = 1 THEN min(token_source) END,
         sum(estimated_cost), count(DISTINCT cost_currency) FILTER (WHERE cost_currency IS NOT NULL), min(cost_currency),
         count(*) FILTER (WHERE status = 'succeeded' AND estimated_cost IS NULL),
         (array_agg(provider ORDER BY seq DESC))[1], (array_agg(model ORDER BY seq DESC))[1]
    INTO n, pin, pout, pcache, sources, src, cost, curs, cur, unpriced, prov, mdl
    FROM public.ai_provider_calls WHERE request_id = _request_id;
  UPDATE public.request_events e SET
      provider_call_count = coalesce(n, 0), provider = prov, model = mdl,
      input_tokens = pin, output_tokens = pout, cached_input_tokens = pcache,
      total_tokens = CASE WHEN pin IS NOT NULL OR pout IS NOT NULL THEN coalesce(pin, 0) + coalesce(pout, 0) END,
      token_source = CASE WHEN sources = 1 THEN src WHEN sources > 1 THEN 'estimated' END,   -- a mix is only as exact as its weakest part
      estimated_cost = CASE WHEN cost IS NOT NULL AND curs = 1 THEN cost END,
      cost_currency = CASE WHEN cost IS NOT NULL AND curs = 1 THEN cur END,
      cost_partial = (cost IS NOT NULL AND curs = 1 AND unpriced > 0)
    WHERE e.id = _request_id;
END $$;

-- Finish a request exactly once (a second call changes nothing, so retries and double hooks cannot double count).
CREATE OR REPLACE FUNCTION public.rl_finish(_request_id uuid, _status text, _error_category text DEFAULT NULL, _metadata jsonb DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; meta jsonb;
BEGIN
  IF _status NOT IN ('succeeded', 'failed', 'cancelled') THEN RAISE EXCEPTION 'Invalid status' USING ERRCODE = '22023'; END IF;
  meta := public.rl_clean_meta(_metadata);
  UPDATE public.request_events e SET
      status = _status, completed_at = clock_timestamp(), duration_ms = least(2147483647, floor(extract(epoch FROM (clock_timestamp() - e.started_at)) * 1000))::int,
      error_category = CASE WHEN _status = 'succeeded' THEN NULL ELSE left(coalesce(_error_category, 'unknown'), 60) END,
      metadata = e.metadata || meta
    WHERE e.id = _request_id AND e.status = 'started';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 1 THEN PERFORM public.rl_recompute_totals(_request_id); END IF;
  RETURN n = 1;
END $$;

-- keep only small, non-sensitive scalar metadata
CREATE OR REPLACE FUNCTION public.rl_clean_meta(_m jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _m IS NULL OR jsonb_typeof(_m) <> 'object' THEN '{}'::jsonb ELSE coalesce((
    SELECT jsonb_object_agg(key, value) FROM jsonb_each(_m)
    WHERE key !~* '(prompt|content|message|output|response|text|authorization|api.?key|password|secret|token_value|email|body)'
      AND jsonb_typeof(value) IN ('string', 'number', 'boolean') AND char_length(key) <= 40 AND char_length(value::text) <= 200
  ), '{}'::jsonb) END
$$;

-- one provider call. Tokens are saved exactly as given; cost is calculated only from PROVIDER-REPORTED tokens and a price in force at that moment.
CREATE OR REPLACE FUNCTION public.rl_provider_call(
  _request_id uuid, _provider text, _model text, _status text, _started_at timestamptz, _duration_ms integer,
  _input integer DEFAULT NULL, _output integer DEFAULT NULL, _cached integer DEFAULT NULL, _token_source text DEFAULT NULL,
  _provider_request_id text DEFAULT NULL, _error_category text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE s integer; pr public.ai_model_pricing; cost numeric; cid uuid;
BEGIN
  IF _status NOT IN ('succeeded', 'failed', 'cancelled') THEN RAISE EXCEPTION 'Invalid status' USING ERRCODE = '22023'; END IF;
  IF _token_source IS NOT NULL AND _token_source NOT IN ('provider', 'estimated') THEN RAISE EXCEPTION 'Invalid token source' USING ERRCODE = '22023'; END IF;
  IF coalesce(_input, 0) < 0 OR coalesce(_output, 0) < 0 OR coalesce(_cached, 0) < 0 THEN RAISE EXCEPTION 'Token counts cannot be negative' USING ERRCODE = '22023'; END IF;
  IF _token_source IS NOT NULL AND _input IS NULL AND _output IS NULL THEN _token_source := NULL; END IF;
  IF _input IS NULL AND _output IS NULL THEN _cached := NULL; END IF;
  IF _provider IS NULL OR _model IS NULL OR char_length(_provider) > 60 OR char_length(_model) > 120 THEN RAISE EXCEPTION 'Invalid provider or model' USING ERRCODE = '22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.request_events WHERE id = _request_id) THEN RAISE EXCEPTION 'Unknown request' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rl_call:' || _request_id::text, 0));
  SELECT coalesce(max(seq), 0) + 1 INTO s FROM public.ai_provider_calls WHERE request_id = _request_id;
  IF s > 50 THEN RETURN NULL; END IF;     -- a runaway loop cannot grow one request without bound
  IF _token_source = 'provider' AND _input IS NOT NULL AND _output IS NOT NULL THEN
    SELECT * INTO pr FROM public.ai_model_pricing p
      WHERE p.provider = _provider AND p.model = _model AND p.effective_from <= _started_at AND (p.effective_to IS NULL OR p.effective_to > _started_at)
      ORDER BY p.effective_from DESC LIMIT 1;
    IF FOUND AND (coalesce(_cached, 0) = 0 OR pr.cached_input_per_million IS NOT NULL) THEN
      cost := ((greatest(_input - coalesce(_cached, 0), 0)) * pr.input_per_million + coalesce(_cached, 0) * coalesce(pr.cached_input_per_million, 0) + _output * pr.output_per_million) / 1000000.0;
    ELSE pr := NULL; END IF;
  END IF;
  INSERT INTO public.ai_provider_calls (request_id, seq, provider, model, status, started_at, duration_ms, input_tokens, output_tokens, cached_input_tokens, token_source, provider_request_id, error_category, estimated_cost, cost_currency, pricing_id)
  VALUES (_request_id, s, _provider, _model, _status, coalesce(_started_at, now()), CASE WHEN _duration_ms IS NULL THEN NULL ELSE least(greatest(_duration_ms, 0), 2147483647) END, _input, _output, _cached, _token_source,
          left(_provider_request_id, 120), CASE WHEN _status = 'succeeded' THEN NULL ELSE left(coalesce(_error_category, 'unknown'), 60) END, cost, pr.currency, pr.id)
  RETURNING id INTO cid;
  IF EXISTS (SELECT 1 FROM public.request_events WHERE id = _request_id AND status <> 'started') THEN PERFORM public.rl_recompute_totals(_request_id); END IF;
  RETURN cid;
END $$;

REVOKE ALL ON FUNCTION public.rl_builtin(text), public.rl_resolve(text, text, uuid), public.rl_hit(text, timestamptz, integer, timestamptz),
  public.rl_begin(text, text, uuid, text, text, text[], uuid, text), public.rl_finish(uuid, text, text, jsonb), public.rl_clean_meta(jsonb), public.rl_recompute_totals(uuid),
  public.rl_provider_call(uuid, text, text, text, timestamptz, integer, integer, integer, integer, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rl_builtin(text), public.rl_resolve(text, text, uuid), public.rl_hit(text, timestamptz, integer, timestamptz),
  public.rl_begin(text, text, uuid, text, text, text[], uuid, text), public.rl_finish(uuid, text, text, jsonb), public.rl_clean_meta(jsonb), public.rl_recompute_totals(uuid),
  public.rl_provider_call(uuid, text, text, text, timestamptz, integer, integer, integer, integer, text, text, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------
-- 5. Admin functions (the browser's only door). Each one checks the caller is an admin, in the database.
-- ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rl_range(_from timestamptz, _to timestamptz, OUT f timestamptz, OUT t timestamptz, OUT bucket text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  t := coalesce(_to, now()); f := coalesce(_from, t - interval '7 days');
  IF f >= t THEN RAISE EXCEPTION 'The start of the range must be before its end' USING ERRCODE = '22023'; END IF;
  IF t - f > interval '92 days' THEN RAISE EXCEPTION 'Choose a range of 92 days or less' USING ERRCODE = '22023'; END IF;
  bucket := CASE WHEN t - f <= interval '2 days' THEN 'hour' ELSE 'day' END;
END $$;

CREATE OR REPLACE FUNCTION public.admin_rl_overview(_from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _feature text DEFAULT NULL, _user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE rg record; totals jsonb; series jsonb; byf jsonb; viol jsonb; first_at timestamptz; pol integer; stale integer;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO rg FROM public.rl_range(_from, _to);
  SELECT min(created_at) INTO first_at FROM public.request_events;
  SELECT count(*) INTO pol FROM public.rate_limit_policies WHERE enabled;
  SELECT count(*) INTO stale FROM public.request_events WHERE status = 'started' AND started_at < now() - interval '30 minutes' AND started_at >= rg.f AND started_at < rg.t;
  SELECT jsonb_build_object('total', count(*), 'allowed', count(*) FILTER (WHERE NOT rate_limited), 'rate_limited', count(*) FILTER (WHERE rate_limited), 'unique_users', count(DISTINCT user_id))
    INTO totals FROM public.request_events WHERE created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) AND (_user IS NULL OR user_id = _user);
  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', b, 'total', n, 'allowed', n - l, 'rate_limited', l) ORDER BY b), '[]'::jsonb) INTO series FROM (
    SELECT date_trunc(rg.bucket, created_at AT TIME ZONE 'UTC') AS b, count(*) n, count(*) FILTER (WHERE rate_limited) l FROM public.request_events
     WHERE created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) AND (_user IS NULL OR user_id = _user) GROUP BY 1) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object('feature', feature, 'total', n, 'rate_limited', l) ORDER BY n DESC), '[]'::jsonb) INTO byf FROM (
    SELECT feature, count(*) n, count(*) FILTER (WHERE rate_limited) l FROM public.request_events
     WHERE created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) AND (_user IS NULL OR user_id = _user) GROUP BY 1 LIMIT 50) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.created_at, 'feature', e.feature, 'scope', e.scope, 'retry_after_seconds', e.retry_after_seconds, 'limit', e.limit_max,
           'user', CASE WHEN e.user_id IS NOT NULL THEN jsonb_build_object('id', e.user_id, 'name', p.full_name) END,
           'network', CASE WHEN e.subject_hash IS NOT NULL THEN left(e.subject_hash, 8) END) ORDER BY e.created_at DESC), '[]'::jsonb) INTO viol
    FROM (SELECT * FROM public.request_events WHERE rate_limited AND created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) AND (_user IS NULL OR user_id = _user) ORDER BY created_at DESC LIMIT 20) e
    LEFT JOIN public.profiles p ON p.id = e.user_id;
  RETURN jsonb_build_object('from', rg.f, 'to', rg.t, 'bucket', rg.bucket, 'timezone', 'UTC', 'generated_at', now(), 'telemetry_started_at', first_at, 'totals', totals,
    'active_policies', pol, 'unfinished_requests', stale, 'series', series, 'by_feature', byf, 'recent_violations', viol);
END $$;

CREATE OR REPLACE FUNCTION public.admin_ai_overview(_from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _feature text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE rg record; totals jsonb; series jsonb; byf jsonb; fails jsonb; first_at timestamptz;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO rg FROM public.rl_range(_from, _to);
  SELECT min(created_at) INTO first_at FROM public.request_events WHERE kind = 'ai';
  SELECT jsonb_build_object(
      'recorded', count(*), 'succeeded', count(*) FILTER (WHERE status = 'succeeded'), 'failed', count(*) FILTER (WHERE status = 'failed'),
      'rate_limited', count(*) FILTER (WHERE status = 'rate_limited'), 'cancelled', count(*) FILTER (WHERE status = 'cancelled'), 'in_progress', count(*) FILTER (WHERE status = 'started'),
      'success_rate', CASE WHEN count(*) FILTER (WHERE status IN ('succeeded', 'failed')) > 0 THEN round(100.0 * count(*) FILTER (WHERE status = 'succeeded') / count(*) FILTER (WHERE status IN ('succeeded', 'failed')), 1) END,
      'avg_latency_ms', round(avg(duration_ms) FILTER (WHERE status IN ('succeeded', 'failed'))),
      'provider_input_tokens', sum(input_tokens) FILTER (WHERE token_source = 'provider'), 'provider_output_tokens', sum(output_tokens) FILTER (WHERE token_source = 'provider'),
      'provider_total_tokens', sum(total_tokens) FILTER (WHERE token_source = 'provider'), 'requests_with_provider_tokens', count(*) FILTER (WHERE token_source = 'provider'),
      'estimated_input_tokens', sum(input_tokens) FILTER (WHERE token_source = 'estimated'), 'estimated_output_tokens', sum(output_tokens) FILTER (WHERE token_source = 'estimated'),
      'requests_with_estimated_tokens', count(*) FILTER (WHERE token_source = 'estimated'),
      'requests_without_tokens', count(*) FILTER (WHERE status IN ('succeeded', 'failed') AND token_source IS NULL),
      'estimated_cost', sum(estimated_cost), 'requests_with_cost', count(*) FILTER (WHERE estimated_cost IS NOT NULL),
      'requests_without_cost', count(*) FILTER (WHERE status IN ('succeeded', 'failed') AND estimated_cost IS NULL),
      'requests_with_partial_cost', count(*) FILTER (WHERE cost_partial),
      'cost_currencies', coalesce(jsonb_agg(DISTINCT cost_currency) FILTER (WHERE cost_currency IS NOT NULL), '[]'::jsonb))
    INTO totals FROM public.request_events WHERE kind = 'ai' AND created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature);
  SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', b, 'recorded', n, 'succeeded', s, 'failed', fl, 'rate_limited', l, 'input_tokens', it, 'output_tokens', ot, 'cost', cst) ORDER BY b), '[]'::jsonb) INTO series FROM (
    SELECT date_trunc(rg.bucket, created_at AT TIME ZONE 'UTC') b, count(*) n, count(*) FILTER (WHERE status = 'succeeded') s, count(*) FILTER (WHERE status = 'failed') fl, count(*) FILTER (WHERE status = 'rate_limited') l,
           sum(input_tokens) FILTER (WHERE token_source = 'provider') it, sum(output_tokens) FILTER (WHERE token_source = 'provider') ot, sum(estimated_cost) cst
      FROM public.request_events WHERE kind = 'ai' AND created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) GROUP BY 1) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object('feature', feature, 'requests', n, 'succeeded', s, 'failed', fl, 'rate_limited', l,
      'success_rate', CASE WHEN s + fl > 0 THEN round(100.0 * s / (s + fl), 1) END, 'input_tokens', it, 'output_tokens', ot, 'tokens_estimated', est, 'avg_latency_ms', lat, 'estimated_cost', cst, 'cost_currency', cur) ORDER BY n DESC), '[]'::jsonb) INTO byf FROM (
    SELECT feature, count(*) n, count(*) FILTER (WHERE status = 'succeeded') s, count(*) FILTER (WHERE status = 'failed') fl, count(*) FILTER (WHERE status = 'rate_limited') l,
           sum(input_tokens) FILTER (WHERE token_source = 'provider') it, sum(output_tokens) FILTER (WHERE token_source = 'provider') ot, count(*) FILTER (WHERE token_source = 'estimated') est,
           round(avg(duration_ms) FILTER (WHERE status IN ('succeeded', 'failed'))) lat, sum(estimated_cost) cst, CASE WHEN count(DISTINCT cost_currency) = 1 THEN min(cost_currency) END cur
      FROM public.request_events WHERE kind = 'ai' AND created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) GROUP BY 1 LIMIT 60) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', created_at, 'feature', feature, 'provider', provider, 'model', model, 'error_category', error_category, 'duration_ms', duration_ms) ORDER BY created_at DESC), '[]'::jsonb) INTO fails
    FROM (SELECT * FROM public.request_events WHERE kind = 'ai' AND status = 'failed' AND created_at >= rg.f AND created_at < rg.t AND (_feature IS NULL OR feature = _feature) ORDER BY created_at DESC LIMIT 10) e;
  RETURN jsonb_build_object('from', rg.f, 'to', rg.t, 'bucket', rg.bucket, 'timezone', 'UTC', 'generated_at', now(), 'telemetry_started_at', first_at,
    'totals', totals, 'series', series, 'by_feature', byf, 'recent_failures', fails);
END $$;

CREATE OR REPLACE FUNCTION public.admin_request_log(
  _from timestamptz DEFAULT NULL, _to timestamptz DEFAULT NULL, _feature text DEFAULT NULL, _provider text DEFAULT NULL, _model text DEFAULT NULL,
  _status text DEFAULT NULL, _rate_limited boolean DEFAULT NULL, _user uuid DEFAULT NULL, _limit integer DEFAULT 25, _offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE rg record; lim integer := least(greatest(coalesce(_limit, 25), 1), 100); off integer := greatest(coalesce(_offset, 0), 0); total bigint; rows jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO rg FROM public.rl_range(_from, _to);
  IF _status IS NOT NULL AND _status NOT IN ('started', 'succeeded', 'failed', 'rate_limited', 'cancelled') THEN RAISE EXCEPTION 'Unknown status' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO total FROM public.request_events e WHERE e.created_at >= rg.f AND e.created_at < rg.t AND (_feature IS NULL OR e.feature = _feature) AND (_provider IS NULL OR e.provider = _provider)
    AND (_model IS NULL OR e.model = _model) AND (_status IS NULL OR e.status = _status) AND (_rate_limited IS NULL OR e.rate_limited = _rate_limited) AND (_user IS NULL OR e.user_id = _user);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'at', e.created_at, 'kind', e.kind, 'feature', e.feature, 'operation', e.operation, 'status', e.status, 'rate_limited', e.rate_limited,
      'provider', e.provider, 'model', e.model, 'duration_ms', e.duration_ms, 'input_tokens', e.input_tokens, 'output_tokens', e.output_tokens, 'token_source', e.token_source,
      'estimated_cost', e.estimated_cost, 'cost_currency', e.cost_currency, 'cost_partial', e.cost_partial, 'error_category', e.error_category,
      'user', CASE WHEN e.user_id IS NOT NULL THEN jsonb_build_object('id', e.user_id, 'name', p.full_name) END,
      'network', CASE WHEN e.subject_hash IS NOT NULL THEN left(e.subject_hash, 8) END) ORDER BY e.created_at DESC), '[]'::jsonb) INTO rows
    FROM (SELECT * FROM public.request_events e WHERE e.created_at >= rg.f AND e.created_at < rg.t AND (_feature IS NULL OR e.feature = _feature) AND (_provider IS NULL OR e.provider = _provider)
            AND (_model IS NULL OR e.model = _model) AND (_status IS NULL OR e.status = _status) AND (_rate_limited IS NULL OR e.rate_limited = _rate_limited) AND (_user IS NULL OR e.user_id = _user)
          ORDER BY e.created_at DESC, e.id LIMIT lim OFFSET off) e LEFT JOIN public.profiles p ON p.id = e.user_id;
  RETURN jsonb_build_object('total', total, 'limit', lim, 'offset', off, 'from', rg.f, 'to', rg.t, 'timezone', 'UTC', 'rows', rows);
END $$;

CREATE OR REPLACE FUNCTION public.admin_request_detail(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e public.request_events; calls jsonb; nm text;
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO e FROM public.request_events WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002'; END IF;
  SELECT full_name INTO nm FROM public.profiles WHERE id = e.user_id;
  SELECT coalesce(jsonb_agg(jsonb_build_object('seq', seq, 'provider', provider, 'model', model, 'status', status, 'started_at', started_at, 'duration_ms', duration_ms, 'input_tokens', input_tokens,
      'output_tokens', output_tokens, 'cached_input_tokens', cached_input_tokens, 'token_source', token_source, 'provider_request_id', provider_request_id, 'error_category', error_category,
      'estimated_cost', estimated_cost, 'cost_currency', cost_currency, 'pricing_id', pricing_id) ORDER BY seq), '[]'::jsonb) INTO calls FROM public.ai_provider_calls WHERE request_id = _id;
  RETURN jsonb_build_object('id', e.id, 'correlation_id', e.correlation_id, 'kind', e.kind, 'feature', e.feature, 'operation', e.operation, 'status', e.status, 'rate_limited', e.rate_limited,
    'retry_after_seconds', e.retry_after_seconds, 'limit', e.limit_max, 'provider', e.provider, 'model', e.model, 'started_at', e.started_at, 'completed_at', e.completed_at, 'duration_ms', e.duration_ms,
    'error_category', e.error_category, 'provider_call_count', e.provider_call_count, 'input_tokens', e.input_tokens, 'output_tokens', e.output_tokens, 'cached_input_tokens', e.cached_input_tokens,
    'total_tokens', e.total_tokens, 'token_source', e.token_source, 'estimated_cost', e.estimated_cost, 'cost_currency', e.cost_currency, 'cost_partial', e.cost_partial, 'metadata', e.metadata,
    'user', CASE WHEN e.user_id IS NOT NULL THEN jsonb_build_object('id', e.user_id, 'name', nm) END, 'network', CASE WHEN e.subject_hash IS NOT NULL THEN left(e.subject_hash, 8) END, 'provider_calls', calls);
END $$;

CREATE OR REPLACE FUNCTION public.admin_list_rate_policies() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'feature', p.feature, 'scope', p.scope, 'role_scope', p.role_scope, 'max_requests', p.max_requests, 'window_seconds', p.window_seconds,
      'burst_limit', p.burst_limit, 'burst_window_seconds', p.burst_window_seconds, 'daily_quota', p.daily_quota, 'monthly_quota', p.monthly_quota, 'enabled', p.enabled,
      'created_at', p.created_at, 'updated_at', p.updated_at, 'updated_by', CASE WHEN p.updated_by IS NOT NULL THEN jsonb_build_object('id', p.updated_by, 'name', u.full_name) END,
      'builtin_max', (SELECT max_requests FROM public.rl_builtin(p.feature) LIMIT 1)) ORDER BY p.feature, p.scope), '[]'::jsonb) INTO r
    FROM public.rate_limit_policies p LEFT JOIN public.profiles u ON u.id = p.updated_by;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.admin_upsert_rate_policy(
  _id uuid, _feature text, _scope text, _role_scope text, _max_requests integer, _window_seconds integer, _burst_limit integer, _daily_quota integer, _monthly_quota integer,
  _enabled boolean, _reason text, _confirm boolean DEFAULT false, _name text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text; old public.rate_limit_policies; neu public.rate_limit_policies; risky text[] := '{}'; old_rate numeric; new_rate numeric; nm text;
BEGIN
  why := public.admin_i_reason(_reason, true);
  IF _feature IS NULL OR _feature !~ '^[a-z0-9][a-z0-9:_.-]{1,63}$' THEN RAISE EXCEPTION 'The feature id must be 2-64 characters: lowercase letters, numbers, : _ . -' USING ERRCODE = '22023'; END IF;
  IF _scope IS NULL OR _scope NOT IN ('user', 'ip') THEN RAISE EXCEPTION 'Scope must be user or ip' USING ERRCODE = '22023'; END IF;
  IF _max_requests IS NULL OR _max_requests < 1 OR _max_requests > 100000 THEN RAISE EXCEPTION 'Maximum requests must be between 1 and 100000 (a limit of 0 would lock everyone out)' USING ERRCODE = '22023'; END IF;
  IF _window_seconds IS NULL OR _window_seconds < 10 OR _window_seconds > 86400 THEN RAISE EXCEPTION 'The time window must be between 10 seconds and 24 hours' USING ERRCODE = '22023'; END IF;
  IF _burst_limit IS NOT NULL AND (_burst_limit < 1 OR _burst_limit > _max_requests) THEN RAISE EXCEPTION 'The burst limit must be between 1 and the maximum requests' USING ERRCODE = '22023'; END IF;
  IF _daily_quota IS NOT NULL AND (_daily_quota < 1 OR _daily_quota > 1000000) THEN RAISE EXCEPTION 'The daily quota must be between 1 and 1000000' USING ERRCODE = '22023'; END IF;
  IF _monthly_quota IS NOT NULL AND (_monthly_quota < 1 OR _monthly_quota > 10000000 OR (_daily_quota IS NOT NULL AND _monthly_quota < _daily_quota)) THEN RAISE EXCEPTION 'The monthly quota must be at least the daily quota' USING ERRCODE = '22023'; END IF;
  IF _role_scope IS NOT NULL AND _role_scope NOT IN ('student', 'innovator', 'startup', 'investor', 'mentor', 'admin') THEN RAISE EXCEPTION 'Unknown role' USING ERRCODE = '22023'; END IF;
  IF _scope = 'ip' AND _role_scope IS NOT NULL THEN RAISE EXCEPTION 'A per-network policy cannot be limited to a role' USING ERRCODE = '22023'; END IF;
  IF _enabled IS NULL THEN RAISE EXCEPTION 'Say whether the policy is enabled' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('contriver.rate_policies'));
  IF _id IS NOT NULL THEN
    SELECT * INTO old FROM public.rate_limit_policies WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Policy not found' USING ERRCODE = 'P0002'; END IF;
    IF old.feature <> _feature OR old.scope <> _scope THEN RAISE EXCEPTION 'A policy''s feature and scope cannot be changed; create a new policy instead' USING ERRCODE = '22023'; END IF;
    old_rate := old.max_requests::numeric / old.window_seconds; new_rate := _max_requests::numeric / _window_seconds;
    IF old.enabled AND NOT _enabled THEN risky := array_append(risky, 'turning this policy off (the built-in limit applies instead)'); END IF;
    IF new_rate > old_rate * 2 THEN risky := array_append(risky, 'raising the allowed request rate by more than double'); END IF;
    IF old.daily_quota IS NOT NULL AND _daily_quota IS NULL THEN risky := array_append(risky, 'removing the daily quota'); END IF;
    IF old.monthly_quota IS NOT NULL AND _monthly_quota IS NULL THEN risky := array_append(risky, 'removing the monthly quota'); END IF;
    IF old.burst_limit IS NOT NULL AND _burst_limit IS NULL THEN risky := array_append(risky, 'removing the burst limit'); END IF;
    IF coalesce(array_length(risky, 1), 0) > 0 AND NOT coalesce(_confirm, false) THEN
      RAISE EXCEPTION 'confirmation_required: This change is high impact (%). Confirm to continue.', array_to_string(risky, '; ') USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.rate_limit_policies SET name = coalesce(nullif(btrim(_name), ''), name), role_scope = _role_scope, max_requests = _max_requests, window_seconds = _window_seconds, burst_limit = _burst_limit,
        daily_quota = _daily_quota, monthly_quota = _monthly_quota, enabled = _enabled, updated_by = uid, updated_at = now() WHERE id = _id RETURNING * INTO neu;
    INSERT INTO public.rate_limit_policy_audit (policy_id, action, actor_id, old_values, new_values, reason) VALUES (neu.id, 'update', uid, to_jsonb(old), to_jsonb(neu), why);
    PERFORM public.admin_i_log('rate_policy.update', 'rate_limit_policy', neu.id::text, NULL, why, to_jsonb(old), to_jsonb(neu));
  ELSE
    nm := coalesce(nullif(btrim(_name), ''), _feature || CASE _scope WHEN 'ip' THEN ' (per network)' ELSE ' (per user)' END || coalesce(' - ' || _role_scope, ''));
    IF NOT _enabled THEN RAISE EXCEPTION 'Create the policy enabled; it can be turned off later with a reason' USING ERRCODE = '22023'; END IF;
    BEGIN
      INSERT INTO public.rate_limit_policies (name, feature, scope, role_scope, max_requests, window_seconds, burst_limit, daily_quota, monthly_quota, enabled, created_by, updated_by)
      VALUES (left(nm, 120), _feature, _scope, _role_scope, _max_requests, _window_seconds, _burst_limit, _daily_quota, _monthly_quota, _enabled, uid, uid) RETURNING * INTO neu;
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A policy for this feature, scope and role already exists; edit it instead' USING ERRCODE = '23505'; END;
    INSERT INTO public.rate_limit_policy_audit (policy_id, action, actor_id, old_values, new_values, reason) VALUES (neu.id, 'create', uid, NULL, to_jsonb(neu), why);
    PERFORM public.admin_i_log('rate_policy.create', 'rate_limit_policy', neu.id::text, NULL, why, NULL, to_jsonb(neu));
  END IF;
  RETURN to_jsonb(neu);
END $$;

CREATE OR REPLACE FUNCTION public.admin_policy_history(_policy_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'at', a.created_at, 'reason', a.reason, 'old', a.old_values, 'new', a.new_values,
      'actor', CASE WHEN a.actor_id IS NOT NULL THEN jsonb_build_object('id', a.actor_id, 'name', p.full_name) END) ORDER BY a.created_at DESC, a.id DESC), '[]'::jsonb) INTO r
    FROM (SELECT * FROM public.rate_limit_policy_audit WHERE policy_id = _policy_id ORDER BY created_at DESC, id DESC LIMIT 100) a LEFT JOIN public.profiles p ON p.id = a.actor_id;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.admin_list_model_pricing() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  PERFORM public.admin_i_require();
  SELECT coalesce(jsonb_agg(to_jsonb(p) - 'created_by' ORDER BY p.provider, p.model, p.effective_from DESC), '[]'::jsonb) INTO r FROM (SELECT * FROM public.ai_model_pricing ORDER BY provider, model, effective_from DESC LIMIT 200) p;
  RETURN r;
END $$;

-- Record a price. An open price for the same model is closed at the new start date, so older requests keep the price that applied to them.
CREATE OR REPLACE FUNCTION public.admin_upsert_model_pricing(
  _provider text, _model text, _currency text, _input_per_million numeric, _output_per_million numeric, _cached_per_million numeric, _effective_from timestamptz, _source text, _verified_at timestamptz, _reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); neu public.ai_model_pricing;
BEGIN
  IF coalesce(btrim(_provider), '') = '' OR coalesce(btrim(_model), '') = '' THEN RAISE EXCEPTION 'Provider and model are required' USING ERRCODE = '22023'; END IF;
  IF _input_per_million IS NULL OR _output_per_million IS NULL OR _input_per_million < 0 OR _output_per_million < 0 OR coalesce(_cached_per_million, 0) < 0 THEN RAISE EXCEPTION 'Prices must be zero or more' USING ERRCODE = '22023'; END IF;
  IF _effective_from IS NULL OR _verified_at IS NULL OR coalesce(btrim(_source), '') = '' THEN RAISE EXCEPTION 'Say when the price starts, where you read it, and when you checked it' USING ERRCODE = '22023'; END IF;
  IF _verified_at > now() + interval '1 day' THEN RAISE EXCEPTION 'The verification date cannot be in the future' USING ERRCODE = '22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('contriver.model_pricing'));
  UPDATE public.ai_model_pricing SET effective_to = _effective_from WHERE provider = btrim(_provider) AND model = btrim(_model) AND effective_to IS NULL AND effective_from < _effective_from;
  IF EXISTS (SELECT 1 FROM public.ai_model_pricing WHERE provider = btrim(_provider) AND model = btrim(_model) AND effective_to IS NULL AND effective_from >= _effective_from) THEN
    RAISE EXCEPTION 'A later price already exists for this model; choose a start date after it' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ai_model_pricing (provider, model, currency, input_per_million, output_per_million, cached_input_per_million, effective_from, source, verified_at, created_by)
  VALUES (btrim(_provider), btrim(_model), upper(coalesce(_currency, 'USD')), _input_per_million, _output_per_million, _cached_per_million, _effective_from, btrim(_source), _verified_at, uid) RETURNING * INTO neu;
  PERFORM public.admin_i_log('model_pricing.set', 'ai_model_pricing', neu.id::text, NULL, why, NULL, to_jsonb(neu));
  RETURN to_jsonb(neu) - 'created_by';
END $$;

-- Retention control: delete request history older than N days (never newer than 7 days). Provider calls go with their request.
CREATE OR REPLACE FUNCTION public.admin_purge_request_events(_older_than_days integer, _reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); n integer;
BEGIN
  IF _older_than_days IS NULL OR _older_than_days < 7 OR _older_than_days > 3650 THEN RAISE EXCEPTION 'Choose between 7 and 3650 days' USING ERRCODE = '22023'; END IF;
  DELETE FROM public.request_events WHERE created_at < now() - make_interval(days => _older_than_days) AND status <> 'started';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.admin_i_log('request_events.purge', 'request_events', NULL, NULL, why, NULL, jsonb_build_object('older_than_days', _older_than_days, 'deleted', n));
  RETURN jsonb_build_object('deleted', n);
END $$;

REVOKE ALL ON FUNCTION public.rl_range(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_rl_overview(timestamptz, timestamptz, text, uuid), public.admin_ai_overview(timestamptz, timestamptz, text),
  public.admin_request_log(timestamptz, timestamptz, text, text, text, text, boolean, uuid, integer, integer), public.admin_request_detail(uuid), public.admin_list_rate_policies(),
  public.admin_upsert_rate_policy(uuid, text, text, text, integer, integer, integer, integer, integer, boolean, text, boolean, text), public.admin_policy_history(uuid),
  public.admin_list_model_pricing(), public.admin_upsert_model_pricing(text, text, text, numeric, numeric, numeric, timestamptz, text, timestamptz, text),
  public.admin_purge_request_events(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_rl_overview(timestamptz, timestamptz, text, uuid), public.admin_ai_overview(timestamptz, timestamptz, text),
  public.admin_request_log(timestamptz, timestamptz, text, text, text, text, boolean, uuid, integer, integer), public.admin_request_detail(uuid), public.admin_list_rate_policies(),
  public.admin_upsert_rate_policy(uuid, text, text, text, integer, integer, integer, integer, integer, boolean, text, boolean, text), public.admin_policy_history(uuid),
  public.admin_list_model_pricing(), public.admin_upsert_model_pricing(text, text, text, numeric, numeric, numeric, timestamptz, text, timestamptz, text),
  public.admin_purge_request_events(integer, text) TO authenticated;
