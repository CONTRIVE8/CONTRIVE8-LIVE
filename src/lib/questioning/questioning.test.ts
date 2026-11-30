import { describe, it, expect } from "vitest";
import { planNext, withKnownAnswers, validateAnswer, hasValue, pruneHidden, OTHER_ID, seedText, optionsFor, describeAnswer, hasAnyAnswer } from "./engine";
import { TASK_SPECS } from "./specs";
import { routeIntent, suggestHandoff, runTask, buildCiosInputs, summarizeAnswers } from "./run";
import type { AnswerMap, TaskContext } from "./types";
import type { CiosResult } from "@/lib/cios/engine";

const ctx: TaskContext = {};
const u = (o: object) => ({ source: "user" as const, ...o });

describe("routing", () => {
  it("routes finance and CIOS requests to tasks, plain questions to chat", () => {
    expect(routeIntent("strategy", "What is my CAC and LTV?")).toBe("unit_economics");
    expect(routeIntent("strategy", "What if I raise my price by 10%")).toBe("pricing_scenario");
    expect(routeIntent("strategy", "Build a GTM strategy for my SaaS")).toBe("strategy_plan");
    expect(routeIntent("strategy", "Outline a 90-day launch plan")).toBe("roadmap");
    expect(routeIntent("market", "Evaluate my startup with CIOS")).toBe("cios_evaluation");
    expect(routeIntent("market", "Estimate TAM/SAM/SOM for AI tutors")).toBe("market_sizing");
    expect(routeIntent("ideas", "Help me validate my idea: an app")).toBe("idea_validation");
    expect(routeIntent("ideas", "10 AI startup ideas for education")).toBe("idea_discovery");
    expect(routeIntent("pitch_feedback", "Review my elevator pitch")).toBe("pitch_support");
    expect(routeIntent("mentor", "How do I find product-market fit?")).toBeNull();
    expect(routeIntent("strategy", "hi")).toBeNull();
  });
  it("suggests a handoff to another module instead of silently switching", () => {
    expect(suggestHandoff("mentor", "please evaluate my startup with CIOS")).toEqual({ module: "market", type: "cios_evaluation" });
    expect(suggestHandoff("mentor", "how are you")).toBeNull();
    expect(suggestHandoff("market", "evaluate my startup")).toBeNull();
  });
});

describe("planning questions", () => {
  const spec = TASK_SPECS.unit_economics;
  it("asks only what is missing and stops when required inputs are in", () => {
    let p = planNext(spec, {}, ctx);
    expect(p.ready).toBe(false); expect(p.batch.map((f) => f.id)).toEqual(["marketingCost", "salesCost", "newCustomers"]);
    const a: AnswerMap = { marketingCost: u({ number: 20000 }), salesCost: u({ number: 10000 }), newCustomers: u({ number: 100 }) };
    p = planNext(spec, a, ctx);
    expect(p.batchStepId).toBe("rev");
    const full: AnswerMap = { ...a, monthlyRevenuePerCustomer: u({ number: 500 }), grossMarginPercent: u({ number: 60 }), lifetimeMonths: u({ number: 12 }) };
    p = planNext(spec, full, ctx);
    expect(p.ready).toBe(true); expect(p.complete).toBe(true); expect(p.batch).toEqual([]);
  });
  it("shows progress only for a genuine multi-step flow", () => {
    expect(planNext(TASK_SPECS.unit_economics, {}, ctx).showProgress).toBe(true);
    expect(planNext(TASK_SPECS.idea_validation, {}, ctx).showProgress).toBe(false);
  });
  it("follow-up questions appear only after the answer that triggers them", () => {
    const spec2 = TASK_SPECS.idea_validation;
    expect(planNext(spec2, { idea: u({ text: "x" }) }, ctx).batch.map((f) => f.id)).not.toContain("competitor_names");
    const a: AnswerMap = { idea: u({ text: "x" }), competitors: u({ optionIds: ["i_know_some"] }) };
    expect(planNext(spec2, a, ctx).batch.map((f) => f.id)).toContain("competitor_names");
    const b: AnswerMap = { idea: u({ text: "x" }), competitors: u({ optionIds: ["i_found_none"] }) };
    expect(planNext(spec2, b, ctx).batch.map((f) => f.id)).not.toContain("competitor_names");
  });
  it("revenue-model options adapt to the business model", () => {
    const f = TASK_SPECS.strategy_plan.fields.find((x) => x.id === "revenueModel")!;
    const saas = optionsFor(f, { businessModel: u({ optionIds: ["b2b_saas"] }) }, ctx).map((o) => o.label);
    const market = optionsFor(f, { businessModel: u({ optionIds: ["marketplace"] }) }, ctx).map((o) => o.label);
    expect(saas).toContain("Annual subscription"); expect(market).toContain("Commission per transaction"); expect(market).not.toContain("Annual subscription");
    expect(f.visible?.({}, ctx)).toBe(false);
  });
  it("pitch questions depend on the chosen intent", () => {
    const ids = (a: AnswerMap) => planNext(TASK_SPECS.pitch_support, a, ctx).batch.map((f) => f.id);
    expect(ids({})).toEqual(["intent"]);
    expect(ids({ intent: u({ optionIds: ["create"] }) })).toContain("about");
    expect(ids({ intent: u({ optionIds: ["create"] }) })).not.toContain("content");
    expect(ids({ intent: u({ optionIds: ["evaluate"] }) })).toContain("content");
  });
  it("skipped optional questions are not asked again and do not block", () => {
    const a: AnswerMap = { idea: u({ text: "an idea" }), target: u({ skipped: true }), geography: u({ skipped: true }), competitors: u({ skipped: true }), validation: u({ skipped: true }) };
    const p = planNext(TASK_SPECS.idea_validation, a, ctx);
    expect(p.complete).toBe(true); expect(p.ready).toBe(true);
  });
  it("a skipped required question stays missing", () => {
    expect(planNext(TASK_SPECS.unit_economics, { marketingCost: u({ skipped: true }) }, ctx).missingRequired.map((f) => f.id)).toContain("marketingCost");
  });
});

