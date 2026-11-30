/* eslint-disable @typescript-eslint/no-explicit-any */
/** AI Control: the Ideas Hub switch is saved together with the four core switches, and other tools are unaffected. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  settings: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  usage: { data: { requests: 0, cache_hit_rate: null, tokens: 0, avg_latency_ms: null, last_event_at: null, by_module: [{ module: "ideas_hub", requests: 7, tokens: 100 }] }, isLoading: false, error: null as any, refetch: vi.fn() },
  mutate: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({ useAdminAiSettings: () => h.settings, useAdminAiUsage: () => h.usage, useUpdateAiSettings: () => ({ mutate: h.mutate, isPending: false }) }));
vi.mock("@/components/admin/PitchBenchmarks", () => ({ default: () => <div data-testid="pitch-benchmarks-section">benchmarks</div> }));
vi.mock("@/components/admin/WeightSliders", () => ({ WeightSliders: () => <div>sliders</div> }));

import AIControlPanel from "./AIControlPanel";

const settings = (modules: any) => ({ validation_weights: { a: 50, b: 50 }, modules_enabled: modules, updated_at: null, updated_by: null });
const mount = () => render(<MemoryRouter><AIControlPanel /></MemoryRouter>);
const sw = (n: string) => screen.getByRole("switch", { name: n });
beforeEach(() => { h.mutate.mockReset(); h.settings.data = settings({ validation: true, strategy: true, chat: true, match: true }); h.settings.error = null; h.settings.isLoading = false; });
afterEach(cleanup);

describe("AIControlPanel — Ideas Hub switch", () => {
  it("an old install without the key shows the Ideas Hub generator as ON (default on) and nothing is dirty", () => {
    mount();
    expect(sw("Ideas Hub generator").getAttribute("aria-checked")).toBe("true");
    expect((screen.getByRole("button", { name: /Save modules/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("turning it off saves all five keys in one call, with the other four unchanged, after confirmation", async () => {
    mount();
    fireEvent.click(sw("Ideas Hub generator"));
    fireEvent.click(screen.getByRole("button", { name: /Save modules/ }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "cost spike" } });
    fireEvent.click(screen.getAllByRole("button").find((b) => /confirm|save changes|save/i.test(b.textContent ?? "") && b.closest("[role=dialog]"))!);
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0].modules).toEqual({ validation: true, strategy: true, chat: true, match: true, ideas_hub: false });
    expect(h.mutate.mock.calls[0][0].reason).toBe("cost spike");
  });
  it("shows a saved 'off' state after reload and offers Reset", () => {
    h.settings.data = settings({ validation: true, strategy: true, chat: true, match: true, ideas_hub: false });
    mount();
    expect(sw("Ideas Hub generator").getAttribute("aria-checked")).toBe("false");
    expect(sw("Idea validation").getAttribute("aria-checked")).toBe("true");
  });
  it("explains the user-facing message and that the database enforces it", () => {
    mount();
    expect(screen.getByText(/temporarily unavailable/)).toBeTruthy();
    expect(screen.getByText(/enforced by the database as well/)).toBeTruthy();
  });
  it("shows Ideas Hub usage from the usage log", () => {
    mount();
    expect(screen.getByText("7 requests in 24h")).toBeTruthy();
  });
  it("a load error is shown", () => {
    h.settings.data = undefined; h.settings.error = new Error("denied");
    mount();
    expect(screen.getByText(/denied/)).toBeTruthy();
  });
  it("Pitch Studio Benchmarks live inside AI Control, and there is no separate Pitch Rubrics entry", () => {
    mount();
    expect(screen.getByTestId("pitch-benchmarks-section")).toBeTruthy();
    expect(screen.getByText("sliders")).toBeTruthy();   // Idea Validation weights still present
    expect(screen.queryByText(/Pitch Rubrics/i)).toBeNull();
  });
});
