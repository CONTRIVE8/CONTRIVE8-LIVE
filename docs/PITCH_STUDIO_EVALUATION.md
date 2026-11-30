# Pitch Studio — benchmark evaluation

Pitch Studio scores a founder's pitch against a **benchmark configuration** that an administrator supplies in **Admin → AI Control → Pitch Studio benchmarks**. It is independent of Idea Validation (separate weights, separate engine, separate tables). There is no separate "Pitch Rubrics" page any more.

**No weights, criteria or thresholds are built in.** A context is unavailable to students until a validated configuration is activated.

## Contexts
Investor, Mentor, Startup, Hackathon, General — each has its own configuration, versions and activation. (`competition` survives only as a legacy value on old rows.) Stages: Idea, Pre-seed, Seed, Early, Growth.

## Configuration (`pitch_benchmark_configs`)
`context, version, name, status, scale_min/max, criteria[], adjustments{confidenceModifier,realityPenalty}, source, scoring_rule ('weighted_sum_v1'), validated_at/by, approved_at/by/note, supersedes_id`.
Each criterion: `id, name, description, enabled, category (startup_quality | pitch_presentation), dimension (CIOS: problem, solution, market, team, traction, … or null), weight, type (qualitative | quantitative), instructions, evidenceRequirements, metricName/metricUnit, benchmarks{all|idea|pre_seed|seed|early|growth: bands[]}`.
Each band: `label, min, max, score (quantitative), description, evidence, guidance, conditions`.

## Lifecycle
Draft → Validated → Active → Archived. Only a validated version can be activated; one active per context (the previous one is archived); an active/archived version is frozen — "New draft from active" creates the next version; a version referenced by an evaluation cannot be deleted. Every change goes through an audited admin RPC (`admin_benchmark_*`).

## Architecture: two layers (decision)
**Layer 1 - CIOS core benchmark engine** (`src/lib/cios/*`, formula `cios-formula-v2`, benchmarks `cios-spec-v1`). Every formula, band, table and weight that CIOS Final defines lives here as version-controlled code. Administrators do not re-enter any of it and cannot edit it (AI Control shows it read-only, with versions, framework weights and the open specification gaps). Where CIOS Final is silent (see `SPEC_GAPS`, e.g. GAP-01 Problem formula) the engine returns "not defined"; nothing is invented and no other stage's table is reused.

**Layer 2 - Pitch Studio benchmarks** (AI Control -> Pitch Studio benchmarks). Per context (Investor, Mentor, Startup, Hackathon, General) the administrator sets criteria, weights, extra pitch-quality criteria, audience expectations, bands and the approved adjustment switches, with versions and activation.

Integration rules, as implemented:
1. A criterion has a **score source**. `CIOS Final` (the criterion names a CIOS dimension) takes its number from the student's saved `cios_evaluations` row; the admin only supplies its weight and how bands describe it; the AI never scores it. `Pitch Studio rubric` criteria are scored from the pitch by the AI against the admin's bands.
2. `pitchEngine.ts` contains no CIOS formula, weight, band or the 0.7/0.3 modifier. The confidence modifier and reality penalty are read from the saved CIOS result and applied once, only if the configuration enables them.
3. Changing Pitch Studio weights never touches CIOS weights; context weights are applied only at Layer 2.
4. Startup Quality (includes CIOS-sourced criteria) and Pitch Presentation Quality stay separate category scores.
5. Every evaluation records both versions: the Pitch Studio configuration (id, version, snapshot) and the CIOS evaluation id, formula, benchmark and framework versions plus a snapshot (`cios_*` columns). Old evaluations keep them; deleting a CIOS evaluation only clears the link.
6. **No number is produced** unless the CIOS prerequisites are met: a saved CIOS evaluation for the pitch's idea, the current CIOS formula version, each used dimension COMPLETE with a score, and (if enabled) a confidence modifier / reality status. `pitch-evaluate` answers 409 `cios_pending` with the list before any AI call or saved row; the student screen shows the same list and disables Run.
7. Activating a configuration that uses a CIOS dimension CIOS Final does not define yet is blocked by the dependency `dimension:<dim>` (seeded: `dimension:problem` -> GAP-01).