describe("saved context and request seeding", () => {
  it("fills answers from saved records and does not ask again", () => {
    const c: TaskContext = { targetUsers: "college students", workspace: { idea_name: "StudyBuddy", one_liner: "AI tutor" } };
    const a = withKnownAnswers(TASK_SPECS.idea_validation, {}, c);
    expect(a.idea.text).toBe("StudyBuddy - AI tutor"); expect(a.idea.source).toBe("saved");
    const p = planNext(TASK_SPECS.idea_validation, {}, c);
    expect(p.batch.map((f) => f.id)).not.toContain("idea"); expect(p.batch.map((f) => f.id)).not.toContain("target");
    expect(p.ready).toBe(true);
  });
  it("what the user typed wins over saved context", () => {
    const a = withKnownAnswers(TASK_SPECS.idea_validation, { idea: u({ text: "mine" }) }, { startupDescription: "saved" });
    expect(a.idea.text).toBe("mine");
  });
  it("a long enough request answers the idea question itself; a short one does not", () => {
    const req = "Help me validate my idea: a marketplace that connects farmers directly with restaurants";
    expect(seedText(req)).toMatch(/^a marketplace/);
    expect(withKnownAnswers(TASK_SPECS.idea_validation, {}, ctx, req).idea.source).toBe("request");
    expect(withKnownAnswers(TASK_SPECS.idea_validation, {}, ctx, "Validate my idea").idea).toBeUndefined();
  });
});

