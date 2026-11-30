// CIOS engine verification: fixtures with hand-derived expectations, every benchmark boundary, state handling, confidence/reality/final,
// determinism and property-style checks. Expected numbers come from the CIOS specification, not from running the engine.
import { describe, expect, it } from "vitest";
import { evaluateCios, realityPenalty, confidenceModifier, type CiosConfig, type CiosInputs } from "./engine";
import { BENCHMARKS, CIOS_BENCHMARK_VERSION, CUSTOMER_TABLE_SEED, CUSTOMER_THRESHOLDS, UNDEFINED_IN_SPEC, customerScoreFromTable, pickBand } from "./bands";
import { SPEC_GAPS } from "./gaps";
import { STRONG, STRONG_EXPECTED, TEST_ONLY_PROBLEM_CONFIG, WEAK, WEAK_EXPECTED } from "./fixtures";
import { FRAMEWORK_REGISTRY, selectableFrameworks, validateFramework, type FrameworkDefinition } from "./frameworks";
import { consistencyFromAnalyses, consistencyFromCounts } from "./consistency";
import { evidenceQuality } from "./evidence";
import { assessClaim, combinePenalties } from "./reality";
import { CIOS_FORMULA_VERSION } from "./versions";

const near = (a: number | null, b: number, digits = 5) => { expect(a).not.toBeNull(); expect(a as number).toBeCloseTo(b, digits); };
const run = (i: CiosInputs, c?: CiosConfig) => evaluateCios(i, c);
const COMPLETE_CONFIG = TEST_ONLY_PROBLEM_CONFIG;

describe("fixture: strong, complete, well-evidenced startup (every figure derived by hand in fixtures.ts)", () => {
  const r = run(STRONG, COMPLETE_CONFIG);
  it("each dimension matches the hand calculation", () => {
    near(r.pain, STRONG_EXPECTED.pain); near(r.dimensions.problem, STRONG_EXPECTED.pain);
    near(r.dimensions.market, STRONG_EXPECTED.market); near(r.dimensions.feasibility, STRONG_EXPECTED.feasibility);
    near(r.dimensions.differentiation, STRONG_EXPECTED.differentiation); near(r.dimensions.traction, STRONG_EXPECTED.traction); near(r.dimensions.team, STRONG_EXPECTED.team);
  });
  it("framework, confidence, modifier, penalty and final match", () => {
    near(r.framework.score, STRONG_EXPECTED.framework); near(r.confidence.score, STRONG_EXPECTED.confidence); near(r.confidence.modifier, STRONG_EXPECTED.modifier);
    expect(r.reality.penalty).toBe(STRONG_EXPECTED.penalty); near(r.final, STRONG_EXPECTED.final);
    expect(r.status).toBe("COMPLETE"); expect(r.blockers).toEqual([]);
  });
  it("the breakdown reproduces the final score by hand: adjusted = framework x modifier, final = adjusted - penalty", () => {
    const b = r.breakdown;
    near(b.adjusted, (b.frameworkScore as number) * (b.modifier as number)); near(b.final, (b.adjusted as number) - b.penalty);
  });
  it("every dimension is COMPLETE with components, weights and versions", () => {
    for (const d of Object.values(r.dimensionDetails)) { expect(d.status).toBe("COMPLETE"); expect(d.formulaVersion).toBe(CIOS_FORMULA_VERSION); expect(d.benchmarkVersion).toBe(CIOS_BENCHMARK_VERSION); expect(d.components.length).toBeGreaterThan(0); }
    const w = r.dimensionDetails.traction.components.map((c) => c.weight);
    expect(w).toEqual([0.35, 0.30, 0.20, 0.15]);
  });
  it("versions are recorded, including the approved decisions in force", () => {
    expect(r.versions).toMatchObject({ formula: CIOS_FORMULA_VERSION, benchmark: CIOS_BENCHMARK_VERSION, framework: "investor-v1", consistencyPolicy: "consistency-v1", realityPolicy: "reality-v1" });
    expect(r.versions.decisions).toEqual(["TEST-ONLY-problem-equals-pain"]);
  });
});

