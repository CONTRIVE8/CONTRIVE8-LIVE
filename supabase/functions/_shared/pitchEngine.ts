// Pitch Studio benchmark engine (v2). Pure functions only: no imports, no Deno or browser APIs, so the SAME file runs in the edge functions
// (which score and save) and in the app's tests / screens (which only display and help validate).
//
// What this file does NOT contain, on purpose:
//   * no criteria, no weights, no bands, no scale. Those are DATA: an admin-approved benchmark configuration loaded from the database
//     (pitch_benchmark_configs, status "active"). With none active the answer is "benchmark_pending" and no number is produced. No fallback.
//   * no scoring done by the AI. The AI supplies per-criterion assessments (a score on the scale, or a measured value for quantitative
//     criteria, plus evidence); this file validates them, maps them onto the admin's bands and does the arithmetic.
//
// Arithmetic (it is the CIOS framework formula, spec "FRAMEWORK SCORE" and "FinalScore"; nothing is invented):
//   score_i  = qualitative : the AI's score on the scale (must lie inside the scale, never clamped)
//              quantitative: the score of the admin's band that contains the measured value (the AI does not choose the score)
//   raw      = sum(weight_i x score_i) over ENABLED criteria     weights add up to 1, never redistributed (decision D-10)
//   modifier = the CIOS confidence modifier READ from the user's saved CIOS evaluation (never recomputed here)   only if confidenceModifier = true
//   penalty  = the CIOS reality penalty READ from that evaluation                                               only if realityPenalty = true
//   adjusted = max(0, raw x modifier - penalty)                  each adjustment applied once, only if the configuration says so
//   final    = adjusted if the configuration has adjustments, otherwise raw
// TWO LAYERS, never mixed:
//   Layer 1 = CIOS Final (src/lib/cios/engine.ts). Its formulas, bands and weights are version-controlled code. A criterion whose source is "cios"
//             takes its score from the saved CIOS evaluation's dimension result; this file contains NO CIOS formula and no CIOS band table.
//   Layer 2 = the administrator's Pitch Studio configuration: which criteria, their weights at THIS layer, interpretation bands, AI-assessed
//             pitch-quality criteria. Changing a weight here never changes a CIOS weight.
// Startup quality and pitch presentation are reported separately: category score = sum(w x s) / sum(w) within the category.
// A criterion with no usable score withholds the whole score (status "incomplete"); a missing number is never turned into 0.

export const PITCH_ENGINE_VERSION = "pitch-engine-v3";

export type ContextId = "investor" | "mentor" | "startup" | "hackathon" | "general";
export const CONTEXT_IDS: readonly ContextId[] = ["investor", "mentor", "startup", "hackathon", "general"];
/** Contexts that exist only on results saved before the restructure. They cannot be configured or evaluated any more. */
export const LEGACY_CONTEXT_IDS = ["competition"] as const;

export type Stage = "idea" | "pre_seed" | "seed" | "early" | "growth";
export const STAGES: readonly { id: Stage; label: string }[] = [
  { id: "idea", label: "Idea" }, { id: "pre_seed", label: "Pre-seed" }, { id: "seed", label: "Seed" },
  { id: "early", label: "Early-stage" }, { id: "growth", label: "Growth-stage" },
];
export const STAGE_IDS: readonly Stage[] = STAGES.map((s) => s.id);
export const stageLabel = (id: string | null | undefined): string => STAGES.find((s) => s.id === id)?.label ?? "Not specified";

export type Category = "startup_quality" | "pitch_presentation";
export const CATEGORIES: readonly { id: Category; label: string; blurb: string }[] = [
  { id: "startup_quality", label: "Startup Quality", blurb: "How strong the business itself is" },
  { id: "pitch_presentation", label: "Pitch Presentation Quality", blurb: "How well the pitch communicates it" },
];
export const categoryLabel = (id: string): string => CATEGORIES.find((c) => c.id === id)?.label ?? id;

/** The six CIOS dimensions a criterion may be tied to (a criterion may also have none). */
export type Dimension = "problem" | "market" | "feasibility" | "differentiation" | "traction" | "team";
export const DIMENSIONS: readonly { id: Dimension; label: string }[] = [
  { id: "problem", label: "Problem" }, { id: "market", label: "Market" }, { id: "feasibility", label: "Feasibility" },
  { id: "differentiation", label: "Differentiation" }, { id: "traction", label: "Traction" }, { id: "team", label: "Team" },
];

export interface PitchContextInfo {
  id: ContextId; label: string; short: string; purpose: string;
  /** Areas the evaluator keeps in mind for the written feedback. A lens for reading, NOT criteria and NOT weights. */
  lens: string[];
  /** What the admin must supply before this context can produce a score. */
  needs: string[];
  /** Specification dependencies that must be resolved before a configuration may be activated (enforced by the database). */
  dependencies: { id: string; description: string }[];
}

const CONFIG_NEEDS = [
  "The criteria for this context (name, description, category, evaluation instructions, evidence requirements)",
  "A weight for every enabled criterion, adding up to exactly 100%",
  "Performance bands for every criterion (thresholds, and the score each band gives for quantitative criteria)",
  "The score scale, and whether the CIOS confidence modifier and the reality penalty apply",
  "The source of the benchmarks and who approved them",
];