describe("validation of answers", () => {
  const f = (id: string) => TASK_SPECS.unit_economics.fields.find((x) => x.id === id)!;
  it("numbers", () => {
    expect(validateAnswer(f("newCustomers"), u({ number: 0 }))).toMatch(/at least 1/);
    expect(validateAnswer(f("newCustomers"), u({ number: 2.5 }))).toMatch(/whole/);
    expect(validateAnswer(f("newCustomers"), u({ number: 5 }))).toBeNull();
    expect(validateAnswer(f("grossMarginPercent"), u({ number: 150 }))).toMatch(/at most/);
    expect(validateAnswer(f("marketingCost"), undefined)).toMatch(/needed/);
  });
  it("custom answers need text, single choice allows one option", () => {
    const g = TASK_SPECS.idea_validation.fields.find((x) => x.id === "geography")!;
    expect(validateAnswer(g, u({ optionIds: [OTHER_ID] }))).toMatch(/Describe/);
    expect(validateAnswer(g, u({ optionIds: [OTHER_ID], text: "Nepal" }))).toBeNull();
    expect(validateAnswer(g, u({ optionIds: ["india", "global"] }))).toMatch(/one/);
    expect(validateAnswer(g, u({ optionIds: [] }))).toMatch(/Choose/);
  });
  it("hasValue distinguishes skipped and empty", () => {
    expect(hasValue(u({ skipped: true, text: "x" }))).toBe(false); expect(hasValue(u({ number: 0 }))).toBe(true); expect(hasValue(u({ text: "  " }))).toBe(false);
  });
  it("editing an earlier choice drops answers to questions that disappear, and reports them", () => {
    const a: AnswerMap = { idea: u({ text: "x" }), competitors: u({ optionIds: ["i_found_none"] }), competitor_names: u({ text: "A, B" }) };
    const { kept, dropped } = pruneHidden(TASK_SPECS.idea_validation, a, ctx);
    expect(dropped).toEqual(["competitor_names"]); expect(kept.idea).toBeDefined();
  });
  it("describes answers readably, with the custom text for Other", () => {
    const g = TASK_SPECS.idea_validation.fields.find((x) => x.id === "geography")!;
    expect(describeAnswer(g, u({ optionIds: [OTHER_ID], text: "Nepal" }), ctx, {})).toBe("Nepal");
    expect(describeAnswer(g, u({ optionIds: ["india"] }), ctx, {})).toBe("India");
    expect(describeAnswer(TASK_SPECS.unit_economics.fields[0], u({ number: 20000 }), ctx, {})).toBe("Rs 20,000");
  });
});

describe("running tasks", () => {
  it("unit economics uses the deterministic formulas and refuses missing inputs", () => {
    const run = runTask("unit_economics", { marketingCost: u({ number: 20000 }), salesCost: u({ number: 10000 }), newCustomers: u({ number: 100 }), monthlyRevenuePerCustomer: u({ number: 500 }), grossMarginPercent: u({ number: 60 }), lifetimeMonths: u({ number: 12 }) }, ctx);
    expect(run.ok).toBe(true);
    expect((run.data as { result: { cac: number; ltv: number; ratio: number } }).result).toMatchObject({ cac: 300, ltv: 3600, ratio: 12 });
    expect(run.assumptions.join(" ")).toMatch(/estimates|operating expenses/i);
    expect(runTask("unit_economics", { marketingCost: u({ number: 1 }) }, ctx).ok).toBe(false);
  });
  it("pricing scenario matches the worked example", () => {
    const run = runTask("pricing_scenario", { price: u({ number: 500 }), customers: u({ number: 100 }), priceChangePercent: u({ number: 10 }), customerLossPercent: u({ number: 10 }) }, ctx);
    expect((run.data as { scenarios: { revenue: number }[] }).scenarios.map((s) => s.revenue)).toEqual([50000, 49500]);
  });
  it("CIOS: partial answers give partial results with reasons, never a final score", () => {
    const a: AnswerMap = { businessModel: u({ optionIds: ["B2B SaaS"] }), seedStage: u({ optionIds: ["yes"] }), customers: u({ number: 500 }), annualRevenue: u({ number: 800000 }), growthPercent: u({ number: 40 }), commitments: u({ number: 3 }) };
    const run = runTask("cios_evaluation", a, ctx);
    const res = (run.data as { result: CiosResult }).result;
    expect(res.dimensions.traction).toBe(64.5); expect(res.dimensions.feasibility).toBeNull(); expect(res.final).toBeNull();
    expect((run.llmContext.computed as { finalMissing: string[] }).finalMissing.length).toBeGreaterThan(0);
  });
  it("CIOS evidence defaults to founder claim, honours chosen sources, and ignores seeded text for completeness", () => {
    const spec = TASK_SPECS.cios_evaluation;
    const a: AnswerMap = { customers: u({ number: 500 }), annualRevenue: u({ number: 1, evidence: "government" }) };
    const inp = buildCiosInputs(spec, a, ctx);
    expect(inp.evidence).toEqual([{ field: "customers", source: "founder_claim" }, { field: "annualRevenue", source: "government" }]);
    expect(inp.filledFields).toEqual(["customers", "annualRevenue"]);
    expect(inp.requiredFields!.length).toBeGreaterThan(30);
  });
  it("market sizing returns raw rupee values plus benchmarked scores", () => {
    const run = runTask("market_sizing", { potentialCustomers: u({ number: 1_000_000 }), serviceableCustomers: u({ number: 200_000 }), obtainableCustomers: u({ number: 10_000 }), revenuePerCustomer: u({ number: 1000 }) }, ctx);
    const d = run.data as { tam: number; sam: number; som: number };
    expect([d.tam, d.sam, d.som]).toEqual([1e9, 2e8, 1e7]);
  });
  it("LLM tasks flag preliminary runs and reuse a saved CIOS result for strategy", () => {
    const c: TaskContext = { ciosSummary: { final: null, dimensions: { feasibility: 60, team: 76 }, weakest: "feasibility" } };
    const run = runTask("strategy_plan", { businessModel: u({ optionIds: ["b2b_saas"] }) }, c);
    expect(run.llmContext.preliminary).toBe(true);
    expect(JSON.stringify(run.llmContext)).toContain("weakestDimension");
    expect(runTask("idea_discovery", { domain: u({ optionIds: ["education"] }) }, ctx).llmContext.preliminary).toBe(false);
  });
  it("summaries say where each value came from", () => {
    const s = summarizeAnswers(TASK_SPECS.idea_validation, {}, { targetUsers: "students" });
    expect(s).toEqual([{ label: "Who is the customer?", value: "students", source: "saved startup record" }]);
    expect(hasAnyAnswer(TASK_SPECS.cios_evaluation, {}, ctx)).toBe(false);
  });
});

