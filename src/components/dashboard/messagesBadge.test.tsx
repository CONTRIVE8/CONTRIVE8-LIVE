/** The Messages item in the sidebar: a real message count, in expanded and collapsed mode, for student and mentor. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const h = vi.hoisted(() => ({ unread: 0, role: "student" as string }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { full_name: "Ann", avatar_url: null, email: "a@x.io" }, role: h.role, signOut: vi.fn() }) }));
vi.mock("@/hooks/useUnreadMessages", () => ({ useUnreadMessages: () => ({ unreadCount: h.unread }) }));
vi.mock("@/hooks/useMentorRequestBadge", () => ({ useMentorRequestBadge: () => ({ pendingUnread: 0, pending: 0, isLoading: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/usePlatformFeedback", () => ({ useMyFeedback: () => ({ data: [] }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { DashboardSidebar } from "./DashboardSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";

let root: Root;
const mount = (open: boolean) => { const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el); act(() => root.render(<MemoryRouter><SidebarProvider defaultOpen={open}><DashboardSidebar /></SidebarProvider></MemoryRouter>)); };
const messagesLink = () => Array.from(document.body.querySelectorAll("a")).find((a) => a.getAttribute("href") === "/dashboard/messages") as HTMLElement;
const expandedBadge = () => messagesLink().querySelector('[data-testid="messages-badge"]');
const collapsedBadge = () => messagesLink().querySelector('[data-testid="messages-badge-collapsed"]');
beforeEach(() => { document.body.innerHTML = ""; h.unread = 0; h.role = "student"; });
afterEach(() => { act(() => root?.unmount()); });

describe.each(["student", "mentor"])("%s sidebar", (role) => {
  beforeEach(() => { h.role = role; });
  it("no unread messages: no badge, expanded or collapsed", () => {
    mount(true); expect(expandedBadge()).toBeNull(); expect(collapsedBadge()).toBeNull();
    act(() => root.unmount()); document.body.innerHTML = "";
    mount(false); expect(expandedBadge()).toBeNull(); expect(collapsedBadge()).toBeNull();
  });
  it("1 unread message shows 1", () => { h.unread = 1; mount(true); expect(expandedBadge()!.textContent).toBe("1"); expect(expandedBadge()!.getAttribute("aria-label")).toBe("1 unread message"); });
  it("several show the real number", () => { h.unread = 12; mount(true); expect(expandedBadge()!.textContent).toBe("12"); expect(expandedBadge()!.getAttribute("aria-label")).toBe("12 unread messages"); });
  it("99 is shown as 99, more than 99 as 99+", () => {
    h.unread = 99; mount(true); expect(expandedBadge()!.textContent).toBe("99");
    act(() => root.unmount()); document.body.innerHTML = ""; h.unread = 100; mount(true); expect(expandedBadge()!.textContent).toBe("99+");
  });
  it("collapsed: the count sits on the icon (a number, not just a dot) and the text badge is not duplicated", () => {
    h.unread = 5; mount(false);
    expect(collapsedBadge()!.textContent).toBe("5");
    expect(expandedBadge()).toBeNull();
    expect(collapsedBadge()!.getAttribute("aria-label")).toBe("5 unread messages");
  });
  it("collapsed: more than 99 reads 99+", () => { h.unread = 250; mount(false); expect(collapsedBadge()!.textContent).toBe("99+"); });
  it("expanded: the badge is not drawn twice (no extra dot on the icon)", () => {
    h.unread = 3; mount(true);
    expect(collapsedBadge()).toBeNull();
    expect(messagesLink().querySelectorAll("span.bg-primary.w-2").length).toBe(0);
  });
});
