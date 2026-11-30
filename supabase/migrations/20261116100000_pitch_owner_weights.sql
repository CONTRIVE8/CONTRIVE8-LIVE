-- Pitch Studio: the five evaluation contexts, loaded with the weights supplied by the project owner (2026-10-31).
--  1. Performance bands become OPTIONAL for qualitative (AI-scored 0-100) criteria. Quantitative criteria still need bands (a measured value has no score without them).
--  2. Seeds ONE DRAFT per context. Nothing is active: an administrator still has to Validate and Activate each one in Admin -> AI Control -> Pitch Studio Benchmarks.
--     Criteria named after a CIOS dimension (market, feasibility, differentiation, traction, team) take that dimension's score from the CIOS engine; every other criterion
--     is scored 0-100 by the AI from the pitch. 'Problem' criteria are AI-scored because CIOS Final does not define the Problem formula yet (GAP-01).
--     No bands, thresholds, confidence modifier or reality penalty are invented (both adjustments are off).
-- Idempotent: a context that already holds a configuration with this source marker is skipped. Non-destructive: existing configurations are untouched.
-- Rollback: DELETE FROM public.pitch_benchmark_configs WHERE source LIKE 'Owner-supplied weights%' AND status = 'draft';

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
    IF jsonb_typeof(c->'benchmarks') IS DISTINCT FROM 'object' THEN
      IF typ = 'quantitative' THEN e := array_append(e, format('"%s": add at least one performance band', cid)); END IF;
      CONTINUE;
    END IF;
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
    IF sets = 0 AND typ = 'quantitative' THEN e := array_append(e, format('"%s": add at least one performance band (for all stages or for a stage)', cid)); END IF;
  END LOOP;
  IF cios_n > 0 AND (_min IS DISTINCT FROM 0 OR _max IS DISTINCT FROM 100) THEN e := array_append(e, 'CIOS scores are on a 0-100 scale, so a configuration with CIOS-scored criteria must use the scale 0 to 100'); END IF;
  IF n < 1 THEN e := array_append(e, 'Enable at least one criterion'); END IF;
  IF n > 30 THEN e := array_append(e, 'A configuration can have at most 30 enabled criteria'); END IF;
  IF n >= 1 AND abs(total - 1) > 0.000000001 THEN e := array_append(e, format('Enabled weights add up to %s%%, not 100%%', round(total * 100, 4))); END IF;
  RETURN e;
END $$;

DO $seed$
DECLARE ver text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.pitch_benchmark_configs WHERE context = 'investor' AND source LIKE 'Owner-supplied weights%') THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:investor'));
  SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = 'investor' AND version ~ '^v[0-9]+$';
  INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, status)
  VALUES ('investor', coalesce(ver, 'v1'), 'Investor Evaluation - investment readiness', 'cios_specification', 0, 100, '[{"id":"problem_market_need","name":"Problem & Market Need","description":"Assess: Problem & Market Need.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"solution_value_proposition","name":"Solution & Value Proposition","description":"Assess: Solution & Value Proposition.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"market_opportunity_growth","name":"Market Opportunity & Growth","description":"Assess: Market Opportunity & Growth.","enabled":true,"category":"startup_quality","dimension":"market","weight":0.15,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"business_model_revenue_potential","name":"Business Model & Revenue Potential","description":"Assess: Business Model & Revenue Potential.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.15,"type":"qualitative","benchmarks":{}},{"id":"traction_market_validation","name":"Traction & Market Validation","description":"Assess: Traction & Market Validation.","enabled":true,"category":"startup_quality","dimension":"traction","weight":0.15,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"competitive_advantage_differentiation","name":"Competitive Advantage & Differentiation","description":"Assess: Competitive Advantage & Differentiation.","enabled":true,"category":"startup_quality","dimension":"differentiation","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"technical_operational_feasibility","name":"Technical & Operational Feasibility","description":"Assess: Technical & Operational Feasibility.","enabled":true,"category":"startup_quality","dimension":"feasibility","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"team_execution_capability","name":"Team & Execution Capability","description":"Assess: Team & Execution Capability.","enabled":true,"category":"startup_quality","dimension":"team","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"financial_projections_investment_readine","name":"Financial Projections & Investment Readiness","description":"Assess: Financial Projections & Investment Readiness.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}}]'::jsonb, '{"confidenceModifier":false,"realityPenalty":false}'::jsonb,
          'Owner-supplied weights (2026-10-31); AI-scored 0-100 without bands; CIOS dimensions read from the CIOS engine', 'weighted_sum_v1', 'draft');
