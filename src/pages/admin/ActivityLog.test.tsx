/* eslint-disable @typescript-eslint/no-explicit-any */
/** Activity log: severity/outcome badges, server-side filters, export receives the same filters, empty/error states. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  q: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  args: [] as any[],
}));
vi.mock("@/hooks/useAdmin", () => ({ useActivity: (a: any) => { h.args.push(a); return h.q; } }));
vi.mock("@/components/admin/ExportCsvButton", () => ({ ExportCsvButton: ({ dataset, filters }: any) => <button data-testid="export" data-ds={dataset} data-f={JSON.stringify(filters)}>export</button> }));

import ActivityLog from "./ActivityLog";

const entry = (o: any = {}) => ({ id: "e1", action: "admin.grant", actor: { name: "Asha" }, target_user: { name: "Sam" }, target_type: "user", target_id: "u1", reason: "trusted", before: null, after: null,
  severity: "info", outcome: "success", created_at: "2026-10-24T10:00:00Z", ...o });
const mount = () => render(<MemoryRouter><ActivityLog /></MemoryRouter>);
beforeEach(() => { h.args.length = 0; h.q.data = { rows: [entry()], total: 1 }; h.q.error = null; h.q.isLoading = false; });
afterEach(cleanup);

describe("ActivityLog", () => {
  it("routine successful entries carry no warning badges", () => {
    mount();
    expect(screen.queryByText("Critical")).toBeNull(); expect(screen.queryByText("Refused / failed")).toBeNull();
    expect(screen.getByText("“trusted”")).toBeTruthy();
  });
  it("critical and refused entries are visibly flagged", () => {
    h.q.data = { rows: [entry({ severity: "critical", outcome: "failure", id: "e2" })], total: 1 };
    mount();
    expect(screen.getByText("Critical")).toBeTruthy(); expect(screen.getByText("Refused / failed")).toBeTruthy();
  });
  it("sends default filters to the server with severity/outcome 'all' and passes the same to the export", () => {
    mount();
    expect(h.args[0]).toMatchObject({ severity: "all", outcome: "all", limit: expect.any(Number), offset: 0 });
    const ex = screen.getByTestId("export");
    expect(ex.getAttribute("data-ds")).toBe("activity_log");
    expect(JSON.parse(ex.getAttribute("data-f")!)).toMatchObject({ severity: "all", outcome: "all" });
  });
  it("search is debounced to the server and Clear filters resets it", async () => {
    mount();
    const box = document.getElementById("log-search") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "grant" } });
    await waitFor(() => expect(h.args.at(-1).search).toBe("grant"));
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(h.args.at(-1).search).toBe(""));
  });
  it("an end date before the start date is flagged", () => {
    mount();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-10-20" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-10-10" } });
    expect(screen.getByRole("alert").textContent).toMatch(/before the start date/);
  });
  it("before/after are hidden until asked for, and are shown on request", () => {
    h.q.data = { rows: [entry({ before: { a: 1 }, after: { a: 2 } })], total: 1 };
    mount();
    expect(screen.queryByText("Before")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show details/ }));
    expect(screen.getByText("Before")).toBeTruthy();
  });
  it("empty and error states", () => {
    h.q.data = { rows: [], total: 0 }; mount();
    expect(screen.getByText("No admin activity recorded yet")).toBeTruthy();
    cleanup(); h.q.data = undefined; h.q.error = new Error("forbidden"); mount();
    expect(screen.getByText(/forbidden/)).toBeTruthy();
  });
});
