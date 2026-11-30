-- =====================================================================================================
-- Pitch Studio benchmarks: ONE admin-controlled benchmark system (Admin -> AI Control -> Pitch Studio Benchmarks) replaces the standalone
-- "Pitch Rubrics" feature, plus the version history that "Improve & Regenerate Pitch" needs.
--
-- Builds on 20261113100000. It RENAMES and EXTENDS what is there; no row is deleted:
--   pitch_rubrics               -> pitch_benchmark_configs   (same rows, same ids; statuses draft/validated/active/archived; 'retired' becomes 'archived')
--   pitch_evaluations.rubric_*  -> benchmark_*               (every old result keeps the configuration it was scored with)
--   evaluation contexts         : investor, mentor, startup, hackathon, general ('competition' stays valid for old rows only)
--   pitch_inputs                : + version history (original / improved v1, v2 ...), source evaluation, unspoofable context and benchmark version
-- NO criteria, weights, bands or scoring values are seeded. A context with no ACTIVE configuration cannot be evaluated at all.
-- The old admin_pitch_rubric_* functions are dropped (functions only; they hold no data) and replaced by admin_benchmark_*.
-- Safe to run more than once. Rollback notes are at the end of the file.
-- =====================================================================================================

-- ---- 1. rename (only if not renamed yet) ---------------------------------------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.pitch_rubrics') IS NOT NULL AND to_regclass('public.pitch_benchmark_configs') IS NULL THEN
    ALTER TABLE public.pitch_rubrics RENAME TO pitch_benchmark_configs;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='pitch_evaluations' AND column_name='rubric_id') THEN
    ALTER TABLE public.pitch_evaluations RENAME COLUMN rubric_id TO benchmark_id;
    ALTER TABLE public.pitch_evaluations RENAME COLUMN rubric_version TO benchmark_version;
    ALTER TABLE public.pitch_evaluations RENAME COLUMN rubric_snapshot TO benchmark_snapshot;
  END IF;
END $$;

-- drop the old admin functions (they refer to the old names and statuses)
DROP FUNCTION IF EXISTS public.admin_pitch_rubrics_list();
DROP FUNCTION IF EXISTS public.admin_pitch_rubric_save(uuid,text,text,text,text,text,numeric,numeric,jsonb,jsonb,text);
DROP FUNCTION IF EXISTS public.admin_pitch_rubric_activate(uuid,text);
DROP FUNCTION IF EXISTS public.admin_pitch_rubric_retire(uuid,text);
DROP FUNCTION IF EXISTS public.admin_pitch_rubric_delete_draft(uuid);
DROP FUNCTION IF EXISTS public.admin_pitch_dependency_set(text,text,boolean,text);
DROP FUNCTION IF EXISTS public.pitch_rubric_problem(jsonb,numeric,numeric,jsonb,text,text);

