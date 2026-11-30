-- Advanced AI quotas: EXTENDS the existing rate limiter (rate_limit_policies, rate_limit_windows, request_events, rl_begin). No second usage tracker, no second limiter.
--   * rate_limit_policies gets nullable limit columns: per-minute requests, tokens per hour/day/month, per-request input/output/total token caps, concurrent requests (per person, and across everyone).
--     NULL = that dimension is switched off. Existing rows keep every existing value, so production limits do not change until an administrator edits them.
--   * Global limit = a normal policy for the reserved feature 'all-ai' (counted for every AI request in addition to the module's own policy). No 'all-ai' policy = no global limit.
--   * Role limit = the existing role_scope on a policy. Module limit = the policy of that feature. Individual override = rate_limit_user_overrides (NEW), which wins over role and module values.
--       Effective value of a dimension = the person's active override, else the matching role policy, else the module policy / built-in. Every enabled counter must have room (the strictest wins).
--       An override never applies to the 'all-ai' global policy unless it is written for 'all-ai' itself, and it can never bypass the registry's emergency stop (that is checked first).
--   * Concurrency reservation = the 'started' row rl_begin already writes in the same transaction as the limit check, taken under an advisory lock, so two simultaneous requests cannot both pass.
--     Finishing (success, failure, cancel) releases it; a 'started' row older than 10 minutes no longer counts (recovery after a crash).
--   * Tokens are counted from request_events (provider-reported where available; token_source says 'estimated' otherwise). A token quota is checked BEFORE a request using what has been recorded
--     so far, so requests already in flight can carry a person slightly past it once; the per-request caps bound that overshoot.
--   * Time rules: minute/hour windows are fixed UTC windows; day and month are UTC calendar day and month (same as the existing limiter).
-- Idempotent and non-destructive. Pitch Studio benchmarks, CIOS and all existing usage history are untouched.
-- Rollback: DROP TABLE public.rate_limit_user_overrides, public.rate_limit_quota_audit; ALTER TABLE public.rate_limit_policies DROP COLUMN minute_quota, ... (see below); restore rl_begin from 20261112100000.

ALTER TABLE public.rate_limit_policies
  ADD COLUMN IF NOT EXISTS minute_quota integer,
  ADD COLUMN IF NOT EXISTS token_hour_quota bigint,
  ADD COLUMN IF NOT EXISTS token_day_quota bigint,
  ADD COLUMN IF NOT EXISTS token_month_quota bigint,
  ADD COLUMN IF NOT EXISTS max_input_tokens integer,
  ADD COLUMN IF NOT EXISTS max_output_tokens integer,
  ADD COLUMN IF NOT EXISTS max_total_tokens integer,
  ADD COLUMN IF NOT EXISTS max_concurrent integer,
  ADD COLUMN IF NOT EXISTS global_concurrent integer;
DO $c$ BEGIN
  ALTER TABLE public.rate_limit_policies ADD CONSTRAINT rlp_q_minute CHECK (minute_quota IS NULL OR minute_quota BETWEEN 1 AND 10000);
  ALTER TABLE public.rate_limit_policies ADD CONSTRAINT rlp_q_tokens CHECK ((token_hour_quota IS NULL OR token_hour_quota BETWEEN 1 AND 100000000000) AND (token_day_quota IS NULL OR token_day_quota BETWEEN 1 AND 100000000000) AND (token_month_quota IS NULL OR token_month_quota BETWEEN 1 AND 100000000000));
  ALTER TABLE public.rate_limit_policies ADD CONSTRAINT rlp_q_caps CHECK ((max_input_tokens IS NULL OR max_input_tokens BETWEEN 1 AND 2000000) AND (max_output_tokens IS NULL OR max_output_tokens BETWEEN 1 AND 200000) AND (max_total_tokens IS NULL OR max_total_tokens BETWEEN 1 AND 2200000));
  ALTER TABLE public.rate_limit_policies ADD CONSTRAINT rlp_q_conc CHECK ((max_concurrent IS NULL OR max_concurrent BETWEEN 1 AND 1000) AND (global_concurrent IS NULL OR global_concurrent BETWEEN 1 AND 100000));
EXCEPTION WHEN duplicate_object THEN NULL; END $c$;

CREATE TABLE IF NOT EXISTS public.rate_limit_user_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  feature text CHECK (feature IS NULL OR feature ~ '^[a-z0-9][a-z0-9:_.-]{1,63}$'),   -- NULL = every module (never the 'all-ai' global policy)
  max_requests integer CHECK (max_requests IS NULL OR max_requests BETWEEN 1 AND 100000),   -- per the policy's own window
  minute_quota integer CHECK (minute_quota IS NULL OR minute_quota BETWEEN 1 AND 10000),
  daily_quota integer CHECK (daily_quota IS NULL OR daily_quota BETWEEN 1 AND 1000000),
  monthly_quota integer CHECK (monthly_quota IS NULL OR monthly_quota BETWEEN 1 AND 10000000),
  token_hour_quota bigint CHECK (token_hour_quota IS NULL OR token_hour_quota BETWEEN 1 AND 100000000000),
  token_day_quota bigint CHECK (token_day_quota IS NULL OR token_day_quota BETWEEN 1 AND 100000000000),
  token_month_quota bigint CHECK (token_month_quota IS NULL OR token_month_quota BETWEEN 1 AND 100000000000),
  max_input_tokens integer CHECK (max_input_tokens IS NULL OR max_input_tokens BETWEEN 1 AND 2000000),
  max_output_tokens integer CHECK (max_output_tokens IS NULL OR max_output_tokens BETWEEN 1 AND 200000),
  max_total_tokens integer CHECK (max_total_tokens IS NULL OR max_total_tokens BETWEEN 1 AND 2200000),
  max_concurrent integer CHECK (max_concurrent IS NULL OR max_concurrent BETWEEN 1 AND 1000),
  suspended boolean NOT NULL DEFAULT false,            -- AI access paused for this person (for the module, or for everything when feature is NULL)
  starts_at timestamptz,
  expires_at timestamptz,
  tokens_reset_at timestamptz,                         -- token usage before this moment is not counted for this person
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  created_by uuid, updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rlo_window CHECK (starts_at IS NULL OR expires_at IS NULL OR expires_at > starts_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS rlo_unique_idx ON public.rate_limit_user_overrides (user_id, coalesce(feature, ''));
CREATE INDEX IF NOT EXISTS rlo_user_idx ON public.rate_limit_user_overrides (user_id);
ALTER TABLE public.rate_limit_user_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_user_overrides FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limit_user_overrides TO service_role;

CREATE TABLE IF NOT EXISTS public.rate_limit_quota_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type text NOT NULL CHECK (target_type IN ('policy', 'user_override', 'user_counters')),
  target_id text, target_user uuid, feature text,
  action text NOT NULL CHECK (action IN ('limits_set', 'override_set', 'override_cleared', 'suspended', 'restored', 'counters_reset')),
  actor_id uuid, old_values jsonb, new_values jsonb,
  reason text CHECK (reason IS NULL OR char_length(reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rlqa_idx ON public.rate_limit_quota_audit (created_at DESC);
CREATE INDEX IF NOT EXISTS rlqa_user_idx ON public.rate_limit_quota_audit (target_user, created_at DESC);
ALTER TABLE public.rate_limit_quota_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rate_limit_quota_audit FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rate_limit_quota_audit TO service_role;
CREATE OR REPLACE FUNCTION public.rl_quota_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'The quota history cannot be changed'; END $$;
DROP TRIGGER IF EXISTS rl_quota_audit_no_change ON public.rate_limit_quota_audit;
CREATE TRIGGER rl_quota_audit_no_change BEFORE UPDATE OR DELETE ON public.rate_limit_quota_audit FOR EACH ROW EXECUTE FUNCTION public.rl_quota_audit_immutable();

-- ---- helpers ------------------------------------------------------------------------------------------------------------------------------------------------------
-- Everything that applies to one person and one feature, and where each value comes from.
CREATE OR REPLACE FUNCTION public.rl_effective(_feature text, _scope text, _user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE b record; p public.rate_limit_policies; o public.rate_limit_user_overrides; ro timestamptz; res jsonb := '{}'::jsonb; d text; v jsonb; org text;
  dims text[] := ARRAY['max_requests','minute_quota','daily_quota','monthly_quota','token_hour_quota','token_day_quota','token_month_quota','max_input_tokens','max_output_tokens','max_total_tokens','max_concurrent'];
BEGIN
  SELECT * INTO b FROM public.rl_resolve(_feature, _scope, _user);
  IF _feature = 'all-ai' AND b.source = 'builtin' THEN RETURN jsonb_build_object('unlimited', true); END IF;
  IF b.policy_id IS NOT NULL THEN SELECT * INTO p FROM public.rate_limit_policies WHERE id = b.policy_id; END IF;
  IF _scope = 'user' AND _user IS NOT NULL THEN
    SELECT * INTO o FROM public.rate_limit_user_overrides x WHERE x.user_id = _user AND (x.feature = _feature OR (x.feature IS NULL AND _feature <> 'all-ai'))
      AND (x.starts_at IS NULL OR x.starts_at <= now()) AND (x.expires_at IS NULL OR x.expires_at > now()) ORDER BY (x.feature IS NULL) LIMIT 1;
    SELECT max(x.tokens_reset_at) INTO ro FROM public.rate_limit_user_overrides x WHERE x.user_id = _user AND (x.feature = _feature OR (x.feature IS NULL AND _feature <> 'all-ai'));
  END IF;
  res := jsonb_build_object('window_seconds', b.window_seconds, 'burst_limit', b.burst_limit, 'burst_window_seconds', b.burst_window_seconds, 'policy_id', b.policy_id, 'source', b.source,
    'override_id', o.id, 'tokens_reset_at', ro, 'global_concurrent', p.global_concurrent);
  FOREACH d IN ARRAY dims LOOP
    v := CASE d
      WHEN 'max_requests' THEN coalesce(to_jsonb(o.max_requests), to_jsonb(b.max_requests))
      WHEN 'minute_quota' THEN coalesce(to_jsonb(o.minute_quota), to_jsonb(p.minute_quota))
      WHEN 'daily_quota' THEN coalesce(to_jsonb(o.daily_quota), to_jsonb(b.daily_quota))
      WHEN 'monthly_quota' THEN coalesce(to_jsonb(o.monthly_quota), to_jsonb(b.monthly_quota))
      WHEN 'token_hour_quota' THEN coalesce(to_jsonb(o.token_hour_quota), to_jsonb(p.token_hour_quota))
      WHEN 'token_day_quota' THEN coalesce(to_jsonb(o.token_day_quota), to_jsonb(p.token_day_quota))
      WHEN 'token_month_quota' THEN coalesce(to_jsonb(o.token_month_quota), to_jsonb(p.token_month_quota))
      WHEN 'max_input_tokens' THEN coalesce(to_jsonb(o.max_input_tokens), to_jsonb(p.max_input_tokens))
      WHEN 'max_output_tokens' THEN coalesce(to_jsonb(o.max_output_tokens), to_jsonb(p.max_output_tokens))
      WHEN 'max_total_tokens' THEN coalesce(to_jsonb(o.max_total_tokens), to_jsonb(p.max_total_tokens))
      WHEN 'max_concurrent' THEN coalesce(to_jsonb(o.max_concurrent), to_jsonb(p.max_concurrent)) END;
    org := CASE WHEN o.id IS NOT NULL AND (to_jsonb(o) -> d) IS NOT NULL AND (to_jsonb(o) -> d) <> 'null'::jsonb THEN 'override'
                WHEN v IS NULL OR v = 'null'::jsonb THEN 'off' WHEN b.source = 'policy' THEN (CASE WHEN p.role_scope IS NOT NULL THEN 'role policy' WHEN _feature = 'all-ai' THEN 'global policy' ELSE 'module policy' END) ELSE 'built-in' END;
    res := res || jsonb_build_object(d, v, 'origin_' || d, org);
  END LOOP;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.rl_match_feature(_f text, _event_feature text, _event_operation text, _event_kind text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN _f = 'all-ai' THEN _event_kind = 'ai' WHEN _f LIKE 'ai-chat:%' THEN (_event_feature = 'ai-chat' AND _event_operation = substr(_f, 9)) ELSE _event_feature = _f END
$$;
CREATE OR REPLACE FUNCTION public.rl_tokens_used(_user uuid, _f text, _since timestamptz) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(e.total_tokens), 0)::bigint FROM public.request_events e WHERE e.user_id = _user AND e.status IN ('succeeded', 'failed', 'cancelled') AND e.created_at >= _since AND public.rl_match_feature(_f, e.feature, e.operation, e.kind)
$$;
CREATE OR REPLACE FUNCTION public.rl_active_count(_user uuid, _f text) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM public.request_events e WHERE e.status = 'started' AND e.started_at > now() - interval '10 minutes' AND (_user IS NULL OR e.user_id = _user) AND public.rl_match_feature(_f, e.feature, e.operation, e.kind)
$$;

-- ---- the gate: the existing rl_begin, with the new dimensions ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rl_begin(
  _feature text, _scope text, _user uuid, _subject_hash text, _operation text DEFAULT NULL,
  _also text[] DEFAULT '{}', _correlation uuid DEFAULT NULL, _kind text DEFAULT 'ai'
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  feats text[]; f text; pol jsonb; subj text; k text; ws timestamptz; c integer;
  rid uuid := gen_random_uuid(); limited boolean := false; retry integer := NULL; lim bigint := NULL; used_v bigint := NULL; dim text := NULL;
  hit_feature text := NULL; main_max integer := NULL; main_remaining integer := NULL; main_policy uuid := NULL; src text := NULL;
  day_start timestamptz; month_start timestamptz; hour_start timestamptz; reset_at timestamptz := NULL; tq bigint; since timestamptz; n integer;
  cap_in integer := NULL; cap_out integer := NULL; cap_total integer := NULL; x integer; is_main boolean; wsec integer; bwin integer;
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
  hour_start := date_trunc('hour', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  day_start := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  month_start := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

  -- a person whose AI access an administrator paused (for everything, or for this module) is refused before any counter moves
  IF _scope = 'user' AND EXISTS (SELECT 1 FROM public.rate_limit_user_overrides o WHERE o.user_id = _user AND o.suspended AND (o.feature IS NULL OR o.feature = ANY (feats))
       AND (o.starts_at IS NULL OR o.starts_at <= now()) AND (o.expires_at IS NULL OR o.expires_at > now())) THEN
    limited := true; dim := 'suspended'; hit_feature := _feature; retry := 3600;
  END IF;

  -- one person's begin-steps run one after another, so the concurrency count and the 'started' row written below cannot be raced
  IF NOT limited AND _scope = 'user' THEN PERFORM pg_advisory_xact_lock(hashtext('rl_conc:' || _user::text)); END IF;

  IF NOT limited THEN
  BEGIN  -- a sub-transaction: if any counter is full, every increment made above it is undone
    FOREACH f IN ARRAY feats LOOP
      pol := public.rl_effective(f, _scope, _user);
      IF (pol ->> 'unlimited') = 'true' THEN CONTINUE; END IF;       -- the global 'all-ai' policy does not exist: nothing to count
      is_main := (f = _feature);
      wsec := (pol ->> 'window_seconds')::int; bwin := coalesce((pol ->> 'burst_window_seconds')::int, 10);
      k := f || '|' || _scope || '|' || subj;
      IF is_main THEN main_max := (pol ->> 'max_requests')::int; main_policy := nullif(pol ->> 'policy_id', '')::uuid; src := pol ->> 'source'; END IF;
      -- per-request token caps: the strictest one across every applicable policy
      x := (pol ->> 'max_input_tokens')::int;  IF x IS NOT NULL THEN cap_in := least(coalesce(cap_in, x), x); END IF;
      x := (pol ->> 'max_output_tokens')::int; IF x IS NOT NULL THEN cap_out := least(coalesce(cap_out, x), x); END IF;
      x := (pol ->> 'max_total_tokens')::int;  IF x IS NOT NULL THEN cap_total := least(coalesce(cap_total, x), x); END IF;

      -- concurrency (people only; a shared network address has no sign-in to count)
      IF _scope = 'user' THEN
        x := (pol ->> 'max_concurrent')::int;
        IF x IS NOT NULL AND public.rl_active_count(_user, f) >= x THEN
          hit_feature := f; dim := 'concurrent'; lim := x; used_v := public.rl_active_count(_user, f); retry := 5; RAISE EXCEPTION 'concurrent' USING ERRCODE = 'RL001';
        END IF;
        x := (pol ->> 'global_concurrent')::int;
        IF x IS NOT NULL THEN
          PERFORM pg_advisory_xact_lock(hashtext('rl_conc_g:' || f));
          IF public.rl_active_count(NULL, f) >= x THEN hit_feature := f; dim := 'concurrent_global'; lim := x; used_v := public.rl_active_count(NULL, f); retry := 5; RAISE EXCEPTION 'concurrent_global' USING ERRCODE = 'RL001'; END IF;
        END IF;
        -- token quotas: what has been recorded so far this hour / day / month
        FOR n IN 1..3 LOOP
          tq := CASE n WHEN 1 THEN (pol ->> 'token_hour_quota')::bigint WHEN 2 THEN (pol ->> 'token_day_quota')::bigint ELSE (pol ->> 'token_month_quota')::bigint END;
          CONTINUE WHEN tq IS NULL;
          since := greatest(CASE n WHEN 1 THEN hour_start WHEN 2 THEN day_start ELSE month_start END, coalesce(nullif(pol ->> 'tokens_reset_at', '')::timestamptz, '-infinity'));
          used_v := public.rl_tokens_used(_user, f, since);
          IF used_v >= tq THEN
            hit_feature := f; dim := CASE n WHEN 1 THEN 'tokens_hour' WHEN 2 THEN 'tokens_day' ELSE 'tokens_month' END; lim := tq;
            reset_at := CASE n WHEN 1 THEN hour_start + interval '1 hour' WHEN 2 THEN day_start + interval '1 day' ELSE month_start + interval '1 month' END;
            retry := greatest(1, ceil(extract(epoch FROM (reset_at - now())))::int); RAISE EXCEPTION 'tokens' USING ERRCODE = 'RL001';
          END IF;
        END LOOP;
      END IF;

      IF (pol ->> 'burst_limit') IS NOT NULL THEN
        ws := to_timestamp(floor(extract(epoch FROM now()) / bwin) * bwin);
        c := public.rl_hit(k || '|b', ws, (pol ->> 'burst_limit')::int, ws + make_interval(secs => bwin + 3600));
        IF c IS NULL THEN
          hit_feature := f; dim := 'burst'; lim := (pol ->> 'burst_limit')::int; used_v := lim; reset_at := ws + make_interval(secs => bwin); retry := greatest(1, ceil(extract(epoch FROM (reset_at - now())))::int);
          RAISE EXCEPTION 'burst' USING ERRCODE = 'RL001';
        END IF;
      END IF;
      IF (pol ->> 'minute_quota') IS NOT NULL THEN
        ws := to_timestamp(floor(extract(epoch FROM now()) / 60) * 60);
        c := public.rl_hit(k || '|n', ws, (pol ->> 'minute_quota')::int, ws + interval '1 hour');
        IF c IS NULL THEN
          hit_feature := f; dim := 'minute'; lim := (pol ->> 'minute_quota')::int; used_v := lim; reset_at := ws + interval '1 minute'; retry := greatest(1, ceil(extract(epoch FROM (reset_at - now())))::int);
          RAISE EXCEPTION 'minute' USING ERRCODE = 'RL001';
        END IF;
      END IF;
      ws := to_timestamp(floor(extract(epoch FROM now()) / wsec) * wsec);
      c := public.rl_hit(k || '|w', ws, (pol ->> 'max_requests')::int, ws + make_interval(secs => wsec + 3600));
      IF c IS NULL THEN
        hit_feature := f; dim := CASE WHEN wsec = 3600 THEN 'hour' ELSE 'window' END; lim := (pol ->> 'max_requests')::int; used_v := lim; reset_at := ws + make_interval(secs => wsec); retry := greatest(1, ceil(extract(epoch FROM (reset_at - now())))::int);
        RAISE EXCEPTION 'window' USING ERRCODE = 'RL001';
      END IF;
      IF is_main THEN main_remaining := (pol ->> 'max_requests')::int - c; END IF;
      IF (pol ->> 'daily_quota') IS NOT NULL THEN
        c := public.rl_hit(k || '|d', day_start, (pol ->> 'daily_quota')::int, day_start + interval '2 days');
        IF c IS NULL THEN
          hit_feature := f; dim := 'day'; lim := (pol ->> 'daily_quota')::int; used_v := lim; reset_at := day_start + interval '1 day'; retry := greatest(1, ceil(extract(epoch FROM (reset_at - now())))::int);
          RAISE EXCEPTION 'daily' USING ERRCODE = 'RL001';
        END IF;
      END IF;
      IF (pol ->> 'monthly_quota') IS NOT NULL THEN
        c := public.rl_hit(k || '|m', month_start, (pol ->> 'monthly_quota')::int, month_start + interval '62 days');
        IF c IS NULL THEN
          hit_feature := f; dim := 'month'; lim := (pol ->> 'monthly_quota')::int; used_v := lim; reset_at := month_start + interval '1 month'; retry := greatest(1, ceil(extract(epoch FROM (reset_at - now())))::int);
          RAISE EXCEPTION 'monthly' USING ERRCODE = 'RL001';
        END IF;
      END IF;
    END LOOP;
  EXCEPTION WHEN SQLSTATE 'RL001' THEN
    limited := true;
  END;
  END IF;

  INSERT INTO public.request_events (id, correlation_id, kind, feature, operation, user_id, scope, subject_hash, status, rate_limited, retry_after_seconds, limit_max, completed_at, duration_ms, error_category, metadata)
  VALUES (rid, _correlation, _kind, _feature, left(_operation, 80), CASE WHEN _scope = 'user' THEN _user ELSE NULL END, _scope,
          CASE WHEN _scope = 'ip' THEN _subject_hash ELSE NULL END,
          CASE WHEN limited THEN 'rate_limited' ELSE 'started' END, limited, retry, CASE WHEN limited THEN least(lim, 2147483647)::int ELSE main_max END,
          CASE WHEN limited THEN clock_timestamp() ELSE NULL END, CASE WHEN limited THEN 0 ELSE NULL END,
          CASE WHEN limited THEN 'rate_limited' ELSE NULL END,
          CASE WHEN limited THEN jsonb_build_object('dimension', dim, 'limited_feature', hit_feature, 'used', used_v) ELSE '{}'::jsonb END);

  IF random() < 0.02 THEN
    DELETE FROM public.rate_limit_windows WHERE expires_at < now() - interval '1 hour';
    UPDATE public.request_events SET status = 'failed', error_category = 'abandoned', completed_at = clock_timestamp()
     WHERE status = 'started' AND started_at < now() - interval '30 minutes';
  END IF;

  RETURN jsonb_build_object('allowed', NOT limited, 'request_id', rid, 'retry_after_seconds', retry, 'limit', CASE WHEN limited THEN lim ELSE main_max END,
    'remaining', CASE WHEN limited THEN 0 ELSE main_remaining END, 'limited_feature', hit_feature, 'policy_id', main_policy, 'policy_source', src,
    'dimension', dim, 'used', used_v, 'reset_at', reset_at,
    'max_input_tokens', cap_in, 'max_output_tokens', cap_out, 'max_total_tokens', cap_total);
END $$;
REVOKE ALL ON FUNCTION public.rl_effective(text, text, uuid), public.rl_tokens_used(uuid, text, timestamptz), public.rl_active_count(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rl_effective(text, text, uuid), public.rl_tokens_used(uuid, text, timestamptz), public.rl_active_count(uuid, text) TO service_role;

-- ---- what a signed-in person may see about their own allowance (requests only: no admin settings, no token or cost figures) ---------------------------------------
CREATE OR REPLACE FUNCTION public.my_ai_quota(_feature text DEFAULT 'all-ai') RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); f text; pol jsonb; out jsonb := '[]'::jsonb; day_start timestamptz; month_start timestamptz; hour_start timestamptz; used integer; lim integer; susp boolean;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in required' USING ERRCODE = '42501'; END IF;
  IF _feature IS NULL OR _feature !~ '^[a-z0-9][a-z0-9:_.-]{1,63}$' THEN RAISE EXCEPTION 'Invalid feature' USING ERRCODE = '22023'; END IF;
  hour_start := date_trunc('hour', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'; day_start := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'; month_start := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  SELECT EXISTS (SELECT 1 FROM public.rate_limit_user_overrides o WHERE o.user_id = uid AND o.suspended AND (o.feature IS NULL OR o.feature = _feature) AND (o.starts_at IS NULL OR o.starts_at <= now()) AND (o.expires_at IS NULL OR o.expires_at > now())) INTO susp;
  FOREACH f IN ARRAY ARRAY[_feature, 'all-ai'] LOOP
    pol := public.rl_effective(f, 'user', uid);
    CONTINUE WHEN (pol ->> 'unlimited') = 'true';
    IF (pol ->> 'window_seconds')::int = 3600 AND (pol ->> 'max_requests') IS NOT NULL THEN
      SELECT coalesce(w.count, 0) INTO used FROM (SELECT 1) s LEFT JOIN public.rate_limit_windows w ON w.key = f || '|user|' || uid::text || '|w' AND w.window_start = hour_start;
      out := out || jsonb_build_object('scope', CASE WHEN f = 'all-ai' THEN 'all' ELSE 'feature' END, 'period', 'hour', 'used', used, 'limit', (pol ->> 'max_requests')::int, 'resets_at', hour_start + interval '1 hour');
    END IF;
    IF (pol ->> 'daily_quota') IS NOT NULL THEN
      SELECT coalesce(w.count, 0) INTO used FROM (SELECT 1) s LEFT JOIN public.rate_limit_windows w ON w.key = f || '|user|' || uid::text || '|d' AND w.window_start = day_start;
      out := out || jsonb_build_object('scope', CASE WHEN f = 'all-ai' THEN 'all' ELSE 'feature' END, 'period', 'day', 'used', used, 'limit', (pol ->> 'daily_quota')::int, 'resets_at', day_start + interval '1 day');
    END IF;
    IF (pol ->> 'monthly_quota') IS NOT NULL THEN
      SELECT coalesce(w.count, 0) INTO used FROM (SELECT 1) s LEFT JOIN public.rate_limit_windows w ON w.key = f || '|user|' || uid::text || '|m' AND w.window_start = month_start;
      out := out || jsonb_build_object('scope', CASE WHEN f = 'all-ai' THEN 'all' ELSE 'feature' END, 'period', 'month', 'used', used, 'limit', (pol ->> 'monthly_quota')::int, 'resets_at', month_start + interval '1 month');
    END IF;
  END LOOP;
  RETURN jsonb_build_object('suspended', coalesce(susp, false), 'limits', out);
END $$;
REVOKE ALL ON FUNCTION public.my_ai_quota(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_ai_quota(text) TO authenticated;

-- ---- admin functions (admin checked in the database; every change audited; reasons required for anything that restricts or raises access) ------------------------
CREATE OR REPLACE FUNCTION public.admin_quota_policies() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require();
BEGIN
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object('updated_by_name', u.full_name) ORDER BY (p.feature = 'all-ai') DESC, p.feature, p.scope, p.role_scope NULLS FIRST)
    FROM public.rate_limit_policies p LEFT JOIN public.profiles u ON u.id = p.updated_by), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.admin_quota_limits_set(
  _policy_id uuid, _minute integer, _tok_hour bigint, _tok_day bigint, _tok_month bigint, _max_in integer, _max_out integer, _max_total integer, _max_conc integer, _global_conc integer, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.rate_limit_policies; neu public.rate_limit_policies;
BEGIN
  IF _minute IS NOT NULL AND _minute NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'Requests per minute must be between 1 and 10000 (leave it empty to switch it off)' USING ERRCODE = '22023'; END IF;
  IF _tok_hour IS NOT NULL AND _tok_hour < 1 OR _tok_day IS NOT NULL AND _tok_day < 1 OR _tok_month IS NOT NULL AND _tok_month < 1 THEN RAISE EXCEPTION 'A token quota must be at least 1 (leave it empty to switch it off)' USING ERRCODE = '22023'; END IF;
  IF _tok_hour IS NOT NULL AND _tok_day IS NOT NULL AND _tok_hour > _tok_day OR _tok_day IS NOT NULL AND _tok_month IS NOT NULL AND _tok_day > _tok_month THEN RAISE EXCEPTION 'Token quotas must grow with the period: hour <= day <= month' USING ERRCODE = '22023'; END IF;
  IF _max_in IS NOT NULL AND _max_in < 1 OR _max_out IS NOT NULL AND _max_out < 1 OR _max_total IS NOT NULL AND _max_total < 1 THEN RAISE EXCEPTION 'A per-request token cap must be at least 1' USING ERRCODE = '22023'; END IF;
  IF _max_conc IS NOT NULL AND _max_conc NOT BETWEEN 1 AND 1000 OR _global_conc IS NOT NULL AND _global_conc NOT BETWEEN 1 AND 100000 THEN RAISE EXCEPTION 'The concurrent-request limit is out of range' USING ERRCODE = '22023'; END IF;
  SELECT * INTO old FROM public.rate_limit_policies WHERE id = _policy_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Policy not found' USING ERRCODE = 'P0002'; END IF;
  BEGIN
    UPDATE public.rate_limit_policies SET minute_quota = _minute, token_hour_quota = _tok_hour, token_day_quota = _tok_day, token_month_quota = _tok_month, max_input_tokens = _max_in, max_output_tokens = _max_out,
      max_total_tokens = _max_total, max_concurrent = _max_conc, global_concurrent = _global_conc, updated_by = uid, updated_at = now() WHERE id = _policy_id RETURNING * INTO neu;
  EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'One of the limits is out of its allowed range' USING ERRCODE = '22023'; END;
  INSERT INTO public.rate_limit_quota_audit (target_type, target_id, feature, action, actor_id, old_values, new_values, reason) VALUES ('policy', _policy_id::text, old.feature, 'limits_set', uid, to_jsonb(old), to_jsonb(neu), why);
  PERFORM public.admin_i_log('quota.limits_set', 'rate_limit_policy', _policy_id::text, NULL, why, to_jsonb(old), to_jsonb(neu));
  RETURN to_jsonb(neu);
END $$;

CREATE OR REPLACE FUNCTION public.admin_quota_override_set(_user uuid, _feature text, _values jsonb, _suspended boolean, _starts timestamptz, _expires timestamptz, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.rate_limit_user_overrides; neu public.rate_limit_user_overrides; v jsonb := coalesce(_values, '{}'::jsonb); k text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user) THEN RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002'; END IF;
  IF _feature IS NOT NULL AND _feature !~ '^[a-z0-9][a-z0-9:_.-]{1,63}$' THEN RAISE EXCEPTION 'Invalid feature' USING ERRCODE = '22023'; END IF;
  IF _suspended AND _user = uid THEN RAISE EXCEPTION 'You cannot pause your own AI access' USING ERRCODE = '42501'; END IF;
  FOR k IN SELECT jsonb_object_keys(v) LOOP
    IF k NOT IN ('max_requests','minute_quota','daily_quota','monthly_quota','token_hour_quota','token_day_quota','token_month_quota','max_input_tokens','max_output_tokens','max_total_tokens','max_concurrent') THEN RAISE EXCEPTION 'Unknown limit %', k USING ERRCODE = '22023'; END IF;
    IF jsonb_typeof(v -> k) NOT IN ('number', 'null') THEN RAISE EXCEPTION '% must be a number or empty', k USING ERRCODE = '22023'; END IF;
  END LOOP;
  IF _starts IS NOT NULL AND _expires IS NOT NULL AND _expires <= _starts THEN RAISE EXCEPTION 'The end must be after the start' USING ERRCODE = '22023'; END IF;
  IF _expires IS NOT NULL AND _expires <= now() THEN RAISE EXCEPTION 'The end date is already in the past' USING ERRCODE = '22023'; END IF;
  SELECT * INTO old FROM public.rate_limit_user_overrides WHERE user_id = _user AND feature IS NOT DISTINCT FROM _feature FOR UPDATE;
  BEGIN
    INSERT INTO public.rate_limit_user_overrides AS o (user_id, feature, max_requests, minute_quota, daily_quota, monthly_quota, token_hour_quota, token_day_quota, token_month_quota, max_input_tokens, max_output_tokens, max_total_tokens, max_concurrent, suspended, starts_at, expires_at, reason, created_by, updated_by)
    VALUES (_user, _feature, (v ->> 'max_requests')::int, (v ->> 'minute_quota')::int, (v ->> 'daily_quota')::int, (v ->> 'monthly_quota')::int, (v ->> 'token_hour_quota')::bigint, (v ->> 'token_day_quota')::bigint, (v ->> 'token_month_quota')::bigint,
      (v ->> 'max_input_tokens')::int, (v ->> 'max_output_tokens')::int, (v ->> 'max_total_tokens')::int, (v ->> 'max_concurrent')::int, coalesce(_suspended, false), _starts, _expires, why, uid, uid)
    ON CONFLICT (user_id, coalesce(feature, '')) DO UPDATE SET max_requests = EXCLUDED.max_requests, minute_quota = EXCLUDED.minute_quota, daily_quota = EXCLUDED.daily_quota, monthly_quota = EXCLUDED.monthly_quota,
      token_hour_quota = EXCLUDED.token_hour_quota, token_day_quota = EXCLUDED.token_day_quota, token_month_quota = EXCLUDED.token_month_quota, max_input_tokens = EXCLUDED.max_input_tokens,
      max_output_tokens = EXCLUDED.max_output_tokens, max_total_tokens = EXCLUDED.max_total_tokens, max_concurrent = EXCLUDED.max_concurrent, suspended = EXCLUDED.suspended, starts_at = EXCLUDED.starts_at,
      expires_at = EXCLUDED.expires_at, reason = EXCLUDED.reason, updated_by = uid, updated_at = now() RETURNING * INTO neu;
  EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'One of the limits is out of its allowed range' USING ERRCODE = '22023'; END;
  INSERT INTO public.rate_limit_quota_audit (target_type, target_id, target_user, feature, action, actor_id, old_values, new_values, reason)
  VALUES ('user_override', neu.id::text, _user, _feature, CASE WHEN neu.suspended AND NOT coalesce(old.suspended, false) THEN 'suspended' WHEN old.suspended AND NOT neu.suspended THEN 'restored' ELSE 'override_set' END, uid, to_jsonb(old), to_jsonb(neu), why);
  PERFORM public.admin_i_log('quota.override_set', 'rate_limit_user_override', neu.id::text, _user, why, to_jsonb(old), to_jsonb(neu));
  RETURN to_jsonb(neu);
END $$;

CREATE OR REPLACE FUNCTION public.admin_quota_override_clear(_user uuid, _feature text, _reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.rate_limit_user_overrides;
BEGIN
  DELETE FROM public.rate_limit_user_overrides WHERE user_id = _user AND feature IS NOT DISTINCT FROM _feature RETURNING * INTO old;
  IF old.id IS NULL THEN RAISE EXCEPTION 'That override does not exist' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.rate_limit_quota_audit (target_type, target_id, target_user, feature, action, actor_id, old_values, reason) VALUES ('user_override', old.id::text, _user, _feature, 'override_cleared', uid, to_jsonb(old), why);
  PERFORM public.admin_i_log('quota.override_cleared', 'rate_limit_user_override', old.id::text, _user, why, to_jsonb(old), NULL);
  RETURN true;
END $$;

-- clears this person's request counters and starts their token counting afresh (request history itself is kept)
CREATE OR REPLACE FUNCTION public.admin_quota_reset_user(_user uuid, _reason text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user) THEN RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.rate_limit_windows WHERE key LIKE '%|user|' || _user::text || '|%'; GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.rate_limit_user_overrides (user_id, feature, tokens_reset_at, created_by, updated_by) VALUES (_user, NULL, now(), uid, uid)
  ON CONFLICT (user_id, coalesce(feature, '')) DO UPDATE SET tokens_reset_at = now(), updated_by = uid, updated_at = now();
  INSERT INTO public.rate_limit_quota_audit (target_type, target_user, action, actor_id, new_values, reason) VALUES ('user_counters', _user, 'counters_reset', uid, jsonb_build_object('request_counters_cleared', n), why);
  PERFORM public.admin_i_log('quota.counters_reset', 'user', _user::text, _user, why, NULL, jsonb_build_object('request_counters_cleared', n));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.admin_quota_find_users(_q text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); t text := btrim(coalesce(_q, ''));
BEGIN
  IF char_length(t) < 2 THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(x) FROM (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'username', p.username,
      'roles', (SELECT coalesce(jsonb_agg(ur.role::text), '[]'::jsonb) FROM public.user_roles ur WHERE ur.user_id = p.id)) x
    FROM public.profiles p WHERE p.id::text = t OR p.full_name ILIKE '%' || t || '%' OR p.username ILIKE '%' || t || '%' ORDER BY p.full_name LIMIT 10) q), '[]'::jsonb);
END $$;

-- one person: usage now, their overrides, and the effective value of every dimension for a feature with where each came from
CREATE OR REPLACE FUNCTION public.admin_quota_user(_user uuid, _feature text DEFAULT 'all-ai') RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user) THEN RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002'; END IF;
  RETURN jsonb_build_object(
    'user', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'username', p.username) FROM public.profiles p WHERE p.id = _user),
    'roles', (SELECT coalesce(jsonb_agg(ur.role::text), '[]'::jsonb) FROM public.user_roles ur WHERE ur.user_id = _user),
    'requests_today', (SELECT count(*) FROM public.request_events e WHERE e.user_id = _user AND e.kind = 'ai' AND e.created_at >= day_start AND NOT e.rate_limited),
    'tokens_today', (SELECT coalesce(sum(e.total_tokens), 0) FROM public.request_events e WHERE e.user_id = _user AND e.status = 'succeeded' AND e.created_at >= day_start),
    'active_now', public.rl_active_count(_user, 'all-ai'),
    'overrides', (SELECT coalesce(jsonb_agg(to_jsonb(o) ORDER BY o.feature NULLS FIRST), '[]'::jsonb) FROM public.rate_limit_user_overrides o WHERE o.user_id = _user),
    'effective_feature', _feature, 'effective', public.rl_effective(_feature, 'user', _user));
END $$;

CREATE OR REPLACE FUNCTION public.admin_quota_overview() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'; hour_start timestamptz := date_trunc('hour', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  appr integer; exh integer; util numeric;
BEGIN
  -- every counter that has a limit today (daily limit, or the hourly limit for the current hour): used / limit, using each person's EFFECTIVE limit (override first)
  WITH c AS (
    SELECT split_part(w.key, '|', 1) AS f, split_part(w.key, '|', 3)::uuid AS u, w.count AS used, w.window_start, right(w.key, 1) AS kind
    FROM public.rate_limit_windows w WHERE w.key LIKE '%|user|%' AND ((right(w.key, 2) = '|d' AND w.window_start = day_start) OR (right(w.key, 2) = '|w' AND w.window_start = hour_start))
      AND split_part(w.key, '|', 3) ~ '^[0-9a-f-]{36}$'),
  e AS (SELECT c.*, public.rl_effective(c.f, 'user', c.u) AS pol FROM c),
  l AS (SELECT u, used, CASE WHEN kind = 'd' THEN (pol ->> 'daily_quota')::numeric WHEN (pol ->> 'window_seconds')::int = 3600 THEN (pol ->> 'max_requests')::numeric END AS lim FROM e)
  SELECT count(DISTINCT u) FILTER (WHERE lim > 0 AND used >= 0.8 * lim AND used < lim), count(DISTINCT u) FILTER (WHERE lim > 0 AND used >= lim),
         CASE WHEN sum(lim) FILTER (WHERE lim > 0) > 0 THEN round(100 * sum(used) FILTER (WHERE lim > 0) / sum(lim) FILTER (WHERE lim > 0), 1) END
    INTO appr, exh, util FROM l;
  RETURN jsonb_build_object('day_start', day_start,
    'requests_today', (SELECT count(*) FROM public.request_events e WHERE e.kind = 'ai' AND e.created_at >= day_start AND NOT e.rate_limited),
    'tokens_today', (SELECT coalesce(sum(e.total_tokens), 0) FROM public.request_events e WHERE e.status IN ('succeeded', 'failed', 'cancelled') AND e.created_at >= day_start),
    'tokens_estimated_today', (SELECT count(*) FROM public.request_events e WHERE e.token_source = 'estimated' AND e.created_at >= day_start),
    'active_now', public.rl_active_count(NULL, 'all-ai'),
    'rejected_today', (SELECT count(*) FROM public.request_events e WHERE e.rate_limited AND e.created_at >= day_start),
    'rejected_by_dimension', (SELECT coalesce(jsonb_object_agg(d, n), '{}'::jsonb) FROM (SELECT coalesce(e.metadata ->> 'dimension', 'rate') d, count(*) n FROM public.request_events e WHERE e.rate_limited AND e.created_at >= day_start GROUP BY 1) q),
    'approaching_people', coalesce(appr, 0), 'exhausted_people', coalesce(exh, 0), 'utilization_pct', util,
    'paused_people', (SELECT count(DISTINCT user_id) FROM public.rate_limit_user_overrides WHERE suspended AND (starts_at IS NULL OR starts_at <= now()) AND (expires_at IS NULL OR expires_at > now())),
    'top_users_tokens', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (SELECT jsonb_build_object('id', e.user_id, 'name', p.full_name, 'tokens', sum(e.total_tokens), 'requests', count(*)) x
       FROM public.request_events e LEFT JOIN public.profiles p ON p.id = e.user_id WHERE e.user_id IS NOT NULL AND e.status IN ('succeeded', 'failed', 'cancelled') AND e.created_at >= day_start GROUP BY e.user_id, p.full_name ORDER BY sum(e.total_tokens) DESC NULLS LAST LIMIT 5) q),
    'recent_changes', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (SELECT jsonb_build_object('at', a.created_at, 'action', a.action, 'feature', a.feature, 'actor', pa.full_name, 'user', pu.full_name, 'reason', a.reason) x
       FROM public.rate_limit_quota_audit a LEFT JOIN public.profiles pa ON pa.id = a.actor_id LEFT JOIN public.profiles pu ON pu.id = a.target_user ORDER BY a.created_at DESC LIMIT 10) q));
END $$;

-- usage over a period (24h / 7d / 30d / custom, chosen by the admin screen): requests, tokens (provider-reported vs estimated, kept apart), rejections by reason, per feature
CREATE OR REPLACE FUNCTION public.admin_quota_usage(_from timestamptz, _to timestamptz, _feature text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); bucket text;
BEGIN
  IF _from IS NULL OR _to IS NULL OR _to <= _from THEN RAISE EXCEPTION 'Choose a valid period' USING ERRCODE = '22023'; END IF;
  IF _to - _from > interval '93 days' THEN RAISE EXCEPTION 'Choose a period of 92 days or less' USING ERRCODE = '22023'; END IF;
  bucket := CASE WHEN _to - _from <= interval '3 days' THEN 'hour' ELSE 'day' END;
  RETURN jsonb_build_object('from', _from, 'to', _to, 'bucket', bucket,
    'series', (SELECT coalesce(jsonb_agg(jsonb_build_object('bucket', b, 'requests', rq, 'rejected', rj, 'tokens_provider', tp, 'tokens_estimated', te) ORDER BY b), '[]'::jsonb)
       FROM (SELECT date_trunc(bucket, e.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS b, count(*) FILTER (WHERE NOT e.rate_limited) AS rq, count(*) FILTER (WHERE e.rate_limited) AS rj,
         sum(e.total_tokens) FILTER (WHERE e.token_source = 'provider') AS tp, sum(e.total_tokens) FILTER (WHERE e.token_source = 'estimated') AS te
         FROM public.request_events e WHERE e.kind = 'ai' AND e.created_at >= _from AND e.created_at < _to AND (_feature IS NULL OR e.feature = _feature) GROUP BY 1) q),
    'rejected_by_reason', (SELECT coalesce(jsonb_agg(jsonb_build_object('reason', r, 'count', n) ORDER BY n DESC), '[]'::jsonb) FROM (SELECT coalesce(e.metadata ->> 'dimension', 'rate') AS r, count(*) AS n
       FROM public.request_events e WHERE e.rate_limited AND e.kind = 'ai' AND e.created_at >= _from AND e.created_at < _to AND (_feature IS NULL OR e.feature = _feature) GROUP BY 1) q),
    'by_feature', (SELECT coalesce(jsonb_agg(jsonb_build_object('feature', f, 'requests', rq, 'rejected', rj, 'tokens', tk, 'tokens_estimated_requests', te) ORDER BY rq DESC), '[]'::jsonb)
       FROM (SELECT e.feature AS f, count(*) FILTER (WHERE NOT e.rate_limited) AS rq, count(*) FILTER (WHERE e.rate_limited) AS rj, sum(e.total_tokens) AS tk, count(*) FILTER (WHERE e.token_source = 'estimated') AS te
         FROM public.request_events e WHERE e.kind = 'ai' AND e.created_at >= _from AND e.created_at < _to GROUP BY e.feature) q));
END $$;

-- create or edit ONE policy (module / role / global) with every limit, in one audited step. _id NULL = create.
CREATE OR REPLACE FUNCTION public.admin_quota_policy_save(
  _id uuid, _feature text, _role text, _max_requests integer, _window_seconds integer, _daily integer, _monthly integer,
  _minute integer, _tok_hour bigint, _tok_day bigint, _tok_month bigint, _max_in integer, _max_out integer, _max_total integer, _max_conc integer, _global_conc integer,
  _enabled boolean, _reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_reason, true); old public.rate_limit_policies; neu public.rate_limit_policies;
BEGIN
  IF _feature IS NULL OR _feature !~ '^[a-z0-9][a-z0-9:_.-]{1,63}$' THEN RAISE EXCEPTION 'Choose a feature' USING ERRCODE = '22023'; END IF;
  IF _role IS NOT NULL AND _role NOT IN ('student', 'innovator', 'startup', 'investor', 'mentor', 'admin') THEN RAISE EXCEPTION 'Unknown role' USING ERRCODE = '22023'; END IF;
  IF _minute IS NOT NULL AND _minute NOT BETWEEN 1 AND 10000 THEN RAISE EXCEPTION 'Requests per minute must be between 1 and 10000 (leave it empty to switch it off)' USING ERRCODE = '22023'; END IF;
  IF _tok_hour IS NOT NULL AND _tok_day IS NOT NULL AND _tok_hour > _tok_day OR _tok_day IS NOT NULL AND _tok_month IS NOT NULL AND _tok_day > _tok_month OR _tok_hour IS NOT NULL AND _tok_month IS NOT NULL AND _tok_hour > _tok_month THEN
    RAISE EXCEPTION 'Token quotas must grow with the period: hour <= day <= month' USING ERRCODE = '22023'; END IF;
  IF _max_total IS NOT NULL AND (_max_in IS NOT NULL AND _max_in > _max_total OR _max_out IS NOT NULL AND _max_out > _max_total) THEN RAISE EXCEPTION 'The input and output caps cannot be larger than the total cap' USING ERRCODE = '22023'; END IF;
  IF _id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.rate_limit_policies p WHERE p.feature = _feature AND p.scope = 'user' AND coalesce(p.role_scope, '') = coalesce(_role, '')) THEN
      RAISE EXCEPTION 'A limit for this feature and role already exists. Edit it instead.' USING ERRCODE = '23505'; END IF;
    BEGIN
      INSERT INTO public.rate_limit_policies (name, feature, scope, role_scope, max_requests, window_seconds, daily_quota, monthly_quota, minute_quota, token_hour_quota, token_day_quota, token_month_quota,
        max_input_tokens, max_output_tokens, max_total_tokens, max_concurrent, global_concurrent, enabled, created_by, updated_by)
      VALUES (left(_feature || coalesce(' / ' || _role, ''), 120), _feature, 'user', _role, _max_requests, _window_seconds, _daily, _monthly, _minute, _tok_hour, _tok_day, _tok_month, _max_in, _max_out, _max_total, _max_conc, _global_conc, coalesce(_enabled, true), uid, uid)
      RETURNING * INTO neu;
    EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'One of the limits is out of its allowed range' USING ERRCODE = '22023'; END;
  ELSE
    SELECT * INTO old FROM public.rate_limit_policies WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Policy not found' USING ERRCODE = 'P0002'; END IF;
    IF old.feature <> _feature OR old.role_scope IS DISTINCT FROM _role THEN RAISE EXCEPTION 'The feature and role of an existing limit cannot be changed; create a new one instead' USING ERRCODE = '22023'; END IF;
    BEGIN
      UPDATE public.rate_limit_policies SET max_requests = _max_requests, window_seconds = _window_seconds, daily_quota = _daily, monthly_quota = _monthly, minute_quota = _minute,
        token_hour_quota = _tok_hour, token_day_quota = _tok_day, token_month_quota = _tok_month, max_input_tokens = _max_in, max_output_tokens = _max_out, max_total_tokens = _max_total,
        max_concurrent = _max_conc, global_concurrent = _global_conc, enabled = coalesce(_enabled, enabled), updated_by = uid, updated_at = now() WHERE id = _id RETURNING * INTO neu;
    EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'One of the limits is out of its allowed range' USING ERRCODE = '22023'; END;
  END IF;
  INSERT INTO public.rate_limit_quota_audit (target_type, target_id, feature, action, actor_id, old_values, new_values, reason) VALUES ('policy', neu.id::text, neu.feature, 'limits_set', uid, to_jsonb(old), to_jsonb(neu), why);
  PERFORM public.admin_i_log('quota.policy_saved', 'rate_limit_policy', neu.id::text, NULL, why, to_jsonb(old), to_jsonb(neu));
  RETURN to_jsonb(neu);
END $$;

REVOKE ALL ON FUNCTION public.admin_quota_policies(), public.admin_quota_limits_set(uuid, integer, bigint, bigint, bigint, integer, integer, integer, integer, integer, text),
  public.admin_quota_override_set(uuid, text, jsonb, boolean, timestamptz, timestamptz, text), public.admin_quota_override_clear(uuid, text, text), public.admin_quota_reset_user(uuid, text),
  public.admin_quota_find_users(text), public.admin_quota_user(uuid, text), public.admin_quota_overview(), public.admin_quota_usage(timestamptz, timestamptz, text),
  public.admin_quota_policy_save(uuid, text, text, integer, integer, integer, integer, integer, bigint, bigint, bigint, integer, integer, integer, integer, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_quota_policies(), public.admin_quota_limits_set(uuid, integer, bigint, bigint, bigint, integer, integer, integer, integer, integer, text),
  public.admin_quota_override_set(uuid, text, jsonb, boolean, timestamptz, timestamptz, text), public.admin_quota_override_clear(uuid, text, text), public.admin_quota_reset_user(uuid, text),
  public.admin_quota_find_users(text), public.admin_quota_user(uuid, text), public.admin_quota_overview(), public.admin_quota_usage(timestamptz, timestamptz, text),
  public.admin_quota_policy_save(uuid, text, text, integer, integer, integer, integer, integer, bigint, bigint, bigint, integer, integer, integer, integer, integer, boolean, text) TO authenticated;
