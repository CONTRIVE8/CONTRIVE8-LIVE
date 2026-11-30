/** THE BELL: only mentions and social activity; exact count; instant read state; live updates. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useNotifications } from "./useNotifications";

const n = (id: string, type: string, over: Row = {}) => ({ id, user_id: "me", type, title: type, message: null, actor_id: "a", target_type: null, target_id: null, is_read: false, created_at: `2026-10-0${(Number(id.replace(/\D/g, "")) % 9) + 1}T10:00:00Z`, ...over });
const wrap = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }

beforeEach(() => {
  h.db = {
    notifications: [
      n("m1", "mention"), n("l1", "like"), n("c1", "comment"),
      n("msg1", "message"), n("msg2", "message"), n("cr1", "connection_request"), n("ca1", "connection_accepted"),
      n("read1", "mention", { is_read: true }),
      { ...n("other1", "mention"), user_id: "someone-else" },
    ],
  };
  h.fake = createFakeSupabase(h.db);
});

describe("the bell shows only bell notifications", () => {
  it("lists mentions and social activity - never messages or connection requests", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.notifications.length > 0);
    expect(result.current.notifications.map((x) => x.id).sort()).toEqual(["c1", "l1", "m1", "read1"]);
  });
  it("counts only UNREAD bell notifications: 3 (not the 7 unread of every kind)", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount > 0);
    expect(result.current.unreadCount).toBe(3);
  });
  it("never includes someone else's notifications", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.notifications.length > 0);
    expect(result.current.notifications.some((x) => x.id === "other1")).toBe(false);
  });
  it("the count is exact even when more than 50 are unread (not 'unread among the 50 loaded')", async () => {
    for (let i = 0; i < 70; i++) h.db.notifications.push(n(`bulk${i}`, "like"));
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount > 0);
    expect(result.current.unreadCount).toBe(73);
    expect(result.current.notifications.length).toBe(50);
  });
});

describe("opening a notification", () => {
  it("marks ONLY that notification read, and the badge drops at once: 3 -> 2", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    await act(async () => { result.current.markAsRead.mutate("m1"); });
    expect(result.current.unreadCount).toBe(2); // instantly, before the server answers
    await until(() => h.db.notifications.find((x) => x.id === "m1")!.is_read === true);
    expect(h.db.notifications.find((x) => x.id === "l1")!.is_read).toBe(false);
    expect(h.db.notifications.find((x) => x.id === "msg1")!.is_read).toBe(false); // unrelated ones untouched
    await until(() => result.current.unreadCount === 2);
  });
  it("only ever updates YOUR notification (the write is scoped to your user id)", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    await act(async () => { result.current.markAsRead.mutate("other1"); });
    await sleep(30);
    expect(h.db.notifications.find((x) => x.id === "other1")!.is_read).toBe(false);
    const write = h.fake.calls.find((c) => c.table === "notifications" && c.op === "update")!;
    expect(write.filters).toContain("eq user_id=me");
  });
  it("opening an already-read notification doesn't change the count", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    await act(async () => { result.current.markAsRead.mutate("read1"); });
    await sleep(30);
    expect(result.current.unreadCount).toBe(3);
  });
  it("if saving fails, the badge goes back (it never lies)", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    h.fake.failNext["notifications:update"] = "network down";
    await act(async () => { result.current.markAsRead.mutate("m1"); });
    await until(() => result.current.unreadCount === 3 && result.current.notifications.find((x) => x.id === "m1")?.is_read === false);
    expect(h.db.notifications.find((x) => x.id === "m1")!.is_read).toBe(false);
  });
  it("'Mark all read' clears the bell but never touches messages or connection requests", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    await act(async () => { result.current.markAllAsRead.mutate(); });
    await until(() => result.current.unreadCount === 0);
    for (const id of ["m1", "l1", "c1"]) expect(h.db.notifications.find((x) => x.id === id)!.is_read).toBe(true);
    for (const id of ["msg1", "msg2", "cr1", "ca1", "other1"]) expect(h.db.notifications.find((x) => x.id === id)!.is_read, id).toBe(false);
  });
});

describe("a refresh keeps the right state (it comes from the database, not the screen)", () => {
  it("a notification read before 'refreshing' is still read afterwards", async () => {
    const first = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => first.result.current.unreadCount === 3);
    await act(async () => { first.result.current.markAsRead.mutate("m1"); });
    await until(() => h.db.notifications.find((x) => x.id === "m1")!.is_read === true);
    const second = renderHook(() => useNotifications(), { wrapper: wrap() }); // a fresh page load
    await until(() => second.result.current.notifications.length > 0);
    expect(second.result.current.unreadCount).toBe(2);
    expect(second.result.current.notifications.find((x) => x.id === "m1")!.is_read).toBe(true);
  });
});

describe("live updates", () => {
  it("listens for new notifications AND read-state changes, for this user only", async () => {
    renderHook(() => useNotifications(), { wrapper: wrap() });
    await sleep();
    const ch = h.fake.channels.find((c) => c.topic.startsWith("bell-me"))!;
    expect(ch).toBeTruthy();
    expect(ch.handlers.map((x) => x.event).sort()).toEqual(["INSERT", "UPDATE"]);
    for (const hd of ch.handlers) expect(hd.filter.filter).toBe("user_id=eq.me");
  });
  it("a new mention arriving live raises the badge without a refresh", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    h.db.notifications.push(n("new1", "mention", { id: "new1" }));
    await act(async () => { h.fake.fire("bell-me", "INSERT"); });
    await until(() => result.current.unreadCount === 4);
  });
  it("a read made on another device updates this one live", async () => {
    const { result } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 3);
    h.db.notifications.find((x) => x.id === "l1")!.is_read = true;
    await act(async () => { h.fake.fire("bell-me", "UPDATE"); });
    await until(() => result.current.unreadCount === 2);
  });
  it("stops listening when it unmounts", async () => {
    const { unmount } = renderHook(() => useNotifications(), { wrapper: wrap() });
    await sleep();
    unmount();
    expect(h.fake.channels.filter((c) => c.topic.startsWith("bell-me")).every((c) => c.removed)).toBe(true);
  });
  it("two components using the bell at once each get their OWN channel (no clash)", async () => {
    renderHook(() => useNotifications(), { wrapper: wrap() });
    renderHook(() => useNotifications(), { wrapper: wrap() });
    await sleep();
    const topics = h.fake.channels.filter((c) => c.topic.startsWith("bell-me")).map((c) => c.topic);
    expect(new Set(topics).size).toBe(topics.length);
  });
});