END $seed$;

DO $seed$
DECLARE ver text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.pitch_benchmark_configs WHERE context = 'mentor' AND source LIKE 'Owner-supplied weights%') THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:mentor'));
  SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = 'mentor' AND version ~ '^v[0-9]+$';
  INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, status)
  VALUES ('mentor', coalesce(ver, 'v1'), 'Mentor Evaluation - founder development', 'cios_specification', 0, 100, '[{"id":"problem_clarity_validation","name":"Problem Clarity & Validation","description":"Assess: Problem Clarity & Validation.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"solution_quality_value_proposition","name":"Solution Quality & Value Proposition","description":"Assess: Solution Quality & Value Proposition.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"market_understanding","name":"Market Understanding","description":"Assess: Market Understanding.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"customer_validation_evidence","name":"Customer Validation & Evidence","description":"Assess: Customer Validation & Evidence.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.15,"type":"qualitative","benchmarks":{}},{"id":"technical_business_feasibility","name":"Technical & Business Feasibility","description":"Assess: Technical & Business Feasibility.","enabled":true,"category":"startup_quality","dimension":"feasibility","weight":0.15,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"execution_strategy_roadmap","name":"Execution Strategy & Roadmap","description":"Assess: Execution Strategy & Roadmap.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.15,"type":"qualitative","benchmarks":{}},{"id":"founder_team_capabilities","name":"Founder & Team Capabilities","description":"Assess: Founder & Team Capabilities.","enabled":true,"category":"startup_quality","dimension":"team","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"risk_identification_assumption_testing","name":"Risk Identification & Assumption Testing","description":"Assess: Risk Identification & Assumption Testing.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"pitch_clarity_communication","name":"Pitch Clarity & Communication","description":"Assess: Pitch Clarity & Communication.","enabled":true,"category":"pitch_presentation","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}}]'::jsonb, '{"confidenceModifier":false,"realityPenalty":false}'::jsonb,
          'Owner-supplied weights (2026-10-31); AI-scored 0-100 without bands; CIOS dimensions read from the CIOS engine', 'weighted_sum_v1', 'draft');
END $seed$;

DO $seed$
DECLARE ver text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.pitch_benchmark_configs WHERE context = 'startup' AND source LIKE 'Owner-supplied weights%') THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:startup'));
  SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = 'startup' AND version ~ '^v[0-9]+$';
  INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, status)
  VALUES ('startup', coalesce(ver, 'v1'), 'Startup Evaluation - overall startup quality', 'cios_specification', 0, 100, '[{"id":"problem_customer_need","name":"Problem & Customer Need","description":"Assess: Problem & Customer Need.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.15,"type":"qualitative","benchmarks":{}},{"id":"solution_value_proposition","name":"Solution & Value Proposition","description":"Assess: Solution & Value Proposition.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"market_opportunity","name":"Market Opportunity","description":"Assess: Market Opportunity.","enabled":true,"category":"startup_quality","dimension":"market","weight":0.15,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"business_model_revenue_viability","name":"Business Model & Revenue Viability","description":"Assess: Business Model & Revenue Viability.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"technical_operational_feasibility","name":"Technical & Operational Feasibility","description":"Assess: Technical & Operational Feasibility.","enabled":true,"category":"startup_quality","dimension":"feasibility","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"innovation_differentiation","name":"Innovation & Differentiation","description":"Assess: Innovation & Differentiation.","enabled":true,"category":"startup_quality","dimension":"differentiation","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"traction_validation","name":"Traction & Validation","description":"Assess: Traction & Validation.","enabled":true,"category":"startup_quality","dimension":"traction","weight":0.15,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"team_execution_capability","name":"Team & Execution Capability","description":"Assess: Team & Execution Capability.","enabled":true,"category":"startup_quality","dimension":"team","weight":0.1,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"scalability_long_term_potential","name":"Scalability & Long-term Potential","description":"Assess: Scalability & Long-term Potential.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}}]'::jsonb, '{"confidenceModifier":false,"realityPenalty":false}'::jsonb,
          'Owner-supplied weights (2026-10-31); AI-scored 0-100 without bands; CIOS dimensions read from the CIOS engine', 'weighted_sum_v1', 'draft');
END $seed$;

