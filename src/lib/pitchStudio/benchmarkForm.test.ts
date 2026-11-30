/** The admin form model: blanks stay blank (never defaulted), percentages become fractions, and a saved configuration round-trips unchanged. TEST fixtures only. */
import { describe, expect, it } from "vitest";
import { configToForm, dimensionCriterion, emptyBand, emptyCriterion, emptyForm, formToConfig, moveItem, STANDARD_BAND_LABELS, typedTotal, type ConfigForm } from "./benchmarkForm";
import { validateBenchmark, type ConfigRow } from "./index";

const row: ConfigRow = {
  id: "c1", context: "startup", version: "v2", name: "TEST", status: "draft", scale_min: 0, scale_max: 100, adjustments: { confidenceModifier: false, realityPenalty: false }, source: "unit test fixture", scoring_rule: "weighted_sum_v1",
  created_at: "2026-10-31T00:00:00Z", updated_at: null, validated_at: null, approved_at: null, approval_note: null, retired_at: null, supersedes_id: null,
  criteria: [
    { id: "problem", name: "Problem", description: "d", enabled: true, category: "startup_quality", dimension: "problem", weight: 0.6, instructions: "judge it", evidenceRequirements: "interviews", type: "qualitative", benchmarks: { all: [{ label: "Poor", min: 0, max: 50 }, { label: "Good", min: 50, max: 100, description: "strong" }], seed: [{ label: "Seed", min: 0, max: 100 }] } },
    { id: "customers", name: "Customers", description: "d", enabled: true, category: "pitch_presentation", dimension: null, weight: 0.4, type: "quantitative", metric: { name: "Paying customers", unit: "count" }, benchmarks: { all: [{ label: "Few", min: 0, max: 5, score: 20 }, { label: "Many", min: 5, max: 1000, score: 80 }] } },
  ],
};

describe("blank forms hold no invented values", () => {
  it("a new form, criterion and band are blank", () => {
    expect(emptyForm("mentor")).toEqual({ id: null, context: "mentor", name: "", scaleMin: "", scaleMax: "", conf: "", reality: "", source: "", criteria: [] });
    expect(emptyCriterion().weight).toBe(""); expect(emptyBand().min).toBe(""); expect(emptyBand().score).toBe("");
    expect(STANDARD_BAND_LABELS).toEqual(["Poor", "Below Average", "Average", "Good", "Excellent"]);
  });
  it("adding a CIOS dimension fills only its name and id, never a weight", () => {
    const c = dimensionCriterion("traction"); expect(c).toMatchObject({ id: "traction", name: "Traction", dimension: "traction", weight: "" });
  });
  it("a CIOS-scored criterion keeps its source through the form; ordinary criteria write no source field", () => {
    const f = { ...emptyForm("general"), criteria: [dimensionCriterion("market"), emptyCriterion({ id: "x", name: "X" })] };
    const cfg = formToConfig(f); expect(cfg.criteria[0].source).toBe("cios"); expect(cfg.criteria[1].source).toBeUndefined(); expect(emptyCriterion().source).toBe("pitch");
    const back = configToForm({ ...row, criteria: cfg.criteria } as unknown as ConfigRow); expect(back.criteria[0].source).toBe("cios"); expect(back.criteria[1].source).toBe("pitch");
  });
  it("blank numbers stay missing (NaN) so validation names them; nothing is defaulted", () => {
    const cfg = formToConfig({ ...emptyForm("general"), criteria: [emptyCriterion({ id: "alpha", name: "Alpha", description: "d", benchmarks: { all: [emptyBand("Poor")] } })] });
    expect(Number.isNaN(cfg.scaleMin)).toBe(true); expect(Number.isNaN(cfg.criteria[0].weight)).toBe(true); expect(Number.isNaN(cfg.criteria[0].benchmarks.all![0].min)).toBe(true); expect(cfg.adjustments).toBeUndefined();
    const problems = validateBenchmark(cfg).join(" | "); expect(problems).toMatch(/scale/); expect(problems).toMatch(/weight must be a number/); expect(problems).toMatch(/confidence modifier/);
    const withWeight = formToConfig({ ...emptyForm("general"), criteria: [emptyCriterion({ id: "alpha", name: "Alpha", description: "d", weight: "100", benchmarks: { all: [emptyBand("Poor")] } })] });
    expect(validateBenchmark(withWeight).join(" | ")).toMatch(/minimum and maximum must be numbers/);
  });
});

describe("conversion", () => {
  it("a saved configuration round-trips through the form unchanged and stays valid", () => {
    const form = configToForm(row); const cfg = formToConfig(form);
    expect(cfg.criteria.map((c) => c.weight)).toEqual([0.6, 0.4]); expect(validateBenchmark(cfg)).toEqual([]);
    expect(cfg.criteria[0].benchmarks.seed).toHaveLength(1); expect(cfg.criteria[0].benchmarks.all![1].description).toBe("strong");
    expect(cfg.criteria[1].metric).toEqual({ name: "Paying customers", unit: "count" }); expect(cfg.criteria[1].benchmarks.all![0].score).toBe(20);
    expect(cfg.criteria[0].dimension).toBe("problem"); expect(cfg.criteria[1].dimension).toBeNull();
    expect(formToConfig(configToForm({ ...row, criteria: cfg.criteria }))).toEqual(cfg);
  });
  it("percentages become fractions without floating-point noise", () => {
    const f: ConfigForm = configToForm(row); f.criteria[0].weight = "33.3333"; f.criteria[1].weight = "66.6667";
    const c = formToConfig(f); expect(c.criteria.map((x) => x.weight)).toEqual([0.333333, 0.666667]); expect(validateBenchmark(c)).toEqual([]);
  });
  it("band scores are only sent for quantitative criteria, and a qualitative criterion carries no metric", () => {
    const f = configToForm(row); f.criteria[0].benchmarks.all![0].score = "99"; const c = formToConfig(f);
    expect(c.criteria[0].benchmarks.all![0]).not.toHaveProperty("score"); expect(c.criteria[0].metric).toBeNull();
  });
  it("a disabled criterion with no weight typed is sent as weight 0 and does not affect validation", () => {
    const f = configToForm(row); f.criteria.push(emptyCriterion({ id: "extra", name: "Extra", description: "d", enabled: false })); expect(validateBenchmark(formToConfig(f))).toEqual([]);
  });
  it("empty stage lists are dropped", () => {
    const f = configToForm(row); f.criteria[0].benchmarks.idea = []; expect(Object.keys(formToConfig(f).criteria[0].benchmarks).sort()).toEqual(["all", "seed"]);
  });
});

describe("helpers", () => {
  it("moveItem reorders without mutating, and ignores out-of-range moves", () => {
    const a = ["x", "y", "z"]; expect(moveItem(a, 0, 1)).toEqual(["y", "x", "z"]); expect(a).toEqual(["x", "y", "z"]); expect(moveItem(a, 0, -1)).toBe(a); expect(moveItem(a, 2, 3)).toBe(a);
  });
  it("typedTotal counts enabled weights only and treats blanks as nothing", () => {
    expect(typedTotal([emptyCriterion({ weight: "60" }), emptyCriterion({ weight: "40" }), emptyCriterion({ weight: "30", enabled: false }), emptyCriterion({ weight: "" })])).toBe(100);
    expect(typedTotal([emptyCriterion({ weight: "33.3333" }), emptyCriterion({ weight: "66.6667" })])).toBe(100);
  });
});
