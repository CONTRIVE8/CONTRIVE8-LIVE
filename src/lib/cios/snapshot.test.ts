import { describe, expect, it } from "vitest";
import { evaluateCios, type CiosInputs } from "./engine";
import { STRONG, TEST_ONLY_PROBLEM_CONFIG, WEAK } from "./fixtures";
import { compareEvaluations, snapshotPayload, verifyReproducible, type EvalRecord } from "./snapshot";
import { executiveSummary, improvementPlan } from "./insights";

const rec = (id: string, inputs: CiosInputs, over: Partial<EvalRecord> = {}): EvalRecord => {
  const result = evaluateCios(inputs, TEST_ONLY_PROBLEM_CONFIG);
  return { id, created_at: "2026-10-01T00:00:00Z", framework_id: result.framework.id, framework_version: result.framework.version, formula_version: result.versions.formula, benchmark_version: result.versions.benchmark, status: result.status, final_score: result.final, inputs, result, ...over };
};

describe("snapshot payload", () => {
  it("copies the scalar columns from the result so the database formula checks line up", () => {
    const result = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    const p = snapshotPayload({ result, inputs: STRONG, userId: "u", workspaceId: "w", taskId: "t", supersedesId: null });
    expect(p).toMatchObject({ user_id: "u", workspace_id: "w", task_id: "t", framework_id: "investor", formula_version: "cios-formula-v2", status: "COMPLETE", reality_penalty: 7 });
    const f = p.final_score as number, fw = p.framework_score as number, m = p.confidence_modifier as number;
    expect(f).toBeCloseTo(Math.max(0, fw * m - (p.reality_penalty as number)), 4);
    expect(m).toBeCloseTo(0.7 + 0.3 * (p.confidence_score as number) / 100, 4);
  });
  it("an unsupported evaluation carries null scores, not zeros", () => {
    const p = snapshotPayload({ result: evaluateCios(STRONG), inputs: STRONG, userId: "u", workspaceId: null, taskId: null, supersedesId: null });
    expect(p).toMatchObject({ status: "UNSUPPORTED", final_score: null, framework_score: null, workspace_id: null });
  });
});

describe("reproducibility", () => {
  it("a stored result reproduces from its stored inputs (default rules)", () => {
    const result = evaluateCios(STRONG);
    expect(verifyReproducible(STRONG, JSON.parse(JSON.stringify(result)))).toEqual({ state: "reproduced" });
  });
  it("a tampered stored number is caught", () => {
    const result = JSON.parse(JSON.stringify(evaluateCios({ ...STRONG, suppliedScores: undefined, frustrationSurvey: undefined })));
    result.dimensions.traction = 99;
    const v = verifyReproducible({ ...STRONG, suppliedScores: undefined, frustrationSurvey: undefined }, result);
    expect(v.state).toBe("differs"); expect((v as { differences: string[] }).differences[0]).toMatch(/traction: saved 99/);
  });
  it("an older formula version is reported as such, and approved decisions or missing inputs are 'not checkable'", () => {
    const r = JSON.parse(JSON.stringify(evaluateCios(STRONG))); r.versions.formula = "cios-formula-v1";
    expect(verifyReproducible(STRONG, r)).toEqual({ state: "formula_changed", stored: "cios-formula-v1", current: "cios-formula-v2" });
    expect(verifyReproducible(STRONG, evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG)).state).toBe("not_checkable");
    expect(verifyReproducible(null, evaluateCios(STRONG)).state).toBe("not_checkable");
  });
});

describe("comparing evaluations", () => {
  it("reports changed inputs and score changes for comparable evaluations; the older one is untouched", () => {
    const a = rec("a", STRONG); const before = JSON.stringify(a);
    const b = rec("b", { ...STRONG, commitments: 6 });
    const c = compareEvaluations(a, b);
    expect(c.comparable).toBe(true); expect(c.inputChanges).toEqual([{ field: "commitments", from: 3, to: 6 }]);
    expect(c.dimensionChanges.find((d) => d.dimension === "traction")?.delta).toBeCloseTo(0.15 * (85 - 50), 5);
    expect(c.finalDelta).toBeGreaterThan(0); expect(JSON.stringify(a)).toBe(before);
  });
  it("does not compare scores across different formula, benchmark or framework versions", () => {
    const a = rec("a", STRONG); const b = rec("b", STRONG, { formula_version: "cios-formula-v3" });
    const c = compareEvaluations(a, b);
    expect(c.comparable).toBe(false); expect(c.finalDelta).toBeNull(); expect(c.versionChanges[0]).toMatch(/Formula cios-formula-v2 → cios-formula-v3/);
    expect(c.dimensionChanges.every((d) => d.delta === null)).toBe(true);
    expect(compareEvaluations(a, rec("c", STRONG, { framework_id: "hackathon" })).reasons[0]).toMatch(/not comparable/);
  });
});

describe("findings come from the result", () => {
  it("a complete strong evaluation: strengths and a headline with the real numbers, no invented actions", () => {
    const r = evaluateCios(STRONG, TEST_ONLY_PROBLEM_CONFIG);
    const s = executiveSummary(r);
    expect(s.headline).toBe("Final score 63/100 (framework 74.5, confidence 80).");
    expect(s.strengths.map((x) => x.dimension)).toEqual(["team", "problem"]);
    expect(s.risks.some((x) => x.id === "risk-reality")).toBe(true);
    const plan = improvementPlan(r);
    expect(plan.some((p) => p.id === "reality-Market size")).toBe(true);
    expect(plan.every((p) => p.basis.length > 0)).toBe(true);
    expect(plan.map((p) => p.text).join(" ")).not.toMatch(/will (increase|raise|improve)|guarantee/i);
  });
  it("an empty evaluation asks for what is missing and explains what cannot be fixed by answering", () => {
    const r = evaluateCios({});
    const s = executiveSummary(r);
    expect(s.headline).toMatch(/^No final score yet: \d+ things? still needed\. 0 of 6/);
    expect(s.risks.some((x) => x.id === "risk-unsupported-problem" && /GAP|formula|Frequency|combine/i.test(x.text + x.basis))).toBe(true);
    const plan = improvementPlan(r);
    expect(plan.some((p) => p.id === "provide-team")).toBe(true); expect(plan.some((p) => p.id === "consistency")).toBe(true);
  });
  it("weak complete evaluation points at its lowest component", () => {
    const plan = improvementPlan(evaluateCios(WEAK, TEST_ONLY_PROBLEM_CONFIG));
    expect(plan.find((p) => p.id === "improve-team")?.text).toMatch(/lowest part is/);
  });
});
