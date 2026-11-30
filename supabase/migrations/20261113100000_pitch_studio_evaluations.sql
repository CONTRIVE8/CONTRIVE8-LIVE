-- =====================================================================================================
-- Pitch Studio: context-specific, rubric-driven pitch evaluation.
--
-- NO WEIGHTS, CRITERIA OR SCALES ARE SEEDED HERE. Every evaluation context (investor, mentor, hackathon, competition, general) stays
-- "Rubric configuration pending" until an admin enters the officially approved rubric and activates it. Until then no number is produced.
--
--   pitch_rubrics                versioned rubrics (draft -> active -> retired). An active rubric can never be edited; a change is a new version.
--   pitch_context_dependencies   specification gaps that must be marked resolved before a context's rubric may be activated (Investor: CIOS GAP-01/02/05/07)
--   pitch_inputs                 the pitch text a person submitted (private; a revision is a new row that points at the previous one)
--   pitch_evaluations            one immutable result per run: context, rubric snapshot, criterion results, raw/adjusted/final score, feedback
--
-- Security: RLS on every table. People read only their own inputs and evaluations; only the edge function (service role) writes an evaluation.
-- Admins reach rubrics only through the admin_pitch_* functions, which check the caller is an admin and write the audit log.
-- Safe to run more than once. Backward compatible: nothing existing is changed.
-- Rollback: DROP TABLE public.pitch_evaluations, public.pitch_inputs, public.pitch_context_dependencies, public.pitch_rubrics CASCADE;
-- =====================================================================================================

