import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>, me: "me" as string | undefined, toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.me ? { id: h.me } : null }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { MUTUAL_KEY, PAGE_SIZE, PREVIEW_COUNT, mutualSummary, useMutualList, useMutualPreview, type MutualPerson } from "./useMutualConnections";
import { useConnections } from "./useConnections";

const P = (id: string, name: string | null = id, username: string | null = id.toLowerCase()): MutualPerson => ({ id, full_name: name, username, avatar_url: null, headline: `h-${id}` });
const withTotal = (people: MutualPerson[], total: number | string) => people.map((p) => ({ ...p, total_count: total }));
let client: QueryClient;
const wrap = () => ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
const rpcCalls = () => vi.mocked(h.fake.supabase.rpc).mock.calls.filter((c) => c[0] === "list_mutual_connections").map((c) => c[1] as Row);

beforeEach(() => { h.me = "me"; h.db = {}; h.fake = createFakeSupabase(h.db); h.toast.mockReset(); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });

describe("mutualSummary (the LinkedIn-style sentence)", () => {
  const ppl = [P("a", "Ana Lee"), P("b", "Ben Roy"), P("c", "Cy Day")];
  it("says nothing when there are none", () => expect(mutualSummary(0, [])).toBe(""));
  it("one", () => expect(mutualSummary(1, ppl.slice(0, 1))).toBe("Ana Lee is a mutual connection"));
  it("two", () => expect(mutualSummary(2, ppl.slice(0, 2))).toBe("Ana Lee and Ben Roy are mutual connections"));
  it("three: 'and 1 other' (singular)", () => expect(mutualSummary(3, ppl)).toBe("Ana Lee, Ben Roy and 1 other mutual connection"));
  it("many: 'and 26 other mutual connections'", () => expect(mutualSummary(28, ppl)).toBe("Ana Lee, Ben Roy and 26 other mutual connections"));
  it("falls back to @username, then to a generic name, when a name is missing", () => {
    expect(mutualSummary(2, [P("a", null, "ana"), P("b", "  ", null)])).toBe("@ana and A CONTRIVE8 member are mutual connections");
  });
  it("if the names did not arrive, it still says how many (never a blank or a wrong name)", () => {
    expect(mutualSummary(5, [])).toBe("5 mutual connections");
    expect(mutualSummary(1, [])).toBe("1 mutual connection");
    expect(mutualSummary(3, [P("a")])).toBe("3 mutual connections");
  });
});

describe("useMutualPreview", () => {
  it("asks the database for the owner's mutual connections: a few people and the total", async () => {
    h.fake.rpcs.list_mutual_connections = () => withTotal([P("a"), P("b"), P("c")], 28);
    const { result } = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(rpcCalls()).toEqual([{ _other: "them", _limit: PREVIEW_COUNT, _offset: 0 }]);
    expect(result.current.data!.total).toBe(28);
    expect(result.current.data!.people.map((p) => p.id)).toEqual(["a", "b", "c"]);
  });
  it("does ONE request (not a download of whole connection lists)", async () => {
    h.fake.rpcs.list_mutual_connections = () => withTotal([P("a")], 1);
    const { result } = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(vi.mocked(h.fake.supabase.rpc).mock.calls).toHaveLength(1);
  });
  it("strips the total off each person (the rest of the app only sees public profile fields)", async () => {
    h.fake.rpcs.list_mutual_connections = () => withTotal([P("a")], 3);
    const { result } = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(Object.keys(result.current.data!.people[0]).sort()).toEqual(["avatar_url", "full_name", "headline", "id", "username"]);
  });
  it("copes with the total arriving as text (a database bigint)", async () => {
    h.fake.rpcs.list_mutual_connections = () => withTotal([P("a")], "7");
    const { result } = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(result.current.data!.total).toBe(7);
  });
  it("no rows means a total of 0 (so the page shows no section)", async () => {
    h.fake.rpcs.list_mutual_connections = () => [];
    const { result } = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(result.current.data).toEqual({ total: 0, people: [] });
  });
  it("a database error becomes an error state, not a fake empty result", async () => {
    h.fake.rpcs.list_mutual_connections = () => { throw new Error("denied"); };
    const { result } = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await until(() => result.current.isError);
    expect(result.current.data).toBeUndefined();
  });
  it("is off for your own profile, when signed out, without an id, and when disabled", async () => {
    renderHook(() => useMutualPreview("me"), { wrapper: wrap() });
    renderHook(() => useMutualPreview(undefined), { wrapper: wrap() });
    renderHook(() => useMutualPreview("them", false), { wrapper: wrap() });
    h.me = undefined; renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    await sleep(30);
    expect(rpcCalls()).toEqual([]);
  });
  it("is cached per viewer AND per profile (two different profiles never share a result)", async () => {
    h.fake.rpcs.list_mutual_connections = (a?: Row) => withTotal([P(a?._other === "x" ? "from-x" : "from-y")], 1);
    const a = renderHook(() => useMutualPreview("x"), { wrapper: wrap() });
    const b = renderHook(() => useMutualPreview("y"), { wrapper: wrap() });
    await until(() => !!a.result.current.data && !!b.result.current.data);
    expect(a.result.current.data!.people[0].id).toBe("from-x");
    expect(b.result.current.data!.people[0].id).toBe("from-y");
  });
});

