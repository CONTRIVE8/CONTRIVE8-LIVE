/** THE REFRESH BUTTON: every press shows a different random mix drawn from several ranked pages, and paging carries on after it. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, calls: [] as Array<Record<string, unknown>> }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => { const p = (h.fake.supabase as any).rpc(...a); return Object.assign(p, { abortSignal: () => p }); } } }));
vi.mock("@/lib/logger", () => ({ devWarn: vi.fn() }));
import { useFeed } from "./useFeed";

// 60 ranked posts, served 10 per page with a cursor (what feed_page does)
const ALL = Array.from({ length: 60 }, (_, i) => ({ id: `p${String(i).padStart(2, "0")}` }));
const wrap = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 3000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }

beforeEach(() => {
  h.calls = [];
  h.fake = createFakeSupabase({} as Record<string, Row[]>);
  h.fake.rpcs["feed_page"] = (a: Record<string, unknown>) => {
    h.calls.push(a);
    const cur = a._cursor as { id: string } | null; const limit = Number(a._limit);
    const start = cur ? ALL.findIndex((x) => x.id === cur.id) + 1 : 0;
    const items = ALL.slice(start, start + limit); const end = start + items.length;
    return { items, has_more: end < ALL.length, next_cursor: end < ALL.length ? { score: end, id: items[items.length - 1].id, as_of: "t" } : null, as_of: "2026-11-29T00:00:00Z" };
  };
  h.fake.rpcs["feed_new_count"] = () => 0;
});

describe("Refresh gives a fresh random mix", () => {
  it("draws from several pages, so the result is a different SELECTION and not only a different order", async () => {
    const { result } = renderHook(() => useFeed<{ id: string }>("home"), { wrapper: wrap() });
    await until(() => result.current.items.length === 10);
    expect(result.current.items.map((x) => x.id)).toEqual(ALL.slice(0, 10).map((x) => x.id));   // the ranked first page
    await act(async () => { await result.current.shuffle(); });
    const after = result.current.items.map((x) => x.id);
    expect(after.length).toBe(40);                                           // 4 pages of 10
    expect(new Set(after).size).toBe(40);                                    // no repeats
    expect(after.slice(0, 10)).not.toEqual(ALL.slice(0, 10).map((x) => x.id));
  });

  it("the first item is never the one that was first before", async () => {
    const { result } = renderHook(() => useFeed<{ id: string }>("home"), { wrapper: wrap() });
    await until(() => result.current.items.length === 10);
    let previous = result.current.items[0].id;
    for (let i = 0; i < 6; i++) {
      await act(async () => { await result.current.shuffle(); });
      expect(result.current.items[0].id).not.toBe(previous);
      previous = result.current.items[0].id;
    }
  });

  it("two presses give two different results", async () => {
    const { result } = renderHook(() => useFeed<{ id: string }>("home"), { wrapper: wrap() });
    await until(() => result.current.items.length === 10);
    await act(async () => { await result.current.shuffle(); }); const a = result.current.items.map((x) => x.id).join();
    await act(async () => { await result.current.shuffle(); }); const b = result.current.items.map((x) => x.id).join();
    expect(a).not.toBe(b);
  });

  it("scrolling on afterwards carries on after the drawn pages, with nothing repeated", async () => {
    const { result } = renderHook(() => useFeed<{ id: string }>("home"), { wrapper: wrap() });
    await until(() => result.current.items.length === 10);
    await act(async () => { await result.current.shuffle(); });
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => { result.current.fetchNextPage(); });
    await until(() => result.current.items.length === 50);
    expect(new Set(result.current.items.map((x) => x.id)).size).toBe(50);
    expect(result.current.items.slice(40).map((x) => x.id)).toEqual(ALL.slice(40, 50).map((x) => x.id));
  });

  it("a failed refresh leaves the feed as it was", async () => {
    const { result } = renderHook(() => useFeed<{ id: string }>("home"), { wrapper: wrap() });
    await until(() => result.current.items.length === 10);
    const before = result.current.items.map((x) => x.id).join();
    h.fake.rpcs["feed_page"] = () => { throw new Error("offline"); };
    await act(async () => { await result.current.shuffle(); });
    expect(result.current.items.map((x) => x.id).join()).toBe(before);
    expect(result.current.isRefreshing).toBe(false);
  });
});
