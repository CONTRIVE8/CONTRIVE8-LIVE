// The engine is tested with TEST-ONLY configurations defined in this file. They are not in the app and they are not proposed weights or bands: they only exercise the arithmetic.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  PITCH_CONTEXTS, CONTEXT_IDS, STAGE_IDS, validateBenchmark, scoreEvaluation, parseAiAnswer, quoteInText, verifyEvidence, compareEvaluations, bandFor, bandsFor, blockingDependencies,
  totalWeight, PITCH_ENGINE_VERSION, PENDING_MESSAGE, contextLabel, ciosRequirements,
  type CiosEvidence, type BenchmarkConfig, type BenchmarkCriterion, type CriterionAssessment, type ComparableEvaluation, type EvidenceItem, type Band,
} from "../../../supabase/functions/_shared/pitchEngine";
import { confidenceModifier } from "../cios/engine";
import { findNewNumbers, numbersIn, parseRegenAnswer, beforeAfter } from "../../../supabase/functions/_shared/pitchRegen";

const QUAL_BANDS: Band[] = [{ label: "Poor", min: 0, max: 50 }, { label: "Average", min: 50, max: 75 }, { label: "Excellent", min: 75, max: 100 }];
const QUANT_BANDS: Band[] = [{ label: "None", min: 0, max: 5, score: 20 }, { label: "Some", min: 5, max: 50, score: 60 }, { label: "Many", min: 50, max: 10000, score: 90 }];
const crit = (id: string, weight: number, over: Partial<BenchmarkCriterion> = {}): BenchmarkCriterion => ({
  id, name: id[0].toUpperCase() + id.slice(1), description: id, enabled: true, category: "startup_quality", dimension: null, weight, type: "qualitative", benchmarks: { all: QUAL_BANDS }, ...over,
});
const cfg = (over: Partial<BenchmarkConfig> = {}): BenchmarkConfig => ({
  id: "c1", context: "general", version: "v1", name: "TEST config", scaleMin: 0, scaleMax: 100, source: "unit test fixture", adjustments: { confidenceModifier: false, realityPenalty: false },
  criteria: [crit("alpha", 0.5), crit("beta", 0.3, { category: "pitch_presentation" }), crit("gamma", 0.2)], ...over,
});
const as = (alpha: number | null, beta: number | null, gamma: number | null): CriterionAssessment[] =>
  [["alpha", alpha], ["beta", beta], ["gamma", gamma]].map(([id, s]) => ({ criterionId: id as string, score: s as number | null, insufficientEvidence: s == null, explanation: "", evidence: [], gaps: [], recommendations: [] }));

describe("the five contexts", () => {
  it("are Investor, Mentor, Startup, Hackathon, General — each with a lens and a list of what is needed, and none carries a weight", () => {
    expect([...CONTEXT_IDS]).toEqual(["investor", "mentor", "startup", "hackathon", "general"]);
    expect(PITCH_CONTEXTS.map((c) => c.id)).toEqual([...CONTEXT_IDS]);
    for (const c of PITCH_CONTEXTS) { expect(c.lens.length).toBeGreaterThan(0); expect(c.needs.length).toBeGreaterThan(0); expect(JSON.stringify(c)).not.toMatch(/weight\s*[:=]\s*0?\.\d/i); }
  });
  it("'competition' is gone as a context but old results still get a readable label", () => {
    expect(CONTEXT_IDS).not.toContain("competition" as never); expect(contextLabel("competition")).toMatch(/legacy/); expect(contextLabel("startup")).toBe("Startup");
  });
  it("Investor lists the CIOS dependencies it is blocked on; the others have none", () => {
    expect(PITCH_CONTEXTS.find((c) => c.id === "investor")!.dependencies.map((d) => d.id)).toEqual(["GAP-01", "GAP-02", "GAP-05", "GAP-07"]);
    for (const c of PITCH_CONTEXTS.filter((x) => x.id !== "investor")) expect(c.dependencies).toEqual([]);
  });
  it("five stages are available", () => expect([...STAGE_IDS]).toEqual(["idea", "pre_seed", "seed", "early", "growth"]));
});

describe("bands", () => {
  it("bandFor finds min <= v < max, and includes the top of the highest band", () => {
    expect(bandFor(QUAL_BANDS, 0)?.label).toBe("Poor"); expect(bandFor(QUAL_BANDS, 49.99)?.label).toBe("Poor"); expect(bandFor(QUAL_BANDS, 50)?.label).toBe("Average");
    expect(bandFor(QUAL_BANDS, 100)?.label).toBe("Excellent"); expect(bandFor(QUAL_BANDS, 101)).toBeNull(); expect(bandFor(QUAL_BANDS, NaN)).toBeNull();
  });
  it("a stage uses its own bands when it has them, otherwise the all-stages bands, otherwise none", () => {
    const seed: Band[] = [{ label: "Seed band", min: 0, max: 100 }];
    const c = crit("aa", 1, { benchmarks: { all: QUAL_BANDS, seed } });
    expect(bandsFor(c, "seed")?.key).toBe("seed"); expect(bandsFor(c, "idea")?.key).toBe("all"); expect(bandsFor(c, null)?.key).toBe("all");
    expect(bandsFor(crit("bb", 1, { benchmarks: { seed } }), "idea")).toBeNull();
  });
});

