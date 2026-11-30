-- =====================================================================================================
-- Pitch Studio x CIOS: two layers that stay separate.
--   Layer 1  CIOS Final   : formulas, bands and weights live in code (src/lib/cios/engine.ts) and are versioned there.
--                           Administrators do NOT re-enter them. A Pitch Studio criterion with source "cios" takes its score from the
--                           user's saved CIOS evaluation (cios_evaluations), which that engine calculated.
--   Layer 2  Pitch Studio : the administrator's criteria, weights (at this layer only), interpretation bands and rules (pitch_benchmark_configs).
-- This migration:
--   * lets a criterion declare  "source": "cios" | "pitch"  (validated by the same function the admin RPCs already call)
--   * records, on EVERY evaluation, the CIOS evaluation and the CIOS formula / benchmark / framework versions that were used, next to the
--     Pitch Studio benchmark version, plus a snapshot of the CIOS values, so history never changes when either layer changes
--   * makes activation depend on the CIOS dimensions a configuration uses (Problem is blocked by GAP-01 until the formula exists)
-- Backward compatible and safe to run more than once: nothing is dropped or deleted; existing configurations are valid as they were
-- (a criterion without "source" is a Pitch Studio rubric criterion).
-- Rollback: ALTER TABLE public.pitch_evaluations DROP COLUMN cios_evaluation_id, DROP COLUMN cios_formula_version, DROP COLUMN cios_benchmark_version,
--           DROP COLUMN cios_framework_version, DROP COLUMN cios_snapshot;  (the validator and activation function can be restored from 20261114100000)
-- Requires 20261111100000 (cios_evaluations) and 20261114100000.
-- =====================================================================================================

-- ---- 1. the CIOS side of every evaluation ----------------------------------------------------------------------------------------------
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS cios_evaluation_id uuid REFERENCES public.cios_evaluations(id) ON DELETE SET NULL;
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS cios_formula_version text;
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS cios_benchmark_version text;
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS cios_framework_version text;
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS cios_snapshot jsonb;
ALTER TABLE public.pitch_evaluations DROP CONSTRAINT IF EXISTS pitch_eval_cios_snapshot_check;
ALTER TABLE public.pitch_evaluations ADD CONSTRAINT pitch_eval_cios_snapshot_check CHECK (
  (cios_snapshot IS NULL OR (jsonb_typeof(cios_snapshot) = 'object' AND octet_length(cios_snapshot::text) <= 40000))
  AND (cios_formula_version IS NULL OR char_length(cios_formula_version) <= 60) AND (cios_benchmark_version IS NULL OR char_length(cios_benchmark_version) <= 60)
  AND (cios_snapshot IS NULL OR (cios_formula_version IS NOT NULL AND cios_benchmark_version IS NOT NULL)));
CREATE INDEX IF NOT EXISTS pitch_evaluations_cios_idx ON public.pitch_evaluations (cios_evaluation_id) WHERE cios_evaluation_id IS NOT NULL;