describe("fixture: weak but complete startup", () => {
  const r = run(WEAK, COMPLETE_CONFIG);
  it("matches the hand calculation and treats genuine zeros as zeros", () => {
    near(r.dimensions.market, WEAK_EXPECTED.market); near(r.dimensions.differentiation, WEAK_EXPECTED.differentiation); near(r.dimensions.traction, WEAK_EXPECTED.traction); near(r.dimensions.team, WEAK_EXPECTED.team);
    expect(r.nodes.novelty.value).toBe(0); expect(r.nodes.defensibility.value).toBe(0); expect(r.nodes.novelty.status).toBe("computed");
    near(r.framework.score, WEAK_EXPECTED.framework); near(r.confidence.score, WEAK_EXPECTED.confidence); near(r.confidence.modifier, WEAK_EXPECTED.modifier); near(r.final, WEAK_EXPECTED.final);
  });
});

describe("fixture: contradictory claims", () => {
  it("a 10x exaggeration costs 15 and the final score is floored at 0 (never negative)", () => {
    const low: CiosInputs = { ...WEAK, realityClaims: [{ label: "Market", claimed: 1000, evidenceSupported: 100 }], teamExperience: "none" };
    const r = run(low, COMPLETE_CONFIG);
    expect(r.reality.penalty).toBe(15); expect(r.reality.checks[0].band).toBe("ratio above 3.0");
    // 15.639045 - 15 = 0.639 (still positive here); make it larger to prove the floor
    const lower = run({ ...low, evidence: [{ field: "a", source: "none" }], analyses: [{ id: "a", method: "x", status: "ok", verdict: "weak" }, { id: "b", method: "y", status: "ok", verdict: "weak" }, { id: "c", method: "z", status: "ok", verdict: "weak" }], requiredFields: ["a"], filledFields: [] }, COMPLETE_CONFIG);
    expect(lower.final).toBe(0); expect((lower.breakdown.adjusted as number) - lower.breakdown.penalty).toBeLessThan(0);
  });
  it("penalty is a positive magnitude subtracted once", () => {
    const r = run({ ...STRONG, realityClaims: [{ label: "x", claimed: 200, evidenceSupported: 100 }] }, COMPLETE_CONFIG);
    expect(r.reality.penalty).toBe(7); near(r.final, 74.472 * 0.94 - 7);
  });
});

