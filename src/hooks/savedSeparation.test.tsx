/**
 * Saved Content (Home posts + SeedShorts) and Saved Ideas (Idea Hub) share ONE
 * table, told apart by target_type. These tests run the real hooks against an
 * in-memory database holding a mix of rows, so they prove the QUERIES keep the
 * two apart (and keep other people's rows out) - not just the screens.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  toast: vi.fn(),
  db: { saved_posts: [] as Row[], posts: [] as Row[], shorts: [] as Row[], ideas: [] as Row[] } as Record<string, Row[]>,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));

interface Builder {
  select: (cols?: string) => Builder; eq: (c: string, v: unknown) => Builder; in: (c: string, vs: unknown[]) => Builder;
  order: (c: string, o?: { ascending?: boolean }) => Builder; delete: () => Builder; insert: (r: Row | Row[]) => Builder;
  limit: (n: number) => Builder;
  then: (res?: (v: { data: Row[]; error: null }) => unknown, rej?: (e: unknown) => unknown) => Promise<unknown>;
}
function builder(table: string): Builder {
  const filters: ((r: Row) => boolean)[] = [];
  let del = false; let sort: { c: string; asc: boolean } | null = null; let inserted: Row[] | null = null;
  const run = () => {
    if (inserted) { h.db[table].push(...inserted); return inserted; }
    let rows = h.db[table].filter((r) => filters.every((f) => f(r)));
    if (del) { h.db[table] = h.db[table].filter((r) => !rows.includes(r)); return rows; }
    if (sort) rows = [...rows].sort((a, b) => (String(a[sort!.c]) < String(b[sort!.c]) ? -1 : 1) * (sort!.asc ? 1 : -1));
    return rows;
  };
  const api: Builder = {
    select: () => api, eq: (c, v) => { filters.push((r) => r[c] === v); return api; }, in: (c, vs) => { filters.push((r) => vs.includes(r[c])); return api; },
    order: (c, o) => { sort = { c, asc: o?.ascending !== false }; return api; }, delete: () => { del = true; return api; },
    insert: (r) => { inserted = Array.isArray(r) ? r : [r]; return api; }, limit: () => api,
    then: (res, rej) => Promise.resolve({ data: run(), error: null }).then(res, rej),
  };
  return api;
}
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => builder(t), channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }), removeChannel: vi.fn() } }));

import { useSavedPosts } from "./useSavedPosts";
import { useSavedIdeas, useUnsaveIdea } from "./useProfileActivity";

const wrap = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
};
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) {
  const start = Date.now();
  while (!cond()) { if (Date.now() - start > ms) throw new Error("timed out waiting"); await sleep(5); }
}

const saved = (id: string, user_id: string, target_type: string, target_id: string, created_at: string) => ({ id, user_id, target_type, target_id, created_at });

beforeEach(() => {
  vi.clearAllMocks();
  h.db.saved_posts = [
    saved("s1", "me", "post", "post-1", "2026-10-01T10:00:00Z"),
    saved("s2", "me", "short", "short-1", "2026-10-01T11:00:00Z"),
    saved("s3", "me", "idea", "idea-1", "2026-10-01T12:00:00Z"),
    saved("s4", "me", "idea", "idea-2", "2026-10-01T13:00:00Z"),
    saved("s5", "me", "idea", "idea-gone", "2026-10-01T14:00:00Z"),
    saved("s6", "someone-else", "idea", "idea-1", "2026-10-01T09:00:00Z"),
    saved("s7", "someone-else", "post", "post-1", "2026-10-01T09:00:00Z"),
  ];
  h.db.posts = [{ id: "post-1", user_id: "a", caption: "A saved post" }];
  h.db.shorts = [{ id: "short-1", creator_id: "a", title: "A saved short" }];
  h.db.ideas = [
    { id: "idea-1", title: "First idea", description: "d1", domain: "AI" },
    { id: "idea-2", title: "Second idea", description: "d2", domain: "EdTech" },
  ]; // idea-gone is saved but no longer readable (unpublished / deleted)
});

describe("Saved Content (Home + SeedShorts)", () => {
  it("contains saved posts and saved shorts - and never an idea", async () => {
    const { result } = renderHook(() => useSavedPosts(), { wrapper: wrap() });
    await until(() => !result.current.isLoading && result.current.savedPosts.length + result.current.savedShorts.length > 0);
    expect(result.current.savedPosts.map((p) => p.id)).toEqual(["post-1"]);
    expect(result.current.savedShorts.map((s) => s.id)).toEqual(["short-1"]);
    expect(result.current.allSavedItems.map((s) => s.target_type).sort()).toEqual(["post", "short"]);
  });
  it("does not even load Idea Hub rows (the query itself excludes them)", async () => {
    const { result } = renderHook(() => useSavedPosts(), { wrapper: wrap() });
    await until(() => !result.current.isLoading && result.current.allSavedItems.length > 0);
    // the hook's type already says only post | short; this checks the actual rows at runtime
    expect(result.current.allSavedItems.some((s) => (s.target_type as string) === "idea")).toBe(false);
    expect(result.current.savedIds.posts.has("idea-1")).toBe(false);
    expect(result.current.savedIds.shorts.has("idea-1")).toBe(false);
  });
  it("only ever contains the signed-in user's saves", async () => {
    h.db.saved_posts = h.db.saved_posts.filter((r) => r.user_id === "someone-else");
    const { result } = renderHook(() => useSavedPosts(), { wrapper: wrap() });
    await sleep(50);
    await until(() => !result.current.isLoading);
    expect(result.current.savedPosts).toEqual([]);
    expect(result.current.savedShorts).toEqual([]);
  });
});

describe("Saved Ideas (Idea Hub)", () => {
  it("contains only ideas - never a post or a short - in most-recently-saved-first order", async () => {
    const { result } = renderHook(() => useSavedIdeas(true), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data!.ideas.map((i) => i.id)).toEqual(["idea-2", "idea-1"]);
    expect(result.current.data!.ideas.map((i) => i.title)).not.toContain("A saved post");
    expect(result.current.data!.ideas.map((i) => i.title)).not.toContain("A saved short");
  });
  it("is honest about a saved idea that can no longer be read", async () => {
    const { result } = renderHook(() => useSavedIdeas(true), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data!.unavailable).toBe(1);
  });
  it("only ever contains the signed-in user's saves", async () => {
    h.db.saved_posts = [saved("x", "someone-else", "idea", "idea-1", "2026-10-01T09:00:00Z")];
    const { result } = renderHook(() => useSavedIdeas(true), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data).toEqual({ ideas: [], unavailable: 0 });
  });
  it("does nothing until it is enabled (visitors never trigger it)", async () => {
    const { result } = renderHook(() => useSavedIdeas(false), { wrapper: wrap() });
    await sleep(40);
    expect(result.current.data).toBeUndefined();
    expect(result.current.fetchStatus).toBe("idle");
  });
  it("an empty list costs no second query", async () => {
    h.db.saved_posts = [];
    const spy = vi.spyOn(h.db.ideas, "filter");
    const { result } = renderHook(() => useSavedIdeas(true), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data).toEqual({ ideas: [], unavailable: 0 });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("removing a saved idea", () => {
  it("deletes only YOUR saved IDEA row - never a post, a short, or someone else's save", async () => {
    const { result } = renderHook(() => useUnsaveIdea(), { wrapper: wrap() });
    await act(async () => { result.current.mutate("idea-1"); });
    await until(() => h.toast.mock.calls.length > 0);
    const left = h.db.saved_posts.map((r) => r.id).sort();
    expect(left).toEqual(["s1", "s2", "s4", "s5", "s6", "s7"]); // only s3 (me + idea + idea-1) is gone
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Removed from saved ideas" }));
  });
  it("an id that is really a post's id does not delete the post save", async () => {
    const { result } = renderHook(() => useUnsaveIdea(), { wrapper: wrap() });
    await act(async () => { result.current.mutate("post-1"); });
    await until(() => h.toast.mock.calls.length > 0);
    expect(h.db.saved_posts.some((r) => r.id === "s1")).toBe(true);
  });
});
