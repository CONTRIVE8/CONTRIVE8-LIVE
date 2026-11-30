/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import { parseAmount, pctUsed } from "@/lib/aiSpend";

const h = vi.hoisted(() => ({ rpc: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/adminApi", async (orig) => ({ ...(await orig<any>()), rpc: (...a: any[]) => h.rpc(...a) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
import AISpendCaps from "./AISpendCaps";

const OVERVIEW = {
  shutdown: false, shutdown_reason: null, shutdown_at: null, currency: "USD", basis: "estimated", per_request_reserve: 0.02, fallback_input_per_million: null, fallback_output_per_million: null,
  scopes: [{ scope: "global", daily_limit: 10, monthly_limit: 100, warn_percent: 80, day_spent: 8.5, day_fallback: 0, day_unpriced_calls: 2, month_spent: 20, month_fallback: 0, month_unpriced_calls: 0, reserved: 0 }],
  alerts: [{ id: "a1", created_at: "2026-11-02T10:00:00Z", scope: "global", period: "day", level: "warning", spent: 8.5, limit_value: 10 }], recent_changes: [],
};
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AISpendCaps /></QueryClientProvider>);
beforeEach(() => { h.rpc.mockReset(); h.toast.mockReset(); h.rpc.mockImplementation(async (fn: string) => (fn === "admin_ai_spend_overview" ? OVERVIEW : {})); });
afterEach(cleanup);

describe("AI spending admin screen", () => {
  it("says the figures are estimates, shows spend against the cap and warns about unpriced calls", async () => {
    mount();
    await waitFor(() => expect(screen.getByText(/estimates, not your provider/)).toBeTruthy());
    expect(document.body.textContent).toContain("(85%)");
    expect(document.body.textContent).toContain("2 call(s) could not be priced");
    expect(document.body.textContent).toContain("Spending alerts");
  });
  it("needs a reason before switching AI spending off, then calls the audited function", async () => {
    mount();
    const btn = await waitFor(() => screen.getByText("Switch AI spending off now") as HTMLButtonElement);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason \(required\)/), { target: { value: "runaway usage" } });
    expect((screen.getByText("Switch AI spending off now") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText("Switch AI spending off now"));
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("admin_ai_spend_shutdown_set", { _on: true, _reason: "runaway usage" }));
  });
  it("shows the restore button while shutdown is on", async () => {
    h.rpc.mockImplementation(async (fn: string) => (fn === "admin_ai_spend_overview" ? { ...OVERVIEW, shutdown: true, shutdown_reason: "test", shutdown_at: "2026-11-02T10:00:00Z" } : {}));
    mount();
    await waitFor(() => expect(screen.getByText("Restore AI access")).toBeTruthy());
  });
});
describe("helpers", () => {
  it("parses amounts", () => { expect(parseAmount("")).toBeNull(); expect(parseAmount(" 2.5 ")).toBe(2.5); expect(parseAmount("-1")).toBeUndefined(); expect(parseAmount("abc")).toBeUndefined(); });
  it("computes percent used", () => { expect(pctUsed(5, 10)).toBe(50); expect(pctUsed(5, null)).toBeNull(); expect(pctUsed(5, 0)).toBeNull(); });
});