-- ---- 2. contexts and statuses --------------------------------------------------------------------------------------------------------
-- replaces whatever CHECK mentions the given column with the new one (constraint names differ between installs, so find them by definition)
CREATE OR REPLACE FUNCTION pg_temp.swap_check(_table regclass, _col text, _new_name text, _new_def text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = _table AND contype = 'c' AND pg_get_constraintdef(oid) ~ ('\(' || _col || ' = ANY|\(\(' || _col || ' = ANY|' || _col || ' = ANY')
  LOOP EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', _table, r.conname); END LOOP;
  EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', _table, _new_name);
  EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (%s)', _table, _new_name, _new_def);
END $$;

UPDATE public.pitch_benchmark_configs SET status = 'archived' WHERE status = 'retired';
SELECT pg_temp.swap_check('public.pitch_benchmark_configs', 'status', 'pitch_benchmark_status_check', $c$status IN ('draft','validated','active','archived')$c$);
SELECT pg_temp.swap_check('public.pitch_benchmark_configs', 'context', 'pitch_benchmark_context_check', $c$context IN ('investor','mentor','startup','hackathon','general','competition')$c$);
SELECT pg_temp.swap_check('public.pitch_evaluations', 'context', 'pitch_eval_context_check', $c$context IN ('investor','mentor','startup','hackathon','general','competition')$c$);
SELECT pg_temp.swap_check('public.pitch_context_dependencies', 'context', 'pitch_dep_context_check', $c$context IN ('investor','mentor','startup','hackathon','general','competition','adjustment:confidence','adjustment:reality')$c$);
-- 'rubric_pending' stays valid for results saved before this change; new evaluations are never created without an active configuration
SELECT pg_temp.swap_check('public.pitch_evaluations', 'score_status', 'pitch_eval_score_status_check', $c$score_status IN ('rubric_pending','benchmark_pending','incomplete','invalid','scored')$c$);
ALTER TABLE public.pitch_benchmark_configs DROP CONSTRAINT IF EXISTS pitch_rubric_active_has_approval;
ALTER TABLE public.pitch_benchmark_configs DROP CONSTRAINT IF EXISTS pitch_benchmark_active_has_approval;
ALTER TABLE public.pitch_benchmark_configs ADD CONSTRAINT pitch_benchmark_active_has_approval CHECK (status IN ('draft','validated') OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));
-- the old "retired_at" is the archive time; the old basis fields are no longer part of the design (kept as columns, defaulted)
ALTER TABLE public.pitch_benchmark_configs ALTER COLUMN basis SET DEFAULT 'cios_specification';
ALTER TABLE public.pitch_benchmark_configs DROP CONSTRAINT IF EXISTS pitch_benchmark_configs_criteria_check;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='pitch_benchmark_configs' AND column_name='scoring_rule') THEN
    ALTER TABLE public.pitch_benchmark_configs ADD COLUMN scoring_rule text NOT NULL DEFAULT 'weighted_sum_v1';
    ALTER TABLE public.pitch_benchmark_configs ADD COLUMN validated_at timestamptz;
    ALTER TABLE public.pitch_benchmark_configs ADD COLUMN validated_by uuid;
    ALTER TABLE public.pitch_benchmark_configs ADD COLUMN supersedes_id uuid REFERENCES public.pitch_benchmark_configs(id) ON DELETE SET NULL;
  END IF;
END $$;
ALTER TABLE public.pitch_benchmark_configs DROP CONSTRAINT IF EXISTS pitch_benchmark_size_check;
ALTER TABLE public.pitch_benchmark_configs ADD CONSTRAINT pitch_benchmark_size_check CHECK (jsonb_typeof(criteria) = 'array' AND octet_length(criteria::text) <= 300000) NOT VALID;
ALTER TABLE public.pitch_benchmark_configs VALIDATE CONSTRAINT pitch_benchmark_size_check;

-- a configuration that results point at can never be deleted (RESTRICT instead of SET NULL)
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.pitch_evaluations'::regclass AND contype = 'f' AND confrelid = 'public.pitch_benchmark_configs'::regclass LOOP
    EXECUTE format('ALTER TABLE public.pitch_evaluations DROP CONSTRAINT %I', r.conname);
  END LOOP;
  ALTER TABLE public.pitch_evaluations ADD CONSTRAINT pitch_evaluations_benchmark_fk FOREIGN KEY (benchmark_id) REFERENCES public.pitch_benchmark_configs(id) ON DELETE RESTRICT;
END $$;

-- evaluations also record the startup stage and the category subtotals
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS stage text;
ALTER TABLE public.pitch_evaluations ADD COLUMN IF NOT EXISTS category_scores jsonb NOT NULL DEFAULT '[]';
ALTER TABLE public.pitch_evaluations DROP CONSTRAINT IF EXISTS pitch_eval_stage_check;
ALTER TABLE public.pitch_evaluations ADD CONSTRAINT pitch_eval_stage_check CHECK (stage IS NULL OR stage IN ('idea','pre_seed','seed','early','growth'));

-- ---- 3. dependencies that block activation -------------------------------------------------------------------------------------------
-- Investor keeps its four CIOS gaps. Switching on a CIOS adjustment needs the thing that produces its input.
INSERT INTO public.pitch_context_dependencies (context, dep_id, description) VALUES
  ('adjustment:confidence', 'GAP-07', 'The CIOS confidence modifier needs a Confidence score, which needs independent analyses (Consistency); nothing produces them yet'),
  ('adjustment:reality',    'REALITY-INPUT', 'The CIOS reality penalty needs claimed and evidence-supported figures; Pitch Studio has no validated source for them yet')