export const PITCH_CONTEXTS: readonly PitchContextInfo[] = [
  { id: "investor", label: "Investor", short: "Investment readiness",
    purpose: "How an investor would read the pitch: is it ready for investment?",
    lens: ["Market opportunity", "Business model", "Traction", "Scalability", "Competitive differentiation", "Financial viability", "Investment readiness"],
    needs: [...CONFIG_NEEDS,
      "GAP-01: the Problem dimension formula (only Pain Severity is defined)",
      "GAP-02: impact bands (financial, time, productivity) that Pain Severity needs",
      "GAP-05: customer-benchmark tables for stages other than Seed",
      "GAP-07: a producer of independent analyses so Consistency and Confidence can be calculated"],
    dependencies: [
      { id: "GAP-01", description: "Problem dimension formula is not defined in the CIOS specification" },
      { id: "GAP-02", description: "Impact bands (financial, time, productivity) are not defined" },
      { id: "GAP-05", description: "Customer tables for stages other than Seed are not defined" },
      { id: "GAP-07", description: "No producer of independent analyses, so Consistency and Confidence cannot be calculated" },
    ] },
  { id: "mentor", label: "Mentor", short: "Founder development",
    purpose: "How a mentor would read the pitch: where is the founder strong, and what should they do next?",
    lens: ["Problem clarity", "Solution quality", "Assumptions", "Execution feasibility", "Validation gaps", "The founder's next steps"],
    needs: CONFIG_NEEDS, dependencies: [] },
  { id: "startup", label: "Startup", short: "Startup panels",
    purpose: "How a startup competition or accelerator panel would read the pitch.",
    lens: ["Problem significance", "Originality", "Market opportunity", "Validation", "Business viability", "Presentation quality"],
    needs: CONFIG_NEEDS, dependencies: [] },
  { id: "hackathon", label: "Hackathon", short: "Judging rubric",
    purpose: "How hackathon judges would read the pitch against a judging rubric.",
    lens: ["Innovation", "Problem relevance", "Feasibility", "Technical execution", "Impact", "Demonstration quality"],
    needs: [...CONFIG_NEEDS, "CIOS section 10.4: an approved, versioned Hackathon framework specification. The Hackathon framework in CIOS is registered but inactive (GAP-08)"],
    dependencies: [] },
  { id: "general", label: "General", short: "Balanced assessment",
    purpose: "A balanced reading of the pitch using the core CIOS criteria.",
    lens: ["Problem", "Solution", "Market", "Differentiation", "Traction", "Team", "Feasibility"],
    needs: CONFIG_NEEDS, dependencies: [] },
];
export const getContext = (id: string): PitchContextInfo | null => PITCH_CONTEXTS.find((c) => c.id === id) ?? null;
/** Label for any context id, including the legacy one that old results may still carry. */
export const contextLabel = (id: string | null | undefined): string => getContext(id ?? "")?.label ?? (id === "competition" ? "Startup Competition (legacy)" : id ?? "");

// ---- benchmark configuration -------------------------------------------------------------------------------------------------
export interface Band {
  label: string; min: number; max: number;
  /** Quantitative bands only: the score this band gives (on the configuration's scale). */
  score?: number | null;
  description?: string; evidence?: string; guidance?: string; conditions?: string;
}
export type BandKey = "all" | Stage;
/** Where a criterion's score comes from. "cios": the canonical CIOS engine (via the saved CIOS evaluation). "pitch": the administrator's Pitch Studio rubric, assessed by the AI against the admin's bands. */
export type CriterionSource = "pitch" | "cios";
export const SOURCE_LABELS: Record<CriterionSource, { label: string; short: string; blurb: string }> = {
  cios: { label: "CIOS Final", short: "CIOS", blurb: "Score calculated by the canonical CIOS engine from your saved CIOS evaluation. Not editable here." },
  pitch: { label: "Pitch Studio rubric", short: "Rubric", blurb: "Criterion approved by the administrator for Pitch Studio; the AI assesses the pitch against the administrator's bands." },
};
export const sourceOf = (c: { source?: string | null }): CriterionSource => (c?.source === "cios" ? "cios" : "pitch");
export interface BenchmarkCriterion {
  id: string;
  /** Default "pitch". A "cios" criterion must name a CIOS dimension; its score is that dimension's score in the user's saved CIOS evaluation. */
  source?: CriterionSource; name: string; description: string; enabled: boolean; category: Category; dimension: Dimension | null;
  /** Share of the final score, 0..1 (shown to people as a percentage). Disabled criteria are not weighted. */
  weight: number;
  instructions?: string; evidenceRequirements?: string;
  type: "qualitative" | "quantitative"; metric?: { name: string; unit?: string } | null;
  /** Performance bands: "all" applies to every stage unless that stage has its own set. */
  benchmarks: Partial<Record<BandKey, Band[]>>;
}
export interface BenchmarkAdjustments { confidenceModifier: boolean; realityPenalty: boolean }
export interface BenchmarkConfig {
  id?: string; context: ContextId; version: string; name: string; status?: string;
  scaleMin: number; scaleMax: number; criteria: BenchmarkCriterion[]; adjustments: BenchmarkAdjustments; source: string; scoringRule?: string;
}

const EPS = 1e-9;
const ID_RE = /^[a-z][a-z0-9_]{1,40}$/;
const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const BAND_KEYS: readonly string[] = ["all", ...STAGE_IDS];

