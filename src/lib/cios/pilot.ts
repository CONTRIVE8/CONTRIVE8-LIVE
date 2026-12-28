// Experimental calculation policies. Only selected by an explicit config, never by an answer.
import type { DimensionId } from "./frameworks";
export const PILOT_FORMULA = "cios-2-pilot.1";
export const PILOT_BANDS = "cios-2-bands.1";
export const frequency = {
  never: 0,
  rare: 10,
  annual: 20,
  quarterly: 35,
  monthly: 50,
  weekly: 70,
  daily: 90,
  repeatedDaily: 100,
};
export const impactEdges = {
  money: [0, 10000, 50000, 200000, 500000, 2000000, 10000000],
  hours: [0, 10, 40, 100, 250, 500, 1000],
};
const valid = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
export function impactBand(x: number, kind: keyof typeof impactEdges) {
  if (!valid(x)) return null;
  const i = impactEdges[kind].filter((edge) => x > edge).length;
  return { score: [0, 10, 20, 35, 50, 65, 80, 100][i], upper: impactEdges[kind][i] ?? null };
}
export function capacity(estimate: number, limit: number) {
  if (!valid(estimate) || !valid(limit) || !limit) return null;
  return [100, 90, 80, 65, 40, 20, 0][
    [0.5, 0.7, 0.85, 1, 1.25, 1.5].filter((edge) => estimate / limit > edge + Number.EPSILON * edge).length
  ];
}

export type PilotParts = [string, number][];
export const pilotParts: Record<DimensionId | "urgency" | "customerValidation", PilotParts> = {
  problem: [
    ["pain", 0.75],
    ["urgency", 0.25],
  ],
  urgency: [
    ["criticality", 0.45],
    ["timeSensitivity", 0.35],
    ["escalation", 0.2],
  ],
  customerValidation: [
    ["discovery", 0.2],
    ["activation", 0.25],
    ["commitmentQuality", 0.3],
    ["retention", 0.25],
  ],
  market: [
    ["market_size", 0.4],
    ["growth", 0.3],
    ["demand", 0.3],
  ],
  feasibility: [
    ["tech", 0.35],
    ["dev", 0.25],
    ["res", 0.25],
    ["talent", 0.15],
  ],
  differentiation: [
    ["outcome", 0.3],
    ["gap", 0.25],
    ["defensibility", 0.25],
    ["novelty", 0.1],
    ["switching", 0.1],
  ],
  traction: [
    ["cust", 0.35],
    ["rev", 0.3],
    ["grow", 0.2],
    ["commit", 0.15],
  ],
  team: [
    ["tcap", 0.25],
    ["domain", 0.2],
    ["delivery", 0.25],
    ["tcomp", 0.15],
    ["availability", 0.15],
  ],
};
export const demandProfiles = {
  mvp: [25, 20, 55],
  consumer: [30, 25, 45],
  saas: [15, 15, 70],
  enterprise: [10, 10, 80],
  developer: [20, 35, 45],
  agriculture: [10, 20, 70],
  government: [5, 10, 85],
  education: [25, 25, 50],
} as const;
export interface PilotInputs {
  portfolio?: import("./pilotEvidence").Portfolio;
  mode?: string;
  distinctLosses?: boolean;
  validationEvidence?: string[];
  tractionEvidence?: string[];
  frequency?: keyof typeof frequency;
  criticality?: number;
  marketBasis?: string;
  reachable?: number;
  conversionPercent?: number;
  comparisonBasis?: string;
  complexity?: string;
  operationalDependencies?: string;
  regulatoryDependencies?: string;
  profile?: keyof typeof demandProfiles;
  search?: {
    volumePercentile?: number;
    growthPercentile?: number;
    peerReference?: string;
    commercial?: number;
    total?: number;
    mean?: number;
    deviation?: number;
    recent?: number;
    previous?: number;
  };
  community?: {
    problems?: number;
    reviewed?: number;
    requests?: number;
    unresolved?: number;
    assessable?: number;
    contributorPercentile?: number;
    peerReference?: string;
  };
  adoption?: {
    completedTasks?: number;
    attemptedTasks?: number;
    newPaying?: number;
    trialUsers?: number;
    registered?: number;
    active?: number;
    paying?: number;
    interviewed?: number;
    pilots?: number;
    activated?: number;
    eligible?: number;
    retained?: number;
    starting?: number;
    lost?: number;
    previousMRR?: number;
    currentMRR?: number;
  };
}
export function percent(n?: number, d?: number) {
  return valid(n) && valid(d) && Number.isSafeInteger(n) && Number.isSafeInteger(d) && d > 0 && n <= d ? 100 * (n / d) : null;
}
export function change(current?: number, previous?: number) {
  if (!valid(current) || !valid(previous) || previous === 0) return null;
  const v = ((current - previous) / previous) * 100;
  return Number.isFinite(v) ? v : null;
}
export function stability(mean?: number, deviation?: number) {
  return valid(mean) && mean > 0 && valid(deviation) ? 100 / (1 + deviation / mean) : null;
}

export function weightedPilot(parts: PilotParts, value: (key: string) => number | null) {
  if (new Set(parts.map(([key]) => key)).size !== parts.length) return null;
  let sum = 0,
    weights = 0;
  for (const [key, w] of parts) {
    if (!valid(w) || w > 1) return null;
    if (!w) continue;
    const x = value(key);
    if (!valid(x) || x > 100) return null;
    sum += w * x;
    weights += w;
  }
  return Math.abs(weights - 1) < 1e-12 ? Math.round(sum * 1e6) / 1e6 : null;
}
export const reviewTerms = {
  timeSensitivity: "Time sensitivity",
  escalation: "Escalation severity",
  discovery: "Discovery",
  commitmentQuality: "Commitment quality",
  outcome: "Customer outcome improvement",
  switching: "Ease of switching",
  domain: "Domain knowledge",
  delivery: "Delivery record",
  availability: "Availability",
  stageTraction: "Stage-specific traction",
} as const;
export type ReviewTerm = keyof typeof reviewTerms;
export interface PilotRating {
  score: number;
  reviewer: string;
  evidenceId: string;
  rationale: string;
}
export type PilotReview = Partial<Record<ReviewTerm, PilotRating>>;
export const nonblank = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0;
