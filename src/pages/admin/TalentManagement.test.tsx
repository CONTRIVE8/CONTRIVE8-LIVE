/* eslint-disable @typescript-eslint/no-explicit-any */
/** Talent admin: server-side list args, selection, bulk bar, typed-DELETE gate, partial-failure report. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  list: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  args: [] as any[],
  mutate: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({ useTalentList: (a: any) => { h.args.push(a); return h.list; }, useBulkTalents: () => ({ mutate: h.mutate, isPending: false }) }));
vi.mock("@/components/admin/ExportCsvButton", () => ({ ExportCsvButton: ({ dataset, filters }: any) => <button data-testid="export" data-filters={JSON.stringify(filters)}>{dataset}</button> }));

import TalentManagement from "./TalentManagement";

const t = (id: string, name: string, o: any = {}) => ({ id, name, username: name.toLowerCase(), title: "Engineer", skills: ["React"], experience_years: 3, availability: "available", is_featured: false, ...o });
const mount = () => render(<MemoryRouter><TalentManagement /></MemoryRouter>);
beforeEach(() => { h.args.length = 0; h.mutate.mockReset(); h.list.data = { rows: [t("t1", "Ana"), t("t2", "Ben", { is_featured: true })], total: 2 }; h.list.error = null; h.list.isLoading = false; });
afterEach(cleanup);

describe("TalentManagement", () => {
  it("queries the server with default sort, page size 25 and offset 0", () => {
    mount();
    expect(h.args[0]).toMatchObject({ sort: "created_at", dir: "desc", limit: 25, offset: 0 });
    expect(screen.getByText("Ana")).toBeTruthy(); expect(screen.getByText("Featured")).toBeTruthy();
  });
  it("search is sent to the server (debounced) and also passed to the export so it matches what is on screen", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Search talents"), { target: { value: "react" } });
    await waitFor(() => expect(h.args.at(-1).filters.q).toBe("react"));
    expect(JSON.parse(screen.getByTestId("export").getAttribute("data-filters")!).q).toBe("react");
  });
  it("direction toggle flips the sort order", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Descending, switch to ascending/ }));
    expect(h.args.at(-1).dir).toBe("asc");
  });
  it("no bulk bar until something is selected; selecting shows the count and feature calls the bulk API without a reason", async () => {
    mount();
    expect(screen.queryByRole("region", { name: "Bulk actions" })).toBeNull();
    fireEvent.click(screen.getByLabelText("Select Ana")); fireEvent.click(screen.getByLabelText("Select Ben"));
    expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Feature$/ }));
    const dlg = screen.getByText("Feature 2 talent profiles?").closest("[role=dialog]")!;
    fireEvent.click(Array.from(dlg.querySelectorAll("button")).find((b) => b.textContent === "Feature")!);
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toEqual({ ids: ["t1", "t2"], action: "feature", reason: undefined, confirm: undefined });
  });
  it("delete needs a reason AND the word DELETE typed exactly", async () => {
    mount();
    fireEvent.click(screen.getByLabelText("Select Ana"));
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/ }));
    const dlg = () => screen.getByText("Delete 1 talent profile?").closest("[role=dialog]")!;
    const go = () => Array.from(dlg().querySelectorAll("button")).find((b) => b.textContent === "Delete profiles") as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "fake profile" } });
    expect(go().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "delete" } });
    expect(go().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Type/), { target: { value: "DELETE" } });
    expect(go().disabled).toBe(false);
    fireEvent.click(go());
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toEqual({ ids: ["t1"], action: "delete", reason: "fake profile", confirm: "DELETE" });
  });
  it("a partial failure is listed per record and the failed one stays selected", async () => {
    h.mutate.mockImplementation((_v: any, o: any) => o.onSuccess({ requested: 2, succeeded: 1, failed: 1, results: [{ id: "t1", ok: true }, { id: "t2", ok: false, error: "already removed" }] }));
    mount();
    fireEvent.click(screen.getByLabelText("Select Ana")); fireEvent.click(screen.getByLabelText("Select Ben"));
    fireEvent.click(screen.getByRole("button", { name: /^Unfeature$/ }));
    const dlg = screen.getByText("Unfeature 2 talent profiles?").closest("[role=dialog]")!;
    fireEvent.click(Array.from(dlg.querySelectorAll("button")).find((b) => b.textContent === "Unfeature")!);
    await waitFor(() => expect(screen.getByText("1 of 2 updated")).toBeTruthy());
    expect(screen.getByText(/already removed/)).toBeTruthy();
    expect(screen.getByText("1 selected")).toBeTruthy();
  });
  it("shows empty and error states", () => {
    h.list.data = { rows: [], total: 0 }; mount();
    expect(screen.getByText("No talent profiles yet")).toBeTruthy();
    cleanup(); h.list.data = undefined; h.list.error = new Error("boom"); mount();
    expect(screen.getByText(/boom/)).toBeTruthy();
  });
});