-- A finished evaluation is immutable. The only change the database itself makes is clearing a link when the thing it points at is deleted;
-- the CIOS evaluation link joins that list (the snapshot above keeps the numbers that were used).
CREATE OR REPLACE FUNCTION public.pitch_eval_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status <> 'running' THEN
    IF (to_jsonb(NEW) - 'pitch_input_id' - 'workspace_id' - 'benchmark_id' - 'previous_evaluation_id' - 'cios_evaluation_id') = (to_jsonb(OLD) - 'pitch_input_id' - 'workspace_id' - 'benchmark_id' - 'previous_evaluation_id' - 'cios_evaluation_id')
       AND (NEW.pitch_input_id IS NULL OR NEW.pitch_input_id = OLD.pitch_input_id) AND (NEW.workspace_id IS NULL OR NEW.workspace_id = OLD.workspace_id)
       AND (NEW.benchmark_id IS NOT DISTINCT FROM OLD.benchmark_id) AND (NEW.previous_evaluation_id IS NULL OR NEW.previous_evaluation_id = OLD.previous_evaluation_id)
       AND (NEW.cios_evaluation_id IS NULL OR NEW.cios_evaluation_id = OLD.cios_evaluation_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A finished evaluation cannot be changed';
  END IF;
  IF NEW.user_id <> OLD.user_id OR NEW.context <> OLD.context OR NEW.request_key <> OLD.request_key OR NEW.engine_version <> OLD.engine_version THEN
    RAISE EXCEPTION 'The owner, context and request of an evaluation cannot be changed'; END IF;
  IF NEW.status = 'completed' AND OLD.status = 'running' THEN NEW.completed_at := now();
  ELSIF NEW.status = 'failed' THEN NEW.completed_at := now(); END IF;
  RETURN NEW;
END $$;

-- ---- 2. configuration validation knows about the score source ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pitch_benchmark_problems(_criteria jsonb, _min numeric, _max numeric, _adj jsonb, _rule text, _source text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  e text[] := '{}'; c jsonb; k text; bands jsonb; b jsonb; n int := 0; total numeric := 0; ids text[] := '{}'; w numeric; en boolean; sets int; cid text;
  src text; cios_n int := 0; cios_dims text[] := '{}'; prev_max numeric; bad boolean; stages text[] := ARRAY['all','idea','pre_seed','seed','early','growth']; typ text; mn numeric; mx numeric;
BEGIN
  IF _rule IS DISTINCT FROM 'weighted_sum_v1' THEN e := array_append(e, 'The scoring rule must be weighted_sum_v1 (the only approved rule)'); END IF;
  IF _source IS NULL OR char_length(btrim(_source)) < 3 THEN e := array_append(e, 'Say where these benchmarks come from and who approved them (source)'); END IF;
  IF _min IS NULL OR _max IS NULL OR _max <= _min THEN e := array_append(e, 'The score scale needs a minimum below its maximum'); END IF;
  IF jsonb_typeof(_adj) IS DISTINCT FROM 'object' OR jsonb_typeof(_adj->'confidenceModifier') IS DISTINCT FROM 'boolean' OR jsonb_typeof(_adj->'realityPenalty') IS DISTINCT FROM 'boolean' THEN
    e := array_append(e, 'Say whether the confidence modifier and the reality penalty apply (yes or no for each)');
  ELSIF ((_adj->>'confidenceModifier')::boolean OR (_adj->>'realityPenalty')::boolean) AND (_min IS DISTINCT FROM 0 OR _max IS DISTINCT FROM 100) THEN
    e := array_append(e, 'The CIOS confidence modifier and reality penalty are defined on a 0-100 scale, so the scale must be 0 to 100');
  END IF;
  IF jsonb_typeof(_criteria) IS DISTINCT FROM 'array' THEN RETURN array_append(e, 'Criteria must be a list'); END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(_criteria) LOOP
    IF jsonb_typeof(c) IS DISTINCT FROM 'object' THEN e := array_append(e, 'Each criterion must be an object'); CONTINUE; END IF;
    cid := coalesce(c->>'id', '');
    IF cid !~ '^[a-z][a-z0-9_]{1,40}$' THEN e := array_append(e, format('Criterion id "%s" must be lower-case letters, digits and underscores, starting with a letter', cid)); CONTINUE; END IF;
    IF cid = ANY (ids) THEN e := array_append(e, format('Criterion id "%s" is used twice', cid)); END IF;
    ids := ids || cid;
    IF coalesce(btrim(c->>'name'), '') = '' THEN e := array_append(e, format('"%s": add a name', cid)); END IF;
    IF coalesce(btrim(c->>'description'), '') = '' THEN e := array_append(e, format('"%s": add a description', cid)); END IF;
    IF jsonb_typeof(c->'enabled') IS DISTINCT FROM 'boolean' THEN e := array_append(e, format('"%s": say whether it is enabled', cid)); CONTINUE; END IF;
    IF coalesce(c->>'category', '') NOT IN ('startup_quality','pitch_presentation') THEN e := array_append(e, format('"%s": choose startup quality or pitch presentation', cid)); END IF;
    IF c->'dimension' IS NOT NULL AND jsonb_typeof(c->'dimension') <> 'null' AND coalesce(c->>'dimension', '') NOT IN ('problem','market','feasibility','differentiation','traction','team') THEN
      e := array_append(e, format('"%s": the CIOS dimension must be problem, market, feasibility, differentiation, traction or team', cid)); END IF;
    IF jsonb_typeof(c->'weight') IS DISTINCT FROM 'number' THEN e := array_append(e, format('"%s": the weight must be a number', cid)); CONTINUE; END IF;
    w := (c->>'weight')::numeric; en := (c->>'enabled')::boolean;
    IF w < 0 OR w > 1 THEN e := array_append(e, format('"%s": the weight must be between 0 and 100%%', cid)); CONTINUE; END IF;
    IF NOT en THEN CONTINUE; END IF;               -- a disabled criterion is not scored, weighted or checked further
    n := n + 1;
    src := coalesce(nullif(c->>'source', ''), 'pitch');
    IF src NOT IN ('pitch','cios') THEN e := array_append(e, format('"%s": the score source must be the CIOS engine or the Pitch Studio rubric', cid)); CONTINUE; END IF;
    IF src = 'cios' THEN                          -- Layer 1: the score comes from the saved CIOS evaluation, never from the AI or the admin
      cios_n := cios_n + 1;
      IF coalesce(c->>'dimension', '') = '' OR jsonb_typeof(c->'dimension') = 'null' THEN e := array_append(e, format('"%s": a CIOS-scored criterion must name its CIOS dimension', cid));
      ELSIF (c->>'dimension') = ANY (cios_dims) THEN e := array_append(e, format('"%s": the CIOS %s dimension is already used by another criterion', cid, c->>'dimension'));
      ELSE cios_dims := cios_dims || (c->>'dimension'); END IF;
      IF coalesce(c->>'category', '') <> 'startup_quality' THEN e := array_append(e, format('"%s": a CIOS-scored criterion measures the startup itself, so its category must be startup quality', cid)); END IF;
      IF coalesce(c->>'type', '') <> 'qualitative' THEN e := array_append(e, format('"%s": a CIOS-scored criterion takes its score from CIOS; its bands only describe the score, so it must not be quantitative', cid)); END IF;
    END IF;
    IF w <= 0 THEN e := array_append(e, format('"%s": an enabled criterion needs a weight above 0', cid)); END IF;
    total := total + w;
    typ := coalesce(c->>'type', '');
    IF typ NOT IN ('qualitative','quantitative') THEN e := array_append(e, format('"%s": choose a qualitative or quantitative benchmark', cid)); CONTINUE; END IF;
    IF typ = 'quantitative' AND coalesce(btrim(c->'metric'->>'name'), '') = '' THEN e := array_append(e, format('"%s": a quantitative benchmark needs the name of the metric it measures', cid)); END IF;
    IF jsonb_typeof(c->'benchmarks') IS DISTINCT FROM 'object' THEN e := array_append(e, format('"%s": add at least one performance band', cid)); CONTINUE; END IF;
    sets := 0;
    FOR k, bands IN SELECT * FROM jsonb_each(c->'benchmarks') LOOP
      IF NOT (k = ANY (stages)) THEN e := array_append(e, format('"%s": unknown stage "%s"', cid, k)); CONTINUE; END IF;
      IF jsonb_typeof(bands) IS DISTINCT FROM 'array' OR jsonb_array_length(bands) = 0 THEN CONTINUE; END IF;
      sets := sets + 1; bad := false;
      FOR b IN SELECT * FROM jsonb_array_elements(bands) LOOP
        IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR coalesce(btrim(b->>'label'), '') = '' THEN e := array_append(e, format('"%s" (%s): every band needs a label', cid, k)); bad := true; CONTINUE; END IF;
        IF jsonb_typeof(b->'min') IS DISTINCT FROM 'number' OR jsonb_typeof(b->'max') IS DISTINCT FROM 'number' THEN e := array_append(e, format('"%s" (%s) band "%s": minimum and maximum must be numbers', cid, k, b->>'label')); bad := true; CONTINUE; END IF;
        mn := (b->>'min')::numeric; mx := (b->>'max')::numeric;
        IF mx <= mn THEN e := array_append(e, format('"%s" (%s) band "%s": the maximum must be above the minimum', cid, k, b->>'label')); bad := true; END IF;
        IF typ = 'qualitative' AND _min IS NOT NULL AND _max IS NOT NULL AND (mn < _min OR mx > _max) THEN e := array_append(e, format('"%s" (%s) band "%s": thresholds must stay inside the score scale %s to %s', cid, k, b->>'label', _min, _max)); bad := true; END IF;
        IF typ = 'quantitative' THEN
          IF jsonb_typeof(b->'score') IS DISTINCT FROM 'number' THEN e := array_append(e, format('"%s" (%s) band "%s": set the score this band gives', cid, k, b->>'label')); bad := true;
          ELSIF _min IS NOT NULL AND _max IS NOT NULL AND ((b->>'score')::numeric < _min OR (b->>'score')::numeric > _max) THEN e := array_append(e, format('"%s" (%s) band "%s": the score must be inside the scale %s to %s', cid, k, b->>'label', _min, _max)); bad := true; END IF;
        END IF;
      END LOOP;
      IF NOT bad THEN
        prev_max := NULL;
        FOR b IN SELECT x FROM jsonb_array_elements(bands) x ORDER BY (x->>'min')::numeric LOOP
          IF prev_max IS NOT NULL AND (b->>'min')::numeric < prev_max THEN e := array_append(e, format('"%s" (%s): the bands "%s" and an earlier band overlap', cid, k, b->>'label')); END IF;
          prev_max := greatest(coalesce(prev_max, (b->>'max')::numeric), (b->>'max')::numeric);
        END LOOP;
      END IF;
    END LOOP;
    IF sets = 0 THEN e := array_append(e, format('"%s": add at least one performance band (for all stages or for a stage)', cid)); END IF;
  END LOOP;
  IF cios_n > 0 AND (_min IS DISTINCT FROM 0 OR _max IS DISTINCT FROM 100) THEN e := array_append(e, 'CIOS scores are on a 0-100 scale, so a configuration with CIOS-scored criteria must use the scale 0 to 100'); END IF;
  IF n < 1 THEN e := array_append(e, 'Enable at least one criterion'); END IF;
  IF n > 30 THEN e := array_append(e, 'A configuration can have at most 30 enabled criteria'); END IF;
  IF n >= 1 AND abs(total - 1) > 0.000000001 THEN e := array_append(e, format('Enabled weights add up to %s%%, not 100%%', round(total * 100, 4))); END IF;
  RETURN e;
END $$;
REVOKE ALL ON FUNCTION public.pitch_benchmark_problems(jsonb,numeric,numeric,jsonb,text,text) FROM PUBLIC, anon, authenticated;

-- ---- 3. activation depends on the CIOS dimensions a configuration uses -----------------------------------------------------------------------
ALTER TABLE public.pitch_context_dependencies DROP CONSTRAINT IF EXISTS pitch_dep_context_check;
ALTER TABLE public.pitch_context_dependencies ADD CONSTRAINT pitch_dep_context_check CHECK (
  context IN ('investor','mentor','startup','hackathon','general','competition','adjustment:confidence','adjustment:reality')
  OR context ~ '^dimension:(problem|market|feasibility|differentiation|traction|team)$');
-- Only the Problem dimension is undefined for EVERY startup (CIOS Final defines Pain Severity only). The others can fail for a particular startup
-- (missing inputs), which the evaluation checks at run time against the saved CIOS result, so they are not blocked here.
INSERT INTO public.pitch_context_dependencies (context, dep_id, description) VALUES
  ('dimension:problem', 'GAP-01', 'The CIOS Problem dimension has no formula in CIOS Final (only Pain Severity is defined), so a Problem criterion scored by CIOS cannot produce a number')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.admin_benchmark_activate(_id uuid, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); r public.pitch_benchmark_configs; errs text[]; open_deps text; why text := public.admin_i_reason(_note, true);
BEGIN
  SELECT * INTO r FROM public.pitch_benchmark_configs WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuration not found'; END IF;
  IF r.status <> 'validated' THEN RAISE EXCEPTION 'Only a validated configuration can be activated. Validate it first.'; END IF;
  errs := public.pitch_benchmark_problems(r.criteria, r.scale_min, r.scale_max, r.adjustments, r.scoring_rule, r.source);
  IF coalesce(array_length(errs, 1), 0) > 0 THEN RAISE EXCEPTION 'This configuration cannot be activated: %', errs[1]; END IF;
  SELECT string_agg(dep_id, ', ' ORDER BY dep_id) INTO open_deps FROM public.pitch_context_dependencies
   WHERE NOT resolved AND (context = r.context OR (context = 'adjustment:confidence' AND (r.adjustments->>'confidenceModifier')::boolean) OR (context = 'adjustment:reality' AND (r.adjustments->>'realityPenalty')::boolean)
         OR (context LIKE 'dimension:%' AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.criteria) cc
              WHERE (cc->>'enabled')::boolean AND coalesce(cc->>'source', 'pitch') = 'cios' AND cc->>'dimension' = substr(context, 11))));
  IF open_deps IS NOT NULL THEN RAISE EXCEPTION 'This configuration depends on unresolved CIOS items: %. Mark each resolved first, after the missing definition has been approved.', open_deps; END IF;
  UPDATE public.pitch_benchmark_configs SET status = 'archived', retired_at = now() WHERE context = r.context AND status = 'active';
  UPDATE public.pitch_benchmark_configs SET status = 'active', approved_by = uid, approved_at = now(), approval_note = why WHERE id = _id;
  PERFORM public.admin_i_log('pitch_benchmark.activated', 'pitch_benchmark', _id::text, NULL, why, NULL, jsonb_build_object('context', r.context, 'version', r.version));
END $$;


REVOKE ALL ON FUNCTION public.admin_benchmark_activate(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_benchmark_activate(uuid,text) TO authenticated;
