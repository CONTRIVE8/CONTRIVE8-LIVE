/* eslint-disable @typescript-eslint/no-explicit-any */
/** Moderation screen: queue, review dialog (no reporter), reason-gated actions, empty/error states. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  queue: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  item: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  qArgs: [] as any[],
  mutate: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({
  useModerationQueue: (a: any) => { h.qArgs.push(a); return h.queue; },
  useModerationItem: () => h.item,
  useModerate: () => ({ mutate: h.mutate, isPending: false }),
}));

import Moderation from "./Moderation";

const row = (o: any = {}) => ({ content_type: "post", content_id: "p1", snippet: "Buy cheap watches now", owner_name: "Spammer", moderation_status: "none", report_count: 3, open_reports: 2, latest_reason: "spam", latest_report: "2026-10-24T10:00:00Z", ...o });
const detail = (o: any = {}) => ({ content_type: "post", content_id: "p1", body: "Buy cheap watches now", owner_name: "Spammer", created_at: "2026-10-20T10:00:00Z", moderation_status: "none", moderation_reason: null,
  reports: [{ id: "r1", reason: "spam", details: "obvious ad", status: "pending", created_at: "2026-10-24T10:00:00Z", resolution: null }], history: [], ...o });

beforeEach(() => {
  h.qArgs.length = 0; h.mutate.mockReset();
  h.queue.data = { rows: [row()], total: 1 }; h.queue.isLoading = false; h.queue.error = null;
  h.item.data = detail(); h.item.isLoading = false; h.item.error = null;
});
afterEach(cleanup);

const mount = () => render(<MemoryRouter><Moderation /></MemoryRouter>);
const openReview = () => fireEvent.click(screen.getByRole("button", { name: /Review/ }));

describe("Moderation page", () => {
  it("asks the server for open reports by default and lists the queue", () => {
    mount();
    expect(h.qArgs[0]).toMatchObject({ filters: { status: "open", content_type: "all", only_reported: true }, sort: "latest_report", dir: "desc", limit: 20, offset: 0 });
    expect(screen.getByText("Buy cheap watches now")).toBeTruthy();
    expect(screen.getByText("2 open")).toBeTruthy();
    expect(screen.getByText(/3 reports · latest: spam/)).toBeTruthy();
  });
  it("shows the empty state when nothing needs moderation", () => {
    h.queue.data = { rows: [], total: 0 };
    mount();
    expect(screen.getByText("Nothing needs moderation")).toBeTruthy();
  });
  it("shows a retryable error instead of a blank page", () => {
    h.queue.error = new Error("permission denied"); h.queue.data = undefined;
    mount();
    expect(screen.getByText(/permission denied/)).toBeTruthy();
  });
  it("typing in search sends a debounced server query and offers Clear filters", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "watch" } });
    await waitFor(() => expect(h.qArgs.at(-1).filters.q).toBe("watch"));
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });
  it("review shows why it was reported but never who reported it", () => {
    mount(); openReview();
    expect(screen.getByText("Reports (1)")).toBeTruthy();
    expect(screen.getByText(/obvious ad/)).toBeTruthy();
    expect(screen.getByText(/Who reported it is never shown/)).toBeTruthy();
    expect(screen.queryByText(/reporter_id|reported by/i)).toBeNull();
  });
  it("hiding needs a written reason; the call carries type, id, action and reason", async () => {
    mount(); openReview();
    fireEvent.click(screen.getByRole("button", { name: /^Hide$/ }));
    expect(h.mutate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "ad spam" } });
    const buttons = screen.getByText("Hide?").closest("[role=dialog]")!.querySelectorAll("button");
    const go = Array.from(buttons).find((b) => b.textContent === "Hide") as HTMLButtonElement;
    fireEvent.click(go);
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toEqual({ type: "post", id: "p1", action: "hide", reason: "ad spam", report: undefined });
  });
  it("an already-removed item can only be restored (and its closed reports get no dismiss buttons)", () => {
    h.item.data = detail({ moderation_status: "removed", reports: [{ id: "r1", reason: "spam", details: null, status: "actioned", created_at: "2026-10-24T10:00:00Z", resolution: "removed" }] });
    mount(); openReview();
    expect(screen.getByRole("button", { name: /Restore/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Hide$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Dismiss this report/ })).toBeNull();
  });
});
