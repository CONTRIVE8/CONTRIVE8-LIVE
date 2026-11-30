/** The bell's full page: mentions and social activity only. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({
  bell: { notifications: [] as unknown[], isLoading: false, unreadCount: 0, markAsRead: { mutate: vi.fn() }, markAllAsRead: { mutate: vi.fn() }, deleteNotification: { mutate: vi.fn() } },
  open: vi.fn(),
}));
vi.mock("@/hooks/useNotifications", () => ({ useNotifications: () => h.bell }));
vi.mock("@/hooks/useNotificationNavigation", () => ({ useNotificationNavigation: () => h.open }));
vi.mock("framer-motion", () => ({ motion: { div: ({ children, ...rest }: { children: React.ReactNode }) => <div {...(rest as object)}>{children}</div> } }));

import Notifications from "./Notifications";

let root: Root;
const mount = () => { const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el); act(() => root.render(<MemoryRouter><Notifications /></MemoryRouter>)); };
const body = () => document.body.textContent ?? "";
const buttons = () => Array.from(document.body.querySelectorAll("button")) as HTMLButtonElement[];
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); };

const note = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "me", type: "mention", title: "You were mentioned", message: "mentioned you in a post", snippet: "Great discussion about AI startups...",
  actor_id: "a", target_type: "post", target_id: "p1", is_read: false, created_at: new Date().toISOString(), actor: { id: "a", full_name: "AlgoZenith", avatar_url: null }, ...over,
});

beforeEach(() => { vi.clearAllMocks(); document.body.innerHTML = ""; Object.assign(h.bell, { notifications: [], isLoading: false, unreadCount: 0 }); });

describe("Notifications page", () => {
  it("shows who mentioned you, the wording and the preview", () => {
    h.bell.notifications = [note("n1")]; h.bell.unreadCount = 1;
    mount();
    expect(body()).toContain("AlgoZenith"); expect(body()).toContain("mentioned you in a post");
    expect(body()).toContain("“Great discussion about AI startups...”");
  });
  it("clicking a notification opens it (marks it read and goes to what it is about)", async () => {
    const n = note("n1"); h.bell.notifications = [n]; h.bell.unreadCount = 1;
    mount();
    await click(buttons().find((b) => b.textContent?.includes("mentioned you in a post")));
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.open).toHaveBeenCalledWith(n);
  });
  it("has NO connection-request Accept / Decline: those live in My Network", () => {
    h.bell.notifications = [note("n1", { type: "like", message: "sent you a connection request" })]; h.bell.unreadCount = 1;
    mount();
    expect(buttons().some((b) => /^(Accept|Decline|Ignore)$/.test(b.textContent?.trim() ?? ""))).toBe(false);
  });
  it("'Mark all read' appears only when something is unread, and calls the bell-only action", async () => {
    h.bell.notifications = [note("n1")]; h.bell.unreadCount = 1;
    mount();
    await click(buttons().find((b) => b.textContent?.includes("Mark all read")));
    expect(h.bell.markAllAsRead.mutate).toHaveBeenCalledTimes(1);
    document.body.innerHTML = ""; h.bell.unreadCount = 0; mount();
    expect(buttons().some((b) => b.textContent?.includes("Mark all read"))).toBe(false);
  });
  it("a notification can be deleted", async () => {
    h.bell.notifications = [note("n1")];
    mount();
    await click(buttons().find((b) => b.querySelector("svg.lucide-trash2, svg.lucide-trash-2")));
    expect(h.bell.deleteNotification.mutate).toHaveBeenCalledWith("n1");
  });
  it("empty: 'You're all caught up.'", () => {
    mount();
    expect(body()).toContain("You're all caught up.");
  });
  it("shows the unread count next to the title", () => {
    h.bell.notifications = [note("n1"), note("n2")]; h.bell.unreadCount = 2;
    mount();
    expect(body()).toContain("Notifications2");
  });

  it("the actor's photo opens their canonical @username profile", () => {
    h.bell.notifications = [note("n1", { actor: { id: "a", full_name: "AlgoZenith", username: "algo", avatar_url: null } })];
    mount();
    const links = Array.from(document.body.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(links).toContain("/dashboard/profile/@algo");
    expect(links).not.toContain("/dashboard/user/a");
  });
  it("...and falls back to the id address when the actor has no username", () => {
    h.bell.notifications = [note("n1")];
    mount();
    expect(Array.from(document.body.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toContain("/dashboard/user/a");
  });
});
