import { describe, it, expect } from "vitest";
import { evaluateCios, confidenceModifier, type CiosInputs } from "./engine";
import { STRONG, WEAK, TEST_ONLY_PROBLEM_CONFIG } from "./fixtures";
import {
  impactEdges,
  impactBand,
  capacity,
  change,
  percent,
  stability,
  demandProfiles,
  reviewTerms,
  weightedPilot,
  pilotParts,
  type PilotReview,
} from "./pilot";
import { snapshotPayload } from "./snapshot";
import { unitEconomics } from "../strategy/finance";
const reviews: PilotReview = Object.fromEntries(
  Object.keys(reviewTerms).map((key) => [
    key,
    { score: 80, reviewer: "test reviewer", evidenceId: key, rationale: "fixture for " + key },
  ]),
);
const input: CiosInputs = {
  ...STRONG,
  stage: "mvp",
  lossPerIncident: 300000,
  incidentsPerYear: 10,
  hoursPerIncident: 70,
  timeIncidentsPerYear: 10,
  affectedUsers: 100,
  lostOutputPerUser: 30000,
  frustrationSurvey: 80,
  frustrationReview: 80,
  frustrationInterview: 80,
  pilot: {
    distinctLosses: true,
    frequency: "daily",
    criticality: 80,
    reachable: 50000,
    conversionPercent: 20,
    marketBasis: "Annual cohort estimate",
    comparisonBasis: "Comparable alternatives",
    validationEvidence: ["cohort"],
    search: {
      peerReference: "matched market",
      volumePercentile: 90,
      growthPercentile: 100,
      recent: 150,
      previous: 100,
      commercial: 6000,
      total: 20000,
      mean: 40,
      deviation: 10,
    },
    community: {
      peerReference: "matched market",
      problems: 70,
      reviewed: 100,
      requests: 70,
      unresolved: 7,
      assessable: 10,
      contributorPercentile: 70,
    },
    adoption: {
      eligible: 100,
      activated: 80,
      starting: 100,
      retained: 80,
      lost: 20,
      previousMRR: 1000,
      currentMRR: 950,
      trialUsers: 50,
      newPaying: 5,
    },
  },
};
const run = (i = input, r = reviews) => evaluateCios(i, { pilot: true, pilotReview: r, approvedDecisionIds: [] });
describe("CIOS pilot", () => {
  for (const kind of ["money", "hours"] as const)
    impactEdges[kind].forEach((x, i) =>
      it(kind + " upper edge " + x, () => {
        const scores = [0, 10, 20, 35, 50, 65, 80, 100];
        expect(impactBand(x, kind)?.score).toBe(scores[i]);
        if (x) expect(impactBand(x - 0.001, kind)?.score).toBe(scores[i]);
        expect(impactBand(x + 0.001, kind)?.score).toBe(scores[i + 1]);
      }),
    );
  [50, 70, 85, 100, 125, 150].forEach((x, i) =>
    it("capacity " + x, () => {
      const scores = [100, 90, 80, 65, 40, 20, 0];
      expect(capacity(x, 100)).toBe(scores[i]);
      expect(capacity(x - 0.001, 100)).toBe(scores[i]);
      expect(capacity(x + 0.001, 100)).toBe(scores[i + 1]);
    }),
  );
  it("rejects bad denominators, counts and overflow", () => {
    expect(capacity(0.07, 0.1)).toBe(90);
    expect(capacity(0, 1)).toBe(100);
    for (const bad of [NaN, Infinity, -1, 0]) {
      expect(percent(1, bad)).toBeNull();
      expect(change(1, bad)).toBeNull();
      expect(capacity(1, bad)).toBeNull();
      expect(stability(bad, 1)).toBeNull();
    }
    expect(percent(1.1, 3)).toBeNull();
    expect(percent(4, 3)).toBeNull();
    expect(percent(0, 4)).toBe(0);
    const n = run({
      ...input,
      revenuePerCustomer: Number.MAX_VALUE,
      marketYears: 0.00001,
      investmentPast: Number.MIN_VALUE,
    }).nodes;
    for (const k of ["market_size", "growth", "cagr_s", "invg_s"]) expect(n[k].status).toBe("invalid");
  });
  it("reproduces diagnostics and all six dimensions", () => {
    const r = run();
    expect(r).toEqual(run());
    expect(r.dimensions).toEqual({ problem: 80, market: 69.8, feasibility: 85, differentiation: 71.5, traction: 80, team: 85 });
    for (const [k, v] of Object.entries({
      intent: 30,
      stability: 80,
      yoy: 50,
      search: 80,
      community: 70,
      market_size: 60.5,
      demand: 78,
      mrr: -5,
      churn: 20,
      paidConversion: 10,
      frequency: 90,
      dev: 90,
    }))
      expect(r.nodes[k].value, k).toBe(v);
    expect(r.confidence.score).toBeNull();
    expect(r.final).toBeNull();
    expect(r.reality.run).toBe(false);
    expect(() =>
      snapshotPayload({ inputs: input, result: r, userId: "a", workspaceId: null, taskId: null, supersedesId: null }),
    ).toThrow();
    for (const node of Object.values(r.nodes))
      if (node.status === "computed") {
        expect(node.formula).toBeTruthy();
        expect(Object.keys(node.inputs).length || node.band, node.id).toBeTruthy();
      }
  });
  it("keeps recurrence separate and requires distinct impacts", () => {
    expect(run({ ...input, pilot: { ...input.pilot, frequency: "never" } }).dimensions.problem).toBe(80);
    expect(run({ ...input, pilot: { ...input.pilot, distinctLosses: false } }).dimensions.problem).toBeNull();
    expect(run({ ...input, lossPerIncident: undefined }).pain).toBeNull();
    expect(weightedPilot(pilotParts.problem, (k) => (k === "pain" ? 80 : 75))).toBe(78.75);
    expect(0.5 * 80 + 0.25 * 90 + 0.25 * 75).toBe(81.25);
  });
  it("rejects missing, unsupported and out of range ratings", () => {
    for (const patch of [{ score: NaN }, { score: -1 }, { score: 101 }, { reviewer: " " }, { evidenceId: "" }, { rationale: "" }])
      expect(run(input, { ...reviews, delivery: { ...reviews.delivery!, ...patch } }).dimensions.team).toBeNull();
    expect(run(input, {}).dimensions.problem).toBeNull();
    expect(run({}).final).toBeNull();
    expect(run({ ...input, pilot: { ...input.pilot, comparisonBasis: "" } }).dimensions.differentiation).toBeNull();
    expect(run({ ...input, sameCoreCompetitors: 1.2 }).dimensions.differentiation).toBeNull();
    expect(run({ ...input, obtainableCustomers: 300000 }).dimensions.market).toBeNull();
    expect(run({ ...input, stage: "seed", customers: 2.5 }).dimensions.traction).toBeNull();
    expect(
      run({ ...input, pilot: { ...input.pilot, adoption: { ...input.pilot.adoption, lost: 21 } } }).nodes.retention.status,
    ).toBe("invalid");
  });
  it("requires separate traction evidence", () => {
    expect(run({ ...input, pilot: { ...input.pilot, validationEvidence: [" stageTraction "] } }).dimensions.traction).toBeNull();
    expect(run({ ...input, stage: "seed", pilot: { ...input.pilot, tractionEvidence: ["orders"] } }).dimensions.traction).toBe(
      64.5,
    );
  });
  it("validates all pilot weights, missing and zero weights", () => {
    for (const parts of Object.values(pilotParts)) expect(weightedPilot(parts, () => 100)).toBe(100);
    for (const weights of Object.values(demandProfiles)) expect(weights.reduce<number>((a, b) => a + b, 0)).toBe(100);
    expect(
      weightedPilot(
        [
          ["a", 1],
          ["b", 0],
        ],
        (k) => (k === "a" ? 0 : null),
      ),
    ).toBe(0);
    expect(weightedPilot([["a", 0.5]], () => 90)).toBeNull();
    expect(weightedPilot([["a", 1]], () => null)).toBeNull();
    const [s, c, v] = demandProfiles.mvp;
    expect((80 * s + 70 * c + 30 * v) / 100).toBe(50.5);
  });
  it("regresses roadmap corrections independently of the pilot", () => {
    const strong = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    expect(strong.nodes.dev.value).toBe(40);
    expect(strong.nodes.market_size.value).toBe(70.5);
    expect(strong.nodes.growth.value).toBe(74);
    expect(strong.dimensions.market).toBe(73.74);
    expect(strong.dimensions.differentiation).toBe(73.5);
    expect(strong.final).toBe(63.00368);
    expect(evaluateCios(WEAK, TEST_ONLY_PROBLEM_CONFIG).final).toBe(15.639045);
    expect(evaluateCios(STRONG).final).toBeNull();
    const investor = 72 * 0.3 + 77 * 0.25 + 66 * 0.2 + 77 * 0.15 + 71 * 0.1;
    expect(investor).toBeCloseTo(72.7);
    expect(investor * confidenceModifier(80) - 7).toBeCloseTo(61.338);
    expect(
      unitEconomics({
        marketingCost: 40000,
        salesCost: 20000,
        newCustomers: 30,
        monthlyRevenuePerCustomer: 800,
        grossMarginPercent: 70,
        lifetimeMonths: 10,
      }),
    ).toMatchObject({ result: { cac: 2000, ltv: 5600, ratio: 2.8, paybackMonths: 3.57 } });
  });
});
it("uses discovery alone before MVP, rejects unsupported reach, and reproduces the old modifier illustration", () => {
  const early = run({ ...input, stage: "idea", pilot: { ...input.pilot, adoption: undefined } });
  expect(early.nodes.customerValidation.value).toBe(80);
  expect(early.dimensions.market).toBe(69.8);
  expect(run({ ...input, pilot: { ...input.pilot, reachable: 10 } }).dimensions.market).toBeNull();
  expect([0, 50, 80, 100].map((c) => Number((80 * confidenceModifier(c)).toFixed(2)))).toEqual([56, 68, 75.2, 80]);
});

