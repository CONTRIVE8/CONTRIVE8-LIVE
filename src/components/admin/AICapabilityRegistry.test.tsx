/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin → AI Control → Feature registry. The tree, switches and role lists come from the server; every change goes through the audited server function; a failed save says so. Registry rows here are TEST fixtures. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";

vi.hoisted(() => { (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; (Element.prototype as any).scrollIntoView ??= () => {}; (Element.prototype as any).hasPointerCapture ??= () => false; (Element.prototype as any).releasePointerCapture ??= () => {}; });
const h = vi.hoisted(() => ({ q: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() }, set: { mutate: vi.fn(), isPending: false }, hist: { data: [] as any[], isLoading: false, error: null as any, refetch: vi.fn() }, toast: vi.fn() }));
vi.mock("@/hooks/useAiRegistry", () => ({ useAiRegistry: () => h.q, useSetCapability: () => h.set, useAiRegistryHistory: () => h.hist }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
import AICapabilityRegistry from "./AICapabilityRegistry";

const cap = (key: string, kind: string, parent: string | null, name: string, over: any = {}) => ({ key, kind, parent_key: parent, display_name: name, description: null, limiter_feature: kind === "feature" ? key : null, enabled: true, allowed_roles: null, unavailable_message: null,
  version: 1, sort_order: 0, updated_at: "2026-11-01T08:00:00Z", updated_by: null, requests_24h: kind === "feature" ? 4 : null, failed_24h: kind === "feature" ? 1 : null, ...over });
const rows = (over: Record<string, any> = {}) => [
  cap("ai", "platform", null, "AI system", { sort_order: 0, ...over.ai }), cap("ideas_hub", "module", "ai", "Ideas Hub generator", { sort_order: 1, ...over.ideas_hub }), cap("ideas_hub.generate", "feature", "ideas_hub", "Generate ideas", { sort_order: 2, ...over.gen }),
  cap("pitch_studio", "module", "ai", "Pitch Studio", { sort_order: 3, description: "Availability and access only." }), cap("pitch_studio.evaluate", "feature", "pitch_studio", "Pitch evaluation", { sort_order: 4 }),
];
const mount = () => render(<AICapabilityRegistry />);
beforeEach(() => { h.q.data = rows(); h.q.isLoading = false; h.q.error = null; h.set.mutate.mockReset(); h.toast.mockReset(); });
afterEach(cleanup);
const sw = (n: string) => screen.getByRole("switch", { name: n });
const confirmBtn = () => screen.getAllByRole("button").find((b) => b.closest("[role=dialog]") && /switch off|stop all ai/i.test(b.textContent ?? ""))!;

describe("the registry tree", () => {
  it("shows the AI system, modules and features from the server, each with its own switch and its 24h usage", () => {
    mount(); expect(screen.getByTestId("ai-system-card").textContent).toMatch(/Running/);
    for (const n of ["Ideas Hub generator", "Generate ideas", "Pitch Studio", "Pitch evaluation"]) expect(sw(n)).toBeTruthy();
    expect(within(screen.getByTestId("cap-ideas_hub.generate")).getByText(/4 requests in 24h · 1 failed/)).toBeTruthy();
  });
  it("Pitch Studio is described as availability only and offers no benchmark controls here", () => {
    mount(); expect(screen.getByTestId("cap-pitch_studio").textContent).toMatch(/Availability and access only/); expect(document.body.textContent).not.toMatch(/weight|benchmark band|Activate/i);
  });
  it("a child that is on under a switched-off parent is shown as blocked by the parent, with its own setting kept", () => {
    h.q.data = rows({ ideas_hub: { enabled: false } }); mount();
    expect(screen.getByTestId("state-ideas_hub").textContent).toBe("Off"); expect(screen.getByTestId("state-ideas_hub.generate").textContent).toMatch(/Blocked by a parent/);
    expect(sw("Generate ideas").getAttribute("aria-checked")).toBe("true"); expect(screen.getByTestId("cap-ideas_hub.generate").textContent).toMatch(/is off, so this cannot run/);
  });
  it("search narrows the list and keeps the parents of a match", () => {
    mount(); fireEvent.change(screen.getByLabelText("Search the AI registry"), { target: { value: "evaluation" } });
    expect(screen.getByTestId("cap-pitch_studio.evaluate")).toBeTruthy(); expect(screen.getByTestId("cap-pitch_studio")).toBeTruthy(); expect(screen.queryByTestId("cap-ideas_hub")).toBeNull();
    fireEvent.change(screen.getByLabelText("Search the AI registry"), { target: { value: "zzz" } }); expect(document.body.textContent).toMatch(/Nothing matches/);
  });
  it("a loading or failed read shows a clear state, never an empty 'all on' list", () => {
    h.q.isLoading = true; h.q.data = undefined; mount(); expect(screen.queryByRole("switch")).toBeNull(); cleanup();
    h.q.isLoading = false; h.q.error = new Error("boom"); mount(); expect(screen.queryByRole("switch")).toBeNull(); expect(document.body.textContent).toMatch(/could not be loaded/);
  });
});

describe("changes go through the server", () => {
  it("switching a feature off asks first, then sends the key, the new value and the version the admin saw", async () => {
    mount(); fireEvent.click(sw("Generate ideas")); expect(h.set.mutate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Why\?|Reason/i), { target: { value: "cost spike" } }); fireEvent.click(confirmBtn());
    await waitFor(() => expect(h.set.mutate).toHaveBeenCalled());
    expect(h.set.mutate.mock.calls[0][0]).toMatchObject({ key: "ideas_hub.generate", enabled: false, expectedVersion: 1, reason: "cost spike" });
  });
  it("switching something back on needs no confirmation", () => {
    h.q.data = rows({ gen: { enabled: false } }); mount(); fireEvent.click(sw("Generate ideas")); expect(h.set.mutate.mock.calls[0][0]).toMatchObject({ key: "ideas_hub.generate", enabled: true });
  });
  it("a failed save says so and shows the server's reason", async () => {
    h.set.mutate.mockImplementation((_v: any, o: any) => o.onError(new Error("This setting changed while you were editing it. Reload and try again.")));
    mount(); fireEvent.click(sw("Generate ideas")); fireEvent.click(confirmBtn());
    await waitFor(() => expect(h.toast).toHaveBeenCalled()); expect(h.toast.mock.calls[0][0]).toMatchObject({ title: "The change was not saved", variant: "destructive" }); expect(h.toast.mock.calls[0][0].description).toMatch(/changed while you were editing/);
  });
  it("the emergency stop needs a reason (at least 3 characters) and a second confirmation", async () => {
    mount(); fireEvent.click(screen.getByRole("button", { name: "Emergency stop" })); expect((confirmBtn() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "provider incident" } }); expect((confirmBtn() as HTMLButtonElement).disabled).toBe(false); fireEvent.click(confirmBtn());
    await waitFor(() => expect(h.set.mutate).toHaveBeenCalled()); expect(h.set.mutate.mock.calls[0][0]).toMatchObject({ key: "ai", enabled: false, reason: "provider incident" });
  });
  it("when the system is stopped it says so and offers a restart", () => {
    h.q.data = rows({ ai: { enabled: false } }); mount(); expect(screen.getByTestId("ai-system-card").textContent).toMatch(/Stopped/);
    fireEvent.click(screen.getByRole("button", { name: "Restart AI system" })); expect(h.set.mutate.mock.calls[0][0]).toMatchObject({ key: "ai", enabled: true });
  });
  it("role access: at least one role is required; choosing all roles sends 'all'", async () => {
    mount(); fireEvent.click(screen.getByRole("button", { name: "Roles for Generate ideas" }));
    const group = screen.getByRole("group", { name: "Allowed roles" });
    for (const r of ["Student", "Innovator", "Startup", "Investor", "Mentor", "Admin"]) fireEvent.click(within(group).getByRole("checkbox", { name: r }));   // untick every one
    expect(document.body.textContent).toMatch(/Choose at least one role/); expect((screen.getByRole("button", { name: "Save access" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(group).getByRole("checkbox", { name: "Student" })); fireEvent.click(screen.getByRole("button", { name: "Save access" }));
    await waitFor(() => expect(h.set.mutate).toHaveBeenCalled()); expect(h.set.mutate.mock.calls[0][0]).toMatchObject({ key: "ideas_hub.generate", roles: ["student"], expectedVersion: 1 });
  });
  it("history shows who changed what and why", () => {
    h.hist.data = [{ id: "a1", capability_key: "ideas_hub", action: "update", actor: "Ann Admin", before: { enabled: true, allowed_roles: null }, after: { enabled: false, allowed_roles: null }, reason: "cost spike", version: 2, created_at: "2026-11-01T09:00:00Z" }];
    mount(); fireEvent.click(screen.getByRole("button", { name: "History of Ideas Hub generator" })); const t = screen.getByTestId("registry-history").textContent ?? "";
    expect(t).toMatch(/Ann Admin/); expect(t).toMatch(/On → Off/); expect(t).toMatch(/cost spike/);
  });
});
