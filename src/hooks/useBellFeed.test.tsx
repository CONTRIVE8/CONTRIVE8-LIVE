/** THE BELL PANEL: paging past the first few, seen-only removal, safe persistence, rollback, live updates. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useBellFeed, BELL_PAGE_SIZE } from "./useBellFeed";

const stamp = (i: number) => new Date(Date.UTC(2026, 9, 1, 0, 0, 0) + i * 60000).toISOString();
const n = (i: number, over: Row = {}) => ({ id: `n${String(i).padStart(3, "0")}`, user_id: "me", type: "mention", title: "t", message: `m${i}`, actor_id: "a", target_type: null, target_id: null, is_read: false, created_at: stamp(i), ...over });
const wrap = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
const ids = (r: { current: ReturnType<typeof useBellFeed> }) => r.current.notifications.map((x) => x.id);

beforeEach(() => {
  h.db = { notifications: Array.from({ length: 47 }, (_, i) => n(i + 1)) };
  h.db.notifications.push(n(100, { is_read: true }), n(101, { type: "message" }), n(102, { type: "connection_request" }), { ...n(103), user_id: "other" });
  h.fake = createFakeSupabase(h.db);
  h.fake.rpcs["mark_notifications_seen"] = (a) => { const want = (a?._ids as string[]) ?? []; let c = 0; h.db.notifications.forEach((r) => { if (want.includes(r.id as string) && r.user_id === "me" && !r.is_read) { r.is_read = true; c++; } }); return c; };
});
afterEach(() => vi.useRealTimers());

describe("seeing ALL notifications, not just the latest few", () => {
  it("loads a page, then the next ones - 47 unseen are all reachable, newest first, no repeats", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.notifications.length === BELL_PAGE_SIZE);
    expect(result.current.hasMore).toBe(true);
    expect(ids(result)[0]).toBe("n047");
    await act(async () => { result.current.loadMore(); });
    await until(() => result.current.notifications.length === 40);
    await act(async () => { result.current.loadMore(); });
    await until(() => result.current.notifications.length === 47);
    expect(result.current.hasMore).toBe(false);
    expect(new Set(ids(result)).size).toBe(47);
    expect(ids(result)[46]).toBe("n001");
  });
  it("only the person's own unread BELL notifications (no read ones, messages, connection requests or other people's)", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.notifications.length > 0);
    for (let i = 0; i < 3; i++) { await act(async () => { result.current.loadMore(); }); await sleep(20); }
    expect(ids(result)).not.toContain("n100");
    expect(ids(result)).not.toContain("n101");
    expect(ids(result)).not.toContain("n102");
    expect(ids(result)).not.toContain("n103");
  });
  it("the unread count is the exact total from the database (47), not the 20 loaded", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 47);
  });
  it("a notification created in the same instant as the last one on a page is not skipped", async () => {
    h.db.notifications = Array.from({ length: 25 }, (_, i) => n(i + 1, { created_at: stamp(1) }));
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.notifications.length === BELL_PAGE_SIZE);
    await act(async () => { result.current.loadMore(); });
    await until(() => result.current.notifications.length === 25);
    expect(new Set(ids(result)).size).toBe(25);
  });
  it("a database error is surfaced and can be retried", async () => {
    h.fake.failNext["notifications:select"] = "boom";
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.isError);
    expect(result.current.notifications).toEqual([]);
    await act(async () => { result.current.refetch(); });
    await until(() => result.current.notifications.length === BELL_PAGE_SIZE);
    expect(result.current.isError).toBe(false);
  });
});

describe("seen notifications are marked read, kept, and removed from the list", () => {
  it("marking 3 as seen: the badge drops 47 -> 44 at once, they leave the list once saved, and are stored as read (not deleted)", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 47 && result.current.notifications.length === BELL_PAGE_SIZE);
    await act(async () => { result.current.markSeen(["n047", "n046", "n045"]); });
    await until(() => result.current.unreadCount === 44);
    await until(() => !ids(result).includes("n047"));
    expect(ids(result)).toContain("n044");
    const stored = h.db.notifications.filter((r) => ["n047", "n046", "n045"].includes(r.id as string));
    expect(stored).toHaveLength(3);
    expect(stored.every((r) => r.is_read === true)).toBe(true);
  });
  it("unseen ones are untouched and still available (and still unread in the database)", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.notifications.length === BELL_PAGE_SIZE);
    await act(async () => { result.current.markSeen(["n047"]); });
    await until(() => !ids(result).includes("n047"));
    expect(h.db.notifications.filter((r) => r.user_id === "me" && r.type === "mention" && !r.is_read)).toHaveLength(46);
  });
  it("read notifications do not come back after a refresh (a brand-new session loads the list again)", async () => {
    const first = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => first.result.current.notifications.length === BELL_PAGE_SIZE);
    await act(async () => { first.result.current.markSeen(["n047", "n046"]); });
    await until(() => !ids(first.result).includes("n047"));
    const again = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => again.result.current.notifications.length === BELL_PAGE_SIZE);
    expect(ids(again.result)).not.toContain("n047");
    expect(ids(again.result)).not.toContain("n046");
    expect(ids(again.result)[0]).toBe("n045");
  });
  it("a failed save puts everything back: the notification stays, the badge returns", async () => {
    h.fake.rpcs["mark_notifications_seen"] = () => { throw new Error("offline"); };
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 47 && result.current.notifications.length === BELL_PAGE_SIZE);
    await act(async () => { result.current.markSeen(["n047"]); });
    await until(() => result.current.notifications.find((x) => x.id === "n047")?.is_read === false);
    await until(() => result.current.unreadCount === 47);
    expect(ids(result)).toContain("n047");
    expect(h.db.notifications.find((r) => r.id === "n047")!.is_read).toBe(false);
  });
  it("opening a notification marks that one read", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.notifications.length === BELL_PAGE_SIZE);
    await act(async () => { result.current.markAsRead.mutate("n030"); });
    await until(() => h.db.notifications.find((r) => r.id === "n030")!.is_read === true);
  });
  it("merely loading the list (opening the panel) marks nothing read", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.notifications.length === BELL_PAGE_SIZE);
    await sleep(50);
    expect(h.fake.supabase.rpc).not.toHaveBeenCalledWith("mark_notifications_seen", expect.anything());
    expect(h.db.notifications.filter((r) => r.user_id === "me" && r.type === "mention" && !r.is_read)).toHaveLength(47);
  });
});

describe("live", () => {
  it("a new notification (or a read on another device) refreshes the list and the count", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 47);
    h.db.notifications.push(n(200));
    await act(async () => { h.fake.fire("bell-feed-me", "INSERT"); });
    await until(() => result.current.unreadCount === 48 && ids(result)[0] === "n200");
    h.db.notifications.find((r) => r.id === "n200")!.is_read = true; // read in another tab
    await act(async () => { h.fake.fire("bell-feed-me", "UPDATE"); });
    await until(() => result.current.unreadCount === 47 && !ids(result).includes("n200"));
  });
  it("after reconnecting, anything missed while offline is picked up", async () => {
    const { result } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await until(() => result.current.unreadCount === 47);
    h.db.notifications.push(n(201));
    await act(async () => { h.fake.reconnect("bell-feed-me"); });
    await until(() => result.current.unreadCount === 48);
  });
  it("one subscription, removed on unmount", async () => {
    const { unmount } = renderHook(() => useBellFeed(), { wrapper: wrap() });
    await sleep();
    expect(h.fake.channels.filter((c) => c.topic.startsWith("bell-feed-me") && !c.removed)).toHaveLength(1);
    unmount();
    expect(h.fake.channels.filter((c) => c.topic.startsWith("bell-feed-me")).every((c) => c.removed)).toBe(true);
  });
});
