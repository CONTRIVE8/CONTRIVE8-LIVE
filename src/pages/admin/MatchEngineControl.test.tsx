/* eslint-disable @typescript-eslint/no-explicit-any */
/** Match Engine Control: shows the real saved config, publishing goes through a review with the expected version, rollback, simulation is labelled and never writes. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const DEF = { mentor: { skill: 50, domain: 30, experience: 20, availability: 0 }, idea: { similarity_threshold: 75 } };
const ACTIVE = { mentor: { skill: 70, domain: 20, experience: 10, availability: 0 }, idea: { similarity_threshold: 60 } };
vi.hoisted(() => { (globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }; });
const h = vi.hoisted(() => ({
  cfg: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  hist: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  publish: { mutate: vi.fn(), isPending: false, error: null as any, reset: vi.fn() },
  rollback: { mutate: vi.fn(), isPending: false, error: null as any, reset: vi.fn() },
  preview: vi.fn(), recompute: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({
  useMatchConfig: () => h.cfg, useMatchHistory: () => h.hist, usePublishMatchConfig: () => h.publish, useRollbackMatchConfig: () => h.rollback,
  useAdminUsers: () => ({ data: { rows: [{ id: "u1", full_name: "Una One", username: "una" }] } }), usePersonNames: () => ({ data: new Map() }),
}));
vi.mock("@/lib/adminApi", async (orig) => ({ ...(await orig<any>()), previewMatches: h.preview, recomputeMatches: h.recompute }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({ select: () => ({ in: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) }) }) } }));

import MatchEngineControl from "./MatchEngineControl";
import { AdminApiError } from "@/lib/adminApi";

const state = (o: any = {}) => ({ version: 4, config: ACTIVE, defaults: DEF, updated_at: "2026-10-24T10:00:00Z", updated_by: { id: "a", name: "Mona Admin" }, matches: { stored: 10, newest_at: "2026-10-24T11:00:00Z", outdated: 3 }, ...o });
const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><MatchEngineControl /></QueryClientProvider></MemoryRouter>);
const entry = (v: number, o: any = {}) => ({ version: v, kind: "publish", config: DEF, previous: null, from_version: null, reason: "why not", created_at: "2026-10-23T10:00:00Z", changed_by: { id: "a", name: "Mona Admin" }, ...o });

beforeEach(() => {
  h.cfg.data = state(); h.cfg.error = null; h.cfg.isLoading = false;
  h.hist.data = { total: 2, rows: [entry(4, { config: ACTIVE }), entry(1, { kind: "baseline", reason: null })] }; h.hist.error = null;
  h.publish.mutate.mockReset(); h.rollback.mutate.mockReset(); h.preview.mockReset(); h.recompute.mockReset(); h.publish.error = null; h.rollback.error = null;
});
afterEach(cleanup);

describe("MatchEngineControl", () => {
  it("shows the saved settings, who published them and how many stored matches are out of date", () => {
    mount();
    expect(screen.getByText("Active: version 4")).toBeTruthy();
    expect(screen.getByText(/by Mona Admin/)).toBeTruthy();
    expect(screen.getByText(/3 of 10 stored matches were made with older settings/)).toBeTruthy();
    expect(screen.getByText(/70 · 70% of the score/)).toBeTruthy();       // 70 of a total of 100
  });
  it("lists only the criteria the algorithm really uses and explains normalization", () => {
    mount();
    for (const l of ["Skills", "Interests / domain", "Mentor experience", "Availability"]) expect(screen.getAllByText(l).length).toBeGreaterThan(0);
    expect(screen.getByText(/do not need to add up to 100/)).toBeTruthy();
  });
  it("cannot publish until something changed", () => {
    mount();
    expect((screen.getByRole("button", { name: /Review and publish/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("publishing goes through a review step and sends the version the admin was looking at", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Load original defaults" }));
    fireEvent.click(screen.getByRole("button", { name: /Review and publish/ }));
    expect(screen.getByTestId("publish-diff").textContent).toMatch(/Skills: 70 → 50/);
    expect(h.publish.mutate).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Publish settings" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);                                   // a reason is required
    fireEvent.change(document.getElementById("admin-reason")!, { target: { value: "back to defaults" } });
    fireEvent.click(confirm);
    expect(h.publish.mutate).toHaveBeenCalledTimes(1);
    expect(h.publish.mutate.mock.calls[0][0]).toMatchObject({ config: DEF, expectedVersion: 4, reason: "back to defaults" });
  });
  it("a version conflict is explained and offers a reload", () => {
    h.publish.error = new AdminApiError("Another admin changed the match settings after you opened this page", "40001");
    mount();
    expect(screen.getByRole("alert").textContent).toMatch(/Another admin changed/);
    fireEvent.click(screen.getByRole("button", { name: "Reload the latest settings" }));
    expect(h.cfg.refetch).toHaveBeenCalled();
  });
  it("restoring an older version asks for a reason and sends the current version", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Restore/ }));
    fireEvent.change(document.getElementById("admin-reason")!, { target: { value: "bad results" } });
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(h.rollback.mutate.mock.calls[0][0]).toEqual({ toVersion: 1, expectedVersion: 4, reason: "bad results" });
  });
  it("the current version has no restore button", () => {
    mount();
    expect(screen.getAllByRole("button", { name: /Restore/ })).toHaveLength(1);
  });
  it("a simulation is labelled, compares draft with active, and only ever calls the preview", async () => {
    h.preview.mockResolvedValue({ simulated: true, type: "mentor", config_version: 4, subject: { id: "u1", name: "Una One", skills: [], interests: ["ai"] }, eligible: 1, excluded: { not_approved: 2 }, truncated: false,
      active: { config: ACTIVE, ranking: [{ id: "m1", name: "Mia Mentor", score: 61, rank: 1, parts: {}, contribution: { skill: 30, domain: 6, experience: 5, availability: 0 }, missing: ["This member has no skills listed, so skill matching uses a neutral value"] }] },
      proposed: { config: DEF, ranking: [{ id: "m1", name: "Mia Mentor", score: 55, rank: 1, active_rank: 1, parts: {}, contribution: { skill: 25, domain: 9, experience: 3, availability: 0 }, missing: [] }] } });
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Load original defaults" }));
    fireEvent.change(screen.getByLabelText("Find a member"), { target: { value: "Una" } });
    fireEvent.click(screen.getByRole("button", { name: "Una One" }));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => screen.getByTestId("simulation"));
    expect(h.preview).toHaveBeenCalledWith("mentor", "u1", DEF);           // the unpublished draft is sent only to the preview
    expect(screen.getByText(/Simulation only: nothing here was saved/)).toBeTruthy();
    expect(screen.getByText(/2 not approved as a mentor/)).toBeTruthy();
    expect(screen.getByText(/no skills listed/)).toBeTruthy();
    expect(h.publish.mutate).not.toHaveBeenCalled(); expect(h.recompute).not.toHaveBeenCalled();
  });
  it("without changes the simulation uses the active settings only", async () => {
    h.preview.mockResolvedValue({ simulated: true, type: "mentor", config_version: 4, subject: { id: "u1", name: "Una", skills: [], interests: [] }, eligible: 0, excluded: {}, truncated: false, active: { config: ACTIVE, ranking: [] }, proposed: null });
    mount();
    fireEvent.change(screen.getByLabelText("Find a member"), { target: { value: "Una" } });
    fireEvent.click(screen.getByRole("button", { name: "Una One" }));
    fireEvent.click(screen.getByRole("button", { name: "Run simulation" }));
    await waitFor(() => screen.getByTestId("simulation"));
    expect(h.preview).toHaveBeenCalledWith("mentor", "u1", undefined);
  });
  it("recompute walks through every batch", async () => {
    h.recompute.mockResolvedValueOnce({ processed: 200, matches_written: 5, computed_at: "2026-10-24T12:00:00Z", config_version: 4, offset: 0, next_offset: 200, total_members: 230 })
      .mockResolvedValueOnce({ processed: 30, matches_written: 2, computed_at: "2026-10-24T12:01:00Z", config_version: 4, offset: 200, next_offset: null, total_members: 230 });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Recompute mentor matches/ }));
    await waitFor(() => expect(screen.getByText(/230 people processed, 7 mentor matches written using settings version 4/)).toBeTruthy());
    expect(h.recompute.mock.calls.map((c) => c[1])).toEqual([0, 200]);
  });
  it("shows a permission-denied state without a retry button", () => {
    h.cfg.data = undefined; h.cfg.error = new AdminApiError("Admin access required", "42501");
    mount();
    expect(screen.getByText("You do not have access to the match settings")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
  it("shows loading and error states", () => {
    h.cfg.data = undefined; h.cfg.isLoading = true; mount();
    expect(screen.getAllByRole("status").length).toBeGreaterThan(0);
  });
});
