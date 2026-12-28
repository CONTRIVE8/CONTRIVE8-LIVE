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

/** Explicit pilot registry. Production selectors continue to expose only their approved entries. */
function profile(id:string,name:string,purpose:string,requiredInputs:string[],percentages:number[]):FrameworkDefinition {
 const dimensions=DIMENSION_IDS.filter((_,i)=>percentages[i]>0);
 const weights=Object.fromEntries(dimensions.map(d=>[d,percentages[DIMENSION_IDS.indexOf(d)]/100]));
 return {id,name,purpose,requiredInputs,dimensions,weights,version:id+"-pilot.1",benchmarkVersion:"cios-2-bands.1",status:"active",supportedStages:"all",supportedBusinessModels:"all",missingDataPolicy:"withhold",source:"CIOS 2.0 pilot, roadmap p.13"};
}
export const pilotFrameworks = [
  profile(
    "idea_validation",
    "Idea",
    "Confirm the problem before building.",
    ["customer interview", "current workaround"],
    [30, 25, 20, 20, 0, 5],
  ),
  profile("hackathon", "Hackathon", "Demonstrate a working solution within the deadline.", ["prototype", "task test"], [20, 10, 30, 25, 5, 10]),
  profile(
    "startup_execution",
    "Startup Execution",
    "Test delivery and adoption.",
    ["delivery record", "adoption cohort"],
    [15, 15, 25, 10, 15, 20],
  ),
  profile("investor", "Investor", "Review traction and market assumptions.", ["revenue record", "market source"], [25, 30, 0, 10, 20, 15]),
  profile("market_opportunity", "Market", "Verify reachable demand.", ["channel data", "customer validation"], [20, 50, 5, 15, 10, 0]),
];
export const founderProfiles=pilotFrameworks.slice(0,3);
