/** Repost / repost with thoughts / undo: what is written, what the screen shows straight away, and what happens when the database says no. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>, toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, profile: { full_name: "Aditya Pandey", username: "aditya", avatar_url: null } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useRepostActions, useRepostInfo, useUserReposts } from "./useReposts";

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (c: QueryClient) => ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>;
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }

const summary = (id: string, over: Row = {}) => ({ target_id: id, repost_count: 2, reposted_by_me: false, last_repost_at: "2026-10-02T00:00:00Z", recent: [{ id: "k", full_name: "Kishu", username: "kishu", avatar_url: null, caption: null, created_at: "2026-10-02T00:00:00Z" }], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  h.db = { reposts: [], posts: [{ id: "p1", user_id: "orig" }], shorts: [{ id: "s1", creator_id: "orig" }] };
  h.fake = createFakeSupabase(h.db);
  h.fake.rpcs.repost_summary = (args) => [summary(String((args as { _ids: string[] })._ids[0]))];
});

describe("reading", () => {
  it("shows the real count and who reposted, from the summary function", async () => {
    const { result } = renderHook(() => useRepostInfo("post", "p1"), { wrapper: wrap(client()) });
    await until(() => result.current.count > 0);
    expect(result.current).toMatchObject({ count: 2, byMe: false });
    expect(result.current.recent[0].full_name).toBe("Kishu");
  });
  it("a post nobody reposted reads as zero (no banner, plain button)", async () => {
    h.fake.rpcs.repost_summary = () => [];
    const { result } = renderHook(() => useRepostInfo("post", "p1"), { wrapper: wrap(client()) });
    await sleep(30);
    expect(result.current.count).toBe(0);
  });
  it("does not ask the database without an id", async () => {
    renderHook(() => useRepostInfo("post", undefined), { wrapper: wrap(client()) });
    await sleep(30);
    expect(h.fake.supabase.rpc).not.toHaveBeenCalled();
  });
});

describe("reposting", () => {
  it("writes ONE row under the SIGNED-IN user, pointing at the original post (never a copy)", async () => {
    const { result } = renderHook(() => useRepostActions("post", "p1"), { wrapper: wrap(client()) });
    await act(async () => { await result.current.repost(); });
    expect(h.db.reposts).toEqual([{ user_id: "me", original_post_id: "p1", caption: null }]);
    expect(h.db.posts).toHaveLength(1);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Reposted" }));
  });
  it("a SeedShort repost points at the short", async () => {
    const { result } = renderHook(() => useRepostActions("short", "s1"), { wrapper: wrap(client()) });
    await act(async () => { await result.current.repost("Watch this"); });
    expect(h.db.reposts).toEqual([{ user_id: "me", original_short_id: "s1", caption: "Watch this" }]);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Reposted with your thoughts" }));
  });
  it("blank thoughts are treated as a plain repost", async () => {
    const { result } = renderHook(() => useRepostActions("post", "p1"), { wrapper: wrap(client()) });
    await act(async () => { await result.current.repost("   "); });
    expect(h.db.reposts[0].caption).toBeNull();
  });
  it("the button, count and banner update immediately (before the database answers)", async () => {
    const c = client();
    const both = renderHook(() => ({ info: useRepostInfo("post", "p1"), act: useRepostActions("post", "p1") }), { wrapper: wrap(c) });
    await until(() => both.result.current.info.count === 2);
    let pending!: Promise<unknown>;
    // make the insert slow so we can look at the in-between state
    const real = h.fake.supabase.from;
    h.fake.supabase.from = ((t: string) => { const b = real(t) as Record<string, unknown>; if (t !== "reposts") return b; const ins = b.insert as (r: Row) => unknown; b.insert = (r: Row) => { const q = ins(r) as { then: (a: unknown, b: unknown) => unknown }; return { then: (res: unknown, rej: unknown) => new Promise((ok) => setTimeout(ok, 80)).then(() => q.then(res, rej)) }; }; return b; }) as typeof real;
    h.fake.rpcs.repost_summary = () => [summary("p1", { repost_count: 3, reposted_by_me: true })];
    await act(async () => { pending = both.result.current.act.repost("Nice"); await sleep(10); });
    expect(both.result.current.info).toMatchObject({ count: 3, byMe: true });
    expect(both.result.current.info.recent[0]).toMatchObject({ id: "me", full_name: "Aditya Pandey", caption: "Nice" });
    await act(async () => { await pending; });
  });
  it("if the database refuses, the screen rolls back and says why in plain words", async () => {
    const c = client();
    const both = renderHook(() => ({ info: useRepostInfo("post", "p1"), act: useRepostActions("post", "p1") }), { wrapper: wrap(c) });
    await until(() => both.result.current.info.count === 2);
    h.fake.failNext["reposts:insert"] = 'new row violates row-level security policy for table "reposts"';
    h.fake.rpcs.repost_summary = () => [summary("p1")];
    await act(async () => { await both.result.current.act.repost().catch(() => undefined); });
    await until(() => both.result.current.info.byMe === false && both.result.current.info.count === 2);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: expect.stringContaining("Only public posts") }));
    expect(h.db.reposts).toEqual([]);
  });
  it("a duplicate is reported as 'already reposted', not a generic failure", async () => {
    const { result } = renderHook(() => useRepostActions("post", "p1"), { wrapper: wrap(client()) });
    h.fake.failNext["reposts:insert"] = 'duplicate key value violates unique constraint "reposts_user_post_unique"';
    await act(async () => { await result.current.repost().catch(() => undefined); });
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("already reposted") }));
  });
});

describe("undo", () => {
  it("removes ONLY my repost row; the original post is untouched", async () => {
    h.db.reposts = [{ user_id: "me", original_post_id: "p1" }, { user_id: "other", original_post_id: "p1" }, { user_id: "me", original_post_id: "p2" }];
    const { result } = renderHook(() => useRepostActions("post", "p1"), { wrapper: wrap(client()) });
    await act(async () => { await result.current.undoRepost(); });
    expect(h.db.reposts).toEqual([{ user_id: "other", original_post_id: "p1" }, { user_id: "me", original_post_id: "p2" }]);
    expect(h.db.posts).toHaveLength(1);
    const del = h.fake.calls.find((x) => x.op === "delete")!;
    expect(del.table).toBe("reposts");
    expect(del.filters).toEqual(expect.arrayContaining(["eq user_id=me", "eq original_post_id=p1"]));
  });
  it("undo drops the count and the 'Reposted' state straight away", async () => {
    h.fake.rpcs.repost_summary = () => [summary("p1", { repost_count: 3, reposted_by_me: true, recent: [{ id: "me", full_name: "Aditya Pandey", username: "aditya", avatar_url: null, caption: null, created_at: "2026-10-02T00:00:00Z" }] })];
    const both = renderHook(() => ({ info: useRepostInfo("post", "p1"), act: useRepostActions("post", "p1") }), { wrapper: wrap(client()) });
    await until(() => both.result.current.info.byMe);
    h.fake.rpcs.repost_summary = () => [summary("p1", { repost_count: 2, reposted_by_me: false })];
    await act(async () => { await both.result.current.act.undoRepost(); });
    await until(() => !both.result.current.info.byMe);
    expect(both.result.current.info.count).toBe(2);
  });
  it("a failed undo says so and restores the state", async () => {
    h.fake.rpcs.repost_summary = () => [summary("p1", { reposted_by_me: true })];
    const both = renderHook(() => ({ info: useRepostInfo("post", "p1"), act: useRepostActions("post", "p1") }), { wrapper: wrap(client()) });
    await until(() => both.result.current.info.byMe);
    h.fake.failNext["reposts:delete"] = "network error";
    await act(async () => { await both.result.current.act.undoRepost().catch(() => undefined); });
    await until(() => both.result.current.info.byMe);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", title: "Couldn't undo the repost" }));
  });
});

describe("a person's Reposts tab", () => {
  it("joins each repost to its ORIGINAL post or SeedShort, newest first, skipping originals you can no longer see", async () => {
    h.db.reposts = [
      { id: "r1", user_id: "u", original_post_id: "p1", original_short_id: null, caption: "first", created_at: "2026-10-01T00:00:00Z" },
      { id: "r2", user_id: "u", original_post_id: null, original_short_id: "s1", caption: null, created_at: "2026-10-03T00:00:00Z" },
      { id: "r3", user_id: "u", original_post_id: "gone", original_short_id: null, caption: null, created_at: "2026-10-02T00:00:00Z" },
    ];
    h.db.posts = [{ id: "p1", user_id: "orig", is_published: true }];
    h.db.shorts = [{ id: "s1", creator_id: "orig", title: "A short", is_published: true }];
    const { result } = renderHook(() => useUserReposts("u"), { wrapper: wrap(client()) });
    await until(() => !!result.current.data);
    expect(result.current.data!.map((r) => [r.kind, r.caption])).toEqual([["short", null], ["post", "first"]]);
    expect(result.current.data![1].post.id).toBe("p1");
  });
  it("only asks for that one person's reposts", async () => {
    renderHook(() => useUserReposts("u"), { wrapper: wrap(client()) });
    await sleep(30);
    expect(h.fake.calls.find((c) => c.table === "reposts")!.filters).toContain("eq user_id=u");
  });
});