-- ---- rubrics -------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pitch_rubrics (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  context              text NOT NULL CHECK (context IN ('investor','mentor','hackathon','competition','general')),
  version              text NOT NULL CHECK (char_length(version) BETWEEN 1 AND 60),
  name                 text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  basis                text NOT NULL CHECK (basis IN ('cios_specification','official_rubric')),
  official_rubric_name text CHECK (official_rubric_name IS NULL OR char_length(official_rubric_name) BETWEEN 1 AND 160),
  scale_min            numeric NOT NULL,
  scale_max            numeric NOT NULL,
  criteria             jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(criteria) = 'array' AND octet_length(criteria::text) <= 60000),
  adjustments          jsonb NOT NULL CHECK (jsonb_typeof(adjustments) = 'object'),
  source               text NOT NULL CHECK (char_length(source) BETWEEN 3 AND 500),
  status               text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','retired')),
  created_by           uuid,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  approved_by          uuid,
  approved_at          timestamptz,
  approval_note        text CHECK (approval_note IS NULL OR char_length(approval_note) <= 1000),
  retired_at           timestamptz,
  UNIQUE (context, version),
  CONSTRAINT pitch_rubric_scale CHECK (scale_max > scale_min),
  CONSTRAINT pitch_rubric_active_has_approval CHECK (status = 'draft' OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
-- at most one active rubric per context
CREATE UNIQUE INDEX IF NOT EXISTS pitch_rubrics_one_active ON public.pitch_rubrics (context) WHERE status = 'active';
ALTER TABLE public.pitch_rubrics ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pitch_rubrics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pitch_rubrics TO authenticated;     -- RLS below limits this to ACTIVE rubrics (read-only criteria and weights)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pitch_rubrics TO service_role;
DROP POLICY IF EXISTS "anyone signed in reads active rubrics" ON public.pitch_rubrics;
CREATE POLICY "anyone signed in reads active rubrics" ON public.pitch_rubrics FOR SELECT TO authenticated USING (status = 'active');

-- Returns the first reason a rubric cannot be activated, or NULL when it is valid. Mirrors validateRubric() in _shared/pitchEngine.ts.
CREATE OR REPLACE FUNCTION public.pitch_rubric_problem(_criteria jsonb, _min numeric, _max numeric, _adj jsonb, _basis text, _official text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE c jsonb; n int := 0; total numeric := 0; ids text[] := '{}'; w numeric;
BEGIN
  IF _max IS NULL OR _min IS NULL OR _max <= _min THEN RETURN 'The score scale needs a minimum below its maximum'; END IF;
  IF jsonb_typeof(_adj) IS DISTINCT FROM 'object' OR jsonb_typeof(_adj->'confidenceModifier') IS DISTINCT FROM 'boolean' OR jsonb_typeof(_adj->'realityPenalty') IS DISTINCT FROM 'boolean' THEN
    RETURN 'Say whether the confidence modifier and the reality penalty apply (true or false for each)'; END IF;
  IF ((_adj->>'confidenceModifier')::boolean OR (_adj->>'realityPenalty')::boolean) AND (_min <> 0 OR _max <> 100) THEN
    RETURN 'The CIOS confidence modifier and reality penalty are defined on a 0-100 scale, so the scale must be 0 to 100'; END IF;
  IF _basis = 'official_rubric' AND coalesce(btrim(_official), '') = '' THEN RETURN 'An official rubric needs the name of the rubric it comes from'; END IF;
  IF jsonb_typeof(_criteria) IS DISTINCT FROM 'array' THEN RETURN 'Criteria must be a list'; END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(_criteria) LOOP
    n := n + 1;
    IF jsonb_typeof(c) IS DISTINCT FROM 'object' THEN RETURN 'Each criterion must be an object'; END IF;
    IF coalesce(c->>'id', '') !~ '^[a-z][a-z0-9_]{1,40}$' THEN RETURN format('Criterion id "%s" must be lower-case letters, digits and underscores, starting with a letter', coalesce(c->>'id', '')); END IF;
    IF (c->>'id') = ANY (ids) THEN RETURN format('Criterion id "%s" is used twice', c->>'id'); END IF;
    ids := ids || (c->>'id');
    IF coalesce(btrim(c->>'name'), '') = '' THEN RETURN format('Criterion "%s" has no name', c->>'id'); END IF;
    IF coalesce(btrim(c->>'description'), '') = '' THEN RETURN format('Criterion "%s" has no description', c->>'id'); END IF;
    IF jsonb_typeof(c->'weight') IS DISTINCT FROM 'number' THEN RETURN format('The weight of "%s" must be a number', c->>'id'); END IF;
    w := (c->>'weight')::numeric;
    IF w <= 0 OR w > 1 THEN RETURN format('The weight of "%s" must be above 0 and at most 1', c->>'id'); END IF;
    total := total + w;
  END LOOP;
  IF n < 1 OR n > 30 THEN RETURN 'A rubric needs between 1 and 30 criteria'; END IF;
  IF abs(total - 1) > 0.000000001 THEN RETURN format('Weights add up to %s%%, not 100%%', round(total * 100, 4)); END IF;
  RETURN NULL;
END $$;

-- an ACTIVE or RETIRED rubric is frozen: the only change allowed is active -> retired
CREATE OR REPLACE FUNCTION public.pitch_rubric_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN RAISE EXCEPTION 'An activated rubric cannot be deleted; retire it instead'; END IF;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('active','retired') THEN
    IF OLD.status = 'active' AND NEW.status = 'retired'
       AND (to_jsonb(NEW) - 'status' - 'retired_at' - 'updated_at') = (to_jsonb(OLD) - 'status' - 'retired_at' - 'updated_at') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An activated rubric cannot be edited. Create a new version instead.';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pitch_rubric_guard_t ON public.pitch_rubrics;
CREATE TRIGGER pitch_rubric_guard_t BEFORE UPDATE OR DELETE ON public.pitch_rubrics FOR EACH ROW EXECUTE FUNCTION public.pitch_rubric_guard();

-- ---- specification dependencies ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pitch_context_dependencies (
  context         text NOT NULL CHECK (context IN ('investor','mentor','hackathon','competition','general')),
  dep_id          text NOT NULL CHECK (char_length(dep_id) BETWEEN 1 AND 40),
  description     text NOT NULL,
  resolved        boolean NOT NULL DEFAULT false,
  resolved_by     uuid,
  resolved_at     timestamptz,
  resolution_note text CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000),
  PRIMARY KEY (context, dep_id)
);
ALTER TABLE public.pitch_context_dependencies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pitch_context_dependencies FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.pitch_context_dependencies TO service_role;
-- the Investor context depends on the CIOS Investor framework, which cannot be scored while these gaps are open (docs/CIOS_GAP_ANALYSIS.md)
INSERT INTO public.pitch_context_dependencies (context, dep_id, description) VALUES
  ('investor', 'GAP-01', 'Problem dimension formula is not defined in the CIOS specification'),
  ('investor', 'GAP-02', 'Impact bands (financial, time, productivity) are not defined'),
  ('investor', 'GAP-05', 'Customer tables for stages other than Seed are not defined'),
  ('investor', 'GAP-07', 'No producer of independent analyses, so Consistency and Confidence cannot be calculated')
ON CONFLICT DO NOTHING;

-- ---- pitch inputs --------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pitch_inputs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  workspace_id uuid REFERENCES public.idea_workspaces(id) ON DELETE SET NULL,
  parent_id    uuid REFERENCES public.pitch_inputs(id) ON DELETE SET NULL,
  title        text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  content      text NOT NULL CHECK (char_length(content) BETWEEN 50 AND 60000),
  source       text NOT NULL DEFAULT 'text' CHECK (source IN ('text','file','idea')),
  file_name    text CHECK (file_name IS NULL OR char_length(file_name) <= 200),
  content_hash text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pitch_inputs_user_idx ON public.pitch_inputs (user_id, created_at DESC);
ALTER TABLE public.pitch_inputs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pitch_inputs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.pitch_inputs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pitch_inputs TO service_role;

-- the hash is computed by the database, so the client cannot supply a hash that does not match the content; the parent and workspace must be the caller's own
CREATE OR REPLACE FUNCTION public.pitch_input_before_insert() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.content_hash := encode(sha256(convert_to(NEW.content, 'UTF8')), 'hex');
  IF NEW.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.pitch_inputs p WHERE p.id = NEW.parent_id AND p.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'The previous pitch version was not found';
  END IF;
  IF NEW.workspace_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.idea_workspaces w WHERE w.id = NEW.workspace_id AND w.user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'You can only link a pitch to your own idea';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS pitch_input_before_insert_t ON public.pitch_inputs;
CREATE TRIGGER pitch_input_before_insert_t BEFORE INSERT ON public.pitch_inputs FOR EACH ROW EXECUTE FUNCTION public.pitch_input_before_insert();
DROP POLICY IF EXISTS "read own pitch inputs" ON public.pitch_inputs;
DROP POLICY IF EXISTS "add own pitch inputs" ON public.pitch_inputs;
DROP POLICY IF EXISTS "delete own pitch inputs" ON public.pitch_inputs;
CREATE POLICY "read own pitch inputs" ON public.pitch_inputs FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "add own pitch inputs" ON public.pitch_inputs FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "delete own pitch inputs" ON public.pitch_inputs FOR DELETE TO authenticated USING (user_id = auth.uid());

-- ---- evaluations ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pitch_evaluations (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pitch_input_id         uuid REFERENCES public.pitch_inputs(id) ON DELETE SET NULL,
  workspace_id           uuid REFERENCES public.idea_workspaces(id) ON DELETE SET NULL,
  previous_evaluation_id uuid REFERENCES public.pitch_evaluations(id) ON DELETE SET NULL,
  context                text NOT NULL CHECK (context IN ('investor','mentor','hackathon','competition','general')),
  request_key            uuid NOT NULL,
  status                 text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed')),
  score_status           text CHECK (score_status IN ('rubric_pending','incomplete','invalid','scored')),
  rubric_id              uuid REFERENCES public.pitch_rubrics(id) ON DELETE SET NULL,
  rubric_version         text,
  rubric_snapshot        jsonb,
  engine_version         text NOT NULL,
  input_hash             text,
  pitch_title            text,
  raw_score              numeric(14,6),
  adjusted_score         numeric(14,6),
  final_score            numeric(14,6),
  confidence_modifier    numeric(10,6),
  reality_penalty        numeric(10,4),
  criteria_results       jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(criteria_results) = 'array'),
  qualitative            jsonb CHECK (qualitative IS NULL OR jsonb_typeof(qualitative) = 'object'),
  reasons                jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reasons) = 'array'),
  error_category         text,
  created_at             timestamptz NOT NULL DEFAULT now(),
  completed_at           timestamptz,
  UNIQUE (user_id, request_key),
  -- a final score exists exactly when the evaluation was scored; it equals the adjusted score when there is one, otherwise the raw score
  CONSTRAINT pitch_eval_score_matches_status CHECK ((score_status = 'scored') = (final_score IS NOT NULL)),
  CONSTRAINT pitch_eval_final_formula CHECK (final_score IS NULL OR final_score = coalesce(adjusted_score, raw_score)),
  CONSTRAINT pitch_eval_done_has_score_status CHECK (status <> 'completed' OR score_status IS NOT NULL),
  CONSTRAINT pitch_eval_failed_has_no_score CHECK (status <> 'failed' OR (final_score IS NULL AND qualitative IS NULL)),
  CONSTRAINT pitch_eval_pending_has_no_numbers CHECK (score_status IS DISTINCT FROM 'rubric_pending' OR (raw_score IS NULL AND adjusted_score IS NULL AND final_score IS NULL AND rubric_id IS NULL))
);
CREATE INDEX IF NOT EXISTS pitch_evaluations_user_idx ON public.pitch_evaluations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pitch_evaluations_input_idx ON public.pitch_evaluations (pitch_input_id);
ALTER TABLE public.pitch_evaluations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pitch_evaluations FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.pitch_evaluations TO authenticated;          -- nobody but the edge function can create or change a result
GRANT SELECT, INSERT, UPDATE, DELETE ON public.pitch_evaluations TO service_role;
DROP POLICY IF EXISTS "read own pitch evaluations" ON public.pitch_evaluations;
DROP POLICY IF EXISTS "delete own pitch evaluations" ON public.pitch_evaluations;
CREATE POLICY "read own pitch evaluations" ON public.pitch_evaluations FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "delete own pitch evaluations" ON public.pitch_evaluations FOR DELETE TO authenticated USING (user_id = auth.uid());

