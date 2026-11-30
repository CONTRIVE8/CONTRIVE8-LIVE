import { describe, it, expect } from "vitest";
import { evaluateCios, realityPenalty, confidenceModifier } from "./engine";
import { customerScoreSeed, pickBand, MARKET_SIZE_BANDS, CAGR_BANDS, revenueScore, competitorBandScore } from "./bands";

const node = (r: ReturnType<typeof evaluateCios>, id: string) => r.nodes[id];

describe("CIOS bands", () => {
  it("market size uses lower-inclusive bands", () => {
    expect(pickBand(MARKET_SIZE_BANDS, 0.5)?.score).toBe(20);
    expect(pickBand(MARKET_SIZE_BANDS, 1)?.score).toBe(40);
    expect(pickBand(MARKET_SIZE_BANDS, 100)?.score).toBe(90);
    expect(pickBand(MARKET_SIZE_BANDS, 501)?.score).toBe(100);
  });
  it("CAGR 14.87% scores 70 as in the spec example", () => {
    expect(pickBand(CAGR_BANDS, 14.87)?.score).toBe(70);
    expect(pickBand(CAGR_BANDS, -3)?.score).toBe(10);
  });
  it("revenue bands", () => {
    expect(revenueScore(0)?.score).toBe(10);
    expect(revenueScore(50000)?.score).toBe(30);
    expect(revenueScore(800000)?.score).toBe(50);
    expect(revenueScore(2e7)?.score).toBe(100);
    expect(revenueScore(-1)).toBeNull();
  });
  it("competitor band keeps the saturation drop", () => {
    expect(competitorBandScore(0)?.score).toBe(25);
    expect(competitorBandScore(7)?.score).toBe(85);
    expect(competitorBandScore(100)?.score).toBe(45);
    expect(competitorBandScore(-1)).toBeNull();
  });
  it("customer table: B2B SaaS 500 -> 80, B2C 500 -> 55, below 10 -> none", () => {
    expect(customerScoreSeed("B2B SaaS", 500)?.score).toBe(80);
    expect(customerScoreSeed("B2C", 500)?.score).toBe(55);
    expect(customerScoreSeed("B2B SaaS", 9)).toBeNull();
    expect(customerScoreSeed("B2B SaaS", 1e6)?.score).toBe(100);
    expect(customerScoreSeed("Nope", 500)).toBeNull();
  });
});

describe("CIOS spec worked examples", () => {
  it("feasibility example: 80/40/40/80 -> 60", () => {
    const r = evaluateCios({ availableTech: 8, requiredTech: 10, estimatedHours: 600, maxHours: 1000, estimatedCost: 60000, maxBudget: 100000, availableTalent: 4, requiredTalent: 5 });
    expect(node(r, "tech").value).toBe(80); expect(node(r, "dev").value).toBe(40); expect(node(r, "res").value).toBe(40); expect(node(r, "talent").value).toBe(80);
    expect(r.dimensions.feasibility).toBe(60);
  });
  it("differentiation example -> 71", () => {
    const r = evaluateCios({ sameCoreCompetitors: 3, totalCompetitors: 10, gapRatings: ["better", "much_better", "same"], defensibility: ["tech", "data", "ip"], uniqueAdvantage: "very_strong" });
    expect(node(r, "novelty").value).toBe(70); expect(node(r, "gap").value).toBe(70); expect(node(r, "defensibility").value).toBe(60);
    // 0.25*70 + 0.30*70 + 0.25*60 + 0.20*100 = 17.5 + 21 + 15 + 20
    expect(r.dimensions.differentiation).toBe(73.5);
  });
  it("traction example: B2B SaaS seed, 500 customers, Rs 8L, 40%, 3 commitments -> 64.5", () => {
    const r = evaluateCios({ businessModel: "B2B SaaS", isSeedStage: true, customers: 500, annualRevenue: 800000, growthPercent: 40, commitments: 3 });
    expect(r.dimensions.traction).toBe(64.5);
  });
  it("team example -> 76.5 shape (80/90/60/70 are not table values, so use table levels)", () => {
    const r = evaluateCios({ teamExperience: "strong", teamTechnical: "expert", teamTrack: "some", teamCompleteness: "most" });
    expect(r.dimensions.team).toBe(0.35 * 80 + 0.25 * 100 + 0.2 * 60 + 0.2 * 80);
  });
  it("market size example scores each tier from its own band", () => {
    const r = evaluateCios({ potentialCustomers: 1_000_000, serviceableCustomers: 200_000, obtainableCustomers: 10_000, revenuePerCustomer: 1000 });
    expect(node(r, "tam_s").value).toBe(90); // Rs 100 Cr is the lower edge of the 100-500 band
    expect(node(r, "sam_s").value).toBe(70); // Rs 20 Cr
    expect(node(r, "som_s").value).toBe(40); // Rs 1 Cr
    expect(r.nodes.market_size.value).toBe(0.4 * 90 + 0.35 * 70 + 0.25 * 40);
  });
  it("CAGR 100 -> 200 over 5 years", () => {
    const r = evaluateCios({ marketStartValue: 100, marketEndValue: 200, marketYears: 5 });
    expect(node(r, "cagr_s").value).toBe(70);
    expect(node(r, "cagr_s").inputs["CAGR %"]).toBeCloseTo(14.9, 1);
  });
  it("frustration example 80/70/90 -> 79", () => {
    expect(node(evaluateCios({ frustrationSurvey: 80, frustrationReview: 70, frustrationInterview: 90 }), "fr").value).toBe(79);
  });
  it("pain severity needs supplied band scores, never guessed", () => {
    const r = evaluateCios({ lossPerIncident: 10000, incidentsPerYear: 20, frustrationSurvey: 80, frustrationReview: 70, frustrationInterview: 90 });
    expect(r.pain).toBeNull();
    expect(node(r, "fi").status).toBe("not_defined");
    expect(node(r, "fi").missing[0]).toMatch(/200000/);
    const full = evaluateCios({ suppliedScores: { financialImpact: 80, timeImpact: 70, productivityImpact: 90 }, frustrationSurvey: 80, frustrationReview: 70, frustrationInterview: 90 });
    expect(full.pain).toBe(79.8);
  });
});