/** The bands that apply at a stage: the stage's own set if it has one, otherwise the "all stages" set, otherwise none. */
export function bandsFor(c: Pick<BenchmarkCriterion, "benchmarks"> & { type?: string }, stage: Stage | null | undefined): { key: BandKey; bands: Band[] } | null {
  const own = stage ? c.benchmarks?.[stage] : undefined;
  if (Array.isArray(own) && own.length) return { key: stage as Stage, bands: own };
  const all = c.benchmarks?.all;
  if (Array.isArray(all) && all.length) return { key: "all", bands: all };
  // A qualitative criterion may have no performance bands at all: it is then scored directly on the scale. (A quantitative one cannot: a measured value has no score without bands.)
  const anyBands = Object.values(c.benchmarks ?? {}).some((b) => Array.isArray(b) && b.length);
  if (c.type === "qualitative" && !anyBands) return { key: "all", bands: [] };
  return null;
}
/** The band containing the value: min <= value < max, with the top of the highest band included. */
export function bandFor(bands: Band[], value: number): Band | null {
  if (!fin(value) || !bands.length) return null;
  const sorted = [...bands].sort((a, b) => a.min - b.min);
  const top = Math.max(...sorted.map((b) => b.max));
  return sorted.find((b) => value >= b.min && (value < b.max || (value === b.max && b.max === top))) ?? null;
}

/** Every reason the configuration cannot be activated (the database runs the same rules and is the final judge). Empty = valid. */
export function validateBenchmark(r: BenchmarkConfig | null | undefined): string[] {
  const e: string[] = [];
  if (!r || typeof r !== "object") return ["No configuration"];
  if (!CONTEXT_IDS.includes(r.context)) e.push(`Unknown evaluation context "${String(r.context)}"`);
  if (!r.version?.trim()) e.push("The configuration has no version");
  if (!r.name?.trim()) e.push("The configuration has no name");
  if (!r.source?.trim() || r.source.trim().length < 3) e.push("Say where these benchmarks come from and who approved them (source)");
  if (r.scoringRule != null && r.scoringRule !== "weighted_sum_v1") e.push("The scoring rule must be weighted_sum_v1 (the only approved rule)");
  if (!fin(r.scaleMin) || !fin(r.scaleMax) || r.scaleMax <= r.scaleMin) e.push("The score scale needs a minimum below its maximum");
  if (!r.adjustments || typeof r.adjustments.confidenceModifier !== "boolean" || typeof r.adjustments.realityPenalty !== "boolean") e.push("Say whether the confidence modifier and the reality penalty apply (yes or no for each)");
  else if ((r.adjustments.confidenceModifier || r.adjustments.realityPenalty) && (r.scaleMin !== 0 || r.scaleMax !== 100)) e.push("The CIOS confidence modifier and reality penalty are defined on a 0-100 scale, so the scale must be 0 to 100");
  const cs = Array.isArray(r.criteria) ? r.criteria : [];
  const seen = new Set<string>(); let sum = 0; let enabled = 0; let ciosN = 0; const ciosDims = new Set<string>();
  for (const c of cs) {
    if (!c || typeof c.id !== "string" || !ID_RE.test(c.id)) { e.push(`Criterion id "${String(c?.id)}" must be lower-case letters, digits and underscores, starting with a letter`); continue; }
    if (seen.has(c.id)) e.push(`Criterion id "${c.id}" is used twice`); seen.add(c.id);
    if (!c.name?.trim()) e.push(`"${c.id}": add a name`);
    if (!c.description?.trim()) e.push(`"${c.id}": add a description`);
    if (typeof c.enabled !== "boolean") { e.push(`"${c.id}": say whether it is enabled`); continue; }
    if (c.category !== "startup_quality" && c.category !== "pitch_presentation") e.push(`"${c.id}": choose startup quality or pitch presentation`);
    if (c.dimension != null && !DIMENSIONS.some((d) => d.id === c.dimension)) e.push(`"${c.id}": the CIOS dimension must be problem, market, feasibility, differentiation, traction or team`);
    if (c.source != null && c.source !== "pitch" && c.source !== "cios") { e.push(`"${c.id}": the score source must be the CIOS engine or the Pitch Studio rubric`); continue; }
    if (!fin(c.weight)) { e.push(`"${c.id}": the weight must be a number`); continue; }
    if (c.weight < 0 || c.weight > 1) { e.push(`"${c.id}": the weight must be between 0 and 100%`); continue; }
    if (!c.enabled) continue;
    enabled += 1; sum += c.weight;
    if (c.source === "cios") {
      ciosN += 1;
      if (!c.dimension) e.push(`"${c.id}": a CIOS-scored criterion must name its CIOS dimension`);
      else if (ciosDims.has(c.dimension)) e.push(`"${c.id}": the CIOS ${c.dimension} dimension is already used by another criterion`); else ciosDims.add(c.dimension);
      if (c.category !== "startup_quality") e.push(`"${c.id}": a CIOS-scored criterion measures the startup itself, so its category must be startup quality`);
      if (c.type !== "qualitative") e.push(`"${c.id}": a CIOS-scored criterion takes its score from CIOS; its bands only describe the score, so it must not be quantitative`);
    }
    if (c.weight <= 0) e.push(`"${c.id}": an enabled criterion needs a weight above 0`);
    if (c.type !== "qualitative" && c.type !== "quantitative") { e.push(`"${c.id}": choose a qualitative or quantitative benchmark`); continue; }
    if (c.type === "quantitative" && !c.metric?.name?.trim()) e.push(`"${c.id}": a quantitative benchmark needs the name of the metric it measures`);
    let sets = 0;
    for (const [k, bands] of Object.entries(c.benchmarks ?? {})) {
      if (!BAND_KEYS.includes(k)) { e.push(`"${c.id}": unknown stage "${k}"`); continue; }
      if (!Array.isArray(bands) || !bands.length) continue;
      sets += 1; let bad = false;
      for (const b of bands) {
        if (!b || !b.label?.trim()) { e.push(`"${c.id}" (${k}): every band needs a label`); bad = true; continue; }
        if (!fin(b.min) || !fin(b.max)) { e.push(`"${c.id}" (${k}) band "${b.label}": minimum and maximum must be numbers`); bad = true; continue; }
        if (b.max <= b.min) { e.push(`"${c.id}" (${k}) band "${b.label}": the maximum must be above the minimum`); bad = true; }
        if (c.type === "qualitative" && fin(r.scaleMin) && fin(r.scaleMax) && (b.min < r.scaleMin || b.max > r.scaleMax)) { e.push(`"${c.id}" (${k}) band "${b.label}": thresholds must stay inside the score scale ${r.scaleMin} to ${r.scaleMax}`); bad = true; }
        if (c.type === "quantitative") {
          if (!fin(b.score)) { e.push(`"${c.id}" (${k}) band "${b.label}": set the score this band gives`); bad = true; }
          else if (fin(r.scaleMin) && fin(r.scaleMax) && (b.score < r.scaleMin || b.score > r.scaleMax)) { e.push(`"${c.id}" (${k}) band "${b.label}": the score must be inside the scale ${r.scaleMin} to ${r.scaleMax}`); bad = true; }
        }
      }
      if (!bad) {
        const sorted = [...bands].sort((a, b) => a.min - b.min); let prev: number | null = null;
        for (const b of sorted) { if (prev != null && b.min < prev) e.push(`"${c.id}" (${k}): the band "${b.label}" overlaps an earlier band`); prev = Math.max(prev ?? b.max, b.max); }
      }
    }
    if (!sets && c.type === "quantitative") e.push(`"${c.id}": add at least one performance band (for all stages or for a stage)`);
  }
  if (ciosN > 0 && (r.scaleMin !== 0 || r.scaleMax !== 100)) e.push("CIOS scores are on a 0-100 scale, so a configuration with CIOS-scored criteria must use the scale 0 to 100");
  if (enabled < 1) e.push("Enable at least one criterion");
  if (enabled > 30) e.push("A configuration can have at most 30 enabled criteria");
  if (enabled >= 1 && Math.abs(sum - 1) > EPS) e.push(`Enabled weights add up to ${(sum * 100).toFixed(4)}%, not 100%`);
  return e;
}

