/** The bell panel as a person uses it: scrollable list, fixed header, notifications leave only after being SEEN. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";
import { FakeIO } from "@/test/fakeIntersection";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>, open: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, refreshAuth: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));
vi.mock("@/hooks/useNotificationNavigation", () => ({ useNotificationNavigation: () => h.open }));

import { NotificationBell } from "./NotificationBell";

const stamp = (i: number) => new Date(Date.UTC(2026, 9, 1) + i * 60000).toISOString();
const n = (i: number, over: Row = {}) => ({ id: `n${String(i).padStart(3, "0")}`, user_id: "me", type: "mention", title: "t", message: `did thing ${i}`, actor_id: "a", is_read: false, created_at: stamp(i), ...over });
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2500) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(10); } }
const bellBtn = () => document.body.querySelector('button[aria-label^="Notifications"]') as HTMLElement;
const list = () => document.body.querySelector('[data-testid="bell-list"]') as HTMLElement | null;
const item = (id: string) => document.body.querySelector(`[data-seen-id="${id}"]`) as HTMLElement | null;
const mount = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); render(<QueryClientProvider client={c}><MemoryRouter><NotificationBell /></MemoryRouter></QueryClientProvider>); };
const openPanel = async () => { fireEvent.pointerDown(bellBtn()); await until(() => !!list()); };
const seenRpcs = () => h.fake.supabase.rpc.mock.calls.filter((c) => c[0] === "mark_notifications_seen");

beforeEach(() => {
  FakeIO.install();
  h.db = { notifications: Array.from({ length: 30 }, (_, i) => n(i + 1)) };
  h.fake = createFakeSupabase(h.db);
  h.fake.rpcs["mark_notifications_seen"] = (a) => { const want = (a?._ids as string[]) ?? []; h.db.notifications.forEach((r) => { if (want.includes(r.id as string)) r.is_read = true; }); return want.length; };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the panel", () => {
  it("shows the real unread count on the bell and in the fixed header", async () => {
    mount();
    await until(() => bellBtn().getAttribute("aria-label") === "Notifications, 30 unread");
    await openPanel();
    expect(document.body.textContent).toContain("30 unread");
  });
  it("the list scrolls by itself (fixed height, own scrollbar) while header and footer link stay outside it", async () => {
    mount(); await openPanel();
    await until(() => !!item("n030"));
    expect(list()!.className).toContain("overflow-y-auto");
    const content = list()!.parentElement!;
    expect(content.className).toContain("max-h-");        // never taller than the screen
    expect(content.className).toContain("flex-col");
    expect(list()!.contains(document.body.querySelector("a[href='/dashboard/notifications']"))).toBe(false);
    expect(list()!.contains(screen.getByText("Notifications"))).toBe(false);
  });
  it("shows more than the old 5: a full page of 20 is listed", async () => {
    mount(); await openPanel();
    await until(() => document.body.querySelectorAll("[data-seen-id]").length === 20);
  });
  it("Load more brings in the rest", async () => {
    mount(); await openPanel();
    await until(() => !!screen.queryByText("Load more"));
    fireEvent.click(screen.getByText("Load more"));
    await until(() => document.body.querySelectorAll("[data-seen-id]").length === 30);
    expect(screen.queryByText("Load more")).toBeNull();
  });
  it("empty state", async () => {
    h.db.notifications = [];
    mount(); await openPanel();
    await until(() => document.body.textContent!.includes("You're all caught up."));
  });
  it("error state with a retry that works", async () => {
    h.fake.failNext["notifications:select"] = "boom";
    mount(); await openPanel();
    await until(() => !!screen.queryByText("Try again"));
    fireEvent.click(screen.getByText("Try again"));
    await until(() => !!item("n030"));
  });
});

describe("only what was SEEN is read", () => {
  it("opening the panel does not read anything by itself", async () => {
    mount(); await openPanel();
    await until(() => !!item("n030"));
    await sleep(1600); // longer than the dwell time
    expect(seenRpcs()).toHaveLength(0);
    expect(h.db.notifications.every((r) => !r.is_read)).toBe(true);
  });
  it("an item that scrolls past too fast is not read", async () => {
    mount(); await openPanel(); await until(() => !!item("n030"));
    FakeIO.show((el) => (el as HTMLElement).dataset.seenId === "n030");
    await sleep(300);
    FakeIO.hide((el) => (el as HTMLElement).dataset.seenId === "n030");
    await sleep(1500);
    expect(seenRpcs()).toHaveLength(0);
  });
  it("an item only partly in view is not read", async () => {
    mount(); await openPanel(); await until(() => !!item("n030"));
    FakeIO.show((el) => (el as HTMLElement).dataset.seenId === "n030", 0.3);
    await sleep(1700);
    expect(seenRpcs()).toHaveLength(0);
  });
  it("items that stay in view are read, saved, removed from the list, and the badge drops", async () => {
    mount(); await openPanel(); await until(() => !!item("n030"));
    const visible = new Set(["n030", "n029", "n028"]);
    FakeIO.show((el) => visible.has((el as HTMLElement).dataset.seenId!));
    await until(() => seenRpcs().length === 1, 3000);
    expect((seenRpcs()[0][1] as { _ids: string[] })._ids.sort()).toEqual(["n028", "n029", "n030"]);  // together, in one request
    await until(() => !item("n030") && !item("n029") && !item("n028"));
    expect(item("n027")).not.toBeNull();                                                  // the ones below were never seen: still there
    await until(() => bellBtn().getAttribute("aria-label") === "Notifications, 27 unread");
    expect(h.db.notifications.filter((r) => r.is_read).map((r) => r.id).sort()).toEqual(["n028", "n029", "n030"]); // kept, as read
  });
  it("closing the panel before seeing everything keeps the rest, and they are still there when reopened", async () => {
    mount(); await openPanel(); await until(() => !!item("n030"));
    FakeIO.show((el) => (el as HTMLElement).dataset.seenId === "n030");
    await sleep(100);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await until(() => !list());
    await sleep(1600);
    expect(seenRpcs()).toHaveLength(0);   // closed before the dwell time: nothing was read
    await openPanel();
    await until(() => !!item("n030"));
    expect(document.body.querySelectorAll("[data-seen-id]").length).toBe(20);
  });
  it("a notification the person opens is marked read through the normal open handler", async () => {
    mount(); await openPanel(); await until(() => !!item("n030"));
    fireEvent.click(item("n030")!);
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.open.mock.calls[0][0].id).toBe("n030");
  });
  it("nothing is read while the tab is hidden", async () => {
    mount(); await openPanel(); await until(() => !!item("n030"));
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      FakeIO.show((el) => (el as HTMLElement).dataset.seenId === "n030");
      await sleep(1700);
      expect(seenRpcs()).toHaveLength(0);
    } finally { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); }
  });
});
