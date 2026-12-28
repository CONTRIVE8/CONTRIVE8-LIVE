/** MY NETWORK: incoming, pending requests only; instant, real Accept / Ignore. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>,
  acceptImpl: vi.fn(), declineImpl: vi.fn(), client: null as unknown as import("@tanstack/react-query").QueryClient,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));
vi.mock("@/hooks/useConnections", () => ({
  useConnections: () => ({ acceptRequest: { mutateAsync: h.acceptImpl, isPending: false }, declineRequest: { mutateAsync: h.declineImpl, isPending: false } }),
}));

import { useIncomingRequests } from "./useNetwork";

const req = (id: string, sender: string, receiver: string, status = "pending", at = "2026-10-01T10:00:00Z") => ({ id, sender_id: sender, receiver_id: receiver, status, created_at: at });
// each wrapper keeps ITS OWN client (a shared variable let hook trees from earlier tests latch onto a later test's client)
const wrap = () => { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); h.client = client; return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }

beforeEach(() => {
  vi.clearAllMocks();
  h.db = {
    connection_requests: [
      req("r1", "alice", "me", "pending", "2026-10-03T10:00:00Z"),
      req("r2", "bob", "me", "pending", "2026-10-02T10:00:00Z"),
      req("out1", "me", "carol"),                       // OUTGOING - not mine to answer
      req("acc1", "dave", "me", "accepted"),            // already accepted
      req("dec1", "erin", "me", "declined"),            // already ignored
      req("else1", "frank", "someone-else"),            // someone else's
    ],
    profiles: [
      { id: "alice", full_name: "Alice", username: "alice_a", avatar_url: null, headline: "Builder", email: "alice@secret.com", phone: "123" },
      { id: "bob", full_name: "Bob", username: "bob_b", avatar_url: null, headline: null, email: "bob@secret.com", phone: "456" },
    ],
  };
  h.fake = createFakeSupabase(h.db);
  const decide = (status: string) => async (id: string) => { const r = h.db.connection_requests.find((x) => x.id === id)!; r.status = status; };
  h.acceptImpl.mockImplementation(decide("accepted"));
  h.declineImpl.mockImplementation(decide("declined"));
});

describe("which requests appear", () => {
  it("only INCOMING + PENDING requests, newest first", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.requests.length > 0);
    expect(result.current.requests.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(result.current.total).toBe(2);
  });
  it("never counts outgoing, accepted, ignored or other people's requests", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total > 0);
    for (const id of ["out1", "acc1", "dec1", "else1"]) expect(result.current.requests.some((r) => r.id === id), id).toBe(false);
  });
  it("shows who each request is from (identity only - no email or phone)", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.requests.length > 0);
    const alice = result.current.requests[0].sender;
    expect(alice).toEqual({ id: "alice", full_name: "Alice", username: "alice_a", avatar_url: null, headline: "Builder" });
    expect(JSON.stringify(result.current.requests)).not.toMatch(/secret|123|456|email|phone/);
  });
  it("the total is exact even when only a few are shown", async () => {
    for (let i = 0; i < 12; i++) h.db.connection_requests.push(req(`bulk${i}`, `p${i}`, "me"));
    const { result } = renderHook(() => useIncomingRequests(5), { wrapper: wrap() });
    await until(() => result.current.total > 0);
    expect(result.current.requests.length).toBe(5);
    expect(result.current.total).toBe(14);
  });
  it("zero requests: an empty list and a zero total (the badge disappears)", async () => {
    h.db.connection_requests.length = 0;
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await sleep(40);
    expect(result.current.requests).toEqual([]);
    expect(result.current.total).toBe(0);
  });
});

describe("Ignore", () => {
  it("removes the request and lowers the count AT ONCE, then really declines it in the database", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total === 2);
    // Hold the write until React has rendered the optimistic cache notification.
    const decline = h.declineImpl.getMockImplementation()!;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    h.declineImpl.mockImplementationOnce(async (id: string) => { await pending; return decline(id); });
    let done: Promise<void>;
    await act(async () => { done = result.current.ignore("r1"); });
    await until(() => result.current.total === 1);
    expect(h.db.connection_requests.find((r) => r.id === "r1")!.status).toBe("pending");
    expect(result.current.requests.map((r) => r.id)).toEqual(["r2"]);
    expect(result.current.total).toBe(1);
    await act(async () => { release(); await done!; });
    expect(h.declineImpl).toHaveBeenCalledWith("r1");
    expect(h.db.connection_requests.find((r) => r.id === "r1")!.status).toBe("declined");
  });
  it("it does NOT create a connection", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total === 2);
    await act(async () => { await result.current.ignore("r1"); });
    expect(h.acceptImpl).not.toHaveBeenCalled();
    expect(h.db.connections ?? []).toEqual([]);
  });
  it("after a page refresh it is still gone (the database, not the screen, remembers)", async () => {
    const first = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => first.result.current.total === 2);
    await act(async () => { await first.result.current.ignore("r1"); });
    const afterRefresh = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => afterRefresh.result.current.requests.length > 0);
    expect(afterRefresh.result.current.requests.map((r) => r.id)).toEqual(["r2"]);
    expect(afterRefresh.result.current.total).toBe(1);
  });
});

describe("Accept", () => {
  it("removes the request at once and accepts it for real", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total === 2);
    await act(async () => { await result.current.accept("r2"); });
    expect(h.acceptImpl).toHaveBeenCalledWith("r2");
    expect(h.declineImpl).not.toHaveBeenCalled();
    expect(h.db.connection_requests.find((r) => r.id === "r2")!.status).toBe("accepted");
    await until(() => result.current.total === 1);
    expect(result.current.requests.map((r) => r.id)).toEqual(["r1"]);
  });
  it("refreshes everything that shows connection state or counts (profiles, Connections count, lists)", async () => {
    const wrapper = wrap();
    const spy = vi.spyOn(h.client, "invalidateQueries");
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper });
    await until(() => result.current.total === 2);
    await act(async () => { await result.current.accept("r1"); });
    const keys = spy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]);
    for (const k of ["incoming-requests", "connection-state", "profile-counts", "connection-list", "connections", "profile-page"]) expect(keys, k).toContain(k);
  });
  it("if the database refuses, the card comes BACK (and the count is restored)", async () => {
    h.acceptImpl.mockRejectedValue(new Error("Not authorized to accept this request"));
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total === 2);
    await act(async () => { await result.current.accept("r1"); });
    await until(() => result.current.total === 2);
    expect(result.current.requests.map((r) => r.id)).toEqual(["r1", "r2"]);
    expect(h.db.connection_requests.find((r) => r.id === "r1")!.status).toBe("pending");
  });
  it("answering in the popover (5) also updates the page (50)", async () => {
    const wrapper = wrap();
    const popover = renderHook(() => useIncomingRequests(5), { wrapper });
    const page = renderHook(() => useIncomingRequests(50), { wrapper });
    await until(() => popover.result.current.total === 2 && page.result.current.total === 2);
    await act(async () => { await popover.result.current.ignore("r1"); });
    // the page re-renders from the shared cache a moment after the popover's own update
    await until(() => page.result.current.total === 1 && popover.result.current.total === 1);
    expect(page.result.current.requests.map((r) => r.id)).toEqual(["r2"]);
    expect(popover.result.current.requests.map((r) => r.id)).toEqual(["r2"]);
  });
});

describe("live", () => {
  it("listens for new requests and answers, for THIS user's inbox only", async () => {
    renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await sleep();
    const ch = h.fake.channels.find((c) => c.topic.startsWith("network-me"))!;
    expect(ch.handlers.map((x) => x.event).sort()).toEqual(["INSERT", "UPDATE"]);
    for (const hd of ch.handlers) expect(hd.filter.filter).toBe("receiver_id=eq.me");
  });
  it("a request that arrives live raises the badge without a refresh", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total === 2);
    h.db.connection_requests.push(req("r9", "alice", "me", "pending", "2026-10-05T10:00:00Z"));
    await act(async () => { h.fake.fire("network-me", "INSERT"); });
    await until(() => result.current.total === 3);
    expect(result.current.requests[0].id).toBe("r9");
  });
  it("a request answered on another device disappears here live", async () => {
    const { result } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await until(() => result.current.total === 2);
    h.db.connection_requests.find((r) => r.id === "r1")!.status = "declined";
    await act(async () => { h.fake.fire("network-me", "UPDATE"); });
    await until(() => result.current.total === 1);
  });
  it("stops listening on unmount", async () => {
    const { unmount } = renderHook(() => useIncomingRequests(20), { wrapper: wrap() });
    await sleep(); unmount();
    expect(h.fake.channels.filter((c) => c.topic.startsWith("network-me")).every((c) => c.removed)).toBe(true);
  });
});