/** Open specification dependencies that stop this configuration being activated (mirrors the database check). */
export function blockingDependencies(cfg: Pick<BenchmarkConfig, "context" | "adjustments"> & { criteria?: Pick<BenchmarkCriterion, "enabled" | "source" | "dimension">[] }, deps: { context: string; dep_id: string; resolved: boolean }[]): string[] {
  const cios = (cfg.criteria ?? []).filter((c) => c.enabled && c.source === "cios" && c.dimension).map((c) => `dimension:${c.dimension}`);
  return [...new Set(deps.filter((d) => !d.resolved && (d.context === cfg.context
    || (d.context === "adjustment:confidence" && cfg.adjustments?.confidenceModifier === true)
    || (d.context === "adjustment:reality" && cfg.adjustments?.realityPenalty === true)
    || cios.includes(d.context))).map((d) => d.dep_id))];
}

/** The enabled criteria only, in the admin's order. */
export const enabledCriteria = (cfg: Pick<BenchmarkConfig, "criteria">): BenchmarkCriterion[] => (cfg.criteria ?? []).filter((c) => c.enabled);
export const totalWeight = (cs: Pick<BenchmarkCriterion, "weight" | "enabled">[]): number => r6(cs.filter((c) => c.enabled).reduce((s, c) => s + (fin(c.weight) ? c.weight : 0), 0));

// ---- assessments (what the AI supplies) ---------------------------------------------------------------------------------------
export interface EvidenceItem { quote?: string | null; note: string; verified?: boolean }
export interface CriterionAssessment {
  criterionId: string;
  /** Qualitative criteria: the score on the scale. Quantitative criteria: ignored (the band decides). */
  score: number | null;
  /** Quantitative criteria: the measured value of the metric, only if the pitch states it. */
  metricValue?: number | null;
  insufficientEvidence: boolean; explanation: string;
  evidence: EvidenceItem[]; gaps: string[]; recommendations: string[]; confidence?: number | null;
}
export type CriterionStatus = "scored" | "insufficient_evidence" | "not_assessed" | "invalid";
export interface CriterionResult {
  /** Which layer produced the score: the CIOS engine or the administrator's Pitch Studio rubric. Absent on results saved before this existed (they were all rubric-scored). */
  source?: CriterionSource; ciosStatus?: string | null;
  id: string; name: string; description: string; category: Category; dimension: Dimension | null; type: "qualitative" | "quantitative";
  weight: number; score: number | null; contribution: number | null; status: CriterionStatus;
  metricValue: number | null; metricName: string | null;
  band: { label: string; min: number; max: number; stage: BandKey; description?: string; guidance?: string; evidence?: string } | null;
  explanation: string; evidence: EvidenceItem[]; gaps: string[]; recommendations: string[]; confidence: number | null; note?: string;
}
export type ScoreStatus = "benchmark_pending" | "incomplete" | "invalid" | "scored";
export interface CategoryScore { category: Category; label: string; weight: number; score: number | null }
export interface ScoreResult {
  status: ScoreStatus; reasons: string[]; criteria: CriterionResult[]; categories: CategoryScore[]; stage: Stage | null;
  rawScore: number | null; adjustedScore: number | null; finalScore: number | null;
  confidenceModifier: number | null; realityPenalty: number | null; scaleMin: number | null; scaleMax: number | null; engineVersion: string;
  /** The CIOS evaluation and CIOS versions this score used (null when no CIOS value was used). Recorded beside the Pitch Studio benchmark version. */
  cios: CiosUsed | null;
}
export interface CiosUsed { evaluationId: string; evaluatedAt: string; formulaVersion: string; benchmarkVersion: string; frameworkVersion: string | null; framework: string | null }

