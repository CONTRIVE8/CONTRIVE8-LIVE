// Framework registry. A framework = which dimensions count and how much. Weights must add up to 100% and a framework is selectable only
// when it is active, which needs approved weights and tests. Only Investor is defined by the CIOS specification; the others are
// registered as inactive until their criteria and weights are approved (GAP-08). Nothing here invents a weight.
import { CIOS_BENCHMARK_VERSION } from "./bands";

export type DimensionId = "problem" | "market" | "feasibility" | "differentiation" | "traction" | "team";
export const DIMENSION_IDS: readonly DimensionId[] = ["problem", "market", "feasibility", "differentiation", "traction", "team"];

export interface FrameworkDefinition {
  id: string; name: string; purpose: string; version: string; status: "active" | "inactive";
  dimensions: DimensionId[]; weights: Partial<Record<DimensionId, number>> | null;
  requiredInputs: string[]; supportedStages: string[] | "all"; supportedBusinessModels: string[] | "all";
  benchmarkVersion: string;
  /** "withhold": a missing required dimension withholds the framework score. Weights are never redistributed (the spec does not allow it). */
  missingDataPolicy: "withhold";
  source: string; inactiveReason?: string;
}

const EPS = 1e-9;
/** Returns every reason the configuration is invalid; an empty list means valid. */
export function validateFramework(f: FrameworkDefinition): string[] {
  const errs: string[] = [];
  if (!f.id?.trim()) errs.push("Framework id is empty");
  if (!f.version?.trim()) errs.push("Framework version is empty");
  if (f.status === "active" && !f.weights) errs.push("An active framework needs weights");
  if (f.weights) {
    const entries = Object.entries(f.weights);
    if (!entries.length) errs.push("Framework has no weights");
    for (const [k, w] of entries) {
      if (!DIMENSION_IDS.includes(k as DimensionId)) errs.push(`Unknown dimension "${k}"`);
      else if (!f.dimensions.includes(k as DimensionId)) errs.push(`Weight given for "${k}", which the framework does not list`);
      if (typeof w !== "number" || !Number.isFinite(w) || w <= 0 || w > 1) errs.push(`Weight for "${k}" must be above 0 and at most 1`);
    }
    const sum = entries.reduce((s, [, w]) => s + (typeof w === "number" ? w : 0), 0);
    if (Math.abs(sum - 1) > EPS) errs.push(`Weights add up to ${(sum * 100).toFixed(2)}%, not 100%`);
    for (const d of f.dimensions) if (!(d in f.weights)) errs.push(`Dimension "${d}" is listed but has no weight`);
  }
  return errs;
}

const NO_CRITERIA = "Criteria and weights are not yet approved (GAP-08), so this framework cannot be used.";
const draft = (id: string, name: string, purpose: string): FrameworkDefinition => ({
  id, name, purpose, version: "draft-0", status: "inactive", dimensions: [], weights: null, requiredInputs: [], supportedStages: "all", supportedBusinessModels: "all",
  benchmarkVersion: CIOS_BENCHMARK_VERSION, missingDataPolicy: "withhold", source: "Named in the CIOS specification; no weights given", inactiveReason: NO_CRITERIA,
});

export const FRAMEWORK_REGISTRY: readonly FrameworkDefinition[] = [
  {
    id: "investor", name: "Investor", purpose: "How an investor would weigh the startup. Feasibility is calculated and shown but is not part of this framework.", version: "investor-v1", status: "active",
    dimensions: ["market", "problem", "traction", "team", "differentiation"], weights: { market: 0.30, problem: 0.25, traction: 0.20, team: 0.15, differentiation: 0.10 },
    requiredInputs: [], supportedStages: "all", supportedBusinessModels: "all", benchmarkVersion: CIOS_BENCHMARK_VERSION, missingDataPolicy: "withhold",
    source: "Worked example in the CIOS specification",
  },
  draft("idea_validation", "Idea Validation", "Early-stage ideas where market evidence and traction are limited."),
  draft("hackathon", "Hackathon Evaluation", "Structured evaluation of ideas and projects in hackathons (innovation, feasibility, impact, execution)."),
  draft("startup_execution", "Startup Execution", "Readiness to execute the next stage."),
  draft("market_opportunity", "Market Opportunity", "Strength of the market opportunity."),
];

export function getFramework(id: string, extra: readonly FrameworkDefinition[] = []): FrameworkDefinition | null {
  return [...FRAMEWORK_REGISTRY, ...extra].find((f) => f.id === id) ?? null;
}
/** Frameworks a person may choose: active and valid. */
export function selectableFrameworks(extra: readonly FrameworkDefinition[] = []): FrameworkDefinition[] {
  return [...FRAMEWORK_REGISTRY, ...extra].filter((f) => f.status === "active" && validateFramework(f).length === 0);
}
