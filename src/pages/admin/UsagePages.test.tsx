/* eslint-disable @typescript-eslint/no-explicit-any */
/** The usage pages: real numbers from the hook, "unavailable" kept apart from zero, errors shown, and policy edits checked before sending. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

vi.hoisted(() => { (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });
const h = vi.hoisted(() => ({
  rl: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  ai: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  policies: { data: [] as any[], isLoading: false, error: null as any, refetch: vi.fn() },
  save: { mutateAsync: vi.fn(), isPending: false },
}));
vi.mock("@/hooks/usePlatformUsage", () => ({
  useUsageRange: () => ({ preset: "7d", setPreset: vi.fn(), fromDay: "2026-10-24", setFromDay: vi.fn(), toDay: "2026-10-31", setToDay: vi.fn(), today: "2026-10-31", range: { from: "2026-10-24T00:00:00.000Z", to: "2026-10-31T00:00:00.000Z" }, error: null, refresh: vi.fn() }),
  useRlOverview: () => h.rl, useAiOverview: () => h.ai, usePolicies: () => h.policies, useRequestLog: () => ({ data: undefined, isLoading: true, isFetching: false, error: null, refetch: vi.fn() }), useRequestDetail: () => ({}),
  usePolicyHistory: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }), usePricing: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useSavePolicy: () => h.save, useSavePricing: () => ({ mutateAsync: vi.fn(), isPending: false }), usePurgeRequests: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import RateLimiting from "./RateLimiting";
import AIUsage from "./AIUsage";
import UsagePolicies, { checkForm } from "./UsagePolicies";

const mount = (ui: JSX.Element) => render(<MemoryRouter>{ui}</MemoryRouter>);
/** the text of one summary tile (label, value and hint) */
const tile = (label: string) => screen.getByText(label, { selector: "p" }).parentElement!.parentElement!.textContent ?? "";
const base = { from: "2026-10-24T00:00:00Z", to: "2026-10-31T00:00:00Z", bucket: "day", timezone: "UTC", generated_at: "x", telemetry_started_at: "2026-10-20T00:00:00Z" };
const totals = { recorded: 5, succeeded: 3, failed: 1, rate_limited: 1, cancelled: 0, in_progress: 0, success_rate: 75, avg_latency_ms: 800, provider_input_tokens: 3000, provider_output_tokens: 600, provider_total_tokens: 3600, requests_with_provider_tokens: 3,
  estimated_input_tokens: null, estimated_output_tokens: null, requests_with_estimated_tokens: 0, requests_without_tokens: 1, estimated_cost: null, requests_with_cost: 0, requests_without_cost: 4, requests_with_partial_cost: 0, cost_currencies: [] };