ON CONFLICT DO NOTHING;

-- ---- 4. validation (the server is the only judge; the screen runs the same rules to help the admin) -------------------------------------------
CREATE OR REPLACE FUNCTION public.pitch_benchmark_problems(_criteria jsonb, _min numeric, _max numeric, _adj jsonb, _rule text, _source text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  e text[] := '{}'; c jsonb; k text; bands jsonb; b jsonb; n int := 0; total numeric := 0; ids text[] := '{}'; w numeric; en boolean; sets int; cid text;
  prev_max numeric; bad boolean; stages text[] := ARRAY['all','idea','pre_seed','seed','early','growth']; typ text; mn numeric; mx numeric;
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
  IF n < 1 THEN e := array_append(e, 'Enable at least one criterion'); END IF;
  IF n > 30 THEN e := array_append(e, 'A configuration can have at most 30 enabled criteria'); END IF;
  IF n >= 1 AND abs(total - 1) > 0.000000001 THEN e := array_append(e, format('Enabled weights add up to %s%%, not 100%%', round(total * 100, 4))); END IF;
  RETURN e;
END $$;
REVOKE ALL ON FUNCTION public.pitch_benchmark_problems(jsonb,numeric,numeric,jsonb,text,text) FROM PUBLIC, anon, authenticated;

-- ---- 5. lifecycle guard --------------------------------------------------------------------------------------------------------------
-- draft  : editable.   validated : editing it sends it back to draft.   active : frozen.   archived : frozen and kept for history.
CREATE OR REPLACE FUNCTION public.pitch_benchmark_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE content_same boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status NOT IN ('draft','validated') THEN RAISE EXCEPTION 'An activated or archived configuration is kept for history and cannot be deleted'; END IF;
    IF EXISTS (SELECT 1 FROM public.pitch_evaluations e WHERE e.benchmark_id = OLD.id) THEN RAISE EXCEPTION 'This configuration is referenced by saved evaluations and cannot be deleted'; END IF;
    RETURN OLD;
  END IF;
  content_same := (OLD.context, OLD.version, OLD.name, OLD.scale_min, OLD.scale_max, OLD.criteria, OLD.adjustments, OLD.source, OLD.scoring_rule)
               IS NOT DISTINCT FROM (NEW.context, NEW.version, NEW.name, NEW.scale_min, NEW.scale_max, NEW.criteria, NEW.adjustments, NEW.source, NEW.scoring_rule);
  IF OLD.status IN ('active','archived') THEN
    IF content_same AND OLD.status = 'active' AND NEW.status = 'archived' THEN NEW.retired_at := coalesce(NEW.retired_at, now()); NEW.updated_at := now(); RETURN NEW; END IF;
    RAISE EXCEPTION 'An activated configuration cannot be edited. Create a new draft from it instead.';
  END IF;
  IF OLD.status = 'validated' AND NOT content_same THEN NEW.status := 'draft'; NEW.validated_at := NULL; NEW.validated_by := NULL; END IF;
  IF OLD.status = 'draft' AND NEW.status = 'active' THEN RAISE EXCEPTION 'Only a validated configuration can be activated'; END IF;
  IF NEW.context <> OLD.context OR NEW.version <> OLD.version THEN RAISE EXCEPTION 'The context and version of a configuration cannot be changed'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pitch_rubric_guard_t ON public.pitch_benchmark_configs;
DROP TRIGGER IF EXISTS pitch_benchmark_guard_t ON public.pitch_benchmark_configs;
CREATE TRIGGER pitch_benchmark_guard_t BEFORE UPDATE OR DELETE ON public.pitch_benchmark_configs FOR EACH ROW EXECUTE FUNCTION public.pitch_benchmark_guard();
DROP FUNCTION IF EXISTS public.pitch_rubric_guard();
REVOKE ALL ON FUNCTION public.pitch_benchmark_guard() FROM PUBLIC, anon, authenticated;

-- results: the same immutability as before, with the renamed link columns
CREATE OR REPLACE FUNCTION public.pitch_eval_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status <> 'running' THEN
    IF (to_jsonb(NEW) - 'pitch_input_id' - 'workspace_id' - 'benchmark_id' - 'previous_evaluation_id') = (to_jsonb(OLD) - 'pitch_input_id' - 'workspace_id' - 'benchmark_id' - 'previous_evaluation_id')
       AND (NEW.pitch_input_id IS NULL OR NEW.pitch_input_id = OLD.pitch_input_id) AND (NEW.workspace_id IS NULL OR NEW.workspace_id = OLD.workspace_id)
       AND (NEW.benchmark_id IS NOT DISTINCT FROM OLD.benchmark_id) AND (NEW.previous_evaluation_id IS NULL OR NEW.previous_evaluation_id = OLD.previous_evaluation_id) THEN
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

-- ---- 6. admin functions (admin only, audited) ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_benchmark_list() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'configs', coalesce((SELECT jsonb_agg(to_jsonb(c) || jsonb_build_object('evaluations', (SELECT count(*) FROM public.pitch_evaluations e WHERE e.benchmark_id = c.id)) ORDER BY c.context, c.created_at DESC)
                         FROM public.pitch_benchmark_configs c WHERE c.context <> 'competition' OR c.status <> 'draft'), '[]'),
    'dependencies', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.context, d.dep_id) FROM public.pitch_context_dependencies d), '[]'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_benchmark_save(
  _id uuid, _context text, _name text, _scale_min numeric, _scale_max numeric, _criteria jsonb, _adjustments jsonb, _source text, _scoring_rule text DEFAULT 'weighted_sum_v1')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); cur public.pitch_benchmark_configs; rid uuid; ver text;
