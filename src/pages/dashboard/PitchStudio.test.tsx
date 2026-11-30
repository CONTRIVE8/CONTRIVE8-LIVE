/* eslint-disable @typescript-eslint/no-explicit-any */
/** Pitch Studio (student): a context without an ACTIVE benchmark is unavailable and shows no number; everything shown (criteria, weights, bands) comes from the backend
 *  configuration; scored results show the server's numbers and the version used; a failed run keeps the pitch; Improve & Regenerate keeps every version and never
 *  overwrites the original; re-evaluation discloses a changed benchmark. Configurations here are TEST fixtures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

vi.hoisted(() => { (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; (Element.prototype as any).scrollIntoView ??= () => {}; (Element.prototype as any).hasPointerCapture ??= () => false; });
// A plain stand-in for the Radix select (which needs real pointer events): every option is a button that reports its value.
vi.mock("@/components/ui/select", async () => {
  const React = await import("react");
  const Ctx = React.createContext<(v: string) => void>(() => {});
  return {
    Select: ({ onValueChange, children }: any) => <Ctx.Provider value={onValueChange ?? (() => {})}><div>{children}</div></Ctx.Provider>,
    SelectTrigger: ({ children, ...p }: any) => <div {...p}>{children}</div>, SelectValue: ({ placeholder }: any) => <span>{placeholder}</span>, SelectContent: ({ children }: any) => <div>{children}</div>,
    SelectItem: ({ value, children }: any) => { const on = React.useContext(Ctx); return <button type="button" onClick={() => on(value)}>{children}</button>; },
  };
});
const h = vi.hoisted(() => ({
  configs: { data: {} as any, isLoading: false, isError: false, error: null as any, refetch: vi.fn() },
  cios: { data: null as any, isLoading: false },
  ideas: { data: [] as any[] }, pitches: { data: [] as any[] }, history: { data: [] as any[], isLoading: false, isError: false, error: null as any, refetch: vi.fn() },
  evaluation: { data: undefined as any, isLoading: false, isError: false, error: null as any, refetch: vi.fn() },
  create: { mutateAsync: vi.fn(), isPending: false }, run: { mutateAsync: vi.fn(), isPending: false }, del: { mutate: vi.fn(), isPending: false },
  regen: { mutate: vi.fn(), isPending: false }, saveV: { mutate: vi.fn(), isPending: false },
}));
vi.mock("@/hooks/usePitchStudio", () => ({
  useActiveBenchmarks: () => h.configs, useCiosEvidence: () => h.cios, useMyIdeas: () => h.ideas, useMyPitches: () => h.pitches, useEvaluations: () => h.history, useEvaluation: (id: string | null) => (id ? h.evaluation : { data: undefined, isLoading: false, isError: false }),
  useCreatePitch: () => h.create, useRunEvaluation: () => h.run, useDeleteEvaluation: () => h.del, useRegenerate: () => h.regen, useSaveImproved: () => h.saveV,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import PitchEvaluation from "./PitchEvaluation";
import { CompareView, ContextCard, ResultView } from "@/components/pitch/PitchParts";
import { PITCH_CONTEXTS, EvaluateError, UNAVAILABLE_MESSAGE } from "@/lib/pitchStudio";

/** Radix tabs switch on mouse-down, which the small test harness does not send */
const openHistory = () => act(() => { screen.getByRole("tab", { name: /History/ }).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); });
const mount = () => render(<MemoryRouter><PitchEvaluation /></MemoryRouter>);
const QUAL = [{ label: "Poor", min: 0, max: 50, description: "thin" }, { label: "Good", min: 50, max: 100, description: "solid" }];
const SEED = [{ label: "Seed strong", min: 0, max: 100 }];
const TEST_CONFIG = {
  id: "c1", context: "general", version: "v1", name: "TEST benchmark", scaleMin: 0, scaleMax: 100, source: "unit test", adjustments: { confidenceModifier: false, realityPenalty: false },
  criteria: [
    { id: "alpha", name: "Alpha", description: "what alpha is", enabled: true, category: "startup_quality", dimension: "problem", weight: 0.6, type: "qualitative", evidenceRequirements: "show interviews", benchmarks: { all: QUAL, seed: SEED } },
    { id: "beta", name: "Beta", description: "what beta is", enabled: true, category: "pitch_presentation", dimension: null, weight: 0.4, type: "qualitative", benchmarks: { all: QUAL } },
    { id: "off", name: "Hidden", description: "disabled one", enabled: false, category: "startup_quality", dimension: null, weight: 0, type: "qualitative", benchmarks: {} },
  ],
};
const crit = (over: any = {}) => ({ id: "alpha", name: "Alpha", description: "d", category: "startup_quality", dimension: "problem", type: "qualitative", weight: 0.6, score: 80, contribution: 48, status: "scored", metricValue: null, metricName: null,
  band: { label: "Good", min: 50, max: 100, stage: "all", description: "solid", guidance: "add a pilot" }, explanation: "ok", evidence: [{ quote: "we interviewed forty clinics", note: "n", verified: true }, { quote: "made up revenue claim", note: "n", verified: false }], gaps: [], recommendations: [], confidence: null, ...over });
