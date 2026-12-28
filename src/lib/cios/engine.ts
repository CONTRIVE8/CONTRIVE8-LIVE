import {founderPortfolio,mergeReview,reviewPortfolio,checkScope,normalizeOrigin} from "./pilotEvidence";
import { pilotFrameworks } from "./frameworks";
// CIOS scoring engine. Pure and deterministic: the same inputs and config always give the same result, and nothing here calls an LLM.
// Formulas, weights and tables come from the CIOS specification (see bands.ts, frameworks.ts, gaps.ts). Where the spec defines nothing,
// the node is "not_defined" with its gap id; where an input is unusable the node is "invalid"; where it is simply absent the node is "missing".
// A missing, invalid or undefined value is never turned into 0 and never replaced by a guess.
// Precision: intermediate values are kept at full precision (rounded only to 6 decimals to remove floating-point noise); screens round for display.
import {
  CAGR_BANDS, CIOS_BENCHMARK_VERSION, COMMITMENT_BANDS, COMPETITOR_RATINGS, CUSTOMER_TABLE_SEED, CUSTOMER_THRESHOLDS, DEFENSIBILITY_FACTORS,
  GROWTH_BANDS, INVESTMENT_GROWTH_BANDS, MARKET_SIZE_BANDS, TEAM_LEVELS, UNDEFINED_IN_SPEC, UNIQUE_ADVANTAGE_LEVELS,
  competitorBandScore, customerScoreFromTable, pickBand, revenueScore,
} from "./bands";
import type { Band } from "./bands";
import { DEFAULT_CIOS_CONFIG, type CiosConfig } from "./config";
import { consistencyFromAnalyses, consistencyFromCounts, type Analysis, type ConsistencyResult } from "./consistency";
import { evidenceQuality, type EvidenceInput, type EvidenceQualityResult, type EvidenceSourceId } from "./evidence";
import { DIMENSION_IDS, getFramework, validateFramework, type DimensionId } from "./frameworks";
import { assessClaim, combinePenalties, realityPenalty, REALITY_COMBINE_RULE, type RealityCheck, type RealityClaimInput } from "./reality";
import {
  CIOS_COMPLETENESS_POLICY_VERSION, CIOS_CONSISTENCY_POLICY_VERSION, CIOS_EVIDENCE_POLICY_VERSION, CIOS_FORMULA_VERSION, CIOS_REALITY_POLICY_VERSION, type CiosVersions,
} from "./versions";

export type { EvidenceSourceId, EvidenceInput, Analysis, RealityClaimInput, RealityCheck, CiosConfig, DimensionId };
export { realityPenalty };
export type SuppliedScoreKey = "financialImpact" | "timeImpact" | "productivityImpact" | "searchVolume" | "searchGrowth" | "reddit" | "github" | "stackoverflow";

import {
  nonblank,
  reviewTerms,
  type ReviewTerm,
  weightedPilot,
  capacity,
  change,
  demandProfiles,
  frequency,
  impactBand,
  percent,
  PILOT_BANDS,
  PILOT_FORMULA,
  pilotParts,
  stability,
  type PilotInputs,
  type PilotParts,
} from "./pilot";

export interface CiosInputs {
  pilot?: PilotInputs;
  // Problem / pain
  lossPerIncident?: number; incidentsPerYear?: number; hoursPerIncident?: number; timeIncidentsPerYear?: number;
  affectedUsers?: number; lostOutputPerUser?: number;
  frustrationSurvey?: number; frustrationReview?: number; frustrationInterview?: number;
  /** 0-100 scores the founder or an analyst produced where the spec gives no band table. They are used as given and labelled as supplied. */
  suppliedScores?: Partial<Record<SuppliedScoreKey, number>>;
  // Market
  potentialCustomers?: number; serviceableCustomers?: number; obtainableCustomers?: number; revenuePerCustomer?: number;
  marketStartValue?: number; marketEndValue?: number; marketYears?: number; investmentPast?: number; investmentCurrent?: number;
  relevantCompetitors?: number;
  // Feasibility
  availableTech?: number; requiredTech?: number; estimatedHours?: number; maxHours?: number; estimatedCost?: number; maxBudget?: number; availableTalent?: number; requiredTalent?: number;
  // Differentiation
  sameCoreCompetitors?: number; totalCompetitors?: number; gapRatings?: string[]; defensibility?: string[]; uniqueAdvantage?: string;
  // Traction
  businessModel?: string; /** stage id: "seed" or a stage that has an approved customer table */ stage?: string; /** kept for older callers: true means stage "seed" */ isSeedStage?: boolean;
  customers?: number; annualRevenue?: number; growthPercent?: number; commitments?: number;
  // Team
  teamExperience?: string; teamTechnical?: string; teamTrack?: string; teamCompleteness?: string;
  // Confidence and Reality Check
  evidence?: EvidenceInput[];
  requiredFields?: string[]; filledFields?: string[];
  /** a pre-counted agreeing/total pair, or the analyses themselves (preferred: independence is then checked) */
  consistency?: { agreeing: number; total: number };
  analyses?: Analysis[];
  realityClaims?: RealityClaimInput[];
  framework?: string;
}

export type NodeStatus = "computed" | "missing" | "invalid" | "not_defined";
export interface CiosNode {
  id: string; label: string; status: NodeStatus; value: number | null; unit?: string;
  formula: string; inputs: Record<string, number | string | null>; missing: string[]; note?: string; band?: string;
  /** set when the node is a weighted combination of other nodes */
  composite?: boolean;
  /** the open specification gap behind a not_defined node */
  gap?: string;
}

export type DimensionStatus = "COMPLETE" | "PARTIAL" | "INCOMPLETE" | "UNSUPPORTED" | "FAILED";
export interface ComponentDetail { id: string; label: string; weight: number | null; value: number | null; status: NodeStatus; band?: string; reasons: string[]; inputs: Record<string, number | string | null> }
export interface DimensionResult {
  id: DimensionId; label: string; status: DimensionStatus; score: number | null; components: ComponentDetail[];
  missing: string[]; invalid: string[]; unsupported: string[]; gaps: string[]; warnings: string[];
  nodeIds: string[]; evidenceRefs: string[]; formula: string; formulaVersion: string; benchmarkVersion: string;
}
export type FrameworkStatus = "COMPLETE" | "INCOMPLETE" | "UNSUPPORTED" | "INVALID_CONFIG" | "UNKNOWN" | "INACTIVE";
export interface FrameworkResult {
  id: string; name: string | null; version: string | null; status: FrameworkStatus; score: number | null; missing: string[]; source: string | null;
  weightsSum: number | null; contributions: { dimension: DimensionId; weight: number; score: number | null; points: number | null }[];
}
export type BlockerKind = "missing_input" | "invalid_input" | "spec_gap" | "config";
export interface Blocker { kind: BlockerKind; message: string; gap?: string }
export type EvaluationStatus = "COMPLETE" | "PARTIAL" | "INCOMPLETE" | "UNSUPPORTED" | "FAILED";

export interface CiosResult {
  pilotEvidence?: ReturnType<typeof reviewPortfolio> & {reality:string};
  version: string; versions: CiosVersions; nodes: Record<string, CiosNode>;
  dimensions: Record<DimensionId, number | null>;
  dimensionDetails: Record<DimensionId, DimensionResult>;
  pain: number | null;
  framework: FrameworkResult;
  confidence: {
    score: number | null; modifier: number | null; completeness: number | null; evidenceQuality: number | null; consistency: number | null; missing: string[];
    /** how each part was reached, so the number can be explained */
    detail: {
      completeness: { required: number; filled: number; missingFields: string[]; ignoredFields: string[]; reason: string | null };
      evidence: EvidenceQualityResult; consistency: Pick<ConsistencyResult, "agreeing" | "total" | "excluded" | "reason" | "policyVersion"> | { agreeing: number; total: number; excluded: []; reason: string | null; policyVersion: string };
      adjustments: { reason: string; points: number }[]; baseScore: number | null;
    };
  };
  reality: { penalty: number; checks: RealityCheck[]; run: boolean; rule: string; status: "not_run" | "no_penalty" | "penalty" | "insufficient_evidence" | "invalid" };
  /** every number needed to reproduce the final score by hand */
  breakdown: { frameworkScore: number | null; confidence: number | null; modifier: number | null; adjusted: number | null; penalty: number; final: number | null };
  final: number | null; finalMissing: string[]; blockers: Blocker[]; status: EvaluationStatus;
  undefinedInSpec: string[];
}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const r1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number) => Math.min(100, Math.max(0, n));
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const given = (n: unknown) => n !== undefined && n !== null;
const nonNumeric = (...vs: unknown[]) => vs.some((v) => given(v) && !finite(v));
const CRORE = 1e7;