BEGIN
  IF _context NOT IN ('investor','mentor','startup','hackathon','general') THEN RAISE EXCEPTION 'Unknown evaluation context'; END IF;
  IF coalesce(btrim(_name), '') = '' OR char_length(_name) > 120 THEN RAISE EXCEPTION 'Give the configuration a name (120 characters at most)'; END IF;
  IF _scale_min IS NULL OR _scale_max IS NULL OR _scale_max <= _scale_min THEN RAISE EXCEPTION 'The score scale needs a minimum below its maximum'; END IF;
  IF _adjustments IS NULL OR jsonb_typeof(_adjustments) <> 'object' THEN RAISE EXCEPTION 'Say whether the confidence modifier and the reality penalty apply'; END IF;
  IF jsonb_typeof(coalesce(_criteria, '[]')) <> 'array' THEN RAISE EXCEPTION 'Criteria must be a list'; END IF;
  IF coalesce(btrim(_source), '') = '' OR char_length(_source) > 500 THEN RAISE EXCEPTION 'Say where these benchmarks come from (500 characters at most)'; END IF;
  IF _id IS NOT NULL THEN
    SELECT * INTO cur FROM public.pitch_benchmark_configs WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Configuration not found'; END IF;
    IF cur.status NOT IN ('draft','validated') THEN RAISE EXCEPTION 'Only a draft can be edited. Create a new draft from this version instead.'; END IF;
    IF cur.context <> _context THEN RAISE EXCEPTION 'The context of a configuration cannot be changed'; END IF;
    UPDATE public.pitch_benchmark_configs SET name = _name, scale_min = _scale_min, scale_max = _scale_max, criteria = coalesce(_criteria, '[]'), adjustments = _adjustments, source = _source, scoring_rule = coalesce(_scoring_rule, 'weighted_sum_v1') WHERE id = _id;
    rid := _id;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:' || _context));
    SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = _context AND version ~ '^v[0-9]+$';
    INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, created_by)
    VALUES (_context, coalesce(ver, 'v1'), _name, 'cios_specification', _scale_min, _scale_max, coalesce(_criteria, '[]'), _adjustments, _source, coalesce(_scoring_rule, 'weighted_sum_v1'), uid) RETURNING id, version INTO rid, ver;
  END IF;
  SELECT version INTO ver FROM public.pitch_benchmark_configs WHERE id = rid;
  PERFORM public.admin_i_log('pitch_benchmark.saved', 'pitch_benchmark', rid::text, NULL, NULL, NULL, jsonb_build_object('context', _context, 'version', ver));
  RETURN jsonb_build_object('id', rid, 'version', ver);