describe("CIOS run: failures, snapshots and claims", () => {
  const cios = (extra: AnswerMap = {}) => ({ businessModel: u({ optionIds: ["B2B SaaS"] }), seedStage: u({ optionIds: ["yes"] }), customers: u({ number: 500 }), annualRevenue: u({ number: 800000 }), growthPercent: u({ number: 40 }), commitments: u({ number: 3 }), ...extra });
  it("a calculation that throws is a failed run, never a completed evaluation", () => {
    const run = runTask("cios_evaluation", cios(), ctx, "", () => { throw new Error("boom"); });
    expect(run.ok).toBe(false); expect(run.data).toBeNull(); expect(run.error).toMatch(/boom/); expect(run.error).toMatch(/nothing was recorded as a completed evaluation/);
  });
  it("the result carries the exact engine inputs so it can be reproduced later", () => {
    const run = runTask("cios_evaluation", cios(), ctx);
    const d = run.data as { inputs: Record<string, unknown>; result: { dimensions: { traction: number | null } } };
    expect(d.inputs).toMatchObject({ businessModel: "B2B SaaS", customers: 500, isSeedStage: true }); expect(d.result.dimensions.traction).toBe(64.5);
  });
  it("a claim without an evidence-supported figure is recorded as 'insufficient evidence', not penalised", () => {
    const run = runTask("cios_evaluation", cios({ claimedMarket: u({ number: 5e9 }) }), ctx);
    const r = (run.data as { result: { reality: { penalty: number; status: string; checks: { status: string }[] } } }).result.reality;
    expect(r.penalty).toBe(0); expect(r.status).toBe("insufficient_evidence"); expect(r.checks[0].status).toBe("insufficient_evidence");
    const both = (runTask("cios_evaluation", cios({ claimedMarket: u({ number: 1000 }), supportedMarket: u({ number: 100 }) }), ctx).data as { result: { reality: { penalty: number } } }).result.reality;
    expect(both.penalty).toBe(15);
  });
  it("the model is given the status, versions and open items, not just numbers", () => {
    const run = runTask("cios_evaluation", cios(), ctx);
    const c = run.llmContext.computed as { evaluationStatus: string; versions: { formula: string }; blockers: string[]; breakdown: { final: number | null } };
    expect(c.evaluationStatus).toBe("PARTIAL"); expect(c.versions.formula).toBe("cios-formula-v2"); expect(c.blockers.length).toBeGreaterThan(0); expect(c.breakdown.final).toBeNull();
  });
  it("a saved evaluation that may be out of date is passed on as such", () => {
    const c: TaskContext = { ciosSummary: { final: 55, status: "COMPLETE", stale: true, dimensions: { team: 70 }, weakest: "team" } };
    const run = runTask("roadmap", {}, c);
    expect(JSON.stringify(run.llmContext)).toContain('"mayBeOutOfDate":true'); expect(JSON.stringify(run.llmContext)).toContain('"status":"COMPLETE"');
  });
});