/** What the engine needs from a saved CIOS evaluation. Built from the database row by pitchCios.ts; every number in it was calculated by the CIOS engine. */
export interface CiosEvidence extends CiosUsed {
  /** The CIOS formula version the app is on now; an evaluation made under another one is not used. */
  currentFormulaVersion: string;
  dimensions: Partial<Record<Dimension, { score: number | null; status: string }>>;
  confidenceModifier: number | null; realityPenalty: number | null; realityStatus: string | null;
  /** Reasons the evaluation may be out of date (shown, recorded; they do not block). */
  stale: string[];
}
export interface ScoreExtras { cios?: CiosEvidence | null }

export interface CiosMissing { id: string; name: string; reason: string }
export const CIOS_PENDING_MESSAGE = "This evaluation needs a completed CIOS evaluation of your startup first.";
/** Everything the CIOS layer must supply before a number can be produced. Empty list = ready. Pure and checked BEFORE any AI call. */
export function ciosRequirements(cfg: Pick<BenchmarkConfig, "criteria" | "adjustments"> | null, cios: CiosEvidence | null | undefined): { ok: boolean; required: boolean; missing: CiosMissing[] } {
  const missing: CiosMissing[] = [];
  const used = (cfg?.criteria ?? []).filter((c) => c.enabled && c.source === "cios");
  const needsAdj = !!(cfg?.adjustments?.confidenceModifier || cfg?.adjustments?.realityPenalty);
  if (!used.length && !needsAdj) return { ok: true, required: false, missing };
  if (!cios) {
    for (const c of used) missing.push({ id: c.id, name: c.name, reason: "There is no saved CIOS evaluation for this startup. Run Startup Intelligence (CIOS) first." });
    if (cfg?.adjustments?.confidenceModifier) missing.push({ id: "adjustment:confidence", name: "CIOS confidence modifier", reason: "There is no saved CIOS evaluation for this startup." });
    if (cfg?.adjustments?.realityPenalty) missing.push({ id: "adjustment:reality", name: "CIOS reality penalty", reason: "There is no saved CIOS evaluation for this startup." });
    return { ok: false, required: true, missing };
  }
  if (cios.formulaVersion !== cios.currentFormulaVersion) {
    const why = `The saved CIOS evaluation used formula ${cios.formulaVersion}; the current one is ${cios.currentFormulaVersion}. Run the CIOS evaluation again.`;
    return { ok: false, required: true, missing: [...used.map((c) => ({ id: c.id, name: c.name, reason: why })), ...(needsAdj && !used.length ? [{ id: "adjustment", name: "CIOS adjustment", reason: why }] : [])] };
  }
  for (const c of used) {
    const d = c.dimension ? cios.dimensions?.[c.dimension] : undefined;
    if (!d) missing.push({ id: c.id, name: c.name, reason: `The saved CIOS evaluation has no ${c.dimension ?? ""} result.` });
    else if (d.status !== "COMPLETE" || !fin(d.score)) missing.push({ id: c.id, name: c.name, reason: `CIOS ${c.dimension} is ${String(d.status).toLowerCase()} in the saved evaluation, so it has no score yet.` });
  }
  if (cfg?.adjustments?.confidenceModifier && !fin(cios.confidenceModifier)) missing.push({ id: "adjustment:confidence", name: "CIOS confidence modifier", reason: "The saved CIOS evaluation has no confidence score (its Consistency input is not available yet)." });
  if (cfg?.adjustments?.realityPenalty && !(fin(cios.realityPenalty) && (cios.realityStatus === "no_penalty" || cios.realityStatus === "penalty"))) missing.push({ id: "adjustment:reality", name: "CIOS reality penalty", reason: "The reality check was not completed in the saved CIOS evaluation." });
  return { ok: missing.length === 0, required: true, missing };
}

export const PENDING_MESSAGE = "Benchmark configuration pending. This evaluation is not currently available.";
export const UNAVAILABLE_MESSAGE = "Evaluation currently unavailable. The administrator is configuring the benchmarks for this evaluation type.";

const empty = (status: ScoreStatus, reasons: string[], cfg?: BenchmarkConfig | null, stage: Stage | null = null): ScoreResult => ({
  status, reasons, criteria: [], categories: [], stage, rawScore: null, adjustedScore: null, finalScore: null, confidenceModifier: null, realityPenalty: null, cios: null,
  scaleMin: cfg && fin(cfg.scaleMin) ? cfg.scaleMin : null, scaleMax: cfg && fin(cfg.scaleMax) ? cfg.scaleMax : null, engineVersion: PITCH_ENGINE_VERSION,
});