describe("configuration validation", () => {
  it("accepts a well-formed configuration", () => expect(validateBenchmark(cfg())).toEqual([]));
  it("refuses weights that do not add up to 100%, counting only ENABLED criteria", () => {
    expect(validateBenchmark(cfg({ criteria: [crit("alpha", 0.5), crit("beta", 0.4)] })).join()).toMatch(/90\.0000%/);
    expect(validateBenchmark(cfg({ criteria: [crit("alpha", 0.5), crit("beta", 0.5), crit("off", 0.3, { enabled: false })] }))).toEqual([]);
    expect(totalWeight([crit("aa", 0.5), crit("b", 0.25, { enabled: false })])).toBe(0.5);
  });
  it("a disabled criterion is not checked for bands", () => expect(validateBenchmark(cfg({ criteria: [crit("alpha", 1), crit("off", 0, { enabled: false, benchmarks: {} })] }))).toEqual([]));
  it("refuses empty criteria, duplicate ids, bad ids, zero/negative/NaN weights", () => {
    expect(validateBenchmark(cfg({ criteria: [] })).join()).toMatch(/Enable at least one/);
    expect(validateBenchmark(cfg({ criteria: [crit("a1", 0.5), crit("a1", 0.5)] })).join()).toMatch(/used twice/);
    expect(validateBenchmark(cfg({ criteria: [crit("Bad Id", 1)] })).join()).toMatch(/lower-case/);
    for (const w of [0, -0.1, NaN, 1.5]) expect(validateBenchmark(cfg({ criteria: [crit("a1", w)] })).join()).toMatch(/weight/);
  });
  it("refuses a missing scale, source, version, adjustments flags, an unknown scoring rule", () => {
    expect(validateBenchmark(cfg({ scaleMin: 10, scaleMax: 10 })).join()).toMatch(/scale/);
    expect(validateBenchmark(cfg({ source: " " })).join()).toMatch(/source/);
    expect(validateBenchmark(cfg({ version: "" })).join()).toMatch(/version/);
    expect(validateBenchmark(cfg({ adjustments: undefined as never })).join()).toMatch(/confidence modifier/);
    expect(validateBenchmark(cfg({ scoringRule: "custom" })).join()).toMatch(/weighted_sum_v1/);
  });
  it("the CIOS adjustments need the 0-100 scale they are defined on", () =>
    expect(validateBenchmark(cfg({ scaleMax: 10, criteria: [crit("aa", 1, { benchmarks: { all: [{ label: "x", min: 0, max: 10 }] } })], adjustments: { confidenceModifier: true, realityPenalty: false } })).join()).toMatch(/0 to 100/));
  it("every enabled criterion needs bands: labelled, ordered, not overlapping, inside the scale; quantitative ones need a metric and band scores", () => {
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { type: "quantitative", metric: { name: "m" }, benchmarks: {} })] })).join()).toMatch(/at least one performance band/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { benchmarks: {} })] }))).toEqual([]);   // a qualitative criterion needs no bands
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { benchmarks: { all: [{ label: "", min: 0, max: 10 }] } })] })).join()).toMatch(/label/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { benchmarks: { all: [{ label: "x", min: 10, max: 10 }] } })] })).join()).toMatch(/maximum must be above/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { benchmarks: { all: [{ label: "x", min: 0, max: 60 }, { label: "y", min: 50, max: 100 }] } })] })).join()).toMatch(/overlaps/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { benchmarks: { all: [{ label: "x", min: 0, max: 150 }] } })] })).join()).toMatch(/inside the score scale/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { type: "quantitative", benchmarks: { all: QUANT_BANDS } })] })).join()).toMatch(/name of the metric/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { type: "quantitative", metric: { name: "Customers" }, benchmarks: { all: [{ label: "x", min: 0, max: 5 }] } })] })).join()).toMatch(/set the score/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { type: "quantitative", metric: { name: "Customers" }, benchmarks: { all: [{ label: "x", min: 0, max: 5, score: 500 }] } })] })).join()).toMatch(/inside the scale/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { benchmarks: { mars: QUAL_BANDS } as never })] })).join()).toMatch(/unknown stage/);
  });
  it("dimension must be one of the six CIOS dimensions (or none); category must be one of the two", () => {
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { dimension: "team" })] }))).toEqual([]);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { dimension: "vibes" as never })] })).join()).toMatch(/CIOS dimension/);
    expect(validateBenchmark(cfg({ criteria: [crit("aa", 1, { category: "other" as never })] })).join()).toMatch(/startup quality or pitch presentation/);
  });
  it("null is not a configuration", () => expect(validateBenchmark(null)).toEqual(["No configuration"]));
  it("open CIOS dependencies block activation, including the two adjustments only when they are switched on", () => {
    const deps = [{ context: "investor", dep_id: "GAP-01", resolved: false }, { context: "adjustment:confidence", dep_id: "GAP-07", resolved: false }, { context: "adjustment:reality", dep_id: "REALITY-INPUT", resolved: false }];
    expect(blockingDependencies({ context: "investor", adjustments: { confidenceModifier: false, realityPenalty: false } }, deps)).toEqual(["GAP-01"]);
    expect(blockingDependencies({ context: "general", adjustments: { confidenceModifier: false, realityPenalty: false } }, deps)).toEqual([]);
    expect(blockingDependencies({ context: "general", adjustments: { confidenceModifier: true, realityPenalty: true } }, deps)).toEqual(["GAP-07", "REALITY-INPUT"]);
    expect(blockingDependencies({ context: "investor", adjustments: { confidenceModifier: false, realityPenalty: false } }, deps.map((d) => ({ ...d, resolved: true })))).toEqual([]);
  });
});