-- a finished evaluation never changes; a running one may only be finished once
CREATE OR REPLACE FUNCTION public.pitch_eval_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.status <> 'running' THEN
    -- the only change a finished evaluation may undergo is a link being emptied because the thing it pointed at was deleted (ON DELETE SET NULL)
    IF (to_jsonb(NEW) - 'pitch_input_id' - 'workspace_id' - 'rubric_id' - 'previous_evaluation_id') = (to_jsonb(OLD) - 'pitch_input_id' - 'workspace_id' - 'rubric_id' - 'previous_evaluation_id')
       AND (NEW.pitch_input_id IS NULL OR NEW.pitch_input_id = OLD.pitch_input_id) AND (NEW.workspace_id IS NULL OR NEW.workspace_id = OLD.workspace_id)
       AND (NEW.rubric_id IS NULL OR NEW.rubric_id = OLD.rubric_id) AND (NEW.previous_evaluation_id IS NULL OR NEW.previous_evaluation_id = OLD.previous_evaluation_id) THEN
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
DROP TRIGGER IF EXISTS pitch_eval_guard_t ON public.pitch_evaluations;
CREATE TRIGGER pitch_eval_guard_t BEFORE UPDATE ON public.pitch_evaluations FOR EACH ROW EXECUTE FUNCTION public.pitch_eval_guard();