describe("states are never conflated", () => {
  it("early idea with no customers: Traction is UNSUPPORTED (a spec gap), not zero", () => {
    const r = run({ businessModel: "B2C", stage: "seed", customers: 0, annualRevenue: 0, growthPercent: 0, commitments: 0 });
    expect(r.nodes.cust.status).toBe("not_defined"); expect(r.nodes.cust.gap).toBe("GAP-05");
    expect(r.dimensions.traction).toBeNull(); expect(r.dimensionDetails.traction.status).toBe("UNSUPPORTED"); expect(r.dimensionDetails.traction.gaps).toContain("GAP-05");
    expect(r.nodes.rev.value).toBe(10); // Rs 0 revenue is a real score of 10
  });
  it("incomplete market information is PARTIAL with the missing items named", () => {
    const r = run({ potentialCustomers: 1000, revenuePerCustomer: 100 });
    expect(r.dimensionDetails.market.status).toBe("UNSUPPORTED"); // search/community bands are spec gaps
    expect(r.dimensionDetails.market.missing.join(" ")).toMatch(/Serviceable/);
    expect(r.dimensions.market).toBeNull();
  });
  it("incomplete financial information: one half of a pair is missing, not invalid", () => {
    const r = run({ lossPerIncident: 10000 });
    expect(r.nodes.fi.status).toBe("missing");
    expect(r.nodes.fi.missing[0]).toMatch(/both values are needed/);
  });
  it("missing team information leaves Team INCOMPLETE, never 0", () => {
    const r = run({});
    expect(r.dimensionDetails.team.status).toBe("INCOMPLETE"); expect(r.dimensions.team).toBeNull();
    expect(run({ teamExperience: "strong" }).dimensionDetails.team.status).toBe("PARTIAL");
  });
  it("no external evidence: confidence and final are withheld with a reason", () => {
    const r = run({ ...STRONG, evidence: [] }, COMPLETE_CONFIG);
    expect(r.confidence.score).toBeNull(); expect(r.final).toBeNull(); expect(r.confidence.missing.join(" ")).toMatch(/Evidence quality/);
    expect(r.framework.score).not.toBeNull();
  });
  it("invalid numbers are FAILED, not scored as 0", () => {
    const r = run({ customers: -3, businessModel: "B2C", stage: "seed", annualRevenue: Number.NaN, growthPercent: Infinity, commitments: 2.5, estimatedHours: -1, maxHours: 10 });
    expect(r.nodes.cust.status).toBe("invalid"); expect(r.nodes.rev.status).toBe("invalid"); expect(r.nodes.grow.status).toBe("invalid"); expect(r.nodes.commit.status).toBe("invalid"); expect(r.nodes.dev.status).toBe("invalid");
    expect(r.dimensionDetails.traction.status).toBe("FAILED"); expect(r.status).toBe("FAILED");
    expect(r.blockers.some((b) => b.kind === "invalid_input")).toBe(true);
  });
  it("zero denominators are invalid, never Infinity or NaN", () => {
    const r = run({ availableTech: 1, requiredTech: 0, estimatedHours: 5, maxHours: 0, estimatedCost: 5, maxBudget: 0, availableTalent: 1, requiredTalent: 0, marketStartValue: 0, marketEndValue: 10, marketYears: 3, investmentPast: 0, investmentCurrent: 5 });
    for (const id of ["tech", "dev", "res", "talent", "cagr_s", "invg_s"]) { expect(r.nodes[id].status).toBe("invalid"); expect(r.nodes[id].value).toBeNull(); }
  });
  it("unsupported business model and stage are spec gaps", () => {
    expect(run({ businessModel: "Crypto", stage: "seed", customers: 100 }).nodes.cust.gap).toBe("GAP-05");
    expect(run({ businessModel: "B2C", stage: "series_a", customers: 100 }).nodes.cust.status).toBe("not_defined");
    expect(run({ businessModel: "B2C", customers: 100 }).nodes.cust.status).toBe("missing"); // stage not given: ask for it
    expect(run({ businessModel: "B2C", isSeedStage: true, customers: 100 }).nodes.cust.value).toBe(40); // older callers still work
  });
  it("Problem is not defined by the spec and says so; Investor is therefore UNSUPPORTED", () => {
    const r = run(STRONG);
    expect(r.dimensions.problem).toBeNull(); expect(r.dimensionDetails.problem.status).toBe("UNSUPPORTED"); expect(r.dimensionDetails.problem.gaps).toContain("GAP-01");
    expect(r.final).toBeNull(); expect(r.framework.status).toBe("UNSUPPORTED"); expect(r.blockers.some((b) => b.gap === "GAP-01")).toBe(true);
  });
  it("supplied scores outside 0-100 are invalid, not clamped", () => {
    const r = run({ suppliedScores: { financialImpact: 150 } });
    expect(r.nodes.fi.status).toBe("invalid");
  });
  it("an approved impact band set scores raw values and records the decision", () => {
    const cfg: CiosConfig = { impactBands: { financial: [{ lo: -Infinity, score: 10, label: "low" }, { lo: 100000, score: 60, label: "mid" }, { lo: 1e6, score: 90, label: "high" }] }, approvedDecisionIds: ["TEST-impact"] };
    const r = run({ lossPerIncident: 10000, incidentsPerYear: 20 }, cfg);
    expect(r.nodes.fi.value).toBe(60); expect(r.nodes.fi.band).toBe("mid");
    expect(r.versions.decisions).toEqual(["TEST-impact"]);
  });
  it("an approved novelty fallback applies its confidence penalty explicitly", () => {
    const cfg: CiosConfig = { noveltyFallback: { score: 50, confidencePenalty: 10 }, problemParts: [["pain", 1]], approvedDecisionIds: ["TEST-nov"] };
    const r = run({ ...STRONG, sameCoreCompetitors: 1, totalCompetitors: 2 }, cfg);
    expect(r.nodes.novelty.value).toBe(50); near(r.confidence.score, 70); expect(r.confidence.detail.adjustments[0].points).toBe(10); near(r.confidence.detail.baseScore, 80);
  });
  it("an approved customer table for another stage is used; a Problem formula whose weights miss 100% is rejected", () => {
    const cfg: CiosConfig = { customerTables: { series_a: { thresholds: [100, 1000], rows: { "B2C": [30, 60] }, belowFirst: 10 } }, problemParts: [["pain", 0.5]], approvedDecisionIds: ["T"] };
    expect(run({ businessModel: "B2C", stage: "series_a", customers: 500 }, cfg).nodes.cust.value).toBe(30);
    expect(run({ businessModel: "B2C", stage: "series_a", customers: 50 }, cfg).nodes.cust.value).toBe(10);
    expect(run({}, cfg).nodes.problem.status).toBe("not_defined");
  });
});

