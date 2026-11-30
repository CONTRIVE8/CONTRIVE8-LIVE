// Deterministic fixtures for CIOS tests. Every expected number is worked out by hand from the CIOS specification tables and formulas
// (the arithmetic is shown in the comments), not copied from the engine's output. Used by tests only.
import type { CiosConfig, CiosInputs } from "./engine";

/** TEST ONLY. The spec does not define the Problem dimension (GAP-01), so production leaves it undefined. Tests use this to exercise the rest of the pipeline. */
export const TEST_ONLY_PROBLEM_CONFIG: CiosConfig = { problemParts: [["pain", 1]], approvedDecisionIds: ["TEST-ONLY-problem-equals-pain"] };

const analyses = (verdicts: ("weak" | "moderate" | "strong")[]) => verdicts.map((verdict, i) => ({ id: `a${i + 1}`, method: `m${i + 1}`, status: "ok" as const, verdict }));
const fields = (n: number) => Array.from({ length: n }, (_, i) => `f${i}`);

/**
 * STRONG, complete, well-evidenced (spec worked examples). Hand arithmetic:
 *  Pain = .30*80 + .25*70 + .25*90 + .20*79 = 79.8 Problem (test config) = 79.8
 *  Market size: TAM Rs100Cr -> 90, SAM Rs20Cr -> 70, SOM Rs1Cr -> 40 -> .40*90+.35*70+.25*40 = 70.5
 *  Growth: CAGR 14.87% -> 70, investment +50% -> 80 -> .6*70+.4*80 = 74
 *  Demand: search 76, community 70, validation(7 competitors) 85 -> 22.8+21+34 = 77.8
 *  Market = .4*70.5 + .3*74 + .3*77.8 = 73.74
 *  Feasibility = 60; Differentiation = 73.5; Traction = 64.5; Team = .35*80+.25*100+.2*60+.2*80 = 81
 *  Investor = .30*73.74 + .25*79.8 + .20*64.5 + .15*81 + .10*73.5 = 74.472
 *  Evidence (100+90+80+50)/4 = 80, completeness 16/20 = 80, consistency 4/5 = 80 -> confidence 80, modifier .94
 *  Reality: claimed 100 vs supported 60 -> ratio 1.667 -> penalty 7.   Final = 74.472*.94 - 7 = 63.00368
 */
export const STRONG: CiosInputs = {
  suppliedScores: { financialImpact: 80, timeImpact: 70, productivityImpact: 90, searchVolume: 80, searchGrowth: 70, reddit: 70, github: 80, stackoverflow: 60 },
  frustrationSurvey: 80, frustrationReview: 70, frustrationInterview: 90,
  potentialCustomers: 1_000_000, serviceableCustomers: 200_000, obtainableCustomers: 10_000, revenuePerCustomer: 1000,
  marketStartValue: 100, marketEndValue: 200, marketYears: 5, investmentPast: 100, investmentCurrent: 150, relevantCompetitors: 7,
  availableTech: 8, requiredTech: 10, estimatedHours: 600, maxHours: 1000, estimatedCost: 60000, maxBudget: 100000, availableTalent: 4, requiredTalent: 5,
  sameCoreCompetitors: 3, totalCompetitors: 10, gapRatings: ["better", "much_better", "same"], defensibility: ["tech", "data", "ip"], uniqueAdvantage: "very_strong",
  businessModel: "B2B SaaS", stage: "seed", customers: 500, annualRevenue: 800_000, growthPercent: 40, commitments: 3,
  teamExperience: "strong", teamTechnical: "expert", teamTrack: "some", teamCompleteness: "most",
  evidence: [{ field: "a", source: "government" }, { field: "b", source: "peer_reviewed" }, { field: "c", source: "database" }, { field: "d", source: "founder_claim" }],
  requiredFields: fields(20), filledFields: fields(16),
  analyses: analyses(["strong", "strong", "strong", "strong", "moderate"]),
  realityClaims: [{ label: "Market size", claimed: 100, evidenceSupported: 60 }],
};
export const STRONG_EXPECTED = { pain: 79.8, market: 73.74, feasibility: 60, differentiation: 73.5, traction: 64.5, team: 81, framework: 74.472, confidence: 80, modifier: 0.94, penalty: 7, final: 63.00368 };

/**
 * WEAK but complete. Hand arithmetic (every score from its table):
 *  Pain = .3*20+.25*20+.25*20+.2*20 = 20.   Market size 20 (all three tiers under Rs1Cr), growth: CAGR 0% -> 30, investment 0% -> 30 -> 30,
 *  demand: search 20, community 20, validation(0 competitors) 25 -> 6+6+10 = 22.  Market = .4*20+.3*30+.3*22 = 23.6
 *  Differentiation: novelty 0 (5 of 5 same core), gap 20, defensibility 0 (no factor), advantage 20 -> 0+6+0+4 = 10
 *  Traction (B2C seed, 10 customers): 20, revenue Rs0 -> 10, growth -5% -> 10, commitments 0 -> 10 -> 7+3+2+1.5 = 13.5.  Team 20.
 *  Investor = .3*23.6+.25*20+.2*13.5+.15*20+.1*10 = 18.78
 *  Evidence (30+0)/2 = 15, completeness 5/10 = 50, consistency 3/3 = 100 -> confidence = 17.5+6.75+20 = 44.25 -> modifier .83275
 *  Final = 18.78*.83275 = 15.639045 (no reality claims)
 */
export const WEAK: CiosInputs = {
  suppliedScores: { financialImpact: 20, timeImpact: 20, productivityImpact: 20, searchVolume: 20, searchGrowth: 20, reddit: 20, github: 20, stackoverflow: 20 },
  frustrationSurvey: 20, frustrationReview: 20, frustrationInterview: 20,
  potentialCustomers: 100, serviceableCustomers: 100, obtainableCustomers: 100, revenuePerCustomer: 100,
  marketStartValue: 100, marketEndValue: 100, marketYears: 5, investmentPast: 100, investmentCurrent: 100, relevantCompetitors: 0,
  availableTech: 1, requiredTech: 10, estimatedHours: 900, maxHours: 1000, estimatedCost: 90000, maxBudget: 100000, availableTalent: 1, requiredTalent: 5,
  sameCoreCompetitors: 5, totalCompetitors: 5, gapRatings: ["much_worse"], defensibility: [], uniqueAdvantage: "none",
  businessModel: "B2C", stage: "seed", customers: 10, annualRevenue: 0, growthPercent: -5, commitments: 0,
  teamExperience: "none", teamTechnical: "none", teamTrack: "none", teamCompleteness: "major_gaps",
  evidence: [{ field: "a", source: "unverified_web" }, { field: "b", source: "none" }],
  requiredFields: fields(10), filledFields: fields(5),
  analyses: analyses(["weak", "weak", "weak"]),
};
export const WEAK_EXPECTED = { pain: 20, market: 23.6, differentiation: 10, traction: 13.5, team: 20, framework: 18.78, confidence: 44.25, modifier: 0.83275, final: 15.639045 };
