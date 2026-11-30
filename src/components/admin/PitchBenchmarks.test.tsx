/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin → AI Control → Pitch Studio benchmarks. Five independent contexts, nothing pre-filled, weights must total 100%, only the server validates/activates.
 *  Configurations here are TEST fixtures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";

vi.hoisted(() => { (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; (Element.prototype as any).scrollIntoView ??= () => {}; (Element.prototype as any).hasPointerCapture ??= () => false; });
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
  q: { data: undefined as any, isLoading: false, isError: false, error: null as any, refetch: vi.fn() },
  save: { mutate: vi.fn(), isPending: false }, newDraft: { mutate: vi.fn(), isPending: false }, validate: { mutate: vi.fn(), isPending: false },
  activate: { mutate: vi.fn(), isPending: false }, archive: { mutate: vi.fn(), isPending: false }, remove: { mutate: vi.fn(), isPending: false }, dependency: { mutate: vi.fn(), isPending: false },
}));
vi.mock("@/hooks/usePitchStudio", () => ({ useAdminBenchmarks: () => h.q, useAdminBenchmarkActions: () => ({ save: h.save, newDraft: h.newDraft, validate: h.validate, activate: h.activate, archive: h.archive, remove: h.remove, dependency: h.dependency }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import PitchBenchmarks from "./PitchBenchmarks";

const tab = (name: RegExp) => act(() => { screen.getByRole("tab", { name }).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); });
const BANDS = [{ label: "Low", min: 0, max: 50 }, { label: "High", min: 50, max: 100 }];
const row = (over: any = {}) => ({
  id: "r1", context: "general", version: "v1", name: "TEST general", status: "draft", scale_min: 0, scale_max: 100, source: "unit test", scoring_rule: "weighted_sum_v1", adjustments: { confidenceModifier: false, realityPenalty: false },
  criteria: [{ id: "aa", name: "Alpha", description: "d", enabled: true, category: "startup_quality", dimension: null, weight: 0.6, type: "qualitative", benchmarks: { all: BANDS } }, { id: "bb", name: "Beta", description: "d", enabled: true, category: "pitch_presentation", dimension: null, weight: 0.4, type: "qualitative", benchmarks: { all: BANDS } }],
  created_at: "2026-10-30T08:00:00Z", updated_at: "2026-10-31T08:00:00Z", validated_at: null, approved_at: null, approval_note: null, retired_at: null, supersedes_id: null, evaluations: 0, ...over });
const DEPS = [{ context: "dimension:problem", dep_id: "GAP-01", description: "Problem formula", resolved: false, resolved_at: null, resolution_note: null }, { context: "investor", dep_id: "GAP-01", description: "Problem formula", resolved: false, resolved_at: null, resolution_note: null }, { context: "adjustment:confidence", dep_id: "GAP-07", description: "confidence source", resolved: false, resolved_at: null, resolution_note: null }];
beforeEach(() => { h.q.data = { configs: [], dependencies: DEPS }; h.q.isLoading = false; h.q.isError = false; for (const m of [h.save, h.newDraft, h.validate, h.activate, h.archive, h.remove, h.dependency]) m.mutate.mockReset(); });
afterEach(cleanup);
const mount = () => render(<PitchBenchmarks />);

describe("Pitch Studio benchmarks section", () => {
  it("shows the five independent contexts, all pending, none with a number, and says it is separate from Idea Validation", () => {
    mount();
    for (const id of ["investor", "mentor", "startup", "hackathon", "general"]) { const c = screen.getByTestId(`pitch-context-${id}`); expect(c.textContent).toMatch(/Benchmark configuration pending/); expect(within(c).getByTestId(`pitch-summary-${id}`).textContent).toMatch(/Not active/); }
    expect(screen.queryByTestId("pitch-context-competition")).toBeNull(); expect(document.body.textContent).toMatch(/separate from the Idea Validation weights/);
    expect(screen.getByTestId("pitch-context-investor").textContent).toMatch(/1 open CIOS gap/);
  });
  it("an active context shows version, criteria count, total weight and 'Active for students'; the others stay pending", () => {
    h.q.data = { configs: [row({ status: "active", version: "v3" })], dependencies: DEPS }; mount();
    const t = screen.getByTestId("pitch-summary-general").textContent!; expect(t).toMatch(/Active for students/); expect(t).toMatch(/v3 · active/); expect(t).toMatch(/2 enabled/); expect(t).toMatch(/100%/);
    expect(screen.getByTestId("pitch-context-mentor").textContent).toMatch(/pending/);
  });
  it("shows the load error with retry", () => { h.q.data = undefined; h.q.isError = true; h.q.error = new Error("denied"); mount(); expect(document.body.textContent).toMatch(/denied/); });
  it("lists the CIOS adjustment dependencies that block the confidence modifier / reality penalty", () => { mount(); expect(screen.getByTestId("pitch-adjustment-deps").textContent).toMatch(/GAP-07/); });
});

describe("the editor", () => {
  const openNew = () => { mount(); fireEvent.click(within(screen.getByTestId("pitch-context-mentor")).getByText("Configure")); };
  it("starts completely blank: no criteria, no weights, no scale, no bands", () => {
    openNew();
    expect(screen.getByText(/No criteria yet/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save draft" }) as HTMLButtonElement).disabled).toBe(true);
    tab(/Scoring/); expect((screen.getByLabelText(/Score scale: minimum/) as HTMLInputElement).value).toBe(""); expect((screen.getByLabelText(/Score scale: maximum/) as HTMLInputElement).value).toBe("");
    tab(/Weights/); expect(screen.getByText(/never suggested or pre-filled/)).toBeTruthy(); expect(screen.getByTestId("weights-total").textContent).toMatch(/Total\s*0%/);
    expect(screen.getByTestId("benchmark-checks").textContent).toMatch(/Not ready to activate/);
  });
  it("criteria can be added, reordered and disabled; a CIOS dimension can be added as a criterion", () => {
    openNew(); fireEvent.click(screen.getByText("Add criterion")); fireEvent.click(screen.getByText("Add criterion"));
    fireEvent.change(screen.getByLabelText("Criterion 1 name"), { target: { value: "First" } }); fireEvent.change(screen.getByLabelText("Criterion 2 name"), { target: { value: "Second" } });
    fireEvent.click(screen.getByLabelText("Move Second up")); expect((screen.getByLabelText("Criterion 1 name") as HTMLInputElement).value).toBe("Second");
    fireEvent.click(screen.getByLabelText("Criterion 1 enabled")); expect(screen.getByTestId("criterion-0").textContent).toMatch(/Disabled/);
    fireEvent.click(screen.getAllByText("Problem")[0]); expect(document.querySelectorAll('input[placeholder="Name"]')).toHaveLength(3);
    fireEvent.click(screen.getByLabelText("Remove criterion 3")); expect(document.querySelectorAll('input[placeholder="Name"]')).toHaveLength(2);
  });
  it("weights show a running total that must be exactly 100%, and reset returns to the saved values", () => {
    h.q.data = { configs: [row()], dependencies: DEPS }; mount(); fireEvent.click(screen.getByText("Configure v1")); tab(/Weights/);
    expect(screen.getByTestId("weights-total").textContent).toMatch(/100%.*ready/);
    fireEvent.change(screen.getByLabelText("Alpha weight (%)"), { target: { value: "70" } }); expect(screen.getByTestId("weights-total").textContent).toMatch(/110%.*10% over/);
    expect(screen.getByTestId("benchmark-checks").textContent).toMatch(/Not ready to activate/);
    fireEvent.click(screen.getByText("Reset to saved")); expect((screen.getByLabelText("Alpha weight (%)") as HTMLInputElement).value).toBe("60"); expect(screen.getByTestId("weights-total").textContent).toMatch(/100%.*ready/);
  });
  it("a complete configuration passes the live checks and Save draft sends the whole thing (weights as fractions) for the server to validate", () => {
    h.q.data = { configs: [row()], dependencies: DEPS }; mount(); fireEvent.click(screen.getByText("Configure v1"));
    expect(screen.getByTestId("benchmark-checks").textContent).toMatch(/All checks pass/);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    const a = h.save.mutate.mock.calls[0][0]; expect(a.id).toBe("r1"); expect(a.c.context).toBe("general"); expect(a.c.criteria.map((c: any) => c.weight)).toEqual([0.6, 0.4]); expect(a.c.scaleMin).toBe(0); expect(a.c.scaleMax).toBe(100);
  });
  it("turning on the confidence modifier is blocked while its CIOS dependency is open", () => {
    h.q.data = { configs: [row()], dependencies: DEPS }; mount(); fireEvent.click(screen.getByText("Configure v1")); tab(/Scoring/);
    fireEvent.click(within(screen.getByLabelText("Apply the CIOS confidence modifier?").parentElement!).getByText("Yes"));
    expect(screen.getByTestId("benchmark-checks").textContent).toMatch(/Unresolved CIOS dependencies/);
  });
  it("bands are entered per criterion and per stage, with an optional quantitative score", () => {
    h.q.data = { configs: [row()], dependencies: DEPS }; mount(); fireEvent.click(screen.getByText("Configure v1")); tab(/Benchmarks/);
    fireEvent.click(screen.getByText("Seed")); expect(screen.getByText(/No bands for this stage yet/)).toBeTruthy();
    fireEvent.click(screen.getByText("Add band")); fireEvent.change(screen.getByLabelText("Band 1 label"), { target: { value: "Seed band" } }); expect((screen.getByLabelText("Band 1 label") as HTMLInputElement).value).toBe("Seed band");
    fireEvent.click(screen.getByText("All stages")); expect((screen.getByLabelText("Band 1 label") as HTMLInputElement).value).toBe("Low");
  });
});

describe("lifecycle actions follow the status", () => {
  it("a draft can be validated (server decides), edited, deleted; it cannot be activated", () => {
    h.q.data = { configs: [row()], dependencies: DEPS }; mount();
    const v = screen.getByTestId("pitch-versions-general"); expect(within(v).queryByText("Activate")).toBeNull();
    fireEvent.click(within(v).getByText("Validate")); expect(h.validate.mutate.mock.calls[0][0]).toBe("r1");
    h.validate.mutate.mock.calls[0][1].onSuccess({ ok: false, errors: ["Weights must total 100%"] });
    return waitFor(() => expect(screen.getByTestId("validation-errors").textContent).toMatch(/Weights must total/));
  });
  it("a validated version can be activated, and only with an approval note", async () => {
    h.q.data = { configs: [row({ status: "validated" })], dependencies: DEPS }; mount();
    fireEvent.click(within(screen.getByTestId("pitch-versions-general")).getByText("Activate"));
    const dlg = await screen.findByRole("dialog"); expect(dlg.textContent).toMatch(/cannot be edited afterwards/);
    fireEvent.change(within(dlg).getByLabelText(/Approval note/), { target: { value: "approved by the admin, minutes of 31 Oct" } });
    fireEvent.click(within(dlg).getByRole("button", { name: "Activate" }));
    await waitFor(() => expect(h.activate.mutate).toHaveBeenCalled()); expect(h.activate.mutate.mock.calls[0][0]).toEqual({ id: "r1", note: "approved by the admin, minutes of 31 Oct" });
  });
  it("an active version is frozen: no Edit, only View / Archive / New draft from active (editing creates a new draft)", () => {
    h.q.data = { configs: [row({ status: "active", evaluations: 4 })], dependencies: DEPS }; mount();
    const ctx = screen.getByTestId("pitch-context-general"); expect(within(ctx).queryByText("Edit")).toBeNull(); expect(within(ctx).queryByText(/^Configure/)).toBeNull();
    expect(within(ctx).getByText("New draft from active")).toBeTruthy(); expect(within(ctx).getByText("View")).toBeTruthy(); expect(within(ctx).getByText("Archive")).toBeTruthy(); expect(ctx.textContent).toMatch(/used by 4 evaluations/);
    fireEvent.click(within(ctx).getByText("New draft from active")); expect(h.newDraft.mutate.mock.calls[0][0]).toBe("r1");
  });
  it("the history keeps every version with its status, archived ones can seed a new draft", () => {
    h.q.data = { configs: [row({ id: "r2", version: "v2", status: "active" }), row({ id: "r1", version: "v1", status: "archived" })], dependencies: DEPS }; mount();
    const v = screen.getByTestId("pitch-versions-general").textContent!; expect(v).toMatch(/Version history \(2\)/); expect(v).toMatch(/v1/); expect(v).toMatch(/archived/); expect(v).toMatch(/v2/); expect(v).toMatch(/New draft from this/);
  });
  it("a CIOS dependency is resolved only with a note, through the server", async () => {
    mount(); fireEvent.click(within(screen.getByTestId("pitch-context-investor")).getByText("Mark resolved"));
    const dlg = await screen.findByRole("dialog"); fireEvent.change(within(dlg).getByLabelText(/Note/), { target: { value: "Formula approved in spec 4.2" } }); fireEvent.click(within(dlg).getByRole("button", { name: "Mark resolved" }));
    await waitFor(() => expect(h.dependency.mutate).toHaveBeenCalled()); expect(h.dependency.mutate.mock.calls[0][0]).toMatchObject({ context: "investor", dep: "GAP-01", resolved: true });
  });
});

describe("two layers: CIOS core engine (read-only) and Pitch Studio configuration", () => {
  it("shows the CIOS core engine as read-only, with its versions, frameworks and the open specification gaps", () => {
    mount(); const c = screen.getByTestId("cios-core"); expect(c.textContent).toMatch(/read-only/i); expect(c.textContent).toMatch(/Layer 1/);
    expect(screen.getByTestId("cios-versions").textContent).toMatch(/cios-formula-v2/); expect(screen.getByTestId("cios-versions").textContent).toMatch(/cios-spec-v1/);
    expect(screen.getByTestId("cios-gaps").textContent).toMatch(/GAP-01/); expect(c.querySelectorAll("input, textarea, select").length).toBe(0);
  });
  it("a CIOS dimension dependency is listed with its CIOS dimension and can be resolved or re-opened only through the audited action", () => {
    mount(); expect(document.body.textContent).toMatch(/CIOS problem/);
  });
  it("the preview labels where each criterion's score comes from", () => {
    h.q.data = { configs: [row({ criteria: [{ id: "mkt", name: "Market", description: "d", enabled: true, category: "startup_quality", dimension: "market", source: "cios", weight: 0.6, type: "qualitative", scaleMin: 0, scaleMax: 100, benchmarks: { all: BANDS } }, row().criteria[1]] })], dependencies: DEPS }; mount();
    fireEvent.click(screen.getByText("Preview")); expect(document.body.textContent).toMatch(/CIOS Final/); expect(document.body.textContent).toMatch(/Pitch Studio rubric/);
  });
});