describe("scoring", () => {
  it("no configuration means 'benchmark pending' and no number at all", () => {
    const r = scoreEvaluation(null, as(80, 70, 60));
    expect(r.status).toBe("benchmark_pending"); expect(r.finalScore).toBeNull(); expect(r.rawScore).toBeNull(); expect(r.criteria).toEqual([]); expect(r.reasons[0]).toBe(PENDING_MESSAGE);
  });
  it("an invalid configuration produces no score and says why", () => {
    const r = scoreEvaluation(cfg({ criteria: [crit("alpha", 0.6)] }), as(80, 70, 60));
    expect(r.status).toBe("invalid"); expect(r.finalScore).toBeNull(); expect(r.reasons.join()).toMatch(/60\.0000%/);
  });
  it("raw = sum(weight x score), with each weighted contribution and the matching band reported", () => {
    const r = scoreEvaluation(cfg(), as(80, 60, 40));
    expect(r.status).toBe("scored"); expect(r.rawScore).toBe(66); expect(r.finalScore).toBe(66); expect(r.adjustedScore).toBeNull();
    expect(r.criteria.map((c) => c.contribution)).toEqual([40, 18, 8]); expect(r.engineVersion).toBe(PITCH_ENGINE_VERSION);
    expect(r.criteria.map((c) => c.band?.label)).toEqual(["Excellent", "Average", "Poor"]);
  });
  it("a disabled criterion is not scored or weighted, and is not expected from the AI", () => {
    const c = cfg({ criteria: [crit("alpha", 0.5), crit("beta", 0.5), crit("gamma", 0, { enabled: false })] });
    const r = scoreEvaluation(c, as(80, 60, null)); expect(r.status).toBe("scored"); expect(r.finalScore).toBe(70); expect(r.criteria.map((x) => x.id)).toEqual(["alpha", "beta"]);
  });
  it("startup quality and pitch presentation are reported separately and never merged into one another", () => {
    const r = scoreEvaluation(cfg(), as(80, 60, 40));
    expect(r.categories).toEqual([{ category: "startup_quality", label: "Startup Quality", weight: 0.7, score: 68.571429 }, { category: "pitch_presentation", label: "Pitch Presentation Quality", weight: 0.3, score: 60 }]);
  });
  it("is deterministic: the same inputs give identical results, and the input is not changed", () => {
    const a = as(81.5, 62.25, 43); const copy = JSON.stringify(a);
    expect(JSON.stringify(scoreEvaluation(cfg(), a))).toBe(JSON.stringify(scoreEvaluation(cfg(), a))); expect(JSON.stringify(a)).toBe(copy);
  });
  it("different weights for the same scores give a different result (weights come from the configuration, not the engine)", () => {
    const other = cfg({ criteria: [crit("alpha", 0.2), crit("beta", 0.3), crit("gamma", 0.5)] });
    expect(scoreEvaluation(cfg(), as(80, 60, 40)).finalScore).toBe(66); expect(scoreEvaluation(other, as(80, 60, 40)).finalScore).toBe(54);
  });
  it("a criterion without enough evidence withholds the score; weights are never redistributed and a missing score is never 0", () => {
    const r = scoreEvaluation(cfg(), as(80, null, 40));
    expect(r.status).toBe("incomplete"); expect(r.finalScore).toBeNull(); expect(r.categories).toEqual([]);
    expect(r.criteria.find((c) => c.id === "beta")).toMatchObject({ status: "insufficient_evidence", score: null, contribution: null });
  });
  it("an unassessed criterion also withholds the score", () => {
    const r = scoreEvaluation(cfg(), as(80, 60, 40).slice(0, 2)); expect(r.status).toBe("incomplete"); expect(r.criteria[2].status).toBe("not_assessed");
  });
  it("a score outside the scale is not used and not clamped", () => {
    for (const bad of [101, -1, NaN, Infinity]) { const r = scoreEvaluation(cfg(), as(bad, 60, 40)); expect(r.status).toBe("incomplete"); expect(r.criteria[0].status).toBe("invalid"); expect(r.finalScore).toBeNull(); }
  });
  it("scores exactly on the scale limits are accepted", () => expect(scoreEvaluation(cfg(), as(0, 100, 100)).finalScore).toBe(50));
  it("assessments for criteria that are not enabled criteria are ignored and mentioned", () => {
    const r = scoreEvaluation(cfg(), [...as(80, 60, 40), { criterionId: "invented", score: 100, insufficientEvidence: false, explanation: "", evidence: [], gaps: [], recommendations: [] }]);
    expect(r.finalScore).toBe(66); expect(r.reasons.join()).toMatch(/invented/);
  });
  it("the stage chooses the bands, and a stage with no bands at all blocks scoring", () => {
    const only: BenchmarkConfig = cfg({ criteria: [crit("alpha", 1, { benchmarks: { seed: [{ label: "Seed only", min: 0, max: 100 }] } })] });
    expect(scoreEvaluation(only, as(80, null, null).slice(0, 1), {}, "seed").criteria[0].band?.label).toBe("Seed only");
    const none = scoreEvaluation(only, as(80, null, null).slice(0, 1), {}, "idea"); expect(none.status).toBe("incomplete"); expect(none.reasons.join()).toMatch(/no benchmark is defined for the Idea stage/); expect(none.finalScore).toBeNull();
    expect(scoreEvaluation(cfg(), as(80, 60, 40), {}, "growth" as never).stage).toBe("growth");
    expect(scoreEvaluation(cfg(), as(80, 60, 40), {}, "mars" as never).status).toBe("invalid");
  });
  it("the same score is judged against different bands per stage (stage-specific benchmarks)", () => {
    const c = cfg({ criteria: [crit("alpha", 1, { benchmarks: { all: QUAL_BANDS, seed: [{ label: "Seed: strong", min: 0, max: 60 }, { label: "Seed: elite", min: 60, max: 100 }] } })] });
    const a = as(55, null, null).slice(0, 1);
    expect(scoreEvaluation(c, a, {}, "seed").criteria[0].band?.label).toBe("Seed: strong"); expect(scoreEvaluation(c, a, {}, "idea").criteria[0].band?.label).toBe("Average");
  });
  describe("quantitative criteria", () => {
    const q = cfg({ criteria: [crit("alpha", 0.5), crit("cust", 0.5, { type: "quantitative", metric: { name: "Paying customers" }, benchmarks: { all: QUANT_BANDS } })] });
    const qa = (v: number | null, s: number | null = 80): CriterionAssessment[] => [
      { criterionId: "alpha", score: s, insufficientEvidence: s == null, explanation: "", evidence: [], gaps: [], recommendations: [] },
      { criterionId: "cust", score: 99, metricValue: v, insufficientEvidence: v == null, explanation: "", evidence: [], gaps: [], recommendations: [] }];
    it("the BAND decides the score; the AI's own 'score' for a quantitative criterion is ignored", () => {
      const r = scoreEvaluation(q, qa(12)); expect(r.status).toBe("scored"); expect(r.criteria[1]).toMatchObject({ score: 60, metricValue: 12, band: { label: "Some" } }); expect(r.finalScore).toBe(70);
      expect(scoreEvaluation(q, qa(0)).criteria[1].score).toBe(20); expect(scoreEvaluation(q, qa(5)).criteria[1].score).toBe(60); expect(scoreEvaluation(q, qa(10000)).criteria[1].score).toBe(90);
    });
    it("a metric the pitch does not state withholds the score; a value outside every band is not used", () => {
      expect(scoreEvaluation(q, qa(null)).status).toBe("incomplete");
      const out = scoreEvaluation(q, qa(-3)); expect(out.status).toBe("incomplete"); expect(out.criteria[1].status).toBe("invalid"); expect(out.reasons.join()).toMatch(/outside every benchmark band/);
    });
  });
  it("a non-default scale is respected", () => {
    const c = (lo: number, hi: number) => cfg({ scaleMin: lo, scaleMax: hi, criteria: [crit("alpha", 0.5, { benchmarks: { all: [{ label: "all", min: lo, max: hi }] } }), crit("beta", 0.3, { benchmarks: { all: [{ label: "all", min: lo, max: hi }] } }), crit("gamma", 0.2, { benchmarks: { all: [{ label: "all", min: lo, max: hi }] } })] });
    expect(scoreEvaluation(c(1, 10), as(8, 6, 4)).finalScore).toBe(6.6); expect(scoreEvaluation(c(1, 10), as(0, 6, 4)).status).toBe("incomplete");
  });
});