const evalRow = (over: any = {}) => ({
  id: "e1", pitch_input_id: "p1", workspace_id: null, previous_evaluation_id: null, context: "general", stage: "seed", status: "completed", score_status: "scored", benchmark_id: "c1", benchmark_version: "v1", benchmark_snapshot: TEST_CONFIG, engine_version: "pitch-engine-v2",
  pitch_title: "My pitch", raw_score: 70, adjusted_score: null, final_score: 70, confidence_modifier: null, reality_penalty: null, created_at: "2026-10-31T08:00:00Z", completed_at: "2026-10-31T08:01:00Z", error_category: null, reasons: [],
  category_scores: [{ category: "startup_quality", label: "Startup Quality", weight: 0.6, score: 80 }, { category: "pitch_presentation", label: "Pitch Presentation Quality", weight: 0.4, score: 55 }],
  criteria_results: [crit(), crit({ id: "beta", name: "Beta", category: "pitch_presentation", weight: 0.4, score: 55, contribution: 22, band: { label: "Good", min: 50, max: 100, stage: "all" }, evidence: [] })],
  qualitative: { executiveAssessment: "A solid start.", strengths: ["Clear problem"], weaknesses: ["Thin traction"], missingInformation: ["Churn data"], unsupportedClaims: ["10x faster"], assumptions: [], evaluatorObjections: ["Why now?"], priorityImprovements: ["Add numbers"], recommendedChanges: [{ section: "Traction", suggestion: "Add pilot results" }], readinessAssessment: "Nearly ready." },
  ...over });
const pendingRow = (over: any = {}) => evalRow({ score_status: "benchmark_pending", benchmark_id: null, benchmark_version: null, benchmark_snapshot: null, raw_score: null, final_score: null, category_scores: [], criteria_results: [], reasons: [], ...over });

const pitch = (over: any = {}) => ({ id: "p1", title: "My pitch", content: "We interviewed forty clinic managers and eleven would pay.".padEnd(80, "."), source: "text", file_name: null, workspace_id: null, parent_id: null, content_hash: "h", created_at: "2026-10-31T07:00:00Z",
  kind: "original", root_id: null, version_no: 0, source_evaluation_id: null, context: null, benchmark_version: null, recommendations: null, flags: null, ...over });

beforeEach(() => {
  h.cios.data = null; h.cios.isLoading = false; h.configs.data = {}; h.configs.isLoading = false; h.configs.isError = false; h.history.data = []; h.evaluation.data = undefined; h.ideas.data = []; h.pitches.data = [];
  for (const m of [h.create.mutateAsync, h.run.mutateAsync, h.regen.mutate, h.saveV.mutate]) m.mockReset();
});
afterEach(cleanup);

const pitchText = "x".repeat(60);
const goToStep3 = (ctx = "general", stageLabel = "Seed") => {
  mount(); fireEvent.click(screen.getByTestId(`context-${ctx}`)); fireEvent.click(screen.getByText("Continue"));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "My pitch" } }); fireEvent.change(screen.getByLabelText("Pitch"), { target: { value: pitchText } });
  if (stageLabel) fireEvent.click(screen.getByText(stageLabel)); fireEvent.click(screen.getByText("Continue"));
};

