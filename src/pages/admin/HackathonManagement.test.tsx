/* eslint-disable @typescript-eslint/no-explicit-any */
/** Hackathon listings: server-side list args, bulk verify/archive with reason rules, per-record failure report. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  list: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  args: [] as any[],
  mutate: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({ useHackathonList: (a: any) => { h.args.push(a); return h.list; }, useBulkHackathons: () => ({ mutate: h.mutate, isPending: false }) }));
vi.mock("@/components/admin/ExportCsvButton", () => ({ ExportCsvButton: ({ dataset }: any) => <button>{`export-${dataset}`}</button> }));
vi.mock("@/components/admin/OrganizerSubmissions", () => ({ default: () => <div>submissions-tab</div>, OrganizerProfiles: () => <div>organizers-tab</div> }));

import HackathonManagement from "./HackathonManagement";

const hk = (id: string, title: string, o: any = {}) => ({ id, title, organizer: "Org", status: "upcoming", lifecycle: "active", is_verified: false, source: "user", start_date: "2026-11-10T00:00:00Z", city: "Pune", country: "IN", mode: "online", ...o });
const mount = () => render(<MemoryRouter initialEntries={["/admin/hackathons?tab=listings"]}><HackathonManagement /></MemoryRouter>);
beforeEach(() => { h.args.length = 0; h.mutate.mockReset(); h.list.data = { rows: [hk("h1", "HackA"), hk("h2", "HackB", { is_verified: true })], total: 2 }; h.list.error = null; h.list.isLoading = false; });
afterEach(cleanup);

const confirmBtn = (title: string, label: string) => Array.from(screen.getByText(title).closest("[role=dialog]")!.querySelectorAll("button")).find((b) => b.textContent === label) as HTMLButtonElement;

describe("HackathonManagement listings", () => {
  it("loads listings from the server with default paging and sort", () => {
    mount();
    expect(h.args[0]).toMatchObject({ sort: "start_date", limit: 25, offset: 0 });
    expect(screen.getByText("HackA")).toBeTruthy(); expect(screen.getByText("Verified")).toBeTruthy();
    expect(screen.getByText("export-hackathons")).toBeTruthy();
  });
  it("verify needs no reason and sends the selected ids", async () => {
    mount();
    fireEvent.click(screen.getByLabelText("Select HackA"));
    fireEvent.click(screen.getByRole("button", { name: /^Verify$/ }));
    fireEvent.click(confirmBtn("Verify 1 hackathon?", "Verify"));
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toEqual({ ids: ["h1"], action: "verify", reason: undefined });
  });
  it("archive is blocked until a reason is written", async () => {
    mount();
    fireEvent.click(screen.getByLabelText("Select HackA")); fireEvent.click(screen.getByLabelText("Select HackB"));
    fireEvent.click(screen.getByRole("button", { name: /^Archive$/ }));
    expect(confirmBtn("Archive 2 hackathons?", "Archive").disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "event cancelled" } });
    expect(confirmBtn("Archive 2 hackathons?", "Archive").disabled).toBe(false);
    fireEvent.click(confirmBtn("Archive 2 hackathons?", "Archive"));
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toEqual({ ids: ["h1", "h2"], action: "archive", reason: "event cancelled" });
  });
  it("shows which records failed and why, and keeps only those selected", async () => {
    h.mutate.mockImplementation((_v: any, o: any) => o.onSuccess({ requested: 2, succeeded: 1, failed: 1, results: [{ id: "h1", ok: true }, { id: "h2", ok: false, error: "not found" }] }));
    mount();
    fireEvent.click(screen.getByLabelText("Select HackA")); fireEvent.click(screen.getByLabelText("Select HackB"));
    fireEvent.click(screen.getByRole("button", { name: /^Verify$/ }));
    fireEvent.click(confirmBtn("Verify 2 hackathons?", "Verify"));
    await waitFor(() => expect(screen.getByText("1 of 2 updated")).toBeTruthy());
    expect(screen.getByText(/not found/)).toBeTruthy();
    expect(screen.getByText("1 selected")).toBeTruthy();
  });
  it("empty and error states render", () => {
    h.list.data = { rows: [], total: 0 }; mount();
    expect(screen.getByText("No hackathons listed yet")).toBeTruthy();
    cleanup(); h.list.data = undefined; h.list.error = new Error("rpc failed"); mount();
    expect(screen.getByText(/rpc failed/)).toBeTruthy();
  });
});
