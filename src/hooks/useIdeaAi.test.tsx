/** The AI is called only on request, one request at a time, never twice for the same question, and its output is never saved by this hook. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({ invoke: vi.fn(), insert: vi.fn(), toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: h.invoke }, from: () => ({ insert: h.insert }), rpc: h.insert } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));

import { clearAiCache, useBudgetEstimate, useIdeaAi } from "./useIdeaAi";

const ok = (n = 2) => ({ data: { ideas: Array.from({ length: n }, (_, i) => ({ title: `Idea ${i + 1}`, tagline: `A tagline that is long enough ${i}`, problem: "p", solution: "s", targetMarket: "m" })) }, error: null });
let now = 1_000_000;

beforeEach(() => {
  clearAiCache();
  h.invoke.mockReset(); h.insert.mockReset(); h.toast.mockReset();
  now = 1_000_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

describe("useIdeaAi", () => {
  it("does nothing until generate() is called", () => {
    const { result } = renderHook(() => useIdeaAi());
    expect(h.invoke).not.toHaveBeenCalled();
    expect(result.current.suggestions).toEqual([]);
    expect(result.current.isGenerating).toBe(false);
  });

  it("generates previews and keeps them in memory only", async () => {
    h.invoke.mockResolvedValue(ok(3));
    const { result } = renderHook(() => useIdeaAi());
    let r: string | undefined;
    await act(async () => { r = await result.current.generate({ domain: "EdTech", problem: "engagement" }); });
    expect(r).toBe("ok");
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(h.invoke.mock.calls[0][0]).toBe("idea-generator");
    expect(h.invoke.mock.calls[0][1].body).toMatchObject({ domain: "EdTech", problemArea: "engagement", count: 3 });
    expect(result.current.suggestions.map((s) => s.title)).toEqual(["Idea 1", "Idea 2", "Idea 3"]);
    expect(h.insert).not.toHaveBeenCalled();                  // nothing was written anywhere
  });

  it("asks for at most 5 ideas", async () => {
    h.invoke.mockResolvedValue(ok(1));
    const { result } = renderHook(() => useIdeaAi());
    await act(async () => { await result.current.generate({ domain: "EdTech", count: 50 }); });
    expect(h.invoke.mock.calls[0][1].body.count).toBe(5);
  });

  it("a second click while the first request is running is ignored", async () => {
    let release!: (v: unknown) => void;
    h.invoke.mockReturnValue(new Promise((res) => { release = res; }));
    const { result } = renderHook(() => useIdeaAi());
    let first: Promise<string>, second: string | undefined;
    await act(async () => {
      first = result.current.generate({ domain: "EdTech" });
      second = await result.current.generate({ domain: "EdTech" });
    });
    expect(second).toBe("busy");
    expect(h.invoke).toHaveBeenCalledTimes(1);
    await act(async () => { release(ok(1)); await first; });
    expect(result.current.isGenerating).toBe(false);
  });

  it("the same request again is answered from memory - no second AI call", async () => {
    h.invoke.mockResolvedValue(ok(2));
    const { result } = renderHook(() => useIdeaAi());
    await act(async () => { await result.current.generate({ domain: "EdTech", problem: "Student  engagement" }); });
    act(() => result.current.clear());
    await act(async () => { await result.current.generate({ domain: "edtech", problem: "student engagement" }); });
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(result.current.suggestions).toHaveLength(2);
  });

  it("a different request right after is held back for a few seconds, then allowed", async () => {
    h.invoke.mockResolvedValue(ok(1));
    const { result } = renderHook(() => useIdeaAi());
    await act(async () => { await result.current.generate({ domain: "EdTech" }); });
    let r: string | undefined;
    await act(async () => { r = await result.current.generate({ domain: "FinTech" }); });
    expect(r).toBe("cooldown");
    expect(h.invoke).toHaveBeenCalledTimes(1);
    now += 9000;
    await act(async () => { r = await result.current.generate({ domain: "FinTech" }); });
    expect(r).toBe("ok");
    expect(h.invoke).toHaveBeenCalledTimes(2);
  });

  it("an empty domain never reaches the AI", async () => {
    const { result } = renderHook(() => useIdeaAi());
    let r: string | undefined;
    await act(async () => { r = await result.current.generate({ domain: "   " }); });
    expect(r).toBe("empty");
    expect(h.invoke).not.toHaveBeenCalled();
  });

  it("shows the real reason when the function refuses (e.g. the hourly allowance)", async () => {
    h.invoke.mockResolvedValue({ data: null, error: { message: "non-2xx", context: { status: 429, json: async () => ({ error: "You have used your AI idea requests for this hour. Please try again later." }) } } });
    const { result } = renderHook(() => useIdeaAi());
    let r: string | undefined;
    await act(async () => { r = await result.current.generate({ domain: "EdTech" }); });
    expect(r).toBe("error");
    expect(result.current.error).toBe("You have used your AI idea requests for this hour. Please try again later.");
    expect(result.current.suggestions).toEqual([]);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });

  it("an answer with no usable ideas is an error, not an empty success; a failure can be retried", async () => {
    h.invoke.mockResolvedValueOnce({ data: { ideas: [] }, error: null });
    const { result } = renderHook(() => useIdeaAi());
    let r: string | undefined;
    await act(async () => { r = await result.current.generate({ domain: "EdTech" }); });
    expect(r).toBe("error");
    now += 9000;
    h.invoke.mockResolvedValueOnce(ok(1));
    await act(async () => { r = await result.current.generate({ domain: "EdTech" }); });
    expect(r).toBe("ok");
    expect(result.current.error).toBeNull();
  });

  it("each suggestion can be edited or discarded", async () => {
    h.invoke.mockResolvedValue(ok(2));
    const { result } = renderHook(() => useIdeaAi());
    await act(async () => { await result.current.generate({ domain: "EdTech" }); });
    const [a, b] = result.current.suggestions;
    act(() => result.current.edit(a.key, { title: "Edited" }));
    expect(result.current.suggestions[0].title).toBe("Edited");
    act(() => result.current.discard(b.key));
    expect(result.current.suggestions).toHaveLength(1);
    act(() => result.current.clear());
    expect(result.current.suggestions).toEqual([]);
  });
});

describe("useBudgetEstimate", () => {
  const idea = { id: "i1", title: "Lockers", description: "d", domain: "EdTech" };
  it("one estimate per idea is remembered - reopening costs nothing", async () => {
    h.invoke.mockResolvedValue({ data: { totalEstimate: "$10k" }, error: null });
    const { result } = renderHook(() => useBudgetEstimate());
    await act(async () => { await result.current.run(idea); });
    expect(result.current.estimate?.totalEstimate).toBe("$10k");
    act(() => result.current.close());
    await act(async () => { await result.current.run(idea); });
    expect(h.invoke).toHaveBeenCalledTimes(1);
    expect(result.current.estimate?.ideaTitle).toBe("Lockers");
  });
  it("ignores a second click while one is running", async () => {
    let release!: (v: unknown) => void;
    h.invoke.mockReturnValue(new Promise((res) => { release = res; }));
    const { result } = renderHook(() => useBudgetEstimate());
    await act(async () => { const p = result.current.run(idea); await result.current.run(idea); release({ data: { totalEstimate: "x" }, error: null }); await p; });
    expect(h.invoke).toHaveBeenCalledTimes(1);
  });
});