describe("every benchmark boundary (generated from the registry)", () => {
  const defs = BENCHMARKS.filter((b) => b.id !== "market.validation" && b.id !== "traction.commitments");
  it("registry lists the benchmark ranges, units and version", () => {
    expect(BENCHMARKS.length).toBeGreaterThanOrEqual(8 + 7);
    for (const b of BENCHMARKS) { expect(b.version).toBe(CIOS_BENCHMARK_VERSION); expect(b.unit.length).toBeGreaterThan(0); expect(b.boundary).toBe("lower-inclusive"); expect(b.bands.length).toBeGreaterThan(1); }
  });
  for (const b of defs) {
    it(`${b.id}: each lower edge belongs to its own band and the value just below belongs to the previous one`, () => {
      const finiteBands = [...b.bands].filter((x) => Number.isFinite(x.lo)).sort((x, y) => x.lo - y.lo);
      finiteBands.forEach((band, i) => {
        expect(pickBand(b.bands, band.lo)?.score).toBe(band.score);
        const prev = finiteBands[i - 1]; const eps = Math.max(Math.abs(band.lo) * 1e-9, 1e-9);
        if (prev) expect(pickBand(b.bands, band.lo - eps)?.score).toBe(prev.score);
      });
    });
  }
  it("market validation bands: 0, 1, 3, 4, 10, 11, 25, 26", () => {
    const e = (n: number) => run({ relevantCompetitors: n }).nodes.validation.value;
    expect([0, 1, 3, 4, 10, 11, 25, 26, 100].map(e)).toEqual([25, 60, 60, 85, 85, 65, 65, 45, 45]);
  });
  it("commitment bands: 0, 1, 2, 3, 4, 5, 6, 10, 11", () => {
    const e = (n: number) => run({ commitments: n }).nodes.commit.value;
    expect([0, 1, 2, 3, 4, 5, 6, 10, 11].map(e)).toEqual([10, 30, 50, 50, 70, 70, 85, 85, 100]);
  });
  it("revenue: exactly Rs 0 is 10, one rupee is 30, edges at 1L, 10L is the 10L-50L band", () => {
    const e = (n: number) => run({ annualRevenue: n }).nodes.rev.value;
    expect([0, 1, 99999, 100000, 999999, 1000000, 4999999, 5000000, 9999999, 10000000].map(e)).toEqual([10, 30, 30, 50, 50, 70, 70, 85, 85, 100]);
  });
  it("every Seed customer table column and the value just below it", () => {
    for (const [model, row] of Object.entries(CUSTOMER_TABLE_SEED)) {
      let last: number | null = null;
      CUSTOMER_THRESHOLDS.forEach((t, i) => {
        const v = row[i];
        expect(customerScoreFromTable({ thresholds: [...CUSTOMER_THRESHOLDS], rows: CUSTOMER_TABLE_SEED }, model, t)?.score).toBe(v ?? last);
        if (v != null) last = v;
      });
      expect(customerScoreFromTable({ thresholds: [...CUSTOMER_THRESHOLDS], rows: CUSTOMER_TABLE_SEED }, model, 9)).toBeNull();
    }
  });
  it("feasibility ratios are clamped to 0-100 at both ends", () => {
    const r = run({ availableTech: 50, requiredTech: 10, estimatedHours: 5000, maxHours: 1000, estimatedCost: 0, maxBudget: 100, availableTalent: 0, requiredTalent: 5 });
    expect([r.nodes.tech.value, r.nodes.dev.value, r.nodes.res.value, r.nodes.talent.value]).toEqual([100, 0, 100, 0]);
    expect(r.nodes.dev.status).toBe("computed"); // 0 is a real score
  });
});