-- requests that never finished (the function was cut off) become failed instead of running forever. Called by the edge function for the caller only.
CREATE OR REPLACE FUNCTION public.pitch_expire_stale(_user uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
  UPDATE public.pitch_evaluations SET status = 'failed', error_category = 'interrupted'
   WHERE user_id = _user AND status = 'running' AND created_at < now() - interval '10 minutes';
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.pitch_expire_stale(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pitch_expire_stale(uuid) TO service_role;

-- ---- admin: rubric management (admin only, audited) -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_pitch_rubrics_list() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  RETURN jsonb_build_object(
    'rubrics', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.context, r.created_at DESC) FROM public.pitch_rubrics r), '[]'),
    'dependencies', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.context, d.dep_id) FROM public.pitch_context_dependencies d), '[]'));
END $$;

-- saves a DRAFT (new version, or an edit of an existing draft). Drafts may be incomplete; activation is where the rubric must be valid.
CREATE OR REPLACE FUNCTION public.admin_pitch_rubric_save(
  _id uuid, _context text, _version text, _name text, _basis text, _official_rubric_name text, _scale_min numeric, _scale_max numeric,
  _criteria jsonb, _adjustments jsonb, _source text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); rid uuid; cur public.pitch_rubrics;
BEGIN
  IF _context NOT IN ('investor','mentor','hackathon','competition','general') THEN RAISE EXCEPTION 'Unknown evaluation context'; END IF;
  IF coalesce(btrim(_version), '') = '' OR char_length(_version) > 60 THEN RAISE EXCEPTION 'Give the rubric a version (60 characters at most)'; END IF;
  IF coalesce(btrim(_name), '') = '' THEN RAISE EXCEPTION 'Give the rubric a name'; END IF;
  IF coalesce(btrim(_source), '') = '' OR char_length(_source) < 3 THEN RAISE EXCEPTION 'Say where this rubric comes from (its source)'; END IF;
  IF _basis NOT IN ('cios_specification','official_rubric') THEN RAISE EXCEPTION 'The basis must be cios_specification or official_rubric'; END IF;
  IF _scale_min IS NULL OR _scale_max IS NULL OR _scale_max <= _scale_min THEN RAISE EXCEPTION 'The score scale needs a minimum below its maximum'; END IF;
  IF _adjustments IS NULL OR jsonb_typeof(_adjustments) <> 'object' THEN RAISE EXCEPTION 'Say whether the confidence modifier and the reality penalty apply'; END IF;
  IF _id IS NOT NULL THEN
    SELECT * INTO cur FROM public.pitch_rubrics WHERE id = _id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Rubric not found'; END IF;
    IF cur.status <> 'draft' THEN RAISE EXCEPTION 'Only a draft can be edited. Create a new version instead.'; END IF;
    UPDATE public.pitch_rubrics SET context = _context, version = _version, name = _name, basis = _basis, official_rubric_name = nullif(btrim(_official_rubric_name), ''),
      scale_min = _scale_min, scale_max = _scale_max, criteria = coalesce(_criteria, '[]'), adjustments = _adjustments, source = _source WHERE id = _id;
    rid := _id;
  ELSE
    INSERT INTO public.pitch_rubrics (context, version, name, basis, official_rubric_name, scale_min, scale_max, criteria, adjustments, source, created_by)
    VALUES (_context, _version, _name, _basis, nullif(btrim(_official_rubric_name), ''), _scale_min, _scale_max, coalesce(_criteria, '[]'), _adjustments, _source, uid) RETURNING id INTO rid;
  END IF;
  PERFORM public.admin_i_log('pitch_rubric.saved', 'pitch_rubric', rid::text, NULL, NULL, NULL, jsonb_build_object('context', _context, 'version', _version));
  RETURN rid;
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'A rubric with this context and version already exists. Use a new version.';
END $$;