export function confidenceModifier(confidence: number): number { return 0.7 + 0.3 * (confidence / 100); }

const DIM_LABEL: Record<DimensionId, string> = { problem: "Problem", market: "Market", feasibility: "Feasibility", differentiation: "Differentiation", traction: "Traction", team: "Team" };
const DIM_NODES: Record<DimensionId, string[]> = {
  problem: ["fi", "ti", "pi", "fr", "pain", "problem"],
  market: ["tam_s", "sam_s", "som_s", "market_size", "cagr_s", "invg_s", "growth", "search_vol", "search_growth", "search", "reddit", "github", "stack", "community", "validation", "demand", "market"],
  feasibility: ["tech", "dev", "res", "talent", "feasibility"],
  differentiation: ["novelty", "gap", "defensibility", "unique", "differentiation"],
  traction: ["cust", "rev", "grow", "commit", "traction"],
  team: ["exp", "tcap", "track", "tcomp", "team"],
};
const DIM_INPUTS: Record<DimensionId, string[]> = {
  problem: ["lossPerIncident", "incidentsPerYear", "hoursPerIncident", "timeIncidentsPerYear", "affectedUsers", "lostOutputPerUser", "frustrationSurvey", "frustrationReview", "frustrationInterview"],
  market: ["potentialCustomers", "serviceableCustomers", "obtainableCustomers", "revenuePerCustomer", "marketStartValue", "marketEndValue", "marketYears", "investmentPast", "investmentCurrent", "relevantCompetitors", "claimedMarket", "supportedMarket"],
  feasibility: ["availableTech", "requiredTech", "estimatedHours", "maxHours", "estimatedCost", "maxBudget", "availableTalent", "requiredTalent"],
  differentiation: ["sameCoreCompetitors", "totalCompetitors", "gapPrice", "gapSpeed", "gapFeatures", "defensibility", "uniqueAdvantage"],
  traction: ["customers", "annualRevenue", "growthPercent", "commitments"],
  team: ["teamExperience", "teamTechnical", "teamTrack", "teamCompleteness"],
};
const DIM_FORMULA: Record<DimensionId, string> = {
  problem: "Not defined by the CIOS specification beyond Pain Severity",
  market: "0.40 x Market Size + 0.30 x Growth + 0.30 x Demand Signal",
  feasibility: "0.35 x Technology + 0.25 x Development + 0.25 x Resources + 0.15 x Talent",
  differentiation: "0.25 x Novelty + 0.30 x Competitor Gap + 0.25 x Defensibility + 0.20 x Unique Advantage",
  traction: "0.35 x Customers + 0.30 x Revenue + 0.20 x Growth + 0.15 x Commitments",
  team: "0.35 x Experience + 0.25 x Technical + 0.20 x Track Record + 0.20 x Completeness",
};
const DIM_PARTS: Record<Exclude<DimensionId, "problem">, [string, number][]> = {
  market: [["market_size", 0.40], ["growth", 0.30], ["demand", 0.30]],
  feasibility: [["tech", 0.35], ["dev", 0.25], ["res", 0.25], ["talent", 0.15]],
  differentiation: [["novelty", 0.25], ["gap", 0.30], ["defensibility", 0.25], ["unique", 0.20]],
  traction: [["cust", 0.35], ["rev", 0.30], ["grow", 0.20], ["commit", 0.15]],
  team: [["exp", 0.35], ["tcap", 0.25], ["track", 0.20], ["tcomp", 0.20]],
};