describe("pre-commit independent scoring checks", () => {
  // With Discovery at 0 the MVP mix scores 0 + 20 + 24 + 20 = 64.
  // Search 80, community 70. Expected percentages are independent of the configuration arrays.
  const expected = {mvp:69.2,consumer:70.3,saas:67.3,enterprise:66.2,developer:69.3,agriculture:66.8,government:65.4,education:69.5};
  for (const profile of Object.keys(expected) as (keyof typeof expected)[]) {
    it("applies the " + profile + " signal mix", () => {
      const r = run({...input,pilot:{...input.pilot,profile}},{...reviews,discovery:{...reviews.discovery!,score:0}});
      expect(r.nodes.customerValidation.value).toBe(64);
      expect(r.nodes.demand.value).toBeCloseTo(expected[profile],6);
      expect(r.dimensions.market).toBeCloseTo(24.2 + 22.2 + .3*expected[profile],6);
    });
  }
  const dimensions=[80,69.8,85,71.5,80,85];
  const frameworks={
    idea_validation:[30,25,20,20,0,5], hackathon:[20,10,30,25,5,10], startup_execution:[15,15,25,10,15,20],
    investor:[25,30,0,10,20,15], market_opportunity:[20,50,5,15,10,0],
  };
  for(const [framework,weights] of Object.entries(frameworks)){
    it("checks six dimensions and the total for "+framework,()=>{
      const r=run({...input,framework});
      expect(Object.values(r.dimensions)).toEqual(dimensions);
      expect(r.framework.score).toBeCloseTo(weights.reduce((sum,w,k)=>sum+w*dimensions[k]/100,0),6);
      expect(r.framework.contributions).toHaveLength(weights.filter(Boolean).length);
    });
  }
  it("withholds an unsupported stage and rejects invalid pilot weights",()=>{
    expect(run({...input,stage:"unknown"}).dimensions.traction).toBeNull();
    expect(weightedPilot([["same",.5],["same",.5]],()=>100)).toBeNull();
    expect(weightedPilot([["a",1.1],["b",-.1]],()=>0)).toBeNull();
    for(const terms of Object.values(pilotParts))expect(weightedPilot(terms,()=>0)).toBe(0);
  });
});