DO $seed$
DECLARE ver text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.pitch_benchmark_configs WHERE context = 'hackathon' AND source LIKE 'Owner-supplied weights%') THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:hackathon'));
  SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = 'hackathon' AND version ~ '^v[0-9]+$';
  INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, status)
  VALUES ('hackathon', coalesce(ver, 'v1'), 'Hackathon Evaluation - hackathon judging', 'cios_specification', 0, 100, '[{"id":"problem_relevance_significance","name":"Problem Relevance & Significance","description":"Assess: Problem Relevance & Significance.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.15,"type":"qualitative","benchmarks":{}},{"id":"innovation_originality","name":"Innovation & Originality","description":"Assess: Innovation & Originality.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.2,"type":"qualitative","benchmarks":{}},{"id":"technical_implementation","name":"Technical Implementation","description":"Assess: Technical Implementation.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.2,"type":"qualitative","benchmarks":{}},{"id":"feasibility_practicality","name":"Feasibility & Practicality","description":"Assess: Feasibility & Practicality.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"impact_potential_benefits","name":"Impact & Potential Benefits","description":"Assess: Impact & Potential Benefits.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.15,"type":"qualitative","benchmarks":{}},{"id":"prototype_demonstration_quality","name":"Prototype & Demonstration Quality","description":"Assess: Prototype & Demonstration Quality.","enabled":true,"category":"pitch_presentation","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"teamwork_execution","name":"Teamwork & Execution","description":"Assess: Teamwork & Execution.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}},{"id":"pitch_presentation","name":"Pitch & Presentation","description":"Assess: Pitch & Presentation.","enabled":true,"category":"pitch_presentation","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}}]'::jsonb, '{"confidenceModifier":false,"realityPenalty":false}'::jsonb,
          'Owner-supplied weights (2026-10-31); AI-scored 0-100 without bands; CIOS dimensions read from the CIOS engine', 'weighted_sum_v1', 'draft');
END $seed$;

DO $seed$
DECLARE ver text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.pitch_benchmark_configs WHERE context = 'general' AND source LIKE 'Owner-supplied weights%') THEN RETURN; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('pitch_benchmark_version:general'));
  SELECT 'v' || (coalesce(max(substr(version, 2)::int), 0) + 1) INTO ver FROM public.pitch_benchmark_configs WHERE context = 'general' AND version ~ '^v[0-9]+$';
  INSERT INTO public.pitch_benchmark_configs (context, version, name, basis, scale_min, scale_max, criteria, adjustments, source, scoring_rule, status)
  VALUES ('general', coalesce(ver, 'v1'), 'General Evaluation - balanced assessment', 'cios_specification', 0, 100, '[{"id":"problem_customer_need","name":"Problem & Customer Need","description":"Assess: Problem & Customer Need.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.12,"type":"qualitative","benchmarks":{}},{"id":"solution_value_proposition","name":"Solution & Value Proposition","description":"Assess: Solution & Value Proposition.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.12,"type":"qualitative","benchmarks":{}},{"id":"market_opportunity","name":"Market Opportunity","description":"Assess: Market Opportunity.","enabled":true,"category":"startup_quality","dimension":"market","weight":0.12,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"technical_business_feasibility","name":"Technical & Business Feasibility","description":"Assess: Technical & Business Feasibility.","enabled":true,"category":"startup_quality","dimension":"feasibility","weight":0.12,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"innovation_differentiation","name":"Innovation & Differentiation","description":"Assess: Innovation & Differentiation.","enabled":true,"category":"startup_quality","dimension":"differentiation","weight":0.12,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"traction_validation","name":"Traction & Validation","description":"Assess: Traction & Validation.","enabled":true,"category":"startup_quality","dimension":"traction","weight":0.12,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"business_model_sustainability","name":"Business Model & Sustainability","description":"Assess: Business Model & Sustainability.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.1,"type":"qualitative","benchmarks":{}},{"id":"team_execution_capability","name":"Team & Execution Capability","description":"Assess: Team & Execution Capability.","enabled":true,"category":"startup_quality","dimension":"team","weight":0.08,"type":"qualitative","benchmarks":{},"source":"cios"},{"id":"pitch_clarity_storytelling","name":"Pitch Clarity & Storytelling","description":"Assess: Pitch Clarity & Storytelling.","enabled":true,"category":"pitch_presentation","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}},{"id":"impact_scalability","name":"Impact & Scalability","description":"Assess: Impact & Scalability.","enabled":true,"category":"startup_quality","dimension":null,"weight":0.05,"type":"qualitative","benchmarks":{}}]'::jsonb, '{"confidenceModifier":false,"realityPenalty":false}'::jsonb,
          'Owner-supplied weights (2026-10-31); AI-scored 0-100 without bands; CIOS dimensions read from the CIOS engine', 'weighted_sum_v1', 'draft');
END $seed$;