export function evaluateCios(inp: CiosInputs, config: CiosConfig = DEFAULT_CIOS_CONFIG): CiosResult {
  const pilot = config.pilot === true;
  const data = inp.pilot ?? {};
  const portfolio =
    pilot && config.reviewRecord ? mergeReview(data.portfolio, config.reviewRecord) : founderPortfolio(pilot ? data.portfolio : undefined);
  const ratings = config.reviewRecord ? portfolio.ratings : config.pilotReview;
  const formulaVersion = pilot ? PILOT_FORMULA : CIOS_FORMULA_VERSION;
  const benchmarkVersion = pilot ? PILOT_BANDS : CIOS_BENCHMARK_VERSION;
  const stage = inp.stage ?? (inp.isSeedStage === true ? "seed" : inp.isSeedStage === false ? "not-seed" : undefined);
  const preProduct = stage==="idea" || stage==="prototype";
  const reviewedTraction = pilot && stage !== "seed";
  const partsByDimension = pilot ? {...pilotParts, traction: reviewedTraction ? [["stageTraction",1]] as PilotParts : pilotParts.traction} : DIM_PARTS;
  const nodeIds = { ...DIM_NODES };
  const nodes: Record<string, CiosNode> = {};
  const put = (n: CiosNode) => { nodes[n.id] = n; return n; };
  const ok = (id: string, label: string, value: number, formula: string, inputs: CiosNode["inputs"], extra: Partial<CiosNode> = {}) =>
    put({ id, label, status: "computed", value: r6(value), formula, inputs, missing: [], ...extra });
  const miss = (id: string, label: string, formula: string, missing: string[], note?: string, status: NodeStatus = "missing", gap?: string) =>
    put({ id, label, status, value: null, formula, inputs: {}, missing, note, gap });
  const bad = (id: string, label: string, formula: string, reasons: string[]) => miss(id, label, formula, reasons, undefined, "invalid");
  const val = (id: string) => nodes[id]?.value ?? null;
  const reviewed = (id: ReviewTerm) => {
    const rating = ratings?.[id];
    const label = reviewTerms[id],
      formula = "Reviewer-supplied 0–100 score";
    if (!rating || ![rating.reviewer, rating.evidenceId, rating.rationale].every(nonblank))
      return miss(id, label, formula, ["Require reviewer, evidence and rationale for " + label]);
    if (!finite(rating.score) || rating.score < 0 || rating.score > 100) return bad(id, label, formula, ["Reviewer score outside 0–100"]);
    return ok(
      id,
      label,
      rating.score,
      formula,
      { reviewer: rating.reviewer, evidence: rating.evidenceId, rationale: rating.rationale, score: rating.score },
      { note: "Reviewer judgement, not a benchmark" },
    );
  };
  const supplied = inp.suppliedScores ?? {};
  const confidencePenalties: { reason: string; points: number }[] = [];

  /** weighted sum of node scores; computable only when every part is. Weights are never redistributed. */
  const combine = (id: string, label: string, parts: [string, number][], formulaText: string) => {
    if (pilot) parts = parts.filter(([,weight]) => weight !== 0);
    const lacking = parts.filter(([p]) => val(p) == null);
    if (lacking.length) {
      const status: NodeStatus = lacking.some(([p]) => nodes[p]?.status === "invalid") ? "invalid" : lacking.some(([p]) => nodes[p]?.status === "not_defined") ? "not_defined" : "missing";
      const n = miss(id, label, formulaText, lacking.map(([p]) => `${nodes[p]?.label ?? p} ${nodes[p]?.status === "invalid" ? "is invalid" : nodes[p]?.status === "not_defined" ? "is not defined" : "is missing"}`), undefined, status);
      if (pilot) n.inputs = Object.fromEntries(parts.map(([key,w]) => [key+" (x"+w+")",val(key)]));
      n.composite = true; return n;
    }
    const total = pilot ? weightedPilot(parts,val) : parts.reduce((s, [p, w]) => s + w * (val(p) as number), 0);
    if (total == null) return bad(id,label,formulaText,["Invalid weights or score range"]);
    return ok(id, label, total, formulaText, Object.fromEntries(parts.map(([p, w]) => [`${nodes[p].label} (x${w})`, val(p)])), { composite: true });
  };

  /** a 0-100 score from a band table the spec does not list: an approved band set computes it from the raw value, otherwise only a supplied score can fill it */
  const impactNode = (id: string, label: string, key: SuppliedScoreKey, bands: Band[] | undefined, raw: { desc: string; value: number | null; unit: string }, p: { reason: string | null; invalid: boolean }) => {
    if (p.invalid && p.reason) return bad(id, label, "BenchmarkScore(raw value)", [p.reason]);
    if (pilot) {
      if (raw.value == null) return miss(id, label, raw.desc, [p.reason ?? raw.desc]);
      const band = impactBand(raw.value, id === "ti" ? "hours" : "money");
      if (!band) return bad(id, label, raw.desc, ["Non-finite impact"]);
      const factors: CiosNode["inputs"] =
        id === "fi"
          ? { loss: inp.lossPerIncident!, occurrences: inp.incidentsPerYear! }
          : id === "ti"
            ? { hours: inp.hoursPerIncident!, occurrences: inp.timeIncidentsPerYear! }
            : { users: inp.affectedUsers!, annualOutputLost: inp.lostOutputPerUser! };
      if (id === "pi" && !Number.isSafeInteger(inp.affectedUsers)) return bad(id, label, raw.desc, ["Require a whole user count"]);
      return ok(
        id,
        label,
        band.score,
        "Upper-inclusive annual impact table (product of factors)",
        { ...factors, [raw.desc]: raw.value },
        { band: band.upper == null ? "Above highest threshold" : "Upper limit " + band.upper },
      );
    }
    if (p.reason && !(given(supplied[key]))) return miss(id, label, "BenchmarkScore(raw value)", [p.reason]);
    if (bands && raw.value != null) {
      const b = pickBand(bands, raw.value);
      if (b) return ok(id, label, b.score, `BenchmarkScore(${raw.desc}) using an approved band table`, { [raw.desc]: raw.value }, { band: b.label, note: "Approved decision" });
    }
    return suppliedNode(id, label, key, raw.value != null ? { desc: raw.desc, value: raw.value } : undefined, "GAP-02");
  };
  const suppliedNode = (id: string, label: string, key: SuppliedScoreKey, raw?: { desc: string; value: number | null }, gap = "GAP-03") => {
    const v = supplied[key];
    if (given(v) && !(finite(v) && v >= 0 && v <= 100)) return bad(id, label, "supplied 0-100 score", [`${label} must be between 0 and 100`]);
    if (finite(v)) return ok(id, label, v, "supplied 0-100 score (no benchmark band defined in the CIOS spec)", raw ? { [raw.desc]: raw.value } : {}, { note: "Supplied, not benchmarked" });
    return miss(id, label, "BenchmarkScore(raw value): band table not defined in the CIOS spec", raw && raw.value != null ? [`Band table for ${label} is not defined (raw value ${raw.value} recorded)`] : [`${label} needs a supplied 0-100 score`], undefined, "not_defined", key === "reddit" || key === "github" || key === "stackoverflow" ? "GAP-04" : gap);
  };

  /** product of two inputs that must both be finite and >= 0; reports whether a problem is a missing value or an unusable one */
  const product = (a: unknown, b: unknown, what: string): { value: number | null; reason: string | null; invalid: boolean } => {
    if (!given(a) && !given(b)) return { value: null, reason: null, invalid: false };
    if (!given(a) || !given(b)) return { value: null, reason: `${what}: both values are needed`, invalid: false };
    if (!finite(a) || !finite(b) || a < 0 || b < 0) return { value: null, reason: `${what}: values must be numbers of 0 or more`, invalid: true };
    if (pilot && !finite(a*b)) return { value:null, reason: what+" exceeds numeric range", invalid:true };
    return { value: a * b, reason: null, invalid: false };
  };

  // ---------------- PROBLEM ----------------
  const loss = product(inp.lossPerIncident, inp.incidentsPerYear, "Annual loss");
  const hours = product(inp.hoursPerIncident, inp.timeIncidentsPerYear, "Annual hours lost");
  const prod = product(inp.affectedUsers, inp.lostOutputPerUser, "Productivity loss");
  const ib = config.impactBands;
  impactNode("fi", "Financial Impact score", "financialImpact", ib?.financial, { desc: "Annual loss (Rs)", value: loss.value, unit: "Rs" }, loss);
  impactNode("ti", "Time Impact score", "timeImpact", ib?.time, { desc: "Annual hours lost", value: hours.value, unit: "hours" }, hours);
  impactNode("pi", "Productivity Impact score", "productivityImpact", ib?.productivity, { desc: "Productivity loss (Rs)", value: prod.value, unit: "Rs" }, prod);
  const frVals: unknown[] = [inp.frustrationSurvey, inp.frustrationReview, inp.frustrationInterview];
  if (frVals.every(finite)) {
    if ((frVals as number[]).some((v) => v < 0 || v > 100)) bad("fr", "Frustration score", "0.50 x Survey + 0.30 x Review + 0.20 x Interview", ["Survey, review and interview scores must each be between 0 and 100"]);
    else ok("fr", "Frustration score", 0.5 * inp.frustrationSurvey! + 0.3 * inp.frustrationReview! + 0.2 * inp.frustrationInterview!, "0.50 x Survey + 0.30 x Review + 0.20 x Interview", { survey: inp.frustrationSurvey!, review: inp.frustrationReview!, interview: inp.frustrationInterview! });
  } else if (nonNumeric(...frVals)) bad("fr", "Frustration score", "0.50 x Survey + 0.30 x Review + 0.20 x Interview", ["Survey, review and interview scores must be numbers"]);
  else miss("fr", "Frustration score", "0.50 x Survey + 0.30 x Review + 0.20 x Interview", ["Survey, review and interview scores are all needed"]);
  combine("pain", "Pain Severity", [["fi", 0.30], ["ti", 0.25], ["pi", 0.25], ["fr", 0.20]], "0.30 x FI + 0.25 x TI + 0.25 x PI + 0.20 x FR");
  if (pilot) {
    if (data.distinctLosses !== true)
      miss("pain", "Pain Severity", "Annual impact requires distinct losses", ["Confirm the losses do not overlap"]);
    if (data.frequency && Object.prototype.hasOwnProperty.call(frequency, data.frequency))
      ok("frequency", "Frequency", frequency[data.frequency], "Frequency category", { category: data.frequency });
    else miss("frequency", "Frequency", "Frequency category", ["Select recurrence"]);
    if (finite(data.criticality) && [20, 40, 60, 80, 100].includes(data.criticality))
      ok("criticality", "Business criticality", data.criticality, "Criticality level", { level: data.criticality });
    else
      miss(
        "criticality",
        "Business criticality",
        "Criticality level",
        ["Select a criticality level"],
        undefined,
        given(data.criticality) ? "invalid" : "missing",
      );
    reviewed("timeSensitivity");
    reviewed("escalation");
    combine("urgency", "Urgency", pilotParts.urgency, "45% criticality + 35% time sensitivity + 20% escalation");
    nodeIds.problem = [...DIM_NODES.problem, "frequency", "criticality", "timeSensitivity", "escalation", "urgency"];
  }
  const pp: PilotParts | undefined = pilot ? pilotParts.problem : config.problemParts;
  const ppSum = pp?.reduce((s, [, w]) => s + w, 0) ?? 0;
  if (pp && pp.length && Math.abs(ppSum - 1) < 1e-9 && pp.every(([k]) => k in nodes)) {
    combine(
      "problem",
      "Problem",
      pp,
      (pilot ? "Pilot Problem formula: " : "Approved Problem formula: ") + pp.map(([k, w]) => `${w} x ${nodes[k].label}`).join(" + "),
    );
  } else {
    miss("problem", "Problem", "Not defined in the CIOS spec beyond Pain Severity (Frequency and Urgency have no formula)", ["Problem dimension formula (Frequency, Urgency)"], pp ? "An approved Problem formula was supplied but its weights do not add up to 100% or it names an unknown component" : "Pain Severity is shown as a sub-result", "not_defined", "GAP-01");
  }

  // ---------------- MARKET ----------------
  const unitsRev = (n: unknown, what: string) => {
    const p = product(n, inp.revenuePerCustomer, what);
    return { cr: p.value == null ? null : p.value / CRORE, reason: p.reason, invalid: p.invalid };
  };
  const sizeNode = (id: string, label: string, n: unknown, need: string) => {
    const { cr, reason, invalid } = unitsRev(n, label);
    if (invalid && reason) return bad(id, label, "BenchmarkScore(customers x revenue per customer)", [reason]);
    if (cr == null) return miss(id, label, "BenchmarkScore(customers x revenue per customer)", [need]);
    const b = pickBand(MARKET_SIZE_BANDS, cr)!;
    if (pilot)
      return ok(
        id,
        label,
        b.score,
        "BenchmarkScore(customers × annual revenue per customer / 10⁷)",
        { customers: n as number, revenue: inp.revenuePerCustomer!, crore: cr },
        { band: b.label },
      );
    return ok(id, label, b.score, "BenchmarkScore(value in Rs Cr)", { "value (Rs Cr)": r1(cr) }, { band: b.label, unit: "score" });
  };
  sizeNode("tam_s", "TAM score", inp.potentialCustomers, "Potential customers and revenue per customer");
  sizeNode("sam_s", "SAM score", inp.serviceableCustomers, "Serviceable customers and revenue per customer");
  sizeNode("som_s", "SOM score", inp.obtainableCustomers, "Obtainable customers and revenue per customer");
  if (pilot) {
    const counts = [inp.potentialCustomers, inp.serviceableCustomers, inp.obtainableCustomers];
    counts.forEach((v, i) => {
      if (given(v) && (!Number.isSafeInteger(v) || (i && finite(counts[i - 1]) && v! > counts[i - 1]!))) {
        const id = ["tam_s", "sam_s", "som_s"][i];
        bad(id, nodes[id].label, "Ordered counts", ["Require whole counts with TAM ≥ SAM ≥ SOM"]);
      }
    });
    if (val("som_s") != null && !nonblank(data.marketBasis))
      miss("som_s", "SOM score", "Document obtainable market", ["Supply reach, conversion and time horizon"]);
    if (val("som_s") != null) {
      const { reachable, conversionPercent } = data;
      if (!given(reachable) || !given(conversionPercent))
        miss("som_s", "SOM score", "Reach × conversion", ["Provide reachable prospects and conversion percentage"]);
      else if (
        !Number.isSafeInteger(reachable) ||
        reachable! < 0 ||
        reachable! > inp.serviceableCustomers! ||
        !finite(conversionPercent) ||
        conversionPercent < 0 ||
        conversionPercent > 100 ||
        inp.obtainableCustomers! > (reachable! * conversionPercent) / 100
      )
        bad("som_s", "SOM score", "Reach × conversion", ["SOM must fit reachable prospects, conversion and serviceable audience"]);
      else Object.assign(nodes.som_s.inputs, { reachable, conversionPercent, basis: data.marketBasis });
    }
    combine(
      "market_size",
      "Market Size",
      [
        ["tam_s", 0.2],
        ["sam_s", 0.35],
        ["som_s", 0.45],
      ],
      "20% TAM + 35% SAM + 45% SOM",
    );
  } else
    combine(
      "market_size",
      "Market Size",
      [
        ["tam_s", 0.4],
        ["sam_s", 0.35],
        ["som_s", 0.25],
      ],
      "0.40 x TAM + 0.35 x SAM + 0.25 x SOM",
    );

  const cg: unknown[] = [inp.marketStartValue, inp.marketEndValue, inp.marketYears];
  if (cg.every(finite)) {
    if (inp.marketStartValue! <= 0 || inp.marketEndValue! < 0 || inp.marketYears! <= 0) bad("cagr_s", "CAGR score", "((End / Start)^(1/years) - 1), then BenchmarkScore", ["Start value and years must be above 0 and the end value 0 or more (GAP-11)"]);
    else {
      const cagr = (Math.pow(inp.marketEndValue! / inp.marketStartValue!, 1 / inp.marketYears!) - 1) * 100;
      const b = pickBand(CAGR_BANDS, cagr)!;
      if (!b || !finite(cagr)) bad("cagr_s", "CAGR score", "CAGR", ["Outside numeric range"]);
      else
        ok(
          "cagr_s",
          "CAGR score",
          b.score,
          "((End / Start)^(1/years) - 1), then BenchmarkScore",
          { "CAGR %": pilot ? cagr : r1(cagr), start: inp.marketStartValue!, end: inp.marketEndValue!, years: inp.marketYears! },
          { band: b.label },
        );
    }
  } else if (nonNumeric(...cg)) bad("cagr_s", "CAGR score", "((End / Start)^(1/years) - 1), then BenchmarkScore", ["Market values and years must be numbers"]);
  else miss("cagr_s", "CAGR score", "((End / Start)^(1/years) - 1), then BenchmarkScore", ["Market value at start (above 0), at end, and number of years (above 0)"]);
  if (finite(inp.investmentPast) && finite(inp.investmentCurrent)) {
    if (inp.investmentPast <= 0 || inp.investmentCurrent < 0) bad("invg_s", "Investment Growth score", "((Current - Past) / Past) x 100, then BenchmarkScore", ["Past investment must be above 0 and current investment 0 or more (GAP-11)"]);
    else { const g = ((inp.investmentCurrent - inp.investmentPast) / inp.investmentPast) * 100; const b = pickBand(INVESTMENT_GROWTH_BANDS, g)!; if (!b || !finite(g)) bad("invg_s","Investment Growth score","Growth",["Outside numeric range"]); else ok("invg_s", "Investment Growth score", b.score, "((Current - Past) / Past) x 100, then BenchmarkScore", pilot ? {past:inp.investmentPast,current:inp.investmentCurrent,"growth %":g} : { "growth %": r1(g) }, { band: b.label }); }
  } else if (nonNumeric(inp.investmentPast, inp.investmentCurrent)) bad("invg_s", "Investment Growth score", "((Current - Past) / Past) x 100, then BenchmarkScore", ["Investment values must be numbers"]);
  else miss("invg_s", "Investment Growth score", "((Current - Past) / Past) x 100, then BenchmarkScore", ["Past investment (above 0) and current investment"]);
  combine("growth", "Market Growth", [["cagr_s", 0.60], ["invg_s", 0.40]], "0.60 x CAGR score + 0.40 x Investment Growth score");

  if (!pilot) {
  suppliedNode("search_vol", "Search Volume score", "searchVolume"); suppliedNode("search_growth", "Search Growth score", "searchGrowth");
  combine("search", "Search Signal", [["search_vol", 0.60], ["search_growth", 0.40]], "0.60 x Search Volume + 0.40 x Search Growth");
  suppliedNode("reddit", "Reddit score", "reddit"); suppliedNode("github", "GitHub score", "github"); suppliedNode("stack", "Stack Overflow score", "stackoverflow");
  combine("community", "Community Signal", [["reddit", 0.40], ["github", 0.30], ["stack", 0.30]], "0.40 x Reddit + 0.30 x GitHub + 0.30 x Stack Overflow");
  }
  if (given(inp.relevantCompetitors)) {
    const cb = competitorBandScore(inp.relevantCompetitors as number);
    if (cb) ok("validation", "Market Validation", cb.score, "CompetitorBandScore(relevant competitors)", { competitors: inp.relevantCompetitors as number }, { band: cb.label });
    else bad("validation", "Market Validation", "CompetitorBandScore(relevant competitors)", ["Relevant competitors must be a whole number of 0 or more"]);
  } else miss("validation", "Market Validation", "CompetitorBandScore(relevant competitors)", ["Number of relevant competitors (whole number, 0 or more)"]);
  if (pilot) {
    const s = data.search ?? {},
      c = data.community ?? {},
      a = data.adoption ?? {};
    const metric = (id: string, label: string, formula: string, v: number | null | undefined, inputs: CiosNode["inputs"], bounded = true) => {
      if (Object.values(inputs).some((x) => x == null || x === "")) return miss(id, label, formula, ["Missing " + label + " inputs"]);
      if (!finite(v) || (bounded && (v < 0 || v > 100)) || !finite(v * 1e6))
        return bad(id, label, formula, ["Invalid " + label + " inputs or denominator"]);
      return ok(id, label, v, formula, inputs);
    };
    const rate = (id: string, label: string, n?: number, d?: number) =>
      metric(id, label, "100 × count / eligible", percent(n, d), { count: n ?? null, eligible: d ?? null });
    const rank = (id: string, label: string, v?: number, ref?: string) =>
      metric(id, label, "Supplied peer percentile (0–100)", v, { percentile: v ?? null, reference: nonblank(ref) ? ref.trim() : null });
    rank("search_vol", "Volume percentile", s.volumePercentile, s.peerReference);
    metric(
      "yoy",
      "Search change (%)",
      "100 × (recent − previous) / previous",
      change(s.recent, s.previous),
      { recent: s.recent ?? null, previous: s.previous ?? null },
      false,
    );
    if (val("yoy") != null) rank("search_growth", "Growth percentile", s.growthPercentile, s.peerReference);
    else miss("search_growth", "Growth percentile", "Requires YoY change", ["Year-over-year change"]);
    rate("intent", "Commercial intent", s.commercial, s.total);
    metric("stability", "Stability", "100 / (1 + SD / mean)", stability(s.mean, s.deviation), { mean: s.mean ?? null, sd: s.deviation ?? null });
    combine(
      "search",
      "Search",
      [
        ["search_vol", 0.4],
        ["search_growth", 0.3],
        ["intent", 0.2],
        ["stability", 0.1],
      ],
      "40% volume + 30% growth + 20% intent + 10% stability",
    );
    rate("mentions", "Problem mentions", c.problems, c.reviewed);
    rank("participants", "Contributor percentile", c.contributorPercentile, c.peerReference);
    rate("requests", "Solution requests", c.requests, c.reviewed);
    rate("unresolved", "Unresolved cases", c.unresolved, c.assessable);
    combine(
      "community",
      "Community",
      [
        ["mentions", 0.35],
        ["participants", 0.25],
        ["requests", 0.2],
        ["unresolved", 0.2],
      ],
      "35% mentions + 25% participants + 20% requests + 20% unresolved",
    );
    for (const key of ["registered", "active", "paying", "interviewed", "pilots"] as const) {
      const count = a[key];
      if (given(count))
        metric(
          key,
          key,
          "Reported count (diagnostic only)",
          Number.isSafeInteger(count) && count! >= 0 ? count : null,
          { count: count! },
          false,
        );
    }
    rate("taskCompletion", "Task completion", a.completedTasks, a.attemptedTasks);
    rate("paidConversion", "Paid conversion", a.newPaying, a.trialUsers);
    rate("activation", "Activation", a.activated, a.eligible);
    rate("retention", "Retention", a.retained, a.starting);
    rate("churn", "Churn", a.lost, a.starting);
    if (finite(a.retained) && finite(a.lost) && finite(a.starting) && a.retained + a.lost > a.starting) {
      for (const id of ["retention", "churn"])
        bad(id, nodes[id].label, nodes[id].formula, ["Retained and lost customers exceed starting cohort"]);
    }
    metric(
      "mrr",
      "MRR change (%)",
      "100 × (current − previous) / previous",
      change(a.currentMRR, a.previousMRR),
      { current: a.currentMRR ?? null, previous: a.previousMRR ?? null },
      false,
    );
    reviewed("discovery");
    reviewed("commitmentQuality");
    if (preProduct) combine("customerValidation", "Pre-product discovery", [["discovery", 1]], "100% evidenced discovery review");
    else if (!stage || !["mvp", "pre_seed", "seed", "growth"].includes(stage))
      miss("customerValidation", "Customer validation", "Stage-specific assessment", ["Select a supported stage"]);
    else
      combine(
        "customerValidation",
        "Customer validation",
        pilotParts.customerValidation,
        "20% discovery + 25% activation + 30% commitment + 25% retention",
      );
    const profile = data.profile ?? "mvp";
    if (Object.prototype.hasOwnProperty.call(demandProfiles, profile)) {
      const [x, y, z] = demandProfiles[profile];
      combine(
        "demand",
        "Demand",
        [
          ["search", x / 100],
          ["community", y / 100],
          ["customerValidation", z / 100],
        ],
        x + "% search + " + y + "% community + " + z + "% customer validation",
      );
    } else bad("demand", "Demand", "Segment profile", ["Unknown demand profile"]);
    nodeIds.market = [
      ...DIM_NODES.market.filter((id) => !["reddit", "github", "stack", "validation"].includes(id)),
      "yoy",
      "intent",
      "stability",
      "mentions",
      "participants",
      "requests",
      "unresolved",
      "discovery",
      ...(preProduct ? [] : ["activation", "retention", "commitmentQuality"]),
      "customerValidation",
    ];
  } else
    combine(
      "demand",
      "Demand Signal",
      [
        ["search", 0.3],
        ["community", 0.3],
        ["validation", 0.4],
      ],
      "0.30 x Search + 0.30 x Community + 0.40 x Market Validation",
    );
  combine("market", "Market", partsByDimension.market, DIM_FORMULA.market);

  // ---------------- FEASIBILITY ----------------
  const pairScore = (id: string, label: string, a: unknown, b: unknown, need: string, formula: string, f: (a: number, b: number) => number, inputNames: [string, string]) => {
    if (!given(a) && !given(b)) return miss(id, label, formula, [need]);
    if (!given(a) || !given(b)) return miss(id, label, formula, [need]);
    if (!finite(a) || !finite(b) || a < 0 || b <= 0) return bad(id, label, formula, [`${label}: the first value must be 0 or more and the limit above 0`]);
    if (pilot && (id === "dev" || id === "res"))
      return ok(id, label, capacity(a, b)!, "Utilization ≤50/70/85/100/125/150% → 100/90/80/65/40/20, then 0", { estimated: a, limit: b });
    return ok(id, label, clamp(f(a, b)), formula, { [inputNames[0]]: a, [inputNames[1]]: b });
  };
  const RATIO = "min(100, max(0, available / required x 100))"; const BUDGET = "100 x (1 - estimated / maximum acceptable), bounded 0-100";
  pairScore("tech", "Technology", inp.availableTech, inp.requiredTech, "Available and required technology components (required above 0)", RATIO, (a, b) => (a / b) * 100, ["available", "required"]);
  pairScore("dev", "Development", inp.estimatedHours, inp.maxHours, "Estimated hours and maximum acceptable hours", BUDGET, (a, b) => 100 * (1 - a / b), ["estimated", "maximum"]);
  pairScore("res", "Resources", inp.estimatedCost, inp.maxBudget, "Estimated cost and maximum budget", BUDGET, (a, b) => 100 * (1 - a / b), ["estimated", "maximum"]);
  pairScore("talent", "Talent", inp.availableTalent, inp.requiredTalent, "Available and required people (required above 0)", RATIO, (a, b) => (a / b) * 100, ["available", "required"]);
  combine("feasibility", "Feasibility", partsByDimension.feasibility, DIM_FORMULA.feasibility);

  // ---------------- DIFFERENTIATION ----------------
  const NOV = "100 x (1 - same-core competitors / total analysed)";
  if (finite(inp.totalCompetitors) && finite(inp.sameCoreCompetitors)) {
    if (pilot && ![inp.sameCoreCompetitors, inp.totalCompetitors].every(Number.isSafeInteger))
      bad("novelty", "Novelty", NOV, ["Require whole competitor counts"]);
    else if (inp.sameCoreCompetitors < 0 || inp.sameCoreCompetitors > inp.totalCompetitors || inp.totalCompetitors < 0)
      bad("novelty", "Novelty", NOV, ["Same-core competitors must be between 0 and the total analysed"]);
    else if (inp.totalCompetitors >= 3)
      ok("novelty", "Novelty", 100 * (1 - inp.sameCoreCompetitors / inp.totalCompetitors), NOV, {
        same: inp.sameCoreCompetitors,
        total: inp.totalCompetitors,
      });
    else if (!pilot && config.noveltyFallback) {
      ok(
        "novelty",
        "Novelty",
        config.noveltyFallback.score,
        "Approved fallback: fewer than 3 competitors analysed",
        { total: inp.totalCompetitors },
        { note: `Fallback with a ${config.noveltyFallback.confidencePenalty}-point confidence penalty` },
      );
      confidencePenalties.push({
        reason: "Novelty used the fallback because fewer than 3 competitors were analysed",
        points: config.noveltyFallback.confidencePenalty,
      });
    } else
      miss(
        "novelty",
        "Novelty",
        NOV,
        ["Fewer than 3 competitors analysed: the spec requires a fallback plus a confidence penalty but defines neither"],
        undefined,
        "not_defined",
        "GAP-06",
      );
  } else if (nonNumeric(inp.totalCompetitors, inp.sameCoreCompetitors)) bad("novelty", "Novelty", NOV, ["Competitor counts must be numbers"]);
  else miss("novelty", "Novelty", NOV, ["Total competitors analysed (3 or more) and how many solve the same core problem"]);
  if (inp.gapRatings && inp.gapRatings.length > 0) {
    const scores = inp.gapRatings.map((r) => COMPETITOR_RATINGS.find((x) => x.id === r)?.score);
    if (scores.every((s) => s != null))
      ok(
        "gap",
        "Competitor Gap",
        (scores as number[]).reduce((a, b) => a + b, 0) / scores.length,
        "average of per-dimension ratings",
        pilot ? Object.fromEntries(scores.map((v, i) => [String(i + 1) + " " + inp.gapRatings![i], v!])) : { dimensions: scores.length },
      );
    else bad("gap", "Competitor Gap", "average of per-dimension ratings", ["A comparison rating was not recognised"]);
  } else miss("gap", "Competitor Gap", "average of per-dimension ratings", ["At least one comparison against competitors (price, speed, features...)"]);
  if (inp.defensibility) {
    const known = new Set(inp.defensibility.filter((d) => DEFENSIBILITY_FACTORS.some((f) => f.id === d)));
    if (inp.defensibility.some((d) => !DEFENSIBILITY_FACTORS.some((f) => f.id === d))) bad("defensibility", "Defensibility", "factors present / 5 x 100", ["An unrecognised defensibility factor was given"]);
    else ok("defensibility", "Defensibility", (known.size / DEFENSIBILITY_FACTORS.length) * 100, "factors present / 5 x 100", { present: known.size });
  } else miss("defensibility", "Defensibility", "factors present / 5 x 100", ["Which of the five defensibility factors apply (none is a valid answer)"]);
  if (!pilot) {
  const ua = UNIQUE_ADVANTAGE_LEVELS.find((u) => u.id === inp.uniqueAdvantage);
  if (ua) ok("unique", "Unique Advantage", ua.score, "BenchmarkScore(advantage strength)", {}, { band: ua.label });
  else if (given(inp.uniqueAdvantage)) bad("unique", "Unique Advantage", "BenchmarkScore(advantage strength)", ["Unrecognised advantage strength"]);
  else miss("unique", "Unique Advantage", "BenchmarkScore(advantage strength)", ["Strength of the unique advantage"]);
  }
  if (pilot) {
    if (finite(inp.totalCompetitors) && inp.totalCompetitors < 3 && val("gap") != null)
      miss("gap", "Competitor Gap", nodes.gap.formula, ["Fewer than three alternatives"]);
    if (!nonblank(data.comparisonBasis))
      for (const id of ["gap", "novelty"])
        if (val(id) != null) miss(id, nodes[id].label, nodes[id].formula, ["Supply relevant competitor evidence"]);
    for (const id of ["outcome", "switching", "domain", "delivery", "availability"] as const) reviewed(id);
    nodeIds.differentiation = ["outcome", "gap", "defensibility", "novelty", "switching", "differentiation"];
    nodeIds.team = ["tcap", "domain", "delivery", "tcomp", "availability", "team"];
  }
  combine(
    "differentiation",
    "Differentiation",
    partsByDimension.differentiation,
    pilot ? "30% outcome + 25% gap + 25% defensibility + 10% novelty + 10% switching" : DIM_FORMULA.differentiation,
  );

  // ---------------- TRACTION ----------------
  if (reviewedTraction) {
    if (nonblank(stage)&&["idea","prototype","mvp","pre_seed","growth"].includes(stage)) reviewed("stageTraction");
    else miss("stageTraction","Stage-specific traction","Reviewer assessment",["Select a stage"]);
    nodeIds.traction=["stageTraction","traction"];
  } else {
  const CUST = "BenchmarkScore(customers, business model, stage)";
  const seedTable = { thresholds: [...CUSTOMER_THRESHOLDS], rows: CUSTOMER_TABLE_SEED };
  const table = stage === "seed" ? seedTable : stage ? config.customerTables?.[stage] : undefined;
  if (!inp.businessModel || !given(inp.customers)) miss("cust", "Customers", CUST, ["Business model and number of customers"]);
  else if (!finite(inp.customers) || inp.customers < 0 || (pilot && !Number.isSafeInteger(inp.customers)))
    bad("cust", "Customers", CUST, ["Customers must be a number of 0 or more"]);
  else if (!stage) miss("cust", "Customers", CUST, ["The startup stage (the customer benchmark depends on it)"]);
  else if (!table)
    miss(
      "cust",
      "Customers",
      CUST,
      [`The customer benchmark is only defined for the Seed stage${stage !== "not-seed" ? ` ("${stage}" has no table)` : ""}`],
      undefined,
      "not_defined",
      "GAP-05",
    );
  else if (!table.rows[inp.businessModel])
    miss("cust", "Customers", CUST, [`No customer benchmark exists for "${inp.businessModel}"`], undefined, "not_defined", "GAP-05");
  else {
    const c = customerScoreFromTable(table, inp.businessModel, inp.customers);
    if (c) ok("cust", "Customers", c.score, CUST, { customers: inp.customers, model: inp.businessModel }, { band: c.label });
    else
      miss(
        "cust",
        "Customers",
        CUST,
        [`${inp.customers} customers is below the first column of the benchmark table (${table.thresholds[0]})`],
        undefined,
        "not_defined",
        "GAP-05",
      );
  }
  if (given(inp.annualRevenue)) {
    const rv = finite(inp.annualRevenue) ? revenueScore(inp.annualRevenue) : null;
    if (rv) ok("rev", "Revenue", rv.score, "BenchmarkScore(annual revenue)", { "annual revenue (Rs)": inp.annualRevenue as number }, { band: rv.label });
    else bad("rev", "Revenue", "BenchmarkScore(annual revenue)", ["Annual revenue must be a number of 0 or more (in rupees)"]);
  } else miss("rev", "Revenue", "BenchmarkScore(annual revenue)", ["Annual revenue in rupees (0 if none)"]);
  if (given(inp.growthPercent)) {
    if (finite(inp.growthPercent)) { const b = pickBand(GROWTH_BANDS, inp.growthPercent)!; ok("grow", "Growth", b.score, "BenchmarkScore(growth %)", { "growth %": inp.growthPercent }, { band: b.label }); }
    else bad("grow", "Growth", "BenchmarkScore(growth %)", ["Growth must be a number"]);
  } else miss("grow", "Growth", "BenchmarkScore(growth %)", ["Growth rate in % (0 if flat, negative if shrinking)"]);
  if (given(inp.commitments)) {
    if (
      finite(inp.commitments) &&
      Number.isInteger(inp.commitments) &&
      (!pilot || Number.isSafeInteger(inp.commitments)) &&
      inp.commitments >= 0
    ) {
      const b = pickBand(COMMITMENT_BANDS, inp.commitments)!;
      ok("commit", "Commitments", b.score, "BenchmarkScore(verified commitments)", { commitments: inp.commitments }, { band: b.label });
    } else bad("commit", "Commitments", "BenchmarkScore(verified commitments)", ["Commitments must be a whole number of 0 or more"]);
  } else miss("commit", "Commitments", "BenchmarkScore(verified commitments)", ["Number of verified commitments (0 if none)"]);
  }
  combine("traction", "Traction", partsByDimension.traction, reviewedTraction ? "100% stage-specific reviewer score" : DIM_FORMULA.traction);
  if (pilot && val("traction") != null && (val("customerValidation") != null || data.mode)) {
    const ids = (refs: string[], dimension: "traction" | "market") => refs.filter(nonblank).flatMap((id) => {
      if (!data.mode) return [normalizeOrigin(id)];
      const record = portfolio.items.find(i => i.id === id && i.dimension === dimension && i.provenance !== "AI-inferred");
      if (!record) return [];
      const keys = ["source:" + normalizeOrigin(record.origin)];
      if (record.documentId) keys.push("document:" + record.documentId);
      return keys;
    });
    const validation = ids(
      [...(data.validationEvidence ?? []), ratings?.discovery?.evidenceId ?? "", ratings?.commitmentQuality?.evidenceId ?? ""], "market",
    );
    const traction = ids([...(data.tractionEvidence ?? []), ratings?.stageTraction?.evidenceId ?? ""], "traction");
    if (
      !traction.length ||
      (!preProduct && val("customerValidation") != null && !ids(data.validationEvidence ?? [], "market").length) ||
      traction.some((id) => validation.includes(id))
    )
      miss("traction", "Traction", nodes.traction.formula, ["Supply distinct validation and traction evidence"]);
  }

  // ---------------- TEAM ----------------
  const lvl = (id: string, label: string, tbl: readonly (readonly [string, string, number])[], chosen?: string) => {
    const row = tbl.find((r) => r[0] === chosen);
    if (row) ok(id, label, row[2], "BenchmarkScore(level)", {}, { band: row[1] });
    else if (given(chosen)) bad(id, label, "BenchmarkScore(level)", [`${label}: unrecognised level`]);
    else miss(id, label, "BenchmarkScore(level)", [`${label} level`]);
  };
  if (!pilot) lvl("exp", "Relevant Experience", TEAM_LEVELS.experience, inp.teamExperience);
  lvl("tcap", "Technical Capability", TEAM_LEVELS.technical, inp.teamTechnical);
  if (!pilot) lvl("track", "Track Record", TEAM_LEVELS.track, inp.teamTrack);
  lvl("tcomp", "Team Completeness", TEAM_LEVELS.completeness, inp.teamCompleteness);
  combine("team", "Team", partsByDimension.team, pilot ? "25% technical + 20% domain + 25% delivery + 15% coverage + 15% availability" : DIM_FORMULA.team);

  // ---------------- DIMENSIONS ----------------
  const dimensions = Object.fromEntries(DIMENSION_IDS.map((d) => [d, val(d)])) as Record<DimensionId, number | null>;
  const evidenceInput = inp.evidence ?? [];
  const dimensionDetails = Object.fromEntries(DIMENSION_IDS.map((d) => {
    const parts: [string, number | null][] =
      d === "problem" ? (pp && (pilot || nodes.problem.status === "computed") ? pp : [["pain", null]]) : partsByDimension[d];
    const components: ComponentDetail[] = parts.map(([id, w]) => ({ id, label: nodes[id].label, weight: w, value: nodes[id].value, status: nodes[id].status, band: nodes[id].band, reasons: nodes[id].missing, inputs: nodes[id].inputs }));
    const leaves = nodeIds[d].map((id) => nodes[id]).filter((n) => n && !n.composite && n.id !== d && n.id !== "problem");
    const missing = leaves.filter((n) => n.status === "missing").flatMap((n) => n.missing);
    if (pilot && nodes[d].status === "missing" && !missing.length) missing.push(...nodes[d].missing);
    const invalid = leaves.filter((n) => n.status === "invalid").flatMap((n) => n.missing);
    const unsupported = leaves.filter((n) => n.status === "not_defined").flatMap((n) => n.missing);
    const gaps = [...new Set([...leaves.filter((n) => n.gap).map((n) => n.gap as string), ...(nodes[d].gap ? [nodes[d].gap as string] : [])])];
    if (d === "problem") for (const m of nodes.problem.status === "not_defined" ? nodes.problem.missing : []) unsupported.push(m);
    const anyComputed = leaves.some((n) => n.status === "computed");
    const status: DimensionStatus = nodes[d].status === "computed" ? "COMPLETE" : invalid.length ? "FAILED" : unsupported.length || nodes[d].status === "not_defined" ? "UNSUPPORTED" : anyComputed ? "PARTIAL" : "INCOMPLETE";
    const warnings: string[] = [];
    if (pilot && d === "feasibility") {
      for (const key of ["complexity", "operationalDependencies", "regulatoryDependencies"] as const)
        warnings.push(key + " (unscored): " + (data[key]?.trim() || "review needed"));
    }
    if (nodes[d].status === "computed") for (const n of leaves) if (n.note === "Supplied, not benchmarked") warnings.push(`${n.label} is a supplied score, not benchmarked from raw data`);
    const refs = evidenceInput.filter((e) => DIM_INPUTS[d].includes(e.field)).map((e) => e.field);
    return [
      d,
      {
        id: d,
        label: DIM_LABEL[d],
        status,
        score: val(d),
        components,
        missing,
        invalid,
        unsupported,
        gaps,
        warnings,
        nodeIds: nodeIds[d],
        evidenceRefs: refs,
        formula: nodes[d].formula || DIM_FORMULA[d],
        formulaVersion,
        benchmarkVersion,
      } satisfies DimensionResult,
    ];
  })) as Record<DimensionId, DimensionResult>;

  // ---------------- FRAMEWORK ----------------
  const fwId = inp.framework ?? (pilot ? "idea_validation" : "investor");
  const fw = pilot ? (config.frameworks ?? pilotFrameworks).find(f=>f.id===fwId) : getFramework(fwId, config.frameworks);
  const frameworkMissing: string[] = [];
  const blockers: Blocker[] = [];
  let frameworkScore: number | null = null;
  let fwStatus: FrameworkStatus = "COMPLETE"; let weightsSum: number | null = null;
  const contributions: FrameworkResult["contributions"] = [];
  if (!fw) { fwStatus = "UNKNOWN"; frameworkMissing.push(`Framework "${fwId}" is not defined`); blockers.push({ kind: "config", message: frameworkMissing[0] }); }
  else if (fw.status !== "active") { fwStatus = "INACTIVE"; frameworkMissing.push(`Framework "${fw.name}" is not active: ${fw.inactiveReason ?? "not approved"}`); blockers.push({ kind: "spec_gap", message: frameworkMissing[0], gap: "GAP-08" }); }
  else {
    const errs = validateFramework(fw);
    weightsSum = fw.weights ? Object.values(fw.weights).reduce((a, b) => a + (b ?? 0), 0) : null;
    if (errs.length) { fwStatus = "INVALID_CONFIG"; for (const e of errs) { frameworkMissing.push(e); blockers.push({ kind: "config", message: e }); } }
    else {
      const w = fw.weights as Record<DimensionId, number>;
      let anyUnsupported = false;
      for (const d of fw.dimensions) {
        const dr = dimensionDetails[d];
        contributions.push({ dimension: d, weight: w[d], score: dr.score, points: dr.score == null ? null : r6(dr.score * w[d]) });
        if (dr.score == null) {
          frameworkMissing.push(`${DIM_LABEL[d]} score`);
          if (dr.status === "UNSUPPORTED") anyUnsupported = true;
          const k: BlockerKind = dr.status === "FAILED" ? "invalid_input" : dr.status === "UNSUPPORTED" ? "spec_gap" : "missing_input";
          const reasons = dr.status === "FAILED" ? dr.invalid : dr.status === "UNSUPPORTED" ? dr.unsupported : dr.missing;
          if (!reasons.length) blockers.push({ kind: k, message: `${DIM_LABEL[d]} cannot be scored` });
          for (const m of reasons) blockers.push({ kind: k, message: `${DIM_LABEL[d]}: ${m}`, gap: k === "spec_gap" ? dr.gaps[0] : undefined });
        }
      }
      if (!frameworkMissing.length) frameworkScore = r6(contributions.reduce((s, c) => s + (c.points as number), 0));
      else fwStatus = anyUnsupported ? "UNSUPPORTED" : "INCOMPLETE";
    }
  }

  // ---------------- CONFIDENCE ----------------
  const requiredList = [...new Set((inp.requiredFields ?? []).filter((f) => typeof f === "string" && f.trim().length > 0))];
  const required = new Set(requiredList);
  const filledList = [...new Set((inp.filledFields ?? []).filter((f) => typeof f === "string" && f.trim().length > 0))];
  const filledSet = new Set(filledList.filter((f) => required.has(f)));
  const completeness = required.size ? r6((filledSet.size / required.size) * 100) : null;
  const completenessDetail = {
    required: required.size, filled: filledSet.size, missingFields: requiredList.filter((f) => !filledSet.has(f)),
    ignoredFields: filledList.filter((f) => !required.has(f)), reason: required.size ? null : "No required fields were defined, so completeness cannot be calculated",
  };
  const ev = evidenceQuality(inp.evidence);
  const evq = ev.score == null ? null : r6(ev.score);
  const consFromAnalyses = inp.analyses ? consistencyFromAnalyses(inp.analyses) : null;
  const consCounts = !inp.analyses ? consistencyFromCounts(inp.consistency) : null;
  const cons = consFromAnalyses ? (consFromAnalyses.score == null ? null : r6(consFromAnalyses.score)) : consCounts && consCounts.score != null ? r6(consCounts.score) : null;
  const consDetail = consFromAnalyses
    ? { agreeing: consFromAnalyses.agreeing, total: consFromAnalyses.total, excluded: consFromAnalyses.excluded, reason: consFromAnalyses.reason, policyVersion: CIOS_CONSISTENCY_POLICY_VERSION }
    : { agreeing: inp.consistency?.agreeing ?? 0, total: inp.consistency?.total ?? 0, excluded: [] as [], reason: consCounts?.reason ?? null, policyVersion: CIOS_CONSISTENCY_POLICY_VERSION };

  const assessment=pilot?reviewPortfolio(portfolio,completeness,fw?.dimensions??[]):null;
  const claim=inp.realityClaims?.[0];
  const confMissing: string[] = [];
  if (completeness == null) confMissing.push("Completeness (list of required fields)");
  if (!pilot && evq == null)
    confMissing.push(ev.invalid.length ? `Evidence quality (${ev.invalid.join("; ")})` : "Evidence quality (no evidence items recorded)");
  if (!pilot && cons == null) confMissing.push(`Consistency (${consDetail.reason ?? "no repeated analyses to compare"}; GAP-07)`);
  if (assessment) {
    if (assessment.quality == null) confMissing.push("Review item quality and claim weights");
    if (assessment.agreement == null) confMissing.push("Rate agreement across independent sources");
    if (assessment.consistency == null) confMissing.push("Review input consistency");
  }
  const baseConfidence = assessment
    ? assessment.confidence
    : confMissing.length
      ? null
      : 0.35 * (completeness as number) + 0.45 * (evq as number) + 0.2 * (cons as number);
  const penaltyPoints = confidencePenalties.reduce((s, p) => s + p.points, 0);
  const confidence = baseConfidence == null ? null : r6(Math.max(0, baseConfidence - penaltyPoints));
  const modifier = pilot || confidence == null ? null : r6(confidenceModifier(confidence));
  for (const m of confMissing) blockers.push({ kind: m.startsWith("Evidence quality (Some") ? "invalid_input" : "missing_input", message: `Confidence: ${m}`, gap: m.startsWith("Consistency") ? "GAP-07" : undefined });

  // ---------------- REALITY CHECK ----------------
  const checks = pilot ? [] : (inp.realityClaims ?? []).map(assessClaim);
  const penalty = combinePenalties(checks);
  const realityStatus: CiosResult["reality"]["status"] = !checks.length ? "not_run" : checks.some((c) => c.status === "invalid") ? "invalid" : penalty > 0 ? "penalty" : checks.some((c) => c.status === "no_penalty") ? "no_penalty" : "insufficient_evidence";
  for (const c of checks) if (c.status === "invalid") blockers.push({ kind: "invalid_input", message: `Reality Check "${c.label}": ${c.note}` });

  // ---------------- FINAL ----------------
  const finalMissing: string[] = [];
  if (frameworkScore == null) finalMissing.push(...frameworkMissing.map((m) => `Framework: ${m}`));
  if (confidence == null) finalMissing.push(...confMissing.map((m) => `Confidence: ${m}`));
  if (realityStatus === "invalid") finalMissing.push("Reality Check: a claim or its evidence value is invalid");
  const canFinish = !finalMissing.length && frameworkScore != null && modifier != null;
  const adjusted = canFinish ? r6((frameworkScore as number) * (modifier as number)) : null;
  const finalScore = canFinish ? r6(Math.max(0, (adjusted as number) - penalty)) : null;

  const anyComputed = Object.values(nodes).some((n) => n.status === "computed");
  const status: EvaluationStatus = finalScore != null ? "COMPLETE"
    : blockers.some((b) => b.kind === "invalid_input") ? "FAILED"
      : blockers.length && blockers.every((b) => b.kind === "spec_gap" || b.kind === "config") ? "UNSUPPORTED"
        : anyComputed ? "PARTIAL" : "INCOMPLETE";

  const versions: CiosVersions = {
    formula: formulaVersion,
    benchmark: benchmarkVersion,
    framework: fw?.version ?? null,
    evidencePolicy: pilot ? "pilot-review.1" : CIOS_EVIDENCE_POLICY_VERSION,
    completenessPolicy: CIOS_COMPLETENESS_POLICY_VERSION,
    consistencyPolicy: pilot ? "pilot-review.1" : CIOS_CONSISTENCY_POLICY_VERSION,
    realityPolicy: pilot ? "pilot-scope.1" : CIOS_REALITY_POLICY_VERSION,
    decisions: [...config.approvedDecisionIds],
  };
  return {
    ...(assessment?{pilotEvidence:{...assessment,reality:checkScope(portfolio.scope,claim?.claimed,claim?.evidenceSupported,assessment.conflicts.some(c=>c.startsWith("market/")),portfolio.range)}}:{}),
    version: benchmarkVersion, versions, nodes, dimensions, dimensionDetails, pain: val("pain"),
    framework: { id: fwId, name: fw?.name ?? null, version: fw?.version ?? null, status: fwStatus, score: frameworkScore, missing: frameworkMissing, source: fw?.source ?? null, weightsSum, contributions },
    confidence: { score: confidence, modifier, completeness, evidenceQuality: assessment ? assessment.quality : evq, consistency: assessment ? assessment.consistency : cons, missing: confMissing, detail: { completeness: completenessDetail, evidence: ev, consistency: consDetail, adjustments: confidencePenalties, baseScore: baseConfidence == null ? null : r6(baseConfidence) } },
    reality: { penalty, checks, run: checks.length > 0, rule: REALITY_COMBINE_RULE, status: realityStatus },
    breakdown: { frameworkScore, confidence, modifier, adjusted, penalty, final: finalScore },
    final: finalScore, finalMissing, blockers, status, undefinedInSpec: [...UNDEFINED_IN_SPEC],
  };
}