/** Deterministic: the same configuration, stage, assessments and extras always give the same result. Never throws. */
export function scoreEvaluation(cfg: BenchmarkConfig | null, assessments: CriterionAssessment[] | null, extras: ScoreExtras = {}, stage: Stage | null = null): ScoreResult {
  if (!cfg) return empty("benchmark_pending", [PENDING_MESSAGE], null, stage);
  const errors = validateBenchmark(cfg);
  if (errors.length) return empty("invalid", errors.map((m) => `Benchmark problem: ${m}`), cfg, stage);
  if (stage != null && !STAGE_IDS.includes(stage)) return empty("invalid", [`Unknown stage "${String(stage)}"`], cfg, null);

  const byId = new Map<string, CriterionAssessment>();
  const reasons: string[] = [];
  for (const a of assessments ?? []) if (a && typeof a.criterionId === "string" && !byId.has(a.criterionId)) byId.set(a.criterionId, a);
  const used = enabledCriteria(cfg);
  const known = new Set(used.map((c) => c.id));
  for (const id of byId.keys()) if (!known.has(id)) reasons.push(`Ignored an assessment for "${id}", which is not an enabled criterion of this configuration`);

  const cios = extras.cios ?? null;
  const req = ciosRequirements(cfg, cios);
  if (!req.ok) for (const m of req.missing) reasons.push(`${m.name}: ${m.reason}`);
  let blocked = !req.ok; let raw = 0;
  const criteria: CriterionResult[] = used.map((c) => {
    const a = byId.get(c.id);
    const source = sourceOf(c);
    const base = { source, ciosStatus: null as string | null, id: c.id, name: c.name, description: c.description, category: c.category, dimension: c.dimension ?? null, type: c.type, weight: c.weight, metricName: c.type === "quantitative" ? c.metric?.name ?? null : null };
    const none = { metricValue: null, band: null, contribution: null, score: null };
    if (source === "cios") {
      // Layer 1: the score is the CIOS dimension score, calculated by src/lib/cios/engine.ts. This file only reads it and describes it with the admin's bands.
      const d = c.dimension && cios ? cios.dimensions?.[c.dimension] : undefined;
      const ok = !!cios && cios.formulaVersion === cios.currentFormulaVersion && !!d && d.status === "COMPLETE" && fin(d.score);
      const common = { explanation: ok ? `Calculated by the CIOS engine (${cios.formulaVersion}) from your saved CIOS evaluation.` : "", evidence: [] as EvidenceItem[], gaps: [] as string[], recommendations: [] as string[], confidence: null as number | null };
      if (!ok) return { ...base, ...none, ...common, ciosStatus: d?.status ?? null, status: "insufficient_evidence" as const, note: "Waiting for the CIOS evaluation" };
      const score = d.score as number;
      if (score < cfg.scaleMin || score > cfg.scaleMax) { blocked = true; reasons.push(`"${c.name}": the CIOS score ${score} is outside ${cfg.scaleMin} to ${cfg.scaleMax}`); return { ...base, ...none, ...common, ciosStatus: d.status, status: "invalid" as const, note: "CIOS score outside the configured scale was not used" }; }
      const found = bandsFor(c, stage);
      if (!found) { blocked = true; reasons.push(`"${c.name}": no benchmark is defined for the ${stageLabel(stage)} stage`); return { ...base, ...none, ...common, ciosStatus: d.status, status: "invalid" as const, note: "No benchmark for this stage" }; }
      const band = bandFor(found.bands, score);
      raw += c.weight * score;
      return { ...base, ...common, ciosStatus: d.status, metricValue: null, score, contribution: r6(c.weight * score), band: band ? { label: band.label, min: band.min, max: band.max, stage: found.key, description: band.description, guidance: band.guidance, evidence: band.evidence } : null, status: "scored" as const };
    }
    if (!a) { blocked = true; reasons.push(`"${c.name}" was not assessed`); return { ...base, ...none, status: "not_assessed" as const, explanation: "", evidence: [], gaps: [], recommendations: [], confidence: null }; }
    const common = { explanation: a.explanation ?? "", evidence: a.evidence ?? [], gaps: a.gaps ?? [], recommendations: a.recommendations ?? [], confidence: fin(a.confidence) ? a.confidence : null };
    const found = bandsFor(c, stage);
    if (!found) { blocked = true; reasons.push(`"${c.name}": no benchmark is defined for the ${stageLabel(stage)} stage`); return { ...base, ...none, ...common, status: "invalid" as const, note: "No benchmark for this stage" }; }
    const bandInfo = (b: Band) => ({ label: b.label, min: b.min, max: b.max, stage: found.key, description: b.description, guidance: b.guidance, evidence: b.evidence });

    let score: number; let band: Band | null; let metricValue: number | null = null;
    if (c.type === "quantitative") {
      if (a.insufficientEvidence || !fin(a.metricValue)) { blocked = true; reasons.push(`"${c.name}": the pitch does not state ${c.metric?.name ?? "the metric"}, so it cannot be scored`); return { ...base, ...none, ...common, status: "insufficient_evidence" as const }; }
      metricValue = a.metricValue; band = bandFor(found.bands, metricValue);
      if (!band || !fin(band.score)) { blocked = true; reasons.push(`"${c.name}": the value ${metricValue} falls outside every benchmark band`); return { ...base, ...none, ...common, metricValue, status: "invalid" as const, note: "Value outside the configured bands was not used" }; }
      score = band.score;
    } else {
      if (a.insufficientEvidence || a.score == null) { blocked = true; reasons.push(`"${c.name}": not enough evidence to score it`); return { ...base, ...none, ...common, status: "insufficient_evidence" as const }; }
      if (!fin(a.score) || a.score < cfg.scaleMin || a.score > cfg.scaleMax) {
        blocked = true; reasons.push(`"${c.name}": the score ${String(a.score)} is outside ${cfg.scaleMin} to ${cfg.scaleMax}`);
        return { ...base, ...none, ...common, status: "invalid" as const, note: "Score outside the configured scale was not used" };
      }
      score = a.score; band = bandFor(found.bands, score);
    }
    const contribution = r6(c.weight * score); raw += c.weight * score;
    return { ...base, ...common, metricValue, score, contribution, band: band ? bandInfo(band) : null, status: "scored" as const };
  });

  const withheld = (status: ScoreStatus): ScoreResult => ({ ...empty(status, reasons, cfg, stage), criteria });
  if (blocked) return withheld("incomplete");

  const categories: CategoryScore[] = CATEGORIES.map((cat) => {
    const inCat = criteria.filter((c) => c.category === cat.id); const w = inCat.reduce((s, c) => s + c.weight, 0);
    return { category: cat.id, label: cat.label, weight: r6(w), score: w > 0 ? r6(inCat.reduce((s, c) => s + c.weight * (c.score as number), 0) / w) : null };
  }).filter((c) => c.weight > 0);

  const rawScore = r6(raw);
  const adj = cfg.adjustments;
  const usedCios: CiosUsed | null = cios && (req.required) ? { evaluationId: cios.evaluationId, evaluatedAt: cios.evaluatedAt, formulaVersion: cios.formulaVersion, benchmarkVersion: cios.benchmarkVersion, frameworkVersion: cios.frameworkVersion, framework: cios.framework } : null;
  if (!adj.confidenceModifier && !adj.realityPenalty) return { ...empty("scored", reasons, cfg, stage), criteria, categories, rawScore, adjustedScore: null, finalScore: rawScore, cios: usedCios };
  // The modifier and the penalty are CIOS values (ciosRequirements() already proved they exist). They are read, never recomputed here.
  let value = rawScore; let modifier: number | null = null; let penalty: number | null = null;
  if (adj.confidenceModifier) { modifier = r6(cios!.confidenceModifier as number); value = value * modifier; }
  if (adj.realityPenalty) { penalty = cios!.realityPenalty as number; value = value - penalty; }
  const adjustedScore = r6(Math.max(0, value));
  return { ...empty("scored", reasons, cfg, stage), criteria, categories, rawScore, adjustedScore, finalScore: adjustedScore, confidenceModifier: modifier, realityPenalty: penalty, cios: usedCios };
}

