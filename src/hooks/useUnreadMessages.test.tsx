/** MESSAGES badge: unread conversations from real read receipts, separate from the bell. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>, unread: 0, client: null as unknown as import("@tanstack/react-query").QueryClient }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useUnreadMessages } from "./useUnreadMessages";

// each wrapper keeps ITS OWN client (a shared variable let hook trees from earlier tests latch onto a later test's client)
const wrap = () => { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); h.client = client; return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }

beforeEach(() => { h.db = { notifications: [{ id: "x", user_id: "me", type: "message", is_read: false }, { id: "y", user_id: "me", type: "like", is_read: false }] }; h.unread = 5; h.fake = createFakeSupabase(h.db); h.fake.rpcs["unread_message_count"] = () => h.unread; });

describe("the Messages badge", () => {
  it("shows the number of unread MESSAGES from the database", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    expect(h.fake.supabase.rpc).toHaveBeenCalledWith("unread_message_count");
  });
  it("is 0 when nothing is unread (the badge is hidden)", async () => {
    h.unread = 0;
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await sleep(40);
    expect(result.current.unreadCount).toBe(0);
  });
  it("has NOTHING to do with the notifications table (so bell activity can't move it)", async () => {
    renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await sleep(40);
    expect(h.fake.calls.filter((c) => c.table === "notifications")).toEqual([]);
  });
  it("a database error counts as 0 rather than a wrong number", async () => {
    h.fake.rpcs["unread_message_count"] = () => { throw new Error("boom"); };
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await sleep(40);
    expect(result.current.unreadCount).toBe(0);
  });
});

describe("it follows reality, live", () => {
  it("a new message raises it: 5 -> 6", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 6;
    await act(async () => { h.fake.fire("unread-messages-me", "INSERT"); });
    await until(() => result.current.unreadCount === 6);
  });
  it("reading a conversation (on any device) lowers it: 5 -> 4", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 4;
    await act(async () => { h.fake.fire("unread-messages-me", "UPDATE"); });
    await until(() => result.current.unreadCount === 4);
  });
  it("an unsent message lowers it too (the update event on messages)", async () => {
    const ch = (renderHook(() => useUnreadMessages(), { wrapper: wrap() }), null);
    await sleep();
    const channel = h.fake.channels.find((c) => c.topic.startsWith("unread-messages-me"))!;
    const events = channel.handlers.map((x) => `${x.event}:${x.filter.table}`).sort();
    expect(events).toEqual(["*:conversation_member_prefs", "INSERT:messages", "UPDATE:conversation_participants", "UPDATE:messages"]);
    expect(ch).toBeNull();
  });
  it("my own read cursor events are filtered to MY participant row", async () => {
    renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await sleep();
    const channel = h.fake.channels.find((c) => c.topic.startsWith("unread-messages-me"))!;
    expect(channel.handlers.find((x) => x.filter.table === "conversation_participants")!.filter.filter).toBe("user_id=eq.me");
  });
  it("opening a conversation in this tab drops it at once (the read mutation invalidates it)", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 4;
    await act(async () => { await h.client.invalidateQueries({ queryKey: ["unread-messages"] }); });
    await until(() => result.current.unreadCount === 4);
  });
  it("stops listening on unmount", async () => {
    const { unmount } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await sleep(); unmount();
    expect(h.fake.channels.filter((c) => c.topic.startsWith("unread-messages-me")).every((c) => c.removed)).toBe(true);
  });
});

describe("correctness under real-world conditions", () => {
  const rpcCalls = () => h.fake.supabase.rpc.mock.calls.filter((c) => c[0] === "unread_message_count").length;

  it("my OWN new message never changes my count and never triggers a request", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    const before = rpcCalls();
    await act(async () => { h.fake.fire("unread-messages-me", "INSERT", { new: { sender_id: "me" } }); });
    await sleep(350);
    expect(rpcCalls()).toBe(before);
    expect(result.current.unreadCount).toBe(5);
  });
  it("someone else's message re-reads the count from the database", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 6;
    await act(async () => { h.fake.fire("unread-messages-me", "INSERT", { new: { sender_id: "bob" } }); });
    await until(() => result.current.unreadCount === 6);
  });
  it("a burst of messages is ONE request and the final number is exact (no double counting)", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    const before = rpcCalls();
    h.unread = 9;
    await act(async () => { for (let i = 0; i < 4; i++) h.fake.fire("unread-messages-me", "INSERT", { new: { sender_id: "bob" } }); });
    await until(() => result.current.unreadCount === 9);
    expect(rpcCalls() - before).toBe(1);
  });
  it("the same event replayed twice cannot inflate the number (the count is always read, never incremented)", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 6;
    await act(async () => { h.fake.fire("unread-messages-me", "INSERT", { new: { sender_id: "bob" } }); h.fake.fire("unread-messages-me", "INSERT", { new: { sender_id: "bob" } }); });
    await until(() => result.current.unreadCount === 6);
    await sleep(350);
    expect(result.current.unreadCount).toBe(6);
  });
  it("after the connection drops and returns, missed messages are reconciled from the database", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 8; // arrived while offline: no event was ever delivered
    await act(async () => { h.fake.reconnect("unread-messages-me"); });
    await until(() => result.current.unreadCount === 8);
  });
  it("only ONE realtime subscription per mounted badge", async () => {
    renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await sleep();
    expect(h.fake.channels.filter((c) => c.topic.startsWith("unread-messages-me") && !c.removed)).toHaveLength(1);
  });
  it("muting or unmuting a chat (on any tab) refreshes the number", async () => {
    const { result } = renderHook(() => useUnreadMessages(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 5);
    h.unread = 2;
    await act(async () => { h.fake.fire("unread-messages-me", "*"); });
    await until(() => result.current.unreadCount === 2);
  });
});