describe("reality check", () => {
  it("penalty bands at every threshold", () => {
    expect([100, 120, 120.0001, 150, 150.0001, 300, 300.0001, 1000].map((c) => realityPenalty(c, 100))).toEqual([0, 0, 3, 3, 7, 7, 15, 15]);
  });
  it("zero-denominator rule and invalid values", () => {
    expect(realityPenalty(10, 0)).toBe(15); expect(realityPenalty(0, 0)).toBe(0); expect(realityPenalty(-1, 5)).toBeNull(); expect(realityPenalty(5, Number.NaN)).toBeNull();
  });
  it("missing evidence is insufficient evidence, not exaggeration", () => {
    const c = assessClaim({ label: "TAM", claimed: 500, evidenceSupported: null });
    expect(c.status).toBe("insufficient_evidence"); expect(c.penalty).toBeNull();
    const r = run({ realityClaims: [{ label: "TAM", claimed: 500, evidenceSupported: undefined }] });
    expect(r.reality.penalty).toBe(0); expect(r.reality.status).toBe("insufficient_evidence");
  });
  it("records the claim, evidence value, ratio, band, penalty, evidence reference and policy version", () => {
    const c = assessClaim({ label: "Market", claimed: 100, evidenceSupported: 60, evidenceRef: "ev-3" });
    expect(c).toMatchObject({ label: "Market", claimed: 100, evidenceSupported: 60, penalty: 7, status: "penalty", band: "ratio above 1.5 up to 3.0", evidenceRef: "ev-3", policyVersion: "reality-v1" });
    expect(c.ratio).toBeCloseTo(1.6667, 3);
  });
  it("several claims apply the largest single penalty (reality-v1, GAP-09)", () => {
    expect(combinePenalties([assessClaim({ label: "a", claimed: 130, evidenceSupported: 100 }), assessClaim({ label: "b", claimed: 400, evidenceSupported: 100 }), assessClaim({ label: "c", claimed: 1, evidenceSupported: 1 })])).toBe(15);
  });
  it("an invalid claim fails the evaluation rather than being ignored", () => {
    const r = run({ ...STRONG, realityClaims: [{ label: "x", claimed: -5, evidenceSupported: 10 }] }, COMPLETE_CONFIG);
    expect(r.reality.status).toBe("invalid"); expect(r.final).toBeNull(); expect(r.status).toBe("FAILED");
  });
});