/** A saved-CIOS-evaluation FIXTURE. In the app every number in it was calculated by src/lib/cios/engine.ts; here they are only inputs. */
const ciosEv = (over: Partial<CiosEvidence> = {}): CiosEvidence => ({
  evaluationId: "ce1", evaluatedAt: "2026-10-30T08:00:00Z", formulaVersion: "cios-formula-v2", benchmarkVersion: "cios-bench-test", frameworkVersion: "investor-v1", framework: "investor", currentFormulaVersion: "cios-formula-v2",
  dimensions: { problem: { score: 72, status: "COMPLETE" }, market: { score: 58, status: "COMPLETE" }, traction: { score: null, status: "INCOMPLETE" } },
  confidenceModifier: confidenceModifier(60), realityPenalty: 7, realityStatus: "penalty", stale: [], ...over,
});

describe("adjustments (applied once, only when the approved configuration says so; the values come FROM the saved CIOS evaluation)", () => {
  const withBoth = cfg({ adjustments: { confidenceModifier: true, realityPenalty: true } });
  it("raw x modifier - penalty, with the modifier and penalty read from the CIOS evaluation (the modifier is the CIOS engine's own)", () => {
    const r = scoreEvaluation(withBoth, as(80, 60, 40), { cios: ciosEv() }, null);
    expect(r.rawScore).toBe(66); expect(r.confidenceModifier).toBeCloseTo(confidenceModifier(60), 6); expect(r.confidenceModifier).toBe(0.88);
    expect(r.adjustedScore).toBe(51.08); expect(r.finalScore).toBe(51.08); expect(r.realityPenalty).toBe(7);
    expect(r.cios).toMatchObject({ evaluationId: "ce1", formulaVersion: "cios-formula-v2", benchmarkVersion: "cios-bench-test" });
  });
  it("only the modifier, or only the penalty, when the configuration lists only that", () => {
    expect(scoreEvaluation(cfg({ adjustments: { confidenceModifier: true, realityPenalty: false } }), as(80, 60, 40), { cios: ciosEv({ confidenceModifier: 1, realityPenalty: 15 }) }).finalScore).toBe(66);
    expect(scoreEvaluation(cfg({ adjustments: { confidenceModifier: false, realityPenalty: true } }), as(80, 60, 40), { cios: ciosEv({ confidenceModifier: 0.73 }) }).finalScore).toBe(59);
  });
  it("without a CIOS evaluation, or without the value the configuration needs, the score is withheld (nothing is guessed or recomputed here)", () => {
    expect(scoreEvaluation(withBoth, as(80, 60, 40)).status).toBe("incomplete");
    expect(scoreEvaluation(withBoth, as(80, 60, 40), { cios: ciosEv({ confidenceModifier: null }) }).status).toBe("incomplete");
    const r = scoreEvaluation(withBoth, as(80, 60, 40), { cios: ciosEv({ realityStatus: "not_run" }) }); expect(r.status).toBe("incomplete"); expect(r.reasons.join()).toMatch(/reality check was not completed/);
    expect(scoreEvaluation(withBoth, as(80, 60, 40), { cios: ciosEv({ formulaVersion: "cios-formula-v1" }) }).status).toBe("incomplete");
  });
  it("never goes below zero", () => expect(scoreEvaluation(withBoth, as(1, 1, 1), { cios: ciosEv({ confidenceModifier: 0.7, realityPenalty: 15 }) }).finalScore).toBe(0));
  it("pitchEngine.ts contains no CIOS formula of its own (no 0.7 + 0.3 modifier arithmetic)", () => {
    const src = readFileSync(resolve(__dirname, "../../../supabase/functions/_shared/pitchEngine.ts"), "utf8").replace(/\/\/.*$/gm, "");
    expect(src).not.toMatch(/0\.7\s*\+\s*0\.3/); expect(src).not.toMatch(/confidenceModifier\s*\(/);
  });
});

describe("Layer 1: CIOS-scored criteria take their score from the CIOS evaluation, not from the AI or the admin", () => {
  const withCios = (over: Partial<BenchmarkConfig> = {}) => cfg({
    criteria: [crit("problem_fit", 0.4, { source: "cios", dimension: "problem" }), crit("market_fit", 0.3, { source: "cios", dimension: "market" }), crit("story", 0.3, { category: "pitch_presentation" })], ...over });
  const asStory = (s: number | null): CriterionAssessment[] => [{ criterionId: "story", score: s, insufficientEvidence: s == null, explanation: "", evidence: [], gaps: [], recommendations: [] }];
  it("scores = weight x CIOS dimension score for CIOS criteria, weight x AI score for the rubric criterion; the AI cannot override a CIOS score", () => {
    const sneaky: CriterionAssessment[] = [...asStory(50), { criterionId: "problem_fit", score: 100, insufficientEvidence: false, explanation: "", evidence: [], gaps: [], recommendations: [] }];
    const r = scoreEvaluation(withCios(), sneaky, { cios: ciosEv() });
    expect(r.status).toBe("scored"); expect(r.criteria.map((c) => c.score)).toEqual([72, 58, 50]); expect(r.criteria.map((c) => c.source)).toEqual(["cios", "cios", "pitch"]);
    expect(r.rawScore).toBe(0.4 * 72 + 0.3 * 58 + 0.3 * 50); expect(r.finalScore).toBe(61.2);
    expect(r.criteria[0].band?.label).toBe("Average");                                  // the admin's band only DESCRIBES the CIOS score
    expect(r.cios).toMatchObject({ evaluationId: "ce1", formulaVersion: "cios-formula-v2" });
  });
  it("keeps Startup Quality (CIOS) and Pitch Presentation Quality (rubric) separate", () => {
    const r = scoreEvaluation(withCios(), asStory(50), { cios: ciosEv() });
    expect(r.categories).toEqual([{ category: "startup_quality", label: "Startup Quality", weight: 0.7, score: 66 }, { category: "pitch_presentation", label: "Pitch Presentation Quality", weight: 0.3, score: 50 }]);
  });
  it("changing a Pitch Studio weight never changes a CIOS dimension score", () => {
    const a = scoreEvaluation(withCios(), asStory(50), { cios: ciosEv() });
    const b = scoreEvaluation(withCios({ criteria: [crit("problem_fit", 0.1, { source: "cios", dimension: "problem" }), crit("market_fit", 0.1, { source: "cios", dimension: "market" }), crit("story", 0.8, { category: "pitch_presentation" })] }), asStory(50), { cios: ciosEv() });
    expect(a.criteria[0].score).toBe(b.criteria[0].score); expect(a.criteria[1].score).toBe(b.criteria[1].score); expect(a.finalScore).not.toBe(b.finalScore);
  });
  it("is blocked, with the reason, when there is no CIOS evaluation / a dimension is incomplete / the formula version is old; no number is produced", () => {
    for (const [ev, why] of [[null, /no saved CIOS evaluation/], [ciosEv({ dimensions: { problem: { score: null, status: "INCOMPLETE" }, market: { score: 58, status: "COMPLETE" } } }), /problem is incomplete/], [ciosEv({ formulaVersion: "cios-formula-v1" }), /formula cios-formula-v1/]] as const) {
      const r = scoreEvaluation(withCios(), asStory(50), { cios: ev }); expect(r.status).toBe("incomplete"); expect(r.finalScore).toBeNull(); expect(r.reasons.join(" ")).toMatch(why);
      expect(ciosRequirements(withCios(), ev).ok).toBe(false);
    }
  });
  it("a dimension the CIOS engine cannot define yet (GAP-01 Problem = not defined) blocks scoring instead of being scored", () => {
    const ev = ciosEv({ dimensions: { problem: { score: null, status: "UNSUPPORTED" }, market: { score: 58, status: "COMPLETE" } } });
    const q = ciosRequirements(withCios(), ev); expect(q.ok).toBe(false); expect(q.missing.map((m) => m.id)).toEqual(["problem_fit"]); expect(q.missing[0].reason).toMatch(/unsupported/);
  });
  it("a configuration with no CIOS criteria and no adjustments needs no CIOS evaluation", () => { expect(ciosRequirements(cfg(), null)).toEqual({ ok: true, required: false, missing: [] }); expect(scoreEvaluation(cfg(), as(80, 60, 40)).cios).toBeNull(); });
  it("validation: a CIOS criterion needs its dimension, startup-quality category, a qualitative type, a 0-100 scale and a dimension used once", () => {
    const v = (cs: BenchmarkCriterion[], o: Partial<BenchmarkConfig> = {}) => validateBenchmark(cfg({ criteria: cs, ...o })).join(" | ");
    expect(v([crit("aa", 1, { source: "cios" })])).toMatch(/must name its CIOS dimension/);
    expect(v([crit("aa", 1, { source: "cios", dimension: "team", category: "pitch_presentation" })])).toMatch(/must be startup quality/);
    expect(v([crit("aa", 1, { source: "cios", dimension: "team", type: "quantitative", metric: { name: "x" } })])).toMatch(/must not be quantitative/);
    expect(v([crit("aa", 0.5, { source: "cios", dimension: "team" }), crit("bb", 0.5, { source: "cios", dimension: "team" })])).toMatch(/already used/);
    expect(v([crit("aa", 1, { source: "cios", dimension: "team", benchmarks: { all: [{ label: "x", min: 0, max: 10 }] } })], { scaleMax: 10 })).toMatch(/0 to 100/);
    expect(v([crit("aa", 1, { source: "weird" as never })])).toMatch(/score source/);
    expect(v([crit("aa", 0.5, { source: "cios", dimension: "team" }), crit("bb", 0.5)])).toBe("");
  });
  it("activation dependencies follow the CIOS dimensions used (Problem is blocked by GAP-01 while it is open)", () => {
    const deps = [{ context: "dimension:problem", dep_id: "GAP-01", resolved: false }, { context: "dimension:team", dep_id: "X", resolved: true }];
    expect(blockingDependencies(withCios(), deps)).toEqual(["GAP-01"]);
    expect(blockingDependencies(cfg(), deps)).toEqual([]);
    expect(blockingDependencies(withCios(), deps.map((d) => ({ ...d, resolved: true })))).toEqual([]);
  });
  it("comparison: different CIOS versions are a caveat (not controlled); the same CIOS evaluation stays controlled", () => {
    const base = { id: "e1", context: "general", status: "completed", scoreStatus: "scored", benchmarkId: "r1", benchmarkVersion: "v1", engineVersion: PITCH_ENGINE_VERSION, stage: "seed", scaleMin: 0, scaleMax: 100, finalScore: 60, criteria: [{ id: "a", name: "A", score: 60, weight: 1 }], ciosEvaluationId: "ce1", ciosFormulaVersion: "cios-formula-v2", ciosBenchmarkVersion: "cb1" } as ComparableEvaluation;
    expect(compareEvaluations(base, { ...base, id: "e2", finalScore: 70 }).controlled).toBe(true);
    const f = compareEvaluations(base, { ...base, id: "e2", ciosFormulaVersion: "cios-formula-v3" }); expect(f.controlled).toBe(false); expect(f.caveats.join()).toMatch(/Different CIOS versions/);
    const g = compareEvaluations(base, { ...base, id: "e2", ciosEvaluationId: "ce2" }); expect(g.controlled).toBe(false); expect(g.caveats.join()).toMatch(/different saved CIOS evaluations/);
  });
});

describe("evidence", () => {
  const pitch = "We interviewed 42 clinic managers in Lucknow.  Eleven said they would pay for weekly reports.";
  it("a quote verifies only if it is really in the text (case and spacing ignored)", () => {
    expect(quoteInText(pitch, "we interviewed 42 clinic managers")).toBe(true); expect(quoteInText(pitch, "Eleven said   they would pay")).toBe(true);
    expect(quoteInText(pitch, "we interviewed 420 clinic managers")).toBe(false); expect(quoteInText(pitch, "Lucknow")).toBe(false); expect(quoteInText(pitch, null)).toBe(false);
  });
  it("verifyEvidence marks items without changing any score", () => {
    const items: { evidence: EvidenceItem[] }[] = [{ evidence: [{ quote: "we interviewed 42 clinic managers", note: "n" }, { quote: "revenue of 5 crore last year", note: "n" }, { note: "no quote" }] }];
    expect(verifyEvidence(pitch, items)[0].evidence.map((e) => e.verified)).toEqual([true, false, false]);
  });
});

describe("the AI's answer", () => {
  const c = cfg({ criteria: [crit("alpha", 0.5), crit("cust", 0.5, { type: "quantitative", metric: { name: "Customers" }, benchmarks: { all: QUANT_BANDS } })] });
  const good = { executive_assessment: "Solid start.", strengths: ["Clear problem"], criteria: [
    { criterion_id: "alpha", score: 70, evidence: [{ quote: "a long enough quote", note: "n" }], gaps: ["g"], recommendations: ["r"] }, { criterion_id: "cust", metric_value: 12 }] };
  it("is accepted when well formed; a quantitative criterion carries a metric value, not a score", () => {
    const p = parseAiAnswer(good, c); expect(p.ok).toBe(true);
    if (p.ok) { expect(p.value.assessments).toHaveLength(2); expect(p.value.assessments[1]).toMatchObject({ metricValue: 12, insufficientEvidence: false }); expect(p.value.qualitative.strengths).toEqual(["Clear problem"]); }
  });
  it("a quantitative criterion with no metric value is 'insufficient evidence'", () => {
    const p = parseAiAnswer({ ...good, criteria: [{ criterion_id: "cust", score: 90 }] }, c); expect(p.ok && p.value.assessments[0]).toMatchObject({ metricValue: null, insufficientEvidence: true });
  });
  it("is refused when malformed rather than repaired", () => {
    for (const bad of [null, "text", [], {}, { executive_assessment: "" }]) expect(parseAiAnswer(bad, null).ok).toBe(false);
    expect(parseAiAnswer({ executive_assessment: "x" }, c).ok).toBe(false);
  });
  it("a string score is not a score", () => {
    const p = parseAiAnswer({ ...good, criteria: [{ criterion_id: "alpha", score: "90" }] }, c); expect(p.ok && p.value.assessments[0]).toMatchObject({ score: null, insufficientEvidence: true });
  });
});

describe("comparison", () => {
  const ev = (over: Partial<ComparableEvaluation> = {}): ComparableEvaluation => ({
    id: "e1", context: "general", status: "completed", scoreStatus: "scored", benchmarkId: "r1", benchmarkVersion: "v1", engineVersion: PITCH_ENGINE_VERSION, stage: "seed", scaleMin: 0, scaleMax: 100,
    finalScore: 60, criteria: [{ id: "alpha", name: "Alpha", score: 60, weight: 1 }], ...over });
  it("same benchmark version: a controlled comparison with per-criterion and overall deltas", () => {
    const c = compareEvaluations(ev(), ev({ id: "e2", finalScore: 72.5, criteria: [{ id: "alpha", name: "Alpha", score: 72.5, weight: 1 }] }));
    expect(c).toMatchObject({ comparable: true, controlled: true, overallDelta: 12.5, caveats: [] }); expect(c.criteria[0].delta).toBe(12.5);
  });
  it("a changed benchmark version still shows a difference but is NOT presented as controlled, and says so", () => {
    const c = compareEvaluations(ev(), ev({ id: "e2", benchmarkId: "r2", benchmarkVersion: "v2", finalScore: 70 }));
    expect(c.comparable).toBe(true); expect(c.controlled).toBe(false); expect(c.overallDelta).toBe(10); expect(c.caveats.join()).toMatch(/Different benchmark versions.*v1 and v2/);
  });
  it("a changed stage, engine or set of weights is also called out", () => {
    expect(compareEvaluations(ev(), ev({ stage: "idea" })).caveats.join()).toMatch(/Different stages/);
    expect(compareEvaluations(ev(), ev({ engineVersion: "old" })).caveats.join()).toMatch(/engine/);
    expect(compareEvaluations(ev(), ev({ criteria: [{ id: "alpha", name: "Alpha", score: 60, weight: 0.5 }] })).caveats.join()).toMatch(/weights differ/);
  });
  it("different contexts, different scales or unscored results are not compared at all, with the reason", () => {
    expect(compareEvaluations(ev(), ev({ context: "mentor" })).reason).toMatch(/different contexts/);
    expect(compareEvaluations(ev(), ev({ scaleMax: 10 })).reason).toMatch(/different score scales/);
    expect(compareEvaluations(ev(), ev({ scoreStatus: "incomplete", finalScore: null })).reason).toMatch(/no score/);
  });
});

describe("Improve & Regenerate: the no-invented-numbers guard", () => {
  const original = "We interviewed 42 clinic managers in Lucknow and 11 said they would pay $1,200 a year. Our pilot ran for 3 weeks.";
  it("reads numbers consistently (commas, dollar signs, suffixes)", () => {
    expect(numbersIn("$1,200 and 1200 and 15% and 2k")).toEqual(["1200", "15%", "2k"]);
  });
  it("accepts a rewrite that only reuses the founder's own numbers", () => expect(findNewNumbers("In our 3 week pilot, 11 of 42 clinic managers (26%?) said they would pay 1200 dollars.", original)).toEqual(["26%"]));
  it("flags a number the founder never stated", () => {
    expect(findNewNumbers("We have 500 paying customers and $2M in revenue.", original)).toEqual(["500", "2m"]);
    expect(findNewNumbers("We interviewed 42 clinic managers.", original)).toEqual([]);
  });
  it("placeholders in [brackets] and list numbering are not claims", () => {
    expect(findNewNumbers("1. Problem\n2. Solution\n[add the number of paying customers, e.g. 50]\nWe interviewed 42 clinic managers.", original)).toEqual([]);
  });
  it("numbers in the startup context are allowed too", () => expect(findNewNumbers("Founded in 2024 in Pune.", original, "Founded in 2024")).toEqual([]));
  it("parses the AI's rewrite and refuses a malformed one", () => {
    const ok = parseRegenAnswer({ improved_pitch: "x".repeat(60), changes: [{ kind: "placeholder", note: "added a placeholder" }, { kind: "weird", note: "tidied" }], evidence_needed: ["customer count"], assumptions: [] });
    expect(ok.ok && ok.value.changes.map((c) => c.kind)).toEqual(["placeholder", "wording"]);
    for (const bad of [null, [], {}, { improved_pitch: "too short" }]) expect(parseRegenAnswer(bad).ok).toBe(false);
  });
  it("before/after: what improved, what declined, which weaknesses remain, which gaps are new", () => {
    const b = beforeAfter({ overallDelta: 4, criteria: [{ id: "a", name: "A", delta: 10 }, { id: "b", name: "B", delta: -2 }, { id: "c", name: "C", delta: 0 }, { id: "d", name: "D", delta: null }] },
      { weaknesses: ["No pricing", "Weak team story"], missingInformation: ["Churn data"] }, { weaknesses: ["no pricing"], missingInformation: ["Churn data", "CAC"] });
    expect(b).toEqual({ overallDelta: 4, improved: [{ id: "a", name: "A", delta: 10 }], declined: [{ id: "b", name: "B", delta: -2 }], unchanged: 1, remainingWeaknesses: ["no pricing"], newGaps: ["CAC"] });
  });
});

describe("criteria without performance bands (AI-scored 0-100)", () => {
  const nb = (id: string, w: number, over: Partial<BenchmarkCriterion> = {}) => crit(id, w, { benchmarks: {}, ...over });
  it("a qualitative criterion with no bands is valid and is scored directly on the scale, with no band attached", () => {
    const c = cfg({ criteria: [nb("alpha", 0.5), nb("beta", 0.3, { category: "pitch_presentation" }), nb("gamma", 0.2)] });
    expect(validateBenchmark(c)).toEqual([]);
    const r = scoreEvaluation(c, as(80, 60, 40)); expect(r.status).toBe("scored"); expect(r.finalScore).toBe(66); expect(r.criteria.every((x) => x.band === null)).toBe(true);
  });
  it("a score outside the scale is still refused, and a missing assessment still withholds the number", () => {
    const c = cfg({ criteria: [nb("alpha", 1)] });
    expect(scoreEvaluation(c, [{ criterionId: "alpha", score: 140, insufficientEvidence: false, explanation: "", evidence: [], gaps: [], recommendations: [] }]).status).not.toBe("scored");
    expect(scoreEvaluation(c, []).finalScore).toBeNull();
  });
  it("stage-specific bands that do not cover the chosen stage still block (only a criterion with NO bands at all is exempt)", () => {
    const c = cfg({ criteria: [crit("alpha", 1, { benchmarks: { seed: QUAL_BANDS } })] });
    expect(scoreEvaluation(c, as(80, 0, 0).slice(0, 1), {}, "growth").status).not.toBe("scored");
  });
  it("a quantitative criterion still needs bands", () => {
    expect(validateBenchmark(cfg({ criteria: [nb("alpha", 1, { type: "quantitative", metric: { name: "customers" } })] })).join()).toMatch(/performance band/);
  });
});