// ---- evidence ---------------------------------------------------------------------------------------------------------------
const norm = (s: string) => s.toLowerCase().replace(/[\s ]+/g, " ").replace(/[“”"']/g, "").trim();
/** A quote counts as verified only if it really appears (ignoring case and spacing) in the text it claims to come from. Very short quotes never verify. */
export function quoteInText(text: string, quote: string | null | undefined): boolean {
  if (!quote) return false;
  const q = norm(quote); if (q.length < 12) return false;
  return norm(text).includes(q);
}
/** Marks each evidence item as verified or not. The score is NOT changed by this; unverified evidence is shown as such. */
export function verifyEvidence<T extends { evidence: EvidenceItem[] }>(sources: string, items: T[]): T[] {
  return items.map((it) => ({ ...it, evidence: it.evidence.map((ev) => ({ ...ev, verified: ev.quote ? quoteInText(sources, ev.quote) : false })) }));
}

// ---- the AI's answer ----------------------------------------------------------------------------------------------------------
export interface Qualitative {
  executiveAssessment: string; strengths: string[]; weaknesses: string[]; missingInformation: string[]; unsupportedClaims: string[];
  assumptions: string[]; evaluatorObjections: string[]; priorityImprovements: string[]; recommendedChanges: { section: string; suggestion: string }[];
  readinessAssessment: string;
}
export interface AiAnswer { qualitative: Qualitative; assessments: CriterionAssessment[] }

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strs = (v: unknown, n = 15, max = 500): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

/** Checks the AI's JSON. Anything malformed is refused, never repaired by guessing. */
export function parseAiAnswer(raw: unknown, cfg: BenchmarkConfig | null): { ok: true; value: AiAnswer } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "The answer was not a JSON object" };
  const o = raw as Record<string, unknown>;
  const executive = str(o.executive_assessment, 3000);
  if (!executive) return { ok: false, reason: "The answer has no executive assessment" };
  const changesRaw = Array.isArray(o.recommended_changes) ? o.recommended_changes : [];
  const recommendedChanges = changesRaw.map((c) => { const x = c as Record<string, unknown>; return { section: str(x?.section, 120), suggestion: str(x?.suggestion, 800) }; }).filter((c) => c.suggestion).slice(0, 15);
  const qualitative: Qualitative = {
    executiveAssessment: executive, strengths: strs(o.strengths), weaknesses: strs(o.weaknesses), missingInformation: strs(o.missing_information), unsupportedClaims: strs(o.unsupported_claims),
    assumptions: strs(o.assumptions), evaluatorObjections: strs(o.evaluator_objections), priorityImprovements: strs(o.priority_improvements), recommendedChanges, readinessAssessment: str(o.readiness_assessment, 1500),
  };
  const assessments: CriterionAssessment[] = [];
  if (cfg) {
    if (!Array.isArray(o.criteria)) return { ok: false, reason: "The answer has no per-criterion assessments" };
    const quant = new Set((cfg.criteria ?? []).filter((c) => c.type === "quantitative").map((c) => c.id));
    for (const c of o.criteria) {
      const x = c as Record<string, unknown>; const id = str(x?.criterion_id, 60); if (!id) continue;
      const ev = Array.isArray(x.evidence) ? x.evidence.map((e) => { const y = e as Record<string, unknown>; return { quote: str(y?.quote, 400) || null, note: str(y?.note, 400) }; }).filter((e) => e.quote || e.note).slice(0, 6) : [];
      const isQ = quant.has(id);
      assessments.push({
        criterionId: id, score: fin(x.score) ? x.score : null, metricValue: fin(x.metric_value) ? x.metric_value : null,
        insufficientEvidence: x.insufficient_evidence === true || (isQ ? !fin(x.metric_value) : !fin(x.score)),
        explanation: str(x.explanation, 1200), evidence: ev, gaps: strs(x.gaps, 8, 400), recommendations: strs(x.recommendations, 8, 400), confidence: fin(x.confidence) ? x.confidence : null,
      });
    }
  }
  return { ok: true, value: { qualitative, assessments } };
}