describe("confidence", () => {
  it("modifier at 0, 50, 80, 100", () => { expect([0, 50, 80, 100].map(confidenceModifier).map((x) => Number(x.toFixed(10)))).toEqual([0.7, 0.85, 0.94, 1]); });
  it("completeness: spec example 16/20; fallbacks, blanks, duplicates and unrelated fields never count", () => {
    expect(run({ requiredFields: Array.from({ length: 20 }, (_, i) => `f${i}`), filledFields: Array.from({ length: 16 }, (_, i) => `f${i}`) }).confidence.completeness).toBe(80);
    const r = run({ requiredFields: ["a", "b", "c", "d", " ", ""], filledFields: ["a", "a", "b", "zzz", ""] });
    expect(r.confidence.completeness).toBe(50);
    expect(r.confidence.detail.completeness).toMatchObject({ required: 4, filled: 2, missingFields: ["c", "d"], ignoredFields: ["zzz"] });
  });
  it("zero required fields: completeness is unavailable, never 0 or 100", () => {
    const r = run({ requiredFields: [], filledFields: [] });
    expect(r.confidence.completeness).toBeNull(); expect(r.confidence.detail.completeness.reason).toMatch(/No required fields/);
  });
  it("confidence needs all three components; none is defaulted", () => {
    const base = { requiredFields: ["a"], filledFields: ["a"], evidence: [{ field: "a", source: "database" as const }], analyses: [] as never[] };
    expect(run({ ...base }).confidence.score).toBeNull();
    expect(run({ ...base, analyses: [{ id: "1", method: "a", status: "ok", verdict: "strong" }, { id: "2", method: "b", status: "ok", verdict: "strong" }, { id: "3", method: "c", status: "ok", verdict: "strong" }] }).confidence.score).toBe(0.35 * 100 + 0.45 * 80 + 0.2 * 100);
  });
  it("evidence: spec example (100+90+80+50)/4 = 80; unknown categories are invalid rather than 0", () => {
    expect(evidenceQuality([{ field: "a", source: "government" }, { field: "b", source: "peer_reviewed" }, { field: "c", source: "database" }, { field: "d", source: "founder_claim" }]).score).toBe(80);
    const bad = evidenceQuality([{ field: "a", source: "government" }, { field: "b", source: "made_up" }]);
    expect(bad.score).toBeNull(); expect(bad.invalid[0]).toMatch(/unrecognised source category/);
    expect(evidenceQuality([]).score).toBeNull();
    expect(evidenceQuality([{ field: "a", source: "none" }]).score).toBe(0);
  });
  it("evidence is only 'verified' with a reference and a date; founder claims stay claims", () => {
    const ev = evidenceQuality([
      { field: "a", source: "government", verification: "verified" },
      { field: "b", source: "government", verification: "verified", sourceRef: "https://example.test/doc", collectedAt: "2026-01-02" },
      { field: "c", source: "founder_claim", verification: "verified", sourceRef: "x", collectedAt: "2026-01-02" },
      { field: "d", source: "media" },
    ]);
    expect(ev.items.map((i) => i.verification)).toEqual(["unverified", "verified", "claimed", "unverified"]);
    expect(ev.warnings.length).toBe(2); expect(ev.score).toBe((100 + 100 + 50 + 70) / 4);
  });
  it("consistency: spec example 4 of 5 agree = 80", () => {
    const r = consistencyFromAnalyses(["strong", "strong", "strong", "strong", "weak"].map((verdict, i) => ({ id: `a${i}`, method: `m${i}`, status: "ok" as const, verdict: verdict as "weak" | "strong" })));
    expect(r).toMatchObject({ score: 80, agreeing: 4, total: 5 });
  });
  it("consistency: repeated runs of one method, failures and too few analyses never inflate agreement", () => {
    const a = (id: string, method: string, verdict: "weak" | "strong", status: "ok" | "failed" = "ok") => ({ id, method, status, verdict });
    const dup = consistencyFromAnalyses([a("1", "llm", "strong"), a("2", "llm", "strong"), a("3", "llm", "strong"), a("4", "rules", "strong")]);
    expect(dup.score).toBeNull(); expect(dup.total).toBe(2); expect(dup.excluded.map((e) => e.id)).toEqual(["2", "3"]);
    const failed = consistencyFromAnalyses([a("1", "a", "strong"), a("2", "b", "strong"), a("3", "c", "strong", "failed"), a("4", "d", "weak")]);
    expect(failed).toMatchObject({ score: (2 / 3) * 100, agreeing: 2, total: 3 }); expect(failed.excluded[0]).toEqual({ id: "3", reason: "failed" });
    expect(consistencyFromAnalyses(undefined).score).toBeNull();
  });
  it("consistency from raw counts is validated", () => {
    expect(consistencyFromCounts({ agreeing: 4, total: 5 }).score).toBe(80);
    for (const c of [{ agreeing: 6, total: 5 }, { agreeing: -1, total: 5 }, { agreeing: 1, total: 0 }, { agreeing: 1.5, total: 3 }]) expect(consistencyFromCounts(c).score).toBeNull();
  });
});