const policy = { id: "p1", name: "x", feature: "ai-mentor", scope: "user", role_scope: null, max_requests: 30, window_seconds: 3600, burst_limit: 6, burst_window_seconds: 10, daily_quota: 200, monthly_quota: null, enabled: true, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", updated_by: { id: "a", name: "Mona" }, builtin_max: 30 };

beforeEach(() => {
  h.rl.data = undefined; h.rl.error = null; h.rl.isLoading = false; h.ai.data = undefined; h.ai.error = null; h.ai.isLoading = false;
  h.policies.data = [policy]; h.policies.error = null; h.save.mutateAsync.mockReset();
});
afterEach(cleanup);

describe("Rate Limiting page", () => {
  it("shows the counts the database returned", () => {
    h.rl.data = { ...base, totals: { total: 6, allowed: 5, rate_limited: 1, unique_users: 2 }, active_policies: 24, unfinished_requests: 0, series: [], by_feature: [{ feature: "t-dash", total: 4, rate_limited: 1 }], recent_violations: [] };
    mount(<RateLimiting />);
    expect(tile("Total requests")).toContain("6");
    expect(tile("Allowed")).toContain("5");
    expect(tile("Rate limited")).toContain("1");
    expect(tile("Signed-in people")).toContain("2");
    expect(screen.getByText("t-dash")).toBeTruthy();
  });
  it("says nothing has been measured, instead of showing zero usage, when telemetry never started", () => {
    h.rl.data = { ...base, telemetry_started_at: null, totals: { total: 0, allowed: 0, rate_limited: 0, unique_users: 0 }, active_policies: 24, unfinished_requests: 0, series: [], by_feature: [], recent_violations: [] };
    mount(<RateLimiting />);
    expect(screen.getByRole("note").textContent).toMatch(/nothing has been measured/i);
  });
  it("tells a real empty period apart from missing telemetry before recording began", () => {
    h.rl.data = { ...base, telemetry_started_at: "2026-10-28T00:00:00Z", totals: { total: 0, allowed: 0, rate_limited: 0, unique_users: 0 }, active_policies: 24, unfinished_requests: 0, series: [], by_feature: [], recent_violations: [] };
    mount(<RateLimiting />);
    expect(screen.getByRole("note").textContent).toMatch(/Recording began on/);
  });
  it("shows a useful error when the query fails", () => {
    h.rl.error = new Error("Only admins can do this");
    mount(<RateLimiting />);
    expect(screen.getByRole("alert").textContent).toMatch(/couldn't load rate-limiting data/i);
    expect(screen.getByRole("alert").textContent).toMatch(/Only admins/);
  });
});

describe("AI Usage page", () => {
  const data = (t: any = {}) => ({ ...base, totals: { ...totals, ...t }, series: [{ bucket: "2026-10-30T00:00:00", recorded: 5, succeeded: 3, failed: 1, rate_limited: 1, input_tokens: 3000, output_tokens: 600, cost: null }], by_feature: [
    { feature: "ai-mentor", requests: 4, succeeded: 3, failed: 1, rate_limited: 0, success_rate: 75, input_tokens: 3000, output_tokens: 600, tokens_estimated: 0, avg_latency_ms: 800, estimated_cost: null, cost_currency: null },
    { feature: "ai-chat", requests: 9, succeeded: 9, failed: 0, rate_limited: 0, success_rate: 100, input_tokens: null, output_tokens: null, tokens_estimated: 9, avg_latency_ms: null, estimated_cost: null, cost_currency: null }], recent_failures: [] });
  it("shows provider tokens, and cost as unavailable (not zero) when no price exists", () => {
    h.ai.data = data(); mount(<AIUsage />);
    expect(tile("Input tokens")).toContain("3,000");
    const cost = tile("Estimated AI cost");
    expect(cost).toContain("—"); expect(cost).toMatch(/Unavailable/); expect(cost).not.toMatch(/USD 0/);
  });
  it("warns that estimated or missing token data is excluded and never counted as zero", () => {
    h.ai.data = data({ requests_with_estimated_tokens: 9 }); mount(<AIUsage />);
    expect(screen.getByRole("note").textContent).toMatch(/estimated.*count/i);
    expect(screen.getByRole("note").textContent).toMatch(/never counted as zero/i);
  });
  it("shows a real cost with its currency and the 'estimate' wording", () => {
    h.ai.data = data({ estimated_cost: 0.0042, cost_currencies: ["USD"], requests_with_cost: 3 }); mount(<AIUsage />);
    expect(tile("Estimated AI cost")).toContain("USD 0.0042");
    expect(screen.getAllByText(/not a provider bill/i).length).toBeGreaterThan(0);
  });
  it("sorts the breakdown and keeps unavailable values last either way", () => {
    h.ai.data = data(); mount(<AIUsage />);
    const order = () => Array.from(document.querySelectorAll("tbody tr")).map((r) => r.querySelector("td")?.textContent);
    expect(order()).toEqual(["ai-chat", "ai-mentor"]);                       // by requests, high to low
    fireEvent.click(screen.getByRole("button", { name: /^Input tokens/ }));   // first click: high to low, unavailable (ai-chat) last
    expect(order()).toEqual(["ai-mentor", "ai-chat"]);
    fireEvent.click(screen.getByRole("button", { name: /^Input tokens/ }));   // second click: low to high, unavailable still last
    expect(order()).toEqual(["ai-mentor", "ai-chat"]);
  });
  it("shows an error state", () => { h.ai.error = new Error("boom"); mount(<AIUsage />); expect(screen.getByRole("alert").textContent).toMatch(/couldn't load AI usage/i); });
});

describe("Usage Policies page", () => {
  it("rejects a limit of zero and other bad values before anything is sent", () => {
    const f = { id: null, feature: "idea-explorer", scope: "user" as const, role: "", max: "20", window: "3600", burst: "", daily: "", monthly: "", enabled: true, name: "" };
    expect(checkForm(f)).toBeNull();
    expect(checkForm({ ...f, max: "0" })).toMatch(/lock everyone out/);
    expect(checkForm({ ...f, window: "5" })).toMatch(/between 10 and 86400/);
    expect(checkForm({ ...f, burst: "25" })).toMatch(/burst/);
    expect(checkForm({ ...f, daily: "50", monthly: "10" })).toMatch(/monthly quota/);
    expect(checkForm({ ...f, feature: "Bad Feature" })).toMatch(/feature id/);
    expect(checkForm({ ...f, scope: "ip", role: "admin" })).toMatch(/per-network/);
  });
  it("lists policies and asks for confirmation when the database says a change is high impact", async () => {
    h.save.mutateAsync.mockRejectedValueOnce(new Error("confirmation_required: This change is high impact (removing the daily quota). Confirm to continue.")).mockResolvedValueOnce({});
    mount(<UsagePolicies />);
    expect(screen.getAllByText("ai-mentor").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Edit ai-mentor" }));
    fireEvent.change(screen.getByLabelText("Daily quota (optional)"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(/Reason for this change/), { target: { value: "testing it" } });
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));
    await waitFor(() => expect(screen.getByText(/high-impact change/i)).toBeTruthy());
    expect(h.save.mutateAsync.mock.calls[0][0]).toMatchObject({ confirm: false, daily_quota: null, reason: "testing it" });
    fireEvent.click(screen.getByRole("button", { name: "Yes, apply it" }));
    await waitFor(() => expect(h.save.mutateAsync).toHaveBeenCalledTimes(2));
    expect(h.save.mutateAsync.mock.calls[1][0]).toMatchObject({ confirm: true });
  });
  it("disables saving until a reason is given and shows server errors", async () => {
    h.save.mutateAsync.mockRejectedValueOnce(new Error("Maximum requests must be between 1 and 100000"));
    mount(<UsagePolicies />);
    fireEvent.click(screen.getByRole("button", { name: "Edit ai-mentor" }));
    const save = screen.getByRole("button", { name: "Save policy" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason for this change/), { target: { value: "a reason" } });
    expect((screen.getByRole("button", { name: "Save policy" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save policy" }));
    await waitFor(() => expect(screen.getAllByRole("alert").some((a) => /between 1 and 100000/.test(a.textContent ?? ""))).toBe(true));
  });
});