## Scoring (pure, deterministic, server-side)
`supabase/functions/_shared/pitchEngine.ts` (`pitch-engine-v3`), also imported by the app for the admin live checks only.
raw = Σ weight × criterion score over enabled criteria; quantitative criteria take the score of the band containing the measured `metric_value`; qualitative criteria use the AI score inside the scale (never clamped). The CIOS confidence modifier (`0.7 + 0.3·c/100`) and reality penalty apply once, only if the configuration says so, and only if their CIOS dependencies are resolved. Missing evidence withholds the score (`incomplete`), never 0. Startup Quality and Pitch Presentation Quality subtotals are reported separately. The frontend never computes a score.

## CIOS dependencies (gate activation)
`GAP-01` Problem formula, `GAP-02` impact bands, `GAP-05` non-Seed customer tables, `GAP-07` confidence/consistency producer, `REALITY-INPUT`. Investor stays blocked until its gaps are resolved; the confidence/reality adjustments are blocked by `adjustment:confidence` / `adjustment:reality`. Resolving one needs a note and is audited.

## Student flow
Student → CONTRIVER AI → Pitch Studio: context (from the backend) → stage → pitch → read-only benchmark → run. `pitch-evaluate` returns HTTP 409 `benchmark_pending` **before any AI call** if no active valid configuration exists. Results store the exact version, a snapshot, the stage and category scores, so history always shows the version used. Comparison is flagged "not controlled" when versions/stage/weights differ; different contexts are not compared.

## Improve & Regenerate Pitch
`pitch-regenerate` rewrites a pitch from the evaluation's feedback without inventing facts (placeholders and "evidence needed" instead; numbers not stated by the founder are detected and flagged) and saves nothing. The client saves a new version under RLS (`pitch_inputs.kind='improved'`, linked by `root_id/version_no`, filled by a database trigger); the original is never overwritten. Re-evaluate runs in the same context and stage with the currently active configuration; a changed benchmark version is disclosed. Improvement is never guaranteed.

## Security
Admin RPCs are `SECURITY DEFINER` with an admin check; students/mentors can only read the active configuration (RLS); evaluations and pitches are private to their owner; no service key in the frontend; rate limit policy `pitch-regenerate` (10/h).

## Migrations
`20261112100000`, `20261113100000`, then `20261114100000` (renames `pitch_rubrics` to `pitch_benchmark_configs`, adds versioning), then `20261115100000` (CIOS layer link: `cios_*` columns on `pitch_evaluations`, `source` validation, `dimension:*` dependencies, activation check). All idempotent and non-destructive. `20261115100000` needs the CIOS migrations (`cios_evaluations`) already applied.

## Owner-supplied weights (migration `20261116100000`)
The five contexts are loaded as **drafts** with the weights supplied by the project owner (each adds to 100%): Investor (9 criteria), Mentor (9), Startup (9), Hackathon (8), General (10). Nothing is active: an administrator must Validate and Activate each one.
- **Scoring:** criteria have no performance bands; the AI scores each 0-100 from evidence in the pitch. Bands are optional for qualitative criteria (still required for quantitative ones) and can be added in the editor later.
- **CIOS-scored criteria** (name matches a CIOS dimension): Market, Feasibility, Differentiation, Traction, Team. Investor: market, traction, differentiation, feasibility, team. Mentor: feasibility, team. Startup and General: market, feasibility, differentiation, traction, team. Hackathon: none. **Problem criteria are AI-scored** because CIOS Final does not define the Problem formula yet (GAP-01).
- Both adjustments (confidence modifier, reality penalty) are off: no input for them has been specified.
- A hackathon with an official judging rubric: an administrator creates a new Hackathon version in the editor with that rubric (basis "official rubric"). Per-hackathon rubrics selected at run time are not built.