describe("frameworks", () => {
  it("Investor weights are exactly 30/25/20/15/10 and add to 100%; Feasibility is not in them", () => {
    const f = FRAMEWORK_REGISTRY.find((x) => x.id === "investor") as FrameworkDefinition;
    expect(f.weights).toEqual({ market: 0.30, problem: 0.25, traction: 0.20, team: 0.15, differentiation: 0.10 }); expect(validateFramework(f)).toEqual([]);
    expect(f.dimensions).not.toContain("feasibility");
  });
  it("only valid, active frameworks are selectable; the unapproved four are listed but inactive", () => {
    expect(selectableFrameworks().map((f) => f.id)).toEqual(["investor"]);
    expect(FRAMEWORK_REGISTRY.filter((f) => f.status === "inactive").map((f) => f.id).sort()).toEqual(["hackathon", "idea_validation", "market_opportunity", "startup_execution"]);
    const r = run(STRONG, { ...COMPLETE_CONFIG });
    expect(run({ ...STRONG, framework: "hackathon" }).framework.status).toBe("INACTIVE");
    expect(r.framework.status).toBe("COMPLETE");
  });
  it("invalid weight configurations are rejected", () => {
    const base = FRAMEWORK_REGISTRY[0];
    expect(validateFramework({ ...base, weights: { market: 0.5, problem: 0.4, traction: 0.2, team: 0.15, differentiation: 0.1 } })[0]).toMatch(/not 100%/);
    expect(validateFramework({ ...base, weights: { market: 1.2, problem: -0.2, traction: 0, team: 0, differentiation: 0 } }).length).toBeGreaterThan(0);
    expect(validateFramework({ ...base, weights: null })[0]).toMatch(/needs weights/);
    expect(validateFramework({ ...base, weights: { market: 1, bogus: 0 } as never }).join(" ")).toMatch(/Unknown dimension/);
    const bad: FrameworkDefinition = { ...base, id: "broken", weights: { market: 0.5, problem: 0.3, traction: 0.1, team: 0.05, differentiation: 0.1 } };
    const r = run({ ...STRONG, framework: "broken" }, { ...COMPLETE_CONFIG, frameworks: [bad] });
    expect(r.framework.status).toBe("INVALID_CONFIG"); expect(r.framework.score).toBeNull(); expect(r.final).toBeNull();
  });
  it("a valid approved framework is scored with its own weights", () => {
    const two: FrameworkDefinition = { ...FRAMEWORK_REGISTRY[0], id: "two", version: "two-v1", dimensions: ["market", "team"], weights: { market: 0.6, team: 0.4 } };
    const r = run({ ...STRONG, framework: "two" }, { ...COMPLETE_CONFIG, frameworks: [two] });
    near(r.framework.score, 0.6 * 73.74 + 0.4 * 81); expect(r.versions.framework).toBe("two-v1");
  });
  it("missing dimensions are never replaced by 0 and weights are not redistributed", () => {
    const r = run({ ...STRONG, teamExperience: undefined }, COMPLETE_CONFIG);
    expect(r.framework.score).toBeNull(); expect(r.framework.status).toBe("INCOMPLETE"); expect(r.framework.missing).toContain("Team score");
  });
});