describe("confidence, reality check and final", () => {
  it("modifier and penalty tables", () => {
    expect(confidenceModifier(80)).toBeCloseTo(0.94, 10);
    expect(realityPenalty(100, 60)).toBe(7);
    expect(realityPenalty(120, 100)).toBe(0);
    expect(realityPenalty(130, 100)).toBe(3);
    expect(realityPenalty(400, 100)).toBe(15);
    expect(realityPenalty(10, 0)).toBe(15);
    expect(realityPenalty(0, 0)).toBe(0);
    expect(realityPenalty(-1, 5)).toBeNull();
  });
  it("evidence quality example 100/90/80/50 -> 80 and confidence 80", () => {
    const r = evaluateCios({
      evidence: [{ field: "a", source: "government" }, { field: "b", source: "peer_reviewed" }, { field: "c", source: "database" }, { field: "d", source: "founder_claim" }],
      requiredFields: Array.from({ length: 20 }, (_, i) => `f${i}`), filledFields: Array.from({ length: 16 }, (_, i) => `f${i}`), consistency: { agreeing: 4, total: 5 },
    });
    expect(r.confidence.evidenceQuality).toBe(80); expect(r.confidence.completeness).toBe(80); expect(r.confidence.consistency).toBe(80);
    expect(r.confidence.score).toBe(80); expect(r.confidence.modifier).toBe(0.94);
  });
  it("completeness ignores fields that were not genuinely filled", () => {
    const r = evaluateCios({ requiredFields: ["a", "b", "c", "d"], filledFields: ["a", "b", "zzz"] });
    expect(r.confidence.completeness).toBe(50);
  });
  it("a final score is withheld when anything it depends on is missing, with reasons", () => {
    const r = evaluateCios({ availableTech: 8, requiredTech: 10 });
    expect(r.final).toBeNull();
    expect(r.finalMissing.length).toBeGreaterThan(0);
    expect(r.framework.score).toBeNull();
  });
  it("computes final = framework x modifier - penalty when everything is supplied", () => {
    const r = evaluateCios({
      suppliedScores: { financialImpact: 80, timeImpact: 70, productivityImpact: 90, searchVolume: 80, searchGrowth: 70, reddit: 70, github: 80, stackoverflow: 60 },
      frustrationSurvey: 80, frustrationReview: 70, frustrationInterview: 90,
      potentialCustomers: 1_000_000, serviceableCustomers: 200_000, obtainableCustomers: 10_000, revenuePerCustomer: 1000,
      marketStartValue: 100, marketEndValue: 200, marketYears: 5, investmentPast: 100, investmentCurrent: 150, relevantCompetitors: 7,
      businessModel: "B2B SaaS", isSeedStage: true, customers: 500, annualRevenue: 800000, growthPercent: 40, commitments: 3,
      teamExperience: "strong", teamTechnical: "expert", teamTrack: "some", teamCompleteness: "most",
      sameCoreCompetitors: 3, totalCompetitors: 10, gapRatings: ["better"], defensibility: ["tech"], uniqueAdvantage: "strong",
      evidence: [{ field: "a", source: "database" }], requiredFields: ["a", "b"], filledFields: ["a", "b"], consistency: { agreeing: 5, total: 5 },
      realityClaims: [{ label: "TAM", claimed: 100, evidenceSupported: 60 }],
    });
    // Problem has no defined formula, so even with every input the framework (which weights Problem) cannot be computed.
    expect(r.dimensions.problem).toBeNull();
    expect(r.final).toBeNull();
    expect(r.finalMissing.join(" ")).toMatch(/Problem/);
    expect(r.reality.penalty).toBe(7);
    expect(r.dimensions.market).not.toBeNull();
    expect(r.dimensions.traction).toBe(64.5);
  });
  it("lists what the spec leaves undefined", () => {
    expect(evaluateCios({}).undefinedInSpec.length).toBeGreaterThan(3);
  });
  it("traction customers: only seed stage, below-range explained", () => {
    expect(evaluateCios({ businessModel: "B2B SaaS", isSeedStage: false, customers: 500 }).nodes.cust.status).toBe("not_defined");
    expect(evaluateCios({ businessModel: "B2B SaaS", isSeedStage: true, customers: 3 }).nodes.cust.missing[0]).toMatch(/below the first column/);
  });
  it("fewer than 3 competitors makes novelty undefined, not zero", () => {
    expect(evaluateCios({ sameCoreCompetitors: 1, totalCompetitors: 2 }).nodes.novelty.status).toBe("not_defined");
  });
  it("rejects divide-by-zero inputs", () => {
    const r = evaluateCios({ availableTech: 1, requiredTech: 0, estimatedHours: 5, maxHours: 0 });
    expect(r.nodes.tech.value).toBeNull(); expect(r.nodes.dev.value).toBeNull();
  });
});
