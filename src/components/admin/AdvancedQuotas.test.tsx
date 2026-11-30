/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin → Rate Limiting → Advanced Quotas. Figures come from the server; every change is sent through the audited functions with a reason. Fixtures are TEST data. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const ok = (data: any) => ({ data, isLoading: false, error: null, refetch: vi.fn(), isFetching: false });
const h = vi.hoisted(() => ({
  policies: undefined as any, overview: undefined as any, people: undefined as any, person: undefined as any,
  savePolicy: { mutate: vi.fn(), isPending: false }, saveOverride: { mutate: vi.fn(), isPending: false }, clear: { mutate: vi.fn(), isPending: false }, reset: { mutate: vi.fn(), isPending: false }, toast: vi.fn(),
}));
vi.mock("@/hooks/useAiQuotas", () => ({
  useQuotaPolicies: () => h.policies, useQuotaOverview: () => h.overview, useQuotaUsage: () => ({ ...ok(undefined), isLoading: true }), useFindPeople: () => h.people, usePersonQuota: () => h.person,
  useSaveQuotaPolicy: () => h.savePolicy, useSaveOverride: () => h.saveOverride, useClearOverride: () => h.clear, useResetCounters: () => h.reset, useMyQuota: () => ok(undefined),
}));
vi.mock("@/hooks/useAiRegistry", () => ({ useAiRegistry: () => ok([{ key: "ai", kind: "platform", enabled: true, limiter_feature: null, display_name: "AI system" }, { key: "ideas.gen", kind: "feature", enabled: true, limiter_feature: "idea-generator", display_name: "Idea generator" }, { key: "chat", kind: "feature", enabled: true, limiter_feature: "ai-chat", display_name: "CONTRIVER AI chat" }]) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
import { GlobalQuota, ModuleQuotas, QuotaOverview, RoleQuotas } from "./quotas/QuotaTables";
import { PeopleQuotas } from "./quotas/PeopleQuotas";

const pol = (o: any = {}) => ({ id: "p1", name: "n", feature: "idea-generator", scope: "user", role_scope: null, enabled: true, max_requests: 20, window_seconds: 3600, burst_limit: null, daily_quota: 100, monthly_quota: null, minute_quota: null,
  token_hour_quota: null, token_day_quota: null, token_month_quota: null, max_input_tokens: null, max_output_tokens: null, max_total_tokens: null, max_concurrent: null, global_concurrent: null, updated_at: "2026-11-02T08:00:00Z", updated_by_name: "Ann Admin", ...o });
beforeEach(() => { h.policies = ok([]); for (const m of [h.savePolicy, h.saveOverride, h.clear, h.reset]) m.mutate.mockReset(); h.toast.mockReset(); h.people = ok([]); h.person = ok(undefined); });
afterEach(cleanup);
const reasonAndConfirm = (btn: RegExp, reason = "because of a test") => { fireEvent.change(screen.getByLabelText(/Reason/i), { target: { value: reason } }); fireEvent.click(screen.getAllByRole("button").find((b) => btn.test(b.textContent ?? "") && b.closest("[role=dialog]"))!); };

describe("overview", () => {
  it("shows today's figures from the server, with estimated tokens flagged and nothing invented", () => {
    h.overview = ok({ day_start: "2026-11-02T00:00:00Z", requests_today: 120, tokens_today: 5000, tokens_estimated_today: 3, active_now: 2, rejected_today: 7, rejected_by_dimension: { day: 5, minute: 2 }, approaching_people: 4, exhausted_people: 1, utilization_pct: 42.5, paused_people: 0, top_users_tokens: [], recent_changes: [] });
    render(<QuotaOverview />);
    for (const t of ["120", "5,000", "42.5%", "7"]) expect(document.body.textContent).toContain(t);
    expect(document.body.textContent).toMatch(/3 requests use estimated counts/); expect(document.body.textContent).toMatch(/Daily limit/); expect(document.body.textContent).toMatch(/Per-minute limit/);
    expect(document.body.textContent).toMatch(/No quota has been changed yet/);
  });
  it("a failed read shows an error, not zeros", () => { h.overview = { ...ok(undefined), error: new Error("boom") }; render(<QuotaOverview />); expect(document.body.textContent).not.toMatch(/AI requests today/); });
});

describe("global quota", () => {
  it("with none set it says so and offers to set one; access switch is pointed to the registry", () => {
    render(<GlobalQuota />); expect(document.body.textContent).toMatch(/No global quota is set/); expect(document.body.textContent).toMatch(/Feature registry/); expect(screen.getByRole("button", { name: "Set a global quota" })).toBeTruthy();
  });
  it("shows an existing global limit and saves an edit with a reason", async () => {
    h.policies = ok([pol({ id: "g1", feature: "all-ai", max_requests: 100, daily_quota: 300 })]); render(<GlobalQuota />);
    expect(screen.getByTestId("global-summary").textContent).toMatch(/100\/1 h/); expect(screen.getByTestId("global-summary").textContent).toMatch(/300\/day/);
    fireEvent.click(screen.getByRole("button", { name: "Edit global quota" }));
    fireEvent.change(screen.getByLabelText("Requests per day"), { target: { value: "250" } }); fireEvent.change(screen.getByLabelText("Tokens per day"), { target: { value: "90000" } });
    fireEvent.click(screen.getByRole("button", { name: "Review and save" })); reasonAndConfirm(/Save limits/);
    await waitFor(() => expect(h.savePolicy.mutate).toHaveBeenCalled());
    expect(h.savePolicy.mutate.mock.calls[0][0]).toMatchObject({ id: "g1", feature: "all-ai", role: null, daily_quota: 250, token_day_quota: 90000, max_requests: 100, reason: "because of a test" });
  });
  it("invalid input blocks the save and says why", () => {
    render(<GlobalQuota />); fireEvent.click(screen.getByRole("button", { name: "Set a global quota" }));
    fireEvent.change(screen.getByLabelText("Tokens per hour"), { target: { value: "9000" } }); fireEvent.change(screen.getByLabelText("Tokens per day"), { target: { value: "5000" } });
    expect((screen.getByRole("button", { name: "Review and save" }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByRole("alert").textContent).toMatch(/hour ≤ day ≤ month/);
    fireEvent.change(screen.getByLabelText("Tokens per hour"), { target: { value: "abc" } }); expect(screen.getByRole("alert").textContent).toMatch(/whole number/);
  });
  it("a failed save says so", async () => {
    h.savePolicy.mutate.mockImplementation((_v: any, o: any) => o.onError(new Error("One of the limits is out of its allowed range"))); render(<GlobalQuota />);
    fireEvent.click(screen.getByRole("button", { name: "Set a global quota" })); fireEvent.click(screen.getByRole("button", { name: "Review and save" })); reasonAndConfirm(/Save limits/);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "The quota was not saved", variant: "destructive" })));
  });
});

describe("role and module quotas", () => {
  it("lists role limits and creates a new one for the chosen role and module", async () => {
    h.policies = ok([pol({ id: "r1", feature: "idea-generator", role_scope: "student", max_requests: 5 })]); render(<RoleQuotas />);
    expect(document.body.textContent).toMatch(/Student/); expect(document.body.textContent).toMatch(/5\/1 h/);
    fireEvent.click(screen.getAllByRole("button", { name: "Mentor" })[0]); fireEvent.click(screen.getByRole("button", { name: "ai-chat" })); fireEvent.click(screen.getByRole("button", { name: "Add role limit" }));
    fireEvent.change(screen.getByLabelText("Requests per window"), { target: { value: "40" } }); fireEvent.click(screen.getByRole("button", { name: "Review and save" })); reasonAndConfirm(/Save limits/);
    await waitFor(() => expect(h.savePolicy.mutate).toHaveBeenCalled()); expect(h.savePolicy.mutate.mock.calls[0][0]).toMatchObject({ id: null, feature: "ai-chat", role: "mentor", max_requests: 40 });
  });
  it("duplicating a role limit pre-fills a new limit for the other role", async () => {
    h.policies = ok([pol({ id: "r1", feature: "idea-generator", role_scope: "student", max_requests: 5 })]); render(<RoleQuotas />);
    const row = within(document.querySelector("table")!).getByText("idea-generator").closest("tr")!; fireEvent.click(within(row).getByRole("button", { name: "Mentor" }));
    expect(document.body.textContent).toMatch(/Duplicate to Mentor/); fireEvent.click(screen.getByRole("button", { name: "Review and save" })); reasonAndConfirm(/Save limits/);
    await waitFor(() => expect(h.savePolicy.mutate).toHaveBeenCalled()); expect(h.savePolicy.mutate.mock.calls[0][0]).toMatchObject({ id: null, feature: "idea-generator", role: "mentor", max_requests: 5 });
  });
  it("modules come from the registry, are searchable, and show 'Built-in default' until a limit is set", () => {
    h.policies = ok([pol({ feature: "idea-generator" })]); render(<ModuleQuotas />);
    expect(document.body.textContent).toMatch(/Idea generator/); expect(document.body.textContent).toMatch(/Built-in default/);
    fireEvent.change(screen.getByLabelText("Search modules"), { target: { value: "chat" } }); expect(document.body.textContent).toMatch(/CONTRIVER AI chat/); expect(document.body.textContent).not.toMatch(/Idea generator/);
    fireEvent.change(screen.getByLabelText("Search modules"), { target: { value: "zzz" } }); expect(document.body.textContent).toMatch(/No module matches/);
  });
});

describe("individual people", () => {
  const person = (over: any = {}) => ({ user: { id: "u1111111-0000-0000-0000-000000000000", name: "Bob", username: "bob" }, roles: ["student"], requests_today: 12, tokens_today: 3400, active_now: 1, overrides: [], effective_feature: "all-ai",
    effective: { max_requests: 40, origin_max_requests: "role policy", daily_quota: 5, origin_daily_quota: "override", token_day_quota: null, origin_token_day_quota: "off" }, ...over });
  const pick = () => { h.people = ok([{ id: "u1111111-0000-0000-0000-000000000000", name: "Bob", username: "bob", roles: ["student"] }]); render(<PeopleQuotas />); fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "bo" } }); fireEvent.click(screen.getByText("Bob")); };
  it("shows usage, and for each limit its effective value and where it comes from", () => {
    h.person = ok(person()); pick(); expect(document.body.textContent).toMatch(/Requests today/); expect(document.body.textContent).toContain("3,400");
    const cell = screen.getByText("Requests per day").closest("tr")!; expect(cell.textContent).toMatch(/5/); expect(cell.textContent).toMatch(/Personal override/);
    expect(screen.getByText("Requests per window").closest("tr")!.textContent).toMatch(/Role limit/); expect(screen.getByText("Tokens per day").closest("tr")!.textContent).toMatch(/Off/);
  });
  it("saves an override with limits, an end time and a reason; the person id comes from the chosen row, not typed", async () => {
    h.person = ok(person()); pick(); fireEvent.click(screen.getByRole("button", { name: "Add override (all modules)" }));
    fireEvent.change(screen.getByLabelText("Requests per day"), { target: { value: "500" } }); fireEvent.change(screen.getByLabelText(/Ends/), { target: { value: "2099-01-01T10:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Review and save" })); reasonAndConfirm(/Save override/);
    await waitFor(() => expect(h.saveOverride.mutate).toHaveBeenCalled());
    expect(h.saveOverride.mutate.mock.calls[0][0]).toMatchObject({ user: "u1111111-0000-0000-0000-000000000000", feature: null, values: expect.objectContaining({ daily_quota: 500, max_requests: null }), suspended: false, reason: "because of a test" });
    expect(h.saveOverride.mutate.mock.calls[0][0].expires).toMatch(/^2099-01-01T/);
  });
  it("an end time in the past is refused before sending", () => {
    h.person = ok(person()); pick(); fireEvent.click(screen.getByRole("button", { name: "Add override (all modules)" })); fireEvent.change(screen.getByLabelText(/Ends/), { target: { value: "2001-01-01T10:00" } });
    expect(screen.getByRole("alert").textContent).toMatch(/already in the past/); expect((screen.getByRole("button", { name: "Review and save" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("pausing AI access is a confirmed, reasoned action", async () => {
    h.person = ok(person()); pick(); fireEvent.click(screen.getByRole("button", { name: "Add override (all modules)" })); fireEvent.click(screen.getByRole("switch", { name: "Pause AI access" }));
    fireEvent.click(screen.getByRole("button", { name: "Review and save" })); expect(h.saveOverride.mutate).not.toHaveBeenCalled(); reasonAndConfirm(/Pause access/, "investigating abuse");
    await waitFor(() => expect(h.saveOverride.mutate).toHaveBeenCalled()); expect(h.saveOverride.mutate.mock.calls[0][0]).toMatchObject({ suspended: true, reason: "investigating abuse" });
  });
  it("restoring access and resetting counters each ask for a reason", async () => {
    h.clear.mutate.mockImplementation((_v: any, o: any) => o.onSuccess());
    h.person = ok(person({ overrides: [{ id: "o1", user_id: "u1", feature: null, suspended: true, starts_at: null, expires_at: null, reason: "x", updated_at: "2026-11-02T00:00:00Z" }] })); pick();
    expect(document.body.textContent).toMatch(/AI access paused/); fireEvent.click(screen.getByRole("button", { name: "Restore access" })); reasonAndConfirm(/Restore access/, "resolved");
    await waitFor(() => expect(h.clear.mutate).toHaveBeenCalled()); expect(h.clear.mutate.mock.calls[0][0]).toMatchObject({ user: "u1", feature: null, reason: "resolved" });
    fireEvent.click(screen.getByRole("button", { name: "Reset usage counters" })); reasonAndConfirm(/Reset counters/, "support case");
    await waitFor(() => expect(h.reset.mutate).toHaveBeenCalled()); expect(h.reset.mutate.mock.calls[0][0]).toMatchObject({ user: "u1111111-0000-0000-0000-000000000000", reason: "support case" });
  });
  it("a short search term searches nothing; no match says so", () => {
    h.people = { ...ok(undefined), isLoading: false }; render(<PeopleQuotas />); fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "b" } }); expect(document.body.textContent).not.toMatch(/No one matches/);
    cleanup(); h.people = ok([]); render(<PeopleQuotas />); fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "zz" } }); expect(document.body.textContent).toMatch(/No one matches/);
  });
});

describe("scope", () => {
  it("nothing on these screens mentions Pitch Studio benchmarks, weights or CIOS configuration", () => {
    h.policies = ok([pol()]); h.overview = ok({ day_start: "x", requests_today: 0, tokens_today: 0, tokens_estimated_today: 0, active_now: 0, rejected_today: 0, rejected_by_dimension: {}, approaching_people: 0, exhausted_people: 0, utilization_pct: null, paused_people: 0, top_users_tokens: [], recent_changes: [] });
    render(<><QuotaOverview /><GlobalQuota /><RoleQuotas /><ModuleQuotas /></>); expect(document.body.textContent).not.toMatch(/benchmark|weight|criteria|CIOS/i);
  });
});