describe("determinism and properties", () => {
  it("identical inputs and config give an identical, JSON-stable result", () => {
    const a = run(STRONG, COMPLETE_CONFIG); const b = run(JSON.parse(JSON.stringify(STRONG)), COMPLETE_CONFIG);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it("does not mutate its inputs", () => {
    const copy = JSON.stringify(STRONG); run(STRONG, COMPLETE_CONFIG); expect(JSON.stringify(STRONG)).toBe(copy);
  });
  it("randomised valid inputs (seeded): every score stays within 0-100, final never exceeds framework x modifier, and is never negative", () => {
    let seed = 20261030; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)];
    const lv = ["none", "limited", "some", "strong", "extensive"]; const tl = ["none", "basic", "moderate", "strong", "expert"]; const tr = ["none", "minor", "some", "strong", "multiple"]; const cm = ["major_gaps", "gaps", "some", "most", "all"];
    for (let i = 0; i < 300; i++) {
      const total = 3 + Math.floor(rnd() * 20);
      const inp: CiosInputs = {
        ...STRONG,
        suppliedScores: Object.fromEntries(Object.keys(STRONG.suppliedScores!).map((k) => [k, Math.round(rnd() * 100)])),
        frustrationSurvey: rnd() * 100, frustrationReview: rnd() * 100, frustrationInterview: rnd() * 100,
        potentialCustomers: Math.floor(rnd() * 1e8), serviceableCustomers: Math.floor(rnd() * 1e7), obtainableCustomers: Math.floor(rnd() * 1e6), revenuePerCustomer: Math.floor(rnd() * 1e5),
        marketStartValue: 1 + rnd() * 1000, marketEndValue: rnd() * 5000, marketYears: 1 + Math.floor(rnd() * 10), investmentPast: 1 + rnd() * 500, investmentCurrent: rnd() * 2000,
        relevantCompetitors: Math.floor(rnd() * 60),
        availableTech: rnd() * 20, requiredTech: 1 + rnd() * 20, estimatedHours: rnd() * 3000, maxHours: 1 + rnd() * 2000, estimatedCost: rnd() * 2e5, maxBudget: 1 + rnd() * 1e5, availableTalent: rnd() * 10, requiredTalent: 1 + rnd() * 10,
        totalCompetitors: total, sameCoreCompetitors: Math.floor(rnd() * (total + 1)), gapRatings: [pick(["much_worse", "worse", "same", "better", "much_better", "clearly_superior"])],
        defensibility: ["tech", "data", "network", "switching", "ip"].filter(() => rnd() > 0.5), uniqueAdvantage: pick(["none", "weak", "moderate", "strong", "very_strong"]),
        businessModel: pick(Object.keys(CUSTOMER_TABLE_SEED)), customers: 10 + Math.floor(rnd() * 80000), annualRevenue: Math.floor(rnd() * 3e7), growthPercent: rnd() * 300 - 50, commitments: Math.floor(rnd() * 20),
        teamExperience: pick(lv), teamTechnical: pick(tl), teamTrack: pick(tr), teamCompleteness: pick(cm),
        realityClaims: [{ label: "m", claimed: rnd() * 1000, evidenceSupported: rnd() * 500 }],
      };
      const r = run(inp, COMPLETE_CONFIG);
      for (const [k, v] of Object.entries(r.dimensions)) { expect(v, k).not.toBeNull(); expect(v as number).toBeGreaterThanOrEqual(0); expect(v as number).toBeLessThanOrEqual(100); }
      expect(r.framework.score).toBeGreaterThanOrEqual(0); expect(r.framework.score).toBeLessThanOrEqual(100);
      const manual = Object.entries({ market: .3, problem: .25, traction: .2, team: .15, differentiation: .1 }).reduce((s, [d, w]) => s + w * (r.dimensions[d as keyof typeof r.dimensions] as number), 0);
      expect(r.framework.score as number).toBeCloseTo(manual, 5);
      expect(r.final as number).toBeGreaterThanOrEqual(0); expect(r.final as number).toBeLessThanOrEqual((r.breakdown.adjusted as number) + 1e-9);
      expect(r.confidence.modifier as number).toBeGreaterThanOrEqual(0.7); expect(r.confidence.modifier as number).toBeLessThanOrEqual(1);
    }
  });
  it("monotonic: more commitments, revenue or customers never lower Traction", () => {
    const t = (o: Partial<CiosInputs>) => run({ businessModel: "B2B SaaS", stage: "seed", customers: 100, annualRevenue: 100000, growthPercent: 20, commitments: 1, ...o }).dimensions.traction as number;
    for (let c = 0; c < 15; c++) expect(t({ commitments: c + 1 })).toBeGreaterThanOrEqual(t({ commitments: c }));
    for (const [a, b] of [[0, 1], [50000, 100000], [1e6, 1e7]]) expect(t({ annualRevenue: b })).toBeGreaterThanOrEqual(t({ annualRevenue: a }));
    for (const [a, b] of [[10, 50], [100, 500], [1000, 5000]]) expect(t({ customers: b })).toBeGreaterThanOrEqual(t({ customers: a }));
  });
});

describe("spec gaps stay visible", () => {
  it("each open gap has an id, appears in the undefined list and is attached to the nodes it blocks", () => {
    expect(SPEC_GAPS.map((g) => g.id)).toEqual(Array.from({ length: SPEC_GAPS.length }, (_, i) => `GAP-${String(i + 1).padStart(2, "0")}`));
    expect(UNDEFINED_IN_SPEC.length).toBe(SPEC_GAPS.length);
    const r = run({});
    expect(r.nodes.fi.gap).toBe("GAP-02"); expect(r.nodes.search_vol.gap).toBe("GAP-03"); expect(r.nodes.reddit.gap).toBe("GAP-04"); expect(r.nodes.problem.gap).toBe("GAP-01");
  });
});