CREATE OR REPLACE FUNCTION public.admin_pitch_rubric_activate(_id uuid, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); r public.pitch_rubrics; problem text; open_deps text; why text := public.admin_i_reason(_note, true);
BEGIN
  SELECT * INTO r FROM public.pitch_rubrics WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rubric not found'; END IF;
  IF r.status <> 'draft' THEN RAISE EXCEPTION 'Only a draft can be activated'; END IF;
  problem := public.pitch_rubric_problem(r.criteria, r.scale_min, r.scale_max, r.adjustments, r.basis, r.official_rubric_name);
  IF problem IS NOT NULL THEN RAISE EXCEPTION 'This rubric cannot be activated: %', problem; END IF;
  SELECT string_agg(dep_id, ', ' ORDER BY dep_id) INTO open_deps FROM public.pitch_context_dependencies WHERE context = r.context AND NOT resolved;
  IF open_deps IS NOT NULL THEN RAISE EXCEPTION 'This context is blocked by unresolved specification gaps: %. Mark each resolved first, after the missing definition has been approved.', open_deps; END IF;
  UPDATE public.pitch_rubrics SET status = 'retired', retired_at = now() WHERE context = r.context AND status = 'active';
  UPDATE public.pitch_rubrics SET status = 'active', approved_by = uid, approved_at = now(), approval_note = why WHERE id = _id;
  PERFORM public.admin_i_log('pitch_rubric.activated', 'pitch_rubric', _id::text, NULL, why, NULL, jsonb_build_object('context', r.context, 'version', r.version));