END $$;

-- a new draft that starts as a copy of an existing configuration (the way to "edit" an active one)
CREATE OR REPLACE FUNCTION public.admin_benchmark_new_draft(_from uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); src public.pitch_benchmark_configs; rid uuid; ver text;
BEGIN
  SELECT * INTO src FROM public.pitch_benchmark_configs WHERE id = _from;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuration not found'; END IF;
  IF src.context = 'competition' THEN RAISE EXCEPTION 'This legacy context can no longer be configured'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:' || src.context));
  SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = src.context AND version ~ '^v[0-9]+$';
  INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, created_by, supersedes_id)
  VALUES (src.context, coalesce(ver, 'v1'), src.name, 'cios_specification', src.scale_min, src.scale_max, src.criteria, src.adjustments, src.source, src.scoring_rule, uid, src.id) RETURNING id INTO rid;
  PERFORM public.admin_i_log('pitch_benchmark.draft_created', 'pitch_benchmark', rid::text, NULL, NULL, NULL, jsonb_build_object('context', src.context, 'version', ver, 'copied_from', src.version));
  RETURN jsonb_build_object('id', rid, 'version', ver);
END $$;

-- runs every rule on the server. Passing moves the configuration to "validated"; failing keeps it a draft and returns the reasons.
CREATE OR REPLACE FUNCTION public.admin_benchmark_validate(_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); r public.pitch_benchmark_configs; errs text[];
BEGIN
  SELECT * INTO r FROM public.pitch_benchmark_configs WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuration not found'; END IF;
  IF r.status NOT IN ('draft','validated') THEN RAISE EXCEPTION 'Only a draft can be validated'; END IF;
  errs := public.pitch_benchmark_problems(r.criteria, r.scale_min, r.scale_max, r.adjustments, r.scoring_rule, r.source);
  IF coalesce(array_length(errs, 1), 0) = 0 THEN
    UPDATE public.pitch_benchmark_configs SET status = 'validated', validated_at = now(), validated_by = uid WHERE id = _id;
  ELSE
    UPDATE public.pitch_benchmark_configs SET status = 'draft', validated_at = NULL, validated_by = NULL WHERE id = _id AND status = 'validated';
  END IF;
  PERFORM public.admin_i_log('pitch_benchmark.validated', 'pitch_benchmark', _id::text, NULL, NULL, NULL, jsonb_build_object('ok', coalesce(array_length(errs, 1), 0) = 0, 'problems', coalesce(array_length(errs, 1), 0)));
  RETURN jsonb_build_object('ok', coalesce(array_length(errs, 1), 0) = 0, 'errors', to_jsonb(coalesce(errs, '{}')));
END $$;

CREATE OR REPLACE FUNCTION public.admin_benchmark_activate(_id uuid, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); r public.pitch_benchmark_configs; errs text[]; open_deps text; why text := public.admin_i_reason(_note, true);
BEGIN
  SELECT * INTO r FROM public.pitch_benchmark_configs WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuration not found'; END IF;
  IF r.status <> 'validated' THEN RAISE EXCEPTION 'Only a validated configuration can be activated. Validate it first.'; END IF;
  errs := public.pitch_benchmark_problems(r.criteria, r.scale_min, r.scale_max, r.adjustments, r.scoring_rule, r.source);
  IF coalesce(array_length(errs, 1), 0) > 0 THEN RAISE EXCEPTION 'This configuration cannot be activated: %', errs[1]; END IF;
  SELECT string_agg(dep_id, ', ' ORDER BY dep_id) INTO open_deps FROM public.pitch_context_dependencies
   WHERE NOT resolved AND (context = r.context OR (context = 'adjustment:confidence' AND (r.adjustments->>'confidenceModifier')::boolean) OR (context = 'adjustment:reality' AND (r.adjustments->>'realityPenalty')::boolean));
  IF open_deps IS NOT NULL THEN RAISE EXCEPTION 'This configuration depends on unresolved CIOS items: %. Mark each resolved first, after the missing definition has been approved.', open_deps; END IF;
  UPDATE public.pitch_benchmark_configs SET status = 'archived', retired_at = now() WHERE context = r.context AND status = 'active';
  UPDATE public.pitch_benchmark_configs SET status = 'active', approved_by = uid, approved_at = now(), approval_note = why WHERE id = _id;
  PERFORM public.admin_i_log('pitch_benchmark.activated', 'pitch_benchmark', _id::text, NULL, why, NULL, jsonb_build_object('context', r.context, 'version', r.version));