// ---- comparing two evaluations --------------------------------------------------------------------------------------------------
export interface ComparableEvaluation {
  id: string; context: string; status: string; scoreStatus: string | null; benchmarkId: string | null; benchmarkVersion: string | null; engineVersion: string | null;
  stage?: string | null; scaleMin?: number | null; scaleMax?: number | null;
  finalScore: number | null; criteria: { id: string; name: string; score: number | null; weight: number }[];
  /** The CIOS evaluation / versions behind CIOS-scored criteria (null when none were used). */
  ciosEvaluationId?: string | null; ciosFormulaVersion?: string | null; ciosBenchmarkVersion?: string | null;
}
export interface Comparison {
  /** A difference was computed. */
  comparable: boolean;
  /** True only when both used the same benchmark version, engine, stage and weights, so the difference is a like-for-like change. */
  controlled: boolean;
  reason: string | null; caveats: string[]; overallDelta: number | null;
  criteria: { id: string; name: string; a: number | null; b: number | null; delta: number | null }[];
}

/** A numeric difference is given only for scored evaluations in the same context on the same scale. It is called "controlled" only when the benchmark version, engine, stage and weights are identical; otherwise the caveats say what changed. */
export function compareEvaluations(a: ComparableEvaluation, b: ComparableEvaluation): Comparison {
  const no = (reason: string): Comparison => ({ comparable: false, controlled: false, reason, caveats: [], overallDelta: null, criteria: [] });
  if (a.context !== b.context) return no("These evaluations used different contexts. Each context has its own benchmarks and weights, so their scores are not comparable.");
  if (a.scoreStatus !== "scored" || b.scoreStatus !== "scored" || a.finalScore == null || b.finalScore == null) return no("At least one of these evaluations has no score (benchmark pending or incomplete), so there is nothing to compare numerically.");
  if ((a.scaleMin ?? null) !== (b.scaleMin ?? null) || (a.scaleMax ?? null) !== (b.scaleMax ?? null)) return no("These evaluations used different score scales, so their scores are not comparable.");
  const caveats: string[] = [];
  const sameBench = !!a.benchmarkId && a.benchmarkId === b.benchmarkId;
  if (!sameBench) caveats.push(`Different benchmark versions were used (${a.benchmarkVersion ?? "unknown"} and ${b.benchmarkVersion ?? "unknown"}). Part of the difference may come from the benchmark change, not from the pitch.`);
  if (a.engineVersion !== b.engineVersion) caveats.push("Different scoring engine versions were used.");
  if ((a.stage ?? null) !== (b.stage ?? null)) caveats.push(`Different stages were selected (${stageLabel(a.stage)} and ${stageLabel(b.stage)}), which can change the benchmark bands.`);
  if ((a.ciosFormulaVersion ?? null) !== (b.ciosFormulaVersion ?? null) || (a.ciosBenchmarkVersion ?? null) !== (b.ciosBenchmarkVersion ?? null)) caveats.push(`Different CIOS versions were used (${a.ciosFormulaVersion ?? "none"} / ${a.ciosBenchmarkVersion ?? "none"} and ${b.ciosFormulaVersion ?? "none"} / ${b.ciosBenchmarkVersion ?? "none"}). The CIOS-scored criteria are not directly comparable.`);
  else if ((a.ciosEvaluationId ?? null) !== (b.ciosEvaluationId ?? null)) caveats.push("These evaluations used different saved CIOS evaluations, so the startup's CIOS inputs changed between them. Part of the difference comes from that, not from the pitch.");
  const wa = new Map(a.criteria.map((c) => [c.id, c.weight])); const wb = new Map(b.criteria.map((c) => [c.id, c.weight]));
  if (sameBench && (wa.size !== wb.size || [...wa].some(([k, v]) => wb.get(k) !== v))) caveats.push("The criteria weights differ between these evaluations.");
  const ids = [...new Set([...a.criteria.map((c) => c.id), ...b.criteria.map((c) => c.id)])];
  const rows = ids.map((id) => { const x = a.criteria.find((c) => c.id === id); const y = b.criteria.find((c) => c.id === id); const sa = x?.score ?? null; const sb = y?.score ?? null; return { id, name: x?.name ?? y?.name ?? id, a: sa, b: sb, delta: sa != null && sb != null ? r6(sb - sa) : null }; });
  return { comparable: true, controlled: caveats.length === 0, reason: null, caveats, overallDelta: r6(b.finalScore - a.finalScore), criteria: rows };
}