END $$;

-- retiring leaves the context with no active rubric ("Rubric configuration pending") until another version is activated; past results keep their own snapshot
CREATE OR REPLACE FUNCTION public.admin_pitch_rubric_retire(_id uuid, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public.pitch_rubrics; why text := public.admin_i_reason(_note, true);
BEGIN
  PERFORM public.admin_i_require();
  SELECT * INTO r FROM public.pitch_rubrics WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Rubric not found'; END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'Only an active rubric can be retired'; END IF;
  UPDATE public.pitch_rubrics SET status = 'retired', retired_at = now() WHERE id = _id;
  PERFORM public.admin_i_log('pitch_rubric.retired', 'pitch_rubric', _id::text, NULL, why, NULL, jsonb_build_object('context', r.context, 'version', r.version));
END $$;

CREATE OR REPLACE FUNCTION public.admin_pitch_rubric_delete_draft(_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.admin_i_require();
  DELETE FROM public.pitch_rubrics WHERE id = _id AND status = 'draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft can be deleted'; END IF;
  PERFORM public.admin_i_log('pitch_rubric.draft_deleted', 'pitch_rubric', _id::text, NULL, NULL, NULL, NULL);
END $$;

CREATE OR REPLACE FUNCTION public.admin_pitch_dependency_set(_context text, _dep text, _resolved boolean, _note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.admin_i_require(); why text := public.admin_i_reason(_note, true);
BEGIN
  UPDATE public.pitch_context_dependencies SET resolved = _resolved, resolved_by = CASE WHEN _resolved THEN uid END, resolved_at = CASE WHEN _resolved THEN now() END, resolution_note = CASE WHEN _resolved THEN why END
   WHERE context = _context AND dep_id = _dep;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown dependency'; END IF;
  PERFORM public.admin_i_log('pitch_dependency.' || CASE WHEN _resolved THEN 'resolved' ELSE 'reopened' END, 'pitch_dependency', _context || ':' || _dep, NULL, why, NULL, NULL);
END $$;

REVOKE ALL ON FUNCTION public.admin_pitch_rubrics_list(), public.admin_pitch_rubric_save(uuid,text,text,text,text,text,numeric,numeric,jsonb,jsonb,text),
  public.admin_pitch_rubric_activate(uuid,text), public.admin_pitch_rubric_retire(uuid,text), public.admin_pitch_rubric_delete_draft(uuid), public.admin_pitch_dependency_set(text,text,boolean,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_pitch_rubrics_list(), public.admin_pitch_rubric_save(uuid,text,text,text,text,text,numeric,numeric,jsonb,jsonb,text),
  public.admin_pitch_rubric_activate(uuid,text), public.admin_pitch_rubric_retire(uuid,text), public.admin_pitch_rubric_delete_draft(uuid), public.admin_pitch_dependency_set(text,text,boolean,text) TO authenticated;
REVOKE ALL ON FUNCTION public.pitch_rubric_problem(jsonb,numeric,numeric,jsonb,text,text), public.pitch_rubric_guard(), public.pitch_input_before_insert(), public.pitch_eval_guard() FROM PUBLIC, anon, authenticated;

-- ---- rate limit for the evaluation (a default an admin can tune in Usage Policies) ------------------------------------------------------
DO $$ BEGIN
  IF to_regclass('public.rate_limit_policies') IS NOT NULL THEN
    INSERT INTO public.rate_limit_policies (name, feature, scope, max_requests, window_seconds, burst_limit, daily_quota)
    VALUES ('pitch-evaluate (per user)', 'pitch-evaluate', 'user', 10, 3600, 3, 40) ON CONFLICT DO NOTHING;
  END IF;
END $$;