describe("useMutualList (the dialog)", () => {
  const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => P(`p${from + i}`));
  const server = (total: number) => (a?: Row) => { const off = Number(a?._offset), lim = Number(a?._limit); return withTotal(many(off, Math.max(Math.min(lim, total - off), 0)), total); };

  it("loads the first page, with the total", async () => {
    h.fake.rpcs.list_mutual_connections = server(70);
    const { result } = renderHook(() => useMutualList("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(rpcCalls()).toEqual([{ _other: "them", _limit: PAGE_SIZE, _offset: 0 }]);
    expect(result.current.data!.pages[0].total).toBe(70);
    expect(result.current.data!.pages[0].people).toHaveLength(PAGE_SIZE);
    expect(result.current.hasNextPage).toBe(true);
  });
  it("loads the next page from where the last one stopped, and ends at the total", async () => {
    h.fake.rpcs.list_mutual_connections = server(70);
    const { result } = renderHook(() => useMutualList("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    await act(async () => { await result.current.fetchNextPage(); });
    await until(() => result.current.data!.pages.length === 2);
    await act(async () => { await result.current.fetchNextPage(); });
    await until(() => result.current.data!.pages.length === 3);
    const ids = result.current.data!.pages.flatMap((p) => p.people.map((x) => x.id));
    expect(rpcCalls().map((c) => c._offset)).toEqual([0, 30, 60]);
    expect(ids).toHaveLength(70);
    expect(new Set(ids).size).toBe(70);
    expect(result.current.hasNextPage).toBe(false);
  });
  it("a short list needs no second page", async () => {
    h.fake.rpcs.list_mutual_connections = server(5);
    const { result } = renderHook(() => useMutualList("them"), { wrapper: wrap() });
    await until(() => !!result.current.data);
    expect(result.current.hasNextPage).toBe(false);
  });
  it("is not fetched at all until the dialog is open", async () => {
    h.fake.rpcs.list_mutual_connections = server(5);
    renderHook(() => useMutualList("them", false), { wrapper: wrap() });
    await sleep(30);
    expect(rpcCalls()).toEqual([]);
  });
  it("an error is reported and can be retried", async () => {
    let fail = true;
    h.fake.rpcs.list_mutual_connections = (a?: Row) => { if (fail) throw new Error("boom"); return server(2)(a); };
    const { result } = renderHook(() => useMutualList("them"), { wrapper: wrap() });
    await until(() => result.current.isError);
    fail = false;
    await act(async () => { await result.current.refetch(); });
    await until(() => !!result.current.data);
    expect(result.current.data!.pages[0].total).toBe(2);
  });
});

describe("the counts refresh when connections change", () => {
  it("invalidating the shared key refetches both the header preview and the dialog list", async () => {
    let total = 1;
    h.fake.rpcs.list_mutual_connections = () => withTotal([P("a")], total);
    const prev = renderHook(() => useMutualPreview("them"), { wrapper: wrap() });
    const list = renderHook(() => useMutualList("them"), { wrapper: wrap() });
    await until(() => !!prev.result.current.data && !!list.result.current.data);
    total = 2;
    await act(async () => { await client.invalidateQueries({ queryKey: [MUTUAL_KEY] }); });
    await until(() => prev.result.current.data!.total === 2 && list.result.current.data!.pages[0].total === 2);
  });
  it("ACCEPTING a request refreshes the mutual counts", async () => {
    h.fake.rpcs.accept_connection_request = () => null;
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useConnections(), { wrapper: wrap() });
    await act(async () => { await result.current.acceptRequest.mutateAsync("req-1"); });
    expect(spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))).toContain('["mutual"]');
  });
  it("REMOVING a connection refreshes the mutual counts", async () => {
    h.db.connections = [{ id: "c1", user_a: "me", user_b: "x" }];
    const spy = vi.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useConnections(), { wrapper: wrap() });
    await act(async () => { await result.current.removeConnection.mutateAsync("c1"); });
    expect(h.db.connections).toEqual([]);
    expect(spy.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey))).toContain('["mutual"]');
  });
});