END $$;

-- archiving the active version leaves the context with no active configuration: students see "unavailable" until another is activated
CREATE OR REPLACE FUNCTION public.admin_benchmark_archive(_id uuid, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.pitch_benchmark_configs; why text := public.admin_i_reason(_note, true);
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO r FROM public.pitch_benchmark_configs WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Configuration not found'; END IF;
  IF r.status NOT IN ('active','validated','draft') THEN RAISE EXCEPTION 'This configuration is already archived'; END IF;
  UPDATE public.pitch_benchmark_configs SET status = 'archived', retired_at = now() WHERE id = _id;
  PERFORM public.admin_i_log('pitch_benchmark.archived', 'pitch_benchmark', _id::text, NULL, why, NULL, jsonb_build_object('context', r.context, 'version', r.version));
END $$;

CREATE OR REPLACE FUNCTION public.admin_benchmark_delete_draft(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  DELETE FROM public.pitch_benchmark_configs WHERE id = _id AND status IN ('draft','validated');
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft that no evaluation uses can be deleted'; END IF;
  PERFORM public.admin_i_log('pitch_benchmark.draft_deleted', 'pitch_benchmark', _id::text, NULL, NULL, NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.admin_benchmark_dependency_set(_context text, _dep text, _resolved boolean, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_note, true);
BEGIN
  UPDATE public.pitch_context_dependencies SET resolved = _resolved, resolved_by = CASE WHEN _resolved THEN uid END, resolved_at = CASE WHEN _resolved THEN now() END, resolution_note = CASE WHEN _resolved THEN why END
   WHERE context = _context AND dep_id = _dep;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown dependency'; END IF;
  PERFORM public.admin_i_log('pitch_dependency.' || CASE WHEN _resolved THEN 'resolved' ELSE 'reopened' END, 'pitch_dependency', _context || ':' || _dep, NULL, why, NULL, NULL);
END $$;

REVOKE ALL ON FUNCTION public.admin_benchmark_list(), public.admin_benchmark_save(uuid,text,text,numeric,numeric,jsonb,jsonb,text,text), public.admin_benchmark_new_draft(uuid), public.admin_benchmark_validate(uuid),
  public.admin_benchmark_activate(uuid,text), public.admin_benchmark_archive(uuid,text), public.admin_benchmark_delete_draft(uuid), public.admin_benchmark_dependency_set(text,text,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_benchmark_list(), public.admin_benchmark_save(uuid,text,text,numeric,numeric,jsonb,jsonb,text,text), public.admin_benchmark_new_draft(uuid), public.admin_benchmark_validate(uuid),
  public.admin_benchmark_activate(uuid,text), public.admin_benchmark_archive(uuid,text), public.admin_benchmark_delete_draft(uuid), public.admin_benchmark_dependency_set(text,text,boolean,text) TO authenticated;

-- ---- 7. pitch version history (Improve & Regenerate) --------------------------------------------------------------------------------------
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'original';
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS root_id uuid REFERENCES public.pitch_inputs(id) ON DELETE SET NULL;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS version_no integer NOT NULL DEFAULT 0;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS source_evaluation_id uuid REFERENCES public.pitch_evaluations(id) ON DELETE SET NULL;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS context text;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS benchmark_version text;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS recommendations jsonb;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS flags jsonb;
ALTER TABLE public.pitch_inputs ADD COLUMN IF NOT EXISTS request_key uuid;
ALTER TABLE public.pitch_inputs DROP CONSTRAINT IF EXISTS pitch_inputs_flags_size;
ALTER TABLE public.pitch_inputs ADD CONSTRAINT pitch_inputs_flags_size CHECK (flags IS NULL OR octet_length(flags::text) <= 20000);
ALTER TABLE public.pitch_inputs DROP CONSTRAINT IF EXISTS pitch_inputs_kind_check;
ALTER TABLE public.pitch_inputs ADD CONSTRAINT pitch_inputs_kind_check CHECK (kind IN ('original','improved'));
ALTER TABLE public.pitch_inputs DROP CONSTRAINT IF EXISTS pitch_inputs_improved_has_parent;
-- (an improved version must name its parent and evaluation when it is CREATED; that is enforced by the insert trigger below, not by a CHECK, because deleting the original must be able to clear the link)
CREATE UNIQUE INDEX IF NOT EXISTS pitch_inputs_request_key_uq ON public.pitch_inputs (user_id, request_key) WHERE request_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS pitch_inputs_root_idx ON public.pitch_inputs (root_id, version_no);

-- the version number, root, context, benchmark version and recommendations come from the database (from the evaluation the version answers), so a client cannot spoof them
CREATE OR REPLACE FUNCTION public.pitch_input_before_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE p public.pitch_inputs; ev public.pitch_evaluations;
BEGIN
  NEW.content_hash := encode(sha256(convert_to(NEW.content, 'UTF8')), 'hex');
  IF NEW.parent_id IS NOT NULL THEN
    SELECT * INTO p FROM public.pitch_inputs WHERE id = NEW.parent_id AND user_id = NEW.user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'The previous pitch version was not found'; END IF;
    NEW.root_id := coalesce(p.root_id, p.id);
  END IF;
  IF NEW.workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'You can only link a pitch to your own idea';
  END IF;
  IF NEW.source_evaluation_id IS NOT NULL THEN
    SELECT * INTO ev FROM public.pitch_evaluations WHERE id = NEW.source_evaluation_id AND user_id = NEW.user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'The source evaluation was not found'; END IF;
    NEW.context := ev.context; NEW.benchmark_version := ev.benchmark_version;
    NEW.recommendations := jsonb_build_object('priorityImprovements', coalesce(ev.qualitative->'priorityImprovements', '[]'::jsonb), 'recommendedChanges', coalesce(ev.qualitative->'recommendedChanges', '[]'::jsonb));
  END IF;
  IF NEW.kind = 'improved' THEN
    IF NEW.parent_id IS NULL OR NEW.source_evaluation_id IS NULL THEN RAISE EXCEPTION 'An improved version needs the pitch it improves and the evaluation it answers'; END IF;
    SELECT coalesce(max(version_no), 0) + 1 INTO NEW.version_no FROM public.pitch_inputs WHERE root_id = NEW.root_id AND kind = 'improved';
  ELSE
    NEW.version_no := 0; NEW.source_evaluation_id := NULL; NEW.context := NULL; NEW.benchmark_version := NULL; NEW.recommendations := NULL;
    IF NEW.parent_id IS NOT NULL THEN NEW.root_id := coalesce(p.root_id, p.id); END IF;
  END IF;
  RETURN NEW;
END $$;

-- ---- 8. rate limit for regeneration ----------------------------------------------------------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.rate_limit_policies') IS NOT NULL THEN
    INSERT INTO public.rate_limit_policies (name, feature, scope, max_requests, window_seconds, burst_limit, daily_quota)
    VALUES ('pitch-regenerate (per user)', 'pitch-regenerate', 'user', 10, 3600, 3, 30) ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- Rollback (history is kept either way): the new functions can be dropped; table pitch_benchmark_configs can be renamed back to pitch_rubrics
-- and pitch_evaluations.benchmark_* back to rubric_*; the added pitch_inputs columns are harmless to leave.