describe("context selection (everything comes from the backend)", () => {
  it("with no active benchmark all five contexts are Unavailable with the administrator message, none can be chosen, and no number is shown", () => {
    mount();
    for (const c of PITCH_CONTEXTS) { const b = screen.getByTestId(`context-${c.id}`) as HTMLButtonElement; expect(b.textContent).toMatch(/Unavailable/); expect(b.textContent).toContain(UNAVAILABLE_MESSAGE); expect(b.disabled).toBe(true); }
    expect(screen.getByTestId("pending-panel").textContent).toContain(UNAVAILABLE_MESSAGE);
    expect(document.body.textContent).not.toMatch(/\d+(\.\d+)?%/); expect((screen.getByText("Continue").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });
  it("the five contexts are Investor, Mentor, Startup, Hackathon and General", () => {
    mount(); expect(PITCH_CONTEXTS.map((c) => c.label)).toEqual(["Investor", "Mentor", "Startup", "Hackathon", "General"]);
    expect(screen.getByTestId("context-startup")).toBeTruthy(); expect(screen.queryByTestId("context-competition")).toBeNull();
  });
  it("only a context with an active configuration is available, independently of the others, and shows its version and enabled-criteria count", () => {
    h.configs.data = { general: TEST_CONFIG }; mount();
    const g = screen.getByTestId("context-general") as HTMLButtonElement; expect(g.disabled).toBe(false); expect(g.textContent).toMatch(/v1/); expect(g.textContent).toMatch(/2 criteria/);
    expect((screen.getByTestId("context-mentor") as HTMLButtonElement).disabled).toBe(true); expect((screen.getByTestId("context-investor") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId("pending-panel")).toBeNull();
  });
});

describe("the evaluation flow", () => {
  beforeEach(() => { h.configs.data = { general: TEST_CONFIG, startup: { ...TEST_CONFIG, context: "startup", id: "c2", version: "v3" } }; });
  it("a stage is required, and a pitch under 50 characters cannot continue and says how much is missing", () => {
    mount(); fireEvent.click(screen.getByTestId("context-general")); fireEvent.click(screen.getByText("Continue"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } }); fireEvent.change(screen.getByLabelText("Pitch"), { target: { value: "too short" } });
    expect((screen.getByText("Continue").closest("button") as HTMLButtonElement).disabled).toBe(true); expect(document.body.textContent).toMatch(/Choose your startup stage/);
    fireEvent.click(screen.getByText("Seed")); expect(document.body.textContent).toMatch(/at least 50 characters/);
  });
  it("starting from an idea fills only the idea's own saved details", () => {
    h.ideas.data = [{ id: "i1", idea_name: "ClinicPulse", one_liner: "Weekly clinic reports", domain: "HealthTech", stage: "idea" }];
    mount(); fireEvent.click(screen.getByTestId("context-general")); fireEvent.click(screen.getByText("Continue")); fireEvent.click(screen.getByText("ClinicPulse")); fireEvent.click(screen.getByText("Start from this idea"));
    const t = (screen.getByLabelText("Pitch") as HTMLTextAreaElement).value; expect(t).toBe("Idea: ClinicPulse\nOne-liner: Weekly clinic reports\nDomain: HealthTech"); expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("ClinicPulse");
  });
  it("step 3 shows the backend's criteria by category with weights, evidence expectations and the bands for the chosen stage; disabled criteria are not shown", () => {
    goToStep3("general", "Idea");
    const panel = screen.getByTestId("rubric-panel").textContent!;
    expect(panel).toMatch(/Startup Quality/); expect(panel).toMatch(/Pitch Presentation Quality/); expect(panel).toMatch(/Alpha/); expect(panel).toMatch(/60%/); expect(panel).toMatch(/40%/); expect(panel).toMatch(/show interviews/);
    expect(panel).toMatch(/Poor · 0–50/); expect(panel).not.toMatch(/Hidden/); expect(panel).toMatch(/Read-only/); expect(panel).not.toMatch(/Seed strong/);
    expect(screen.getByText("Run evaluation")).toBeTruthy(); expect(screen.queryByRole("textbox", { name: /weight/i })).toBeNull();
  });
  it("the chosen stage selects its own bands", () => { goToStep3("general", "Seed"); expect(screen.getByTestId("rubric-panel").textContent).toMatch(/Seed strong · 0–100/); });
  it("running saves the pitch once, then asks the server to evaluate with the context, stage and a request key; the server's id is used", async () => {
    h.create.mutateAsync.mockResolvedValue(pitch({ id: "11111111-1111-4111-8111-111111111111", content: pitchText }));
    h.run.mutateAsync.mockResolvedValue({ evaluationId: "e1", status: "completed" }); h.evaluation.data = evalRow();
    goToStep3("general", "Seed"); fireEvent.click(screen.getByText("Run evaluation"));
    await waitFor(() => expect(h.run.mutateAsync).toHaveBeenCalledTimes(1));
    expect(h.create.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", title: "My pitch" }));
    const arg = h.run.mutateAsync.mock.calls[0][0]; expect(arg).toMatchObject({ pitchInputId: "11111111-1111-4111-8111-111111111111", context: "general", stage: "seed" }); expect(arg.requestKey).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(screen.getByTestId("score-block")).toBeTruthy());
  });
  it("if the benchmark was deactivated meanwhile, the server's refusal shows the unavailable message and no score", async () => {
    h.create.mutateAsync.mockResolvedValue(pitch({ id: "11111111-1111-4111-8111-111111111111", content: pitchText }));
    h.run.mutateAsync.mockRejectedValue(new EvaluateError(UNAVAILABLE_MESSAGE, { status: 409, code: "benchmark_pending" }));
    goToStep3("general", "Seed"); fireEvent.click(screen.getByText("Run evaluation"));
    await waitFor(() => expect(screen.getByText("Evaluation unavailable")).toBeTruthy());
    expect(document.body.textContent).toContain(UNAVAILABLE_MESSAGE); expect(document.body.textContent).toMatch(/No score was produced/); expect(screen.queryByText("Try again")).toBeNull(); expect(screen.queryByTestId("score-block")).toBeNull();
  });
  it("a failed run shows the reason, keeps the pitch, and offers Try again without saving the pitch twice", async () => {
    h.create.mutateAsync.mockResolvedValue(pitch({ id: "11111111-1111-4111-8111-111111111111", content: pitchText }));
    h.run.mutateAsync.mockRejectedValue(new EvaluateError("You're sending requests too quickly. You can try again in about 5 minutes.", { status: 429 }));
    goToStep3("general", "Seed"); fireEvent.click(screen.getByText("Run evaluation"));
    await waitFor(() => expect(screen.getByText("The evaluation didn't complete")).toBeTruthy());
    expect(document.body.textContent).toMatch(/try again in about 5 minutes/); expect(document.body.textContent).toMatch(/Nothing was saved as a result/);
    h.run.mutateAsync.mockResolvedValue({ evaluationId: "e1", status: "completed" }); h.evaluation.data = evalRow();
    fireEvent.click(screen.getByText("Try again")); await waitFor(() => expect(h.run.mutateAsync).toHaveBeenCalledTimes(2));
    expect(h.create.mutateAsync).toHaveBeenCalledTimes(1);
    expect(h.run.mutateAsync.mock.calls[1][0].requestKey).not.toBe(h.run.mutateAsync.mock.calls[0][0].requestKey);
  });
  it("after a result, the same pitch can be evaluated under another context without retyping it", async () => {
    h.create.mutateAsync.mockResolvedValue(pitch({ id: "11111111-1111-4111-8111-111111111111", content: pitchText }));
    h.run.mutateAsync.mockResolvedValue({ evaluationId: "e1", status: "completed" }); h.evaluation.data = evalRow();
    goToStep3("general", "Seed"); fireEvent.click(screen.getByText("Run evaluation")); await waitFor(() => screen.getByTestId("result-view"));
    fireEvent.click(screen.getByText("Evaluate this pitch under another context")); fireEvent.click(screen.getByTestId("context-startup")); fireEvent.click(screen.getByText("Continue"));
    expect(screen.getByText(/Step 3/)).toBeTruthy();
  });
});

describe("results", () => {
  it("a scored result shows the server's score, the two category scores apart, criteria with weights applied and the benchmark achieved, the version, and verified vs unverified evidence", () => {
    const { container } = render(<ResultView e={evalRow() as any} />);
    expect(screen.getByTestId("score-block").textContent).toMatch(/70/); expect(screen.getByTestId("score-block").textContent).toMatch(/\/ 100/);
    const cats = screen.getByTestId("category-scores").textContent!; expect(cats).toMatch(/Startup Quality Score/); expect(cats).toMatch(/Pitch Presentation Quality Score/); expect(cats).toMatch(/80/); expect(cats).toMatch(/55/);
    expect(container.textContent).toMatch(/60%/); expect(container.textContent).toMatch(/48/); expect(container.textContent).toMatch(/Good/); expect(container.textContent).toMatch(/50–100/); expect(container.textContent).toMatch(/Weight applied/);
    expect(container.textContent).toMatch(/benchmark v1/); expect(container.textContent).toMatch(/Seed/);
    expect(container.textContent).toMatch(/To reach the next level: add a pilot/);
    expect(container.querySelector('[aria-label="quote found in the pitch"]')).toBeTruthy(); expect(container.querySelector('[aria-label="quote not found in the pitch"]')).toBeTruthy();
    for (const t of ["Strengths", "Weaknesses", "Missing evidence", "Unsupported claims", "Priority improvements", "Readiness for General", "Nearly ready."]) expect(container.textContent).toContain(t);
    expect(container.textContent).toMatch(/what General is likely to object to/i);
  });
  it("shows raw and adjusted scores when the benchmark adjusts", () => {
    render(<ResultView e={evalRow({ raw_score: 66, adjusted_score: 51.08, final_score: 51.08, confidence_modifier: 0.88, reality_penalty: 7 }) as any} />);
    const t = screen.getByTestId("score-block").textContent!; expect(t).toMatch(/51\.08/); expect(t).toMatch(/66/); expect(t).toMatch(/0\.88/); expect(t).toMatch(/7/);
  });
  it("a quantitative criterion shows the measured value", () => {
    render(<ResultView e={evalRow({ criteria_results: [crit({ id: "cust", name: "Customers", type: "quantitative", metricName: "Paying customers", metricValue: 12 })] }) as any} />);
    expect(document.body.textContent).toMatch(/Measured Paying customers: 12/);
  });
  it("a result saved before the restructure (no categories or bands) still displays", () => {
    render(<ResultView e={evalRow({ category_scores: [], criteria_results: [crit({ category: undefined, band: undefined })] }) as any} />); expect(screen.getByTestId("score-block")).toBeTruthy(); expect(screen.queryByTestId("category-scores")).toBeNull();
  });
  it("a pending result has no number anywhere, only the pending notice and the written feedback", () => {
    render(<ResultView e={pendingRow() as any} />);
    expect(screen.getByTestId("pending-result").textContent).toMatch(/Benchmark configuration pending\. This evaluation is not currently available\./); expect(screen.queryByTestId("score-block")).toBeNull(); expect(document.body.textContent).not.toMatch(/Overall score/);
  });
  it("a legacy 'rubric pending' result is also shown as pending", () => { render(<ResultView e={pendingRow({ score_status: "rubric_pending", context: "competition" }) as any} />); expect(screen.getByTestId("pending-result")).toBeTruthy(); expect(document.body.textContent).toMatch(/legacy/); });
  it("a withheld score lists why, and an unscored criterion reads 'Not enough evidence', never 0", () => {
    const e = evalRow({ score_status: "incomplete", raw_score: null, final_score: null, category_scores: [], reasons: ['"Beta": not enough evidence to score it'], criteria_results: [crit({ id: "beta", name: "Beta", score: null, contribution: null, band: null, status: "insufficient_evidence" })] });
    render(<ResultView e={e as any} />);
    expect(screen.getByTestId("withheld-result").textContent).toMatch(/not enough evidence to score it/); expect(screen.queryByTestId("score-block")).toBeNull(); expect(screen.getByText("Not enough evidence")).toBeTruthy();
  });
});

describe("comparison", () => {
  const better = () => evalRow({ id: "e2", final_score: 78.5, raw_score: 78.5, criteria_results: [crit({ score: 90 }), evalRow().criteria_results[1]] });
  it("same benchmark version: a controlled comparison with the change", () => {
    render(<CompareView a={evalRow() as any} b={better() as any} />);
    expect(screen.getByTestId("overall-delta").textContent).toMatch(/\+8\.5/); expect(screen.queryByTestId("caveats")).toBeNull();
  });
  it("a changed benchmark version still shows the difference, but says it is NOT a controlled comparison and names the versions", () => {
    render(<CompareView a={evalRow() as any} b={{ ...better(), benchmark_id: "c9", benchmark_version: "v2" } as any} />);
    expect(screen.getByTestId("caveats").textContent).toMatch(/Not a controlled comparison/); expect(screen.getByTestId("caveats").textContent).toMatch(/v1 and v2/); expect(screen.getByTestId("overall-delta")).toBeTruthy();
  });
  it("different contexts: no numeric difference, with the reason", () => {
    render(<CompareView a={evalRow() as any} b={evalRow({ id: "e2", context: "mentor" }) as any} />);
    expect(screen.getByTestId("not-comparable").textContent).toMatch(/different contexts/); expect(screen.queryByTestId("overall-delta")).toBeNull();
  });
  it("a pending result is not compared", () => { render(<CompareView a={pendingRow() as any} b={pendingRow({ id: "e2" }) as any} />); expect(screen.getByTestId("not-comparable").textContent).toMatch(/no score/); });
  it("an original-vs-improved comparison lists what improved, what remains and what is new, and never promises improvement", () => {
    const a = evalRow(); const b = evalRow({ id: "e2", final_score: 75, criteria_results: [crit({ score: 90 }), evalRow().criteria_results[1]], qualitative: { ...evalRow().qualitative, weaknesses: ["Thin traction"], missingInformation: ["Churn data", "CAC"] } });
    render(<CompareView a={a as any} b={b as any} reevaluation />);
    const t = screen.getByTestId("before-after").textContent!; expect(t).toMatch(/Improved criteria/); expect(t).toMatch(/Alpha \(\+10\)/); expect(t).toMatch(/Weaknesses still present/); expect(t).toMatch(/Thin traction/); expect(t).toMatch(/New gaps found/); expect(t).toMatch(/CAC/);
    expect(screen.getByTestId("compare-view").textContent).toMatch(/never guaranteed a higher score/);
  });
});

describe("history", () => {
  it("lists past evaluations with their benchmark version, shows pending ones as pending, and reopens one without running the AI again", async () => {
    h.history.data = [evalRow(), pendingRow({ id: "e2", context: "mentor", pitch_title: "Other" })];
    mount(); openHistory();
    await waitFor(() => expect(screen.getByText("Other")).toBeTruthy());
    expect(document.body.textContent).toMatch(/benchmark v1/); expect(screen.getAllByText("Benchmark configuration pending. This evaluation is not currently available.").length).toBeGreaterThan(0); expect(screen.getByText("70")).toBeTruthy();
    h.evaluation.data = pendingRow({ id: "e2" }); fireEvent.click(screen.getAllByText("Open")[1]);
    await waitFor(() => expect(screen.getByTestId("result-view")).toBeTruthy()); expect(h.run.mutateAsync).not.toHaveBeenCalled();
  });
  it("two selected evaluations from different contexts are shown as not comparable", async () => {
    h.history.data = [evalRow(), evalRow({ id: "e2", context: "mentor", pitch_title: "Other" })];
    mount(); openHistory();
    const boxes = await screen.findAllByRole("checkbox"); fireEvent.click(boxes[0]); fireEvent.click(boxes[1]);
    await waitFor(() => expect(screen.getByTestId("not-comparable")).toBeTruthy());
  });
});

describe("Improve & Regenerate Pitch", () => {
  const open = async () => {
    h.configs.data = { general: TEST_CONFIG }; h.history.data = [evalRow()]; h.pitches.data = [pitch()];
    mount(); openHistory(); h.evaluation.data = evalRow(); fireEvent.click(await screen.findByText("Open"));
    await waitFor(() => screen.getByTestId("result-view")); fireEvent.click(screen.getByText(/Improve & Regenerate Pitch/));
  };
  const regenResult = (over: any = {}) => ({ improvedPitch: "We interviewed forty clinic managers; [add the number of paying customers] would pay.".padEnd(90, "."), changes: [{ kind: "wording", note: "tightened the opening" }, { kind: "placeholder", note: "customer count needed" }],
    evidenceNeeded: ["Churn data"], assumptions: ["Assumed monthly billing"], newNumbers: [], context: "general", benchmarkVersion: "v1", sourceEvaluationId: "e1", parentPitchId: "p1", ...over });

  it("appears after the report, explains that no facts are added, and offers nothing until a rewrite exists", async () => {
    await open();
    const p = screen.getByTestId("improve-panel").textContent!; expect(p).toMatch(/does not add revenue, customers, statistics or partnerships/); expect(p).toMatch(/\[placeholders\]/);
    expect(screen.queryByLabelText(/Improved pitch/)).toBeNull(); expect(screen.getByText("Generate improved pitch")).toBeTruthy();
  });
  it("Regenerate asks the server for the evaluation's rewrite; the text lands in an editable box with improved wording, evidence needed, and assumptions kept apart", async () => {
    h.regen.mutate.mockImplementation((_id: string, o: any) => o.onSuccess(regenResult()));
    await open(); fireEvent.click(screen.getByText("Generate improved pitch"));
    expect(h.regen.mutate.mock.calls[0][0]).toBe("e1");
    const box = screen.getByLabelText(/Improved pitch/) as HTMLTextAreaElement; expect(box.value).toMatch(/\[add the number of paying customers\]/);
    fireEvent.change(box, { target: { value: box.value + " Edited by me." } }); expect(box.value).toMatch(/Edited by me\./);
    const n = screen.getByTestId("regen-notes").textContent!; expect(n).toMatch(/tightened the opening/); expect(n).toMatch(/customer count needed/); expect(n).toMatch(/Churn data/); expect(n).toMatch(/Assumed monthly billing/);
    expect(document.body.textContent).toMatch(/1 \[placeholder\] still to fill in/); expect(screen.queryByTestId("new-numbers")).toBeNull();
  });
  it("numbers that are not in the original pitch are flagged before use", async () => {
    h.regen.mutate.mockImplementation((_id: string, o: any) => o.onSuccess(regenResult({ newNumbers: ["500", "2m"] })));
    await open(); fireEvent.click(screen.getByText("Generate improved pitch"));
    expect(screen.getByTestId("new-numbers").textContent).toMatch(/500, 2m/); expect(screen.getByTestId("new-numbers").textContent).toMatch(/Do not present them as facts/);
  });
  it("Save version stores it as a NEW improved version linked to the pitch and evaluation (the original is untouched) and records the notes", async () => {
    h.regen.mutate.mockImplementation((_id: string, o: any) => o.onSuccess(regenResult()));
    h.saveV.mutate.mockImplementation((_a: any, o: any) => { const v = pitch({ id: "p2", kind: "improved", parent_id: "p1", root_id: "p1", version_no: 1, title: "My pitch (improved v1)", content: "saved" }); h.pitches.data = [...h.pitches.data, v]; o.onSuccess(v); });
    await open(); fireEvent.click(screen.getByText("Generate improved pitch")); fireEvent.click(screen.getByText("Save version"));
    const a = h.saveV.mutate.mock.calls[0][0]; expect(a).toMatchObject({ userId: "u1", parentId: "p1", sourceEvaluationId: "e1", title: "My pitch (improved v1)" }); expect(a.requestKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.flags.evidenceNeeded).toEqual(["Churn data"]); expect(a).not.toHaveProperty("version_no"); expect(a).not.toHaveProperty("context");     // the database fills those in
    expect(h.pitches.data.some((v: any) => v.id === "p1" && v.kind === "original")).toBe(true);   // the original is still there, unchanged
  });
  it("Re-evaluate saves any unsaved edit as a version, then evaluates it in the SAME context and stage, linked to the evaluation it answers", async () => {
    h.regen.mutate.mockImplementation((_id: string, o: any) => o.onSuccess(regenResult()));
    const saved = pitch({ id: "22222222-2222-4222-8222-222222222222", kind: "improved", parent_id: "p1", root_id: "p1", version_no: 1, content: "x".repeat(90) });
    h.saveV.mutate.mockImplementation((_a: any, o: any) => o.onSuccess(saved)); h.run.mutateAsync.mockResolvedValue({ evaluationId: "e2", status: "completed" });
    await open(); fireEvent.click(screen.getByText("Generate improved pitch")); fireEvent.click(screen.getByText(/Re-evaluate in General/));
    await waitFor(() => expect(h.run.mutateAsync).toHaveBeenCalledTimes(1));
    expect(h.saveV.mutate).toHaveBeenCalledTimes(1);
    expect(h.run.mutateAsync.mock.calls[0][0]).toMatchObject({ pitchInputId: "22222222-2222-4222-8222-222222222222", context: "general", stage: "seed", previousEvaluationId: "e1" });
  });
  it("lists every version (Original, Improved v1…), can reopen one, and compares it with the original text", async () => {
    h.pitches.data = [pitch(), pitch({ id: "p2", kind: "improved", root_id: "p1", parent_id: "p1", version_no: 1, title: "My pitch (improved v1)", content: "IMPROVED TEXT ".repeat(6), benchmark_version: "v1" })];
    await open2();
    const list = screen.getByTestId("pitch-versions").textContent!; expect(list).toMatch(/Original/); expect(list).toMatch(/Improved v1/);
    fireEvent.click(screen.getAllByText("Open").find((b) => b.closest("li")?.textContent?.includes("Improved v1"))!);
    expect((screen.getByLabelText(/Improved pitch/) as HTMLTextAreaElement).value).toMatch(/IMPROVED TEXT/);
    fireEvent.click(screen.getByText(/Compare with the original/)); const diff = screen.getByTestId("version-diff"); expect(diff.querySelectorAll("textarea")).toHaveLength(2); expect((screen.getByLabelText("Original pitch") as HTMLTextAreaElement).value).toMatch(/forty clinic managers/);
  });
  it("if the evaluated pitch was deleted it says so instead of offering a rewrite", async () => {
    h.configs.data = { general: TEST_CONFIG }; h.history.data = [evalRow({ pitch_input_id: null })]; h.pitches.data = [];
    mount(); openHistory(); h.evaluation.data = evalRow({ pitch_input_id: null }); fireEvent.click(await screen.findByText("Open")); await waitFor(() => screen.getByTestId("result-view")); fireEvent.click(screen.getByText(/Improve & Regenerate Pitch/));
    expect(screen.getByTestId("improve-unavailable").textContent).toMatch(/no longer available/);
  });
  async function open2() { h.configs.data = { general: TEST_CONFIG }; h.history.data = [evalRow()]; mount(); openHistory(); h.evaluation.data = evalRow(); fireEvent.click(await screen.findByText("Open")); await waitFor(() => screen.getByTestId("result-view")); fireEvent.click(screen.getByText(/Improve & Regenerate Pitch/)); }
});

describe("ContextCard", () => {
  it("never shows a number for an unavailable context", () => { render(<ContextCard info={PITCH_CONTEXTS[0]} selected={false} onSelect={() => {}} />); expect(document.body.textContent).not.toMatch(/\d/); });
});

// ── Two layers: criteria scored by CIOS Final (Layer 1) next to the administrator's Pitch Studio rubric (Layer 2) ──
const CIOS_CONFIG = { ...TEST_CONFIG, id: "c9", version: "v4", criteria: [
  { id: "mkt", name: "Market (CIOS)", description: "CIOS market", enabled: true, category: "startup_quality", dimension: "market", source: "cios", weight: 0.6, type: "qualitative", scaleMin: 0, scaleMax: 100, benchmarks: { all: QUAL } },
  TEST_CONFIG.criteria[1]] };
const ciosEv = (over: any = {}) => ({ evaluationId: "ce1", formulaVersion: "cios-formula-v2", benchmarkVersion: "cios-spec-v1", frameworkVersion: "investor-v1", currentFormulaVersion: "cios-formula-v2",
  dimensions: { market: { score: 72, status: "COMPLETE" } }, confidenceModifier: null, realityPenalty: null, realityStatus: null, stale: [], ...over });
const goLinked = () => {
  h.configs.data = { general: CIOS_CONFIG }; h.ideas.data = [{ id: "i1", idea_name: "ClinicPulse", one_liner: "x", domain: "d", stage: "idea" }];
  mount(); fireEvent.click(screen.getByTestId("context-general")); fireEvent.click(screen.getByText("Continue")); fireEvent.click(screen.getByText("ClinicPulse")); fireEvent.click(screen.getByText("Start from this idea"));
  fireEvent.change(screen.getByLabelText("Pitch"), { target: { value: "y".repeat(80) } }); fireEvent.click(screen.getByText("Seed")); fireEvent.click(screen.getByText("Continue"));
};
describe("CIOS layer on the student screen", () => {
  it("a benchmark with a CIOS-scored criterion cannot run without a saved CIOS evaluation, and says why", () => {
    goLinked(); const panel = screen.getByTestId("cios-status"); expect(panel.textContent).toMatch(/Market \(CIOS\)/);
    expect((screen.getByText("Run evaluation").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });
  it("with a completed CIOS dimension the run is allowed, and nothing is calculated on the screen", () => {
    h.cios.data = ciosEv(); goLinked(); expect((screen.getByText("Run evaluation").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });
  it("an incomplete CIOS dimension or an old CIOS formula keeps the run blocked", () => {
    h.cios.data = ciosEv({ dimensions: { market: { score: null, status: "INCOMPLETE" } } }); goLinked(); expect((screen.getByText("Run evaluation").closest("button") as HTMLButtonElement).disabled).toBe(true);
    cleanup(); h.cios.data = ciosEv({ formulaVersion: "cios-formula-v1" }); goLinked(); expect((screen.getByText("Run evaluation").closest("button") as HTMLButtonElement).disabled).toBe(true);
  });
  it("a configuration with no CIOS criteria and no adjustments shows no CIOS panel and is never blocked", () => {
    h.configs.data = { general: TEST_CONFIG }; goToStep3(); expect(screen.queryByTestId("cios-status")).toBeNull(); expect((screen.getByText("Run evaluation").closest("button") as HTMLButtonElement).disabled).toBe(false);
  });
  it("the server's cios_pending answer is shown with what is missing and keeps the pitch", async () => {
    h.configs.data = { general: TEST_CONFIG }; h.create.mutateAsync.mockResolvedValue(pitch({ id: "11111111-1111-4111-8111-111111111111", content: pitchText })); goToStep3("general", "Seed");
    h.run.mutateAsync.mockRejectedValue(new EvaluateError("This evaluation needs a completed CIOS evaluation of your startup first.", { status: 409, code: "cios_pending", missing: [{ id: "mkt", name: "Market (CIOS)", reason: "CIOS market is incomplete" }] }));
    fireEvent.click(screen.getByText("Run evaluation")); await waitFor(() => expect(document.body.textContent).toMatch(/completed CIOS evaluation/)); expect(document.body.textContent).toMatch(/CIOS market is incomplete/);
  });
  it("results label where each score comes from and list both versions used", () => {
    render(<ResultView e={evalRow({ cios_evaluation_id: "ce1", cios_formula_version: "cios-formula-v2", cios_benchmark_version: "cios-spec-v1", cios_framework_version: "investor-v1", cios_snapshot: { evaluationId: "ce1" },
      criteria_results: [crit({ id: "mkt", name: "Market (CIOS)", dimension: "market", source: "cios", ciosStatus: "COMPLETE" }), crit({ id: "beta", name: "Beta", category: "pitch_presentation", weight: 0.4, score: 55, contribution: 22, source: "pitch", evidence: [] })] }) as any} />);
    expect(screen.getAllByTestId("source-cios").length).toBeGreaterThan(0); expect(screen.getAllByTestId("source-pitch").length).toBeGreaterThan(0);
    const v = screen.getByTestId("versions-used").textContent ?? ""; expect(v).toMatch(/cios-formula-v2/); expect(v).toMatch(/cios-spec-v1/); expect(v).toMatch(/v1/);
  });
});
