/**
 * THREE independent channels in the top bar and sidebar:
 *   My Network  = pending incoming connection requests
 *   Bell        = mentions / social activity
 *   Messages    = unread conversations
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView = vi.fn();

const h = vi.hoisted(() => ({
  bell: { notifications: [] as unknown[], unreadCount: 0, markAsRead: { mutate: vi.fn() }, isLoading: false, isError: false, hasMore: false, isFetchingMore: false, loadMore: vi.fn(), refetch: vi.fn(), markSeen: vi.fn() },
  network: { requests: [] as unknown[], total: 0 },
  unreadMessages: 0,
  openNotification: vi.fn(),
  signOut: vi.fn(),
  isMobile: false,
  role: "student" as string,
  requestBadge: 0,
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "dark", setTheme: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { full_name: "BuildZero", avatar_url: null, email: "buildzero@example.com" }, role: h.role, signOut: h.signOut }) }));
vi.mock("@/hooks/useBellFeed", () => ({ useBellFeed: () => h.bell }));
vi.mock("@/hooks/useNotificationNavigation", () => ({ useNotificationNavigation: () => h.openNotification }));
vi.mock("@/hooks/useNetwork", () => ({ useIncomingRequests: () => ({ ...h.network, isLoading: false, isError: false, busy: false, accept: vi.fn(), ignore: vi.fn(), refetch: vi.fn() }) }));
vi.mock("@/hooks/useUnreadMessages", () => ({ useUnreadMessages: () => ({ unreadCount: h.unreadMessages }) }));
vi.mock("@/hooks/useMentorRequestBadge", () => ({ useMentorRequestBadge: () => ({ pendingUnread: h.requestBadge, pending: h.requestBadge, isLoading: false, refetch: vi.fn() }) })); // the mentor "Mentees Requests" badge
vi.mock("@/hooks/usePlatformFeedback", () => ({ useMyFeedback: () => ({ data: [] }) })); // the sidebar's "My Feedback" unread badge
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => h.isMobile }));
vi.mock("@/components/ui/sidebar", async (orig) => {
  const actual = await orig<typeof import("@/components/ui/sidebar")>();
  return { ...actual, SidebarTrigger: () => <button aria-label="Toggle sidebar" /> };
});

import { DashboardHeader } from "./DashboardHeader";
import { DashboardSidebar } from "./DashboardSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";

let root: Root;
const mount = (ui: React.ReactNode) => { const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el); act(() => root.render(<MemoryRouter>{ui}</MemoryRouter>)); };
const body = () => document.body.textContent ?? "";
const all = (sel: string) => Array.from(document.body.querySelectorAll(sel)) as HTMLElement[];
const networkBtn = () => document.body.querySelector('button[aria-label^="My Network"]') as HTMLElement;
const bellBtn = () => document.body.querySelector('button[aria-label^="Notifications"]') as HTMLElement;
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => (el as HTMLElement).click()); };
const openMenu = (el: Element | null) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const badge = (btn: Element) => btn.querySelector('[role="status"]')?.textContent ?? null;

const note = (id: string, over: Record<string, unknown> = {}) => ({
  id, user_id: "me", type: "mention", title: "You were mentioned", message: "mentioned you in a post", snippet: "Great discussion about AI startups...",
  actor_id: "a", target_type: "post", target_id: "p1", is_read: false, created_at: new Date(Date.now() - 3 * 60_000).toISOString(),
  actor: { id: "a", full_name: "AlgoZenith", avatar_url: null }, ...over,
});

beforeEach(() => { vi.clearAllMocks(); h.isMobile = false; h.role = "student"; h.requestBadge = 0; document.body.innerHTML = ""; h.bell.notifications = []; h.bell.unreadCount = 0; h.network.requests = []; h.network.total = 0; h.unreadMessages = 0; });

describe("top navigation order", () => {
  it("Search -> Theme -> My Network -> Notifications", () => {
    mount(<DashboardHeader />);
    const theme = document.body.querySelector('button[aria-label="Toggle theme"]') as HTMLElement;
    const order = [theme, networkBtn(), bellBtn()];
    expect(order.every(Boolean)).toBe(true);
    for (let i = 0; i < order.length - 1; i++) {
      expect(order[i].compareDocumentPosition(order[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING, `button ${i} before ${i + 1}`).toBeTruthy();
    }
  });
});

describe("three independent badges", () => {
  it("each shows its OWN number: network 2, bell 5, messages 7 - nothing is added together", () => {
    h.network.total = 2; h.bell.unreadCount = 5; h.unreadMessages = 7;
    mount(<><DashboardHeader /><SidebarProvider><DashboardSidebar /></SidebarProvider></>);
    expect(badge(networkBtn())).toBe("2");
    expect(badge(bellBtn())).toBe("5");
    const messages = all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!;
    expect(messages.textContent).toContain("7");
  });
  it("connection requests do NOT move the bell or Messages", () => {
    h.network.total = 4;
    mount(<><DashboardHeader /><SidebarProvider><DashboardSidebar /></SidebarProvider></>);
    expect(badge(networkBtn())).toBe("4");
    expect(badge(bellBtn())).toBeNull();
    expect(all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!.textContent).not.toMatch(/\d/);
  });
  it("bell activity does NOT move My Network or Messages", () => {
    h.bell.unreadCount = 3;
    mount(<><DashboardHeader /><SidebarProvider><DashboardSidebar /></SidebarProvider></>);
    expect(badge(bellBtn())).toBe("3");
    expect(badge(networkBtn())).toBeNull();
    expect(all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!.textContent).not.toMatch(/\d/);
  });
  it("unread messages do NOT move the bell or My Network", () => {
    h.unreadMessages = 6;
    mount(<><DashboardHeader /><SidebarProvider><DashboardSidebar /></SidebarProvider></>);
    expect(badge(bellBtn())).toBeNull();
    expect(badge(networkBtn())).toBeNull();
    expect(all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!.textContent).toContain("6");
  });
  it("zero everywhere: no badges at all", () => {
    mount(<><DashboardHeader /><SidebarProvider><DashboardSidebar /></SidebarProvider></>);
    expect(badge(networkBtn())).toBeNull(); expect(badge(bellBtn())).toBeNull();
    expect(all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!.textContent).not.toMatch(/\d/);
  });
  it("the bell badge is a real number and caps at 99+", () => {
    h.bell.unreadCount = 120;
    mount(<DashboardHeader />);
    expect(badge(bellBtn())).toBe("99+");
    expect(bellBtn().getAttribute("aria-label")).toBe("Notifications, 120 unread");
  });
});

describe("the bell", () => {
  it("shows who mentioned you, what they said, and when - like a real notification", async () => {
    h.bell.notifications = [note("n1")]; h.bell.unreadCount = 1;
    mount(<DashboardHeader />);
    await openMenu(bellBtn());
    expect(body()).toContain("AlgoZenith");
    expect(body()).toContain("mentioned you in a post");
    expect(body()).toContain("“Great discussion about AI startups...”");
    expect(body()).toContain("3 minutes ago");
  });
  it("clicking a notification opens THAT notification (marks it read and goes to the post)", async () => {
    const n1 = note("n1"), n2 = note("n2", { message: "mentioned you in a comment" });
    h.bell.notifications = [n1, n2]; h.bell.unreadCount = 2;
    mount(<DashboardHeader />);
    await openMenu(bellBtn());
    await click(all('[role="menuitem"]').find((i) => i.textContent?.includes("in a comment")));
    expect(h.openNotification).toHaveBeenCalledTimes(1);
    expect(h.openNotification).toHaveBeenCalledWith(n2);
  });
  it("unread ones are marked, read ones are not", async () => {
    h.bell.notifications = [note("n1"), note("n2", { is_read: true })]; h.bell.unreadCount = 1;
    mount(<DashboardHeader />);
    await openMenu(bellBtn());
    expect(all('[role="menuitem"] [aria-label="Unread"]').length).toBe(1);
  });
  it("says '1 unread' / 'You're all caught up.' in the header", async () => {
    h.bell.notifications = [note("n1")]; h.bell.unreadCount = 1;
    mount(<DashboardHeader />);
    await openMenu(bellBtn());
    expect(body()).toContain("1 unread");
    document.body.innerHTML = ""; h.bell.unreadCount = 0; h.bell.notifications = [];
    mount(<DashboardHeader />);
    await openMenu(bellBtn());
    expect(body()).toContain("You're all caught up.");
  });
  it("never offers Accept / Decline: connection requests live in My Network", async () => {
    h.bell.notifications = [note("n1")]; h.bell.unreadCount = 1;
    mount(<DashboardHeader />);
    await openMenu(bellBtn());
    expect(all("button, [role='menuitem']").some((b) => /^(Accept|Decline|Ignore)$/.test(b.textContent?.trim() ?? ""))).toBe(false);
  });
});

describe("the Messages badge", () => {
  it("is the Messages count, not the bell's (the bell can be busy while Messages is empty)", () => {
    h.bell.unreadCount = 9; h.unreadMessages = 0;
    mount(<SidebarProvider><DashboardSidebar /></SidebarProvider>);
    expect(all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!.textContent).not.toMatch(/\d/);
  });
  it("shows 99+ for a huge number", () => {
    h.unreadMessages = 150;
    mount(<SidebarProvider><DashboardSidebar /></SidebarProvider>);
    expect(all("a").find((a) => a.getAttribute("href") === "/dashboard/messages")!.textContent).toContain("99+");
  });
});

// =====================================================================================================
// The top-right avatar / user menu is gone. Profile, Settings and Sign out live in the sidebar footer.
// =====================================================================================================
describe("the top-right avatar and its menu are removed", () => {
  const header = () => document.body.querySelector("header") as HTMLElement;
  const rightGroup = () => header().querySelector(":scope > div > div.gap-3") as HTMLElement;
  const headerButtons = () => Array.from(header().querySelectorAll("button")) as HTMLElement[];

  it("the notifications bell is the LAST control in the header (nothing after it)", () => {
    mount(<DashboardHeader />);
    const buttons = headerButtons();
    expect(buttons[buttons.length - 1]).toBe(bellBtn());
  });
  it("the header has exactly: sidebar toggle, (mobile) search, theme, My Network, notifications", () => {
    mount(<DashboardHeader />);
    const labels = headerButtons().map((b) => b.getAttribute("aria-label") ?? "(unlabelled)");
    expect(labels).toHaveLength(5);
    expect(labels[0]).toBe("Toggle sidebar");
    expect(labels[1]).toBe("Search"); // the small-screen search button (hidden from sm: up by CSS); it must have a name for screen readers
    expect(labels[2]).toBe("Toggle theme");
    expect(labels[3]).toMatch(/^My Network/);
    expect(labels[4]).toMatch(/^Notifications/);
  });
  it("there is no avatar anywhere in the header", () => {
    mount(<DashboardHeader />);
    expect(header().querySelectorAll('span[class*="rounded-full"][class*="overflow-hidden"]')).toHaveLength(0);
    expect(header().querySelector("img")).toBeNull();
    expect(header().textContent).not.toMatch(/BuildZero|BZ/);
  });
  it("the user's name, email and role are no longer shown in the header", () => {
    mount(<DashboardHeader />);
    expect(body()).not.toMatch(/BuildZero|buildzero@example\.com|student/i);
  });
  it("no Profile / Settings / Admin Dashboard / Sign out anywhere, even after opening every menu in the header", async () => {
    mount(<DashboardHeader />);
    await click(networkBtn());
    openMenu(bellBtn());
    await click(bellBtn());
    expect(body()).not.toMatch(/Sign out|Admin Dashboard/);
    expect(all("a").map((a) => a.getAttribute("href"))).not.toContain("/dashboard/profile");
    expect(all("a").map((a) => a.getAttribute("href"))).not.toContain("/dashboard/settings");
    expect(all("a").map((a) => a.getAttribute("href"))).not.toContain("/admin");
  });
  it("no empty space is left where the avatar was: the right-hand group ends with the bell and has no blank children", () => {
    mount(<DashboardHeader />);
    const kids = Array.from(rightGroup().children) as HTMLElement[];
    expect(kids).toHaveLength(4); // mobile search, theme, My Network, notifications
    expect(kids.every((k) => k.textContent !== "" || k.querySelector("svg"))).toBe(true);
    expect(kids[kids.length - 1]).toBe(bellBtn());
  });
  it("the header's own structure is unchanged: sidebar toggle, search, spacer for small screens, the right-hand group", () => {
    mount(<DashboardHeader />);
    const bar = header().firstElementChild as HTMLElement;
    expect(bar.className).toContain("h-16");
    expect(bar.className).toContain("px-6");
    expect(bar.className).toContain("gap-4");
    expect(bar.children).toHaveLength(4); // toggle, search, small-screen spacer, right-hand group
    expect(rightGroup().className).toContain("gap-3");
    expect(header().querySelector('input[placeholder="Search anything..."]')).toBeTruthy();
  });
  it("the badges on My Network and the bell still work (those icons are untouched)", () => {
    h.network.total = 2; h.bell.unreadCount = 5;
    mount(<DashboardHeader />);
    expect(badge(networkBtn())).toBe("2");
    expect(badge(bellBtn())).toBe("5");
  });
  it("on a small screen the header is the same (5 controls, bell last)", () => {
    h.isMobile = true;
    mount(<DashboardHeader />);
    const buttons = headerButtons();
    expect(buttons).toHaveLength(5);
    expect(buttons[buttons.length - 1]).toBe(bellBtn());
    expect(rightGroup().children).toHaveLength(4);
  });
  it("an admin sees the same header (Admin Dashboard was in the removed menu; admins never reach this page, see the route guard test)", () => {
    h.role = "admin";
    mount(<DashboardHeader />);
    expect(body()).not.toContain("Admin Dashboard");
    expect(headerButtons()).toHaveLength(5);
  });
});

describe("the sidebar's user section still provides the account actions", () => {
  const mountBoth = () => mount(<><DashboardHeader /><SidebarProvider><DashboardSidebar /></SidebarProvider></>);
  const hrefs = () => all("a").map((a) => a.getAttribute("href"));

  it("shows the user's name and role, and links to the profile", () => {
    mountBoth();
    const footer = all("a").find((a) => a.getAttribute("href") === "/dashboard/profile" && a.textContent?.includes("BuildZero"));
    expect(footer, "footer profile link").toBeTruthy();
    expect(footer!.textContent).toMatch(/student/i);
  });
  it("still offers My Profile and Settings", () => {
    mountBoth();
    expect(hrefs()).toContain("/dashboard/profile");
    expect(hrefs()).toContain("/dashboard/settings");
    expect(all("a").some((a) => a.textContent?.includes("My Profile"))).toBe(true);
    expect(all("a").some((a) => a.textContent?.includes("Settings"))).toBe(true);
  });
  it("Sign out (the logout button in the footer) still works", async () => {
    mountBoth();
    const logout = all("button").find((b) => b.querySelector("svg.lucide-log-out"));
    expect(logout, "logout button").toBeTruthy();
    expect(logout!.getAttribute("aria-label"), "an icon-only button needs a name").toBe("Sign out");
    await click(logout);
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
  it("the header has none of these, so each action exists exactly once on the page", () => {
    mountBoth();
    expect(all("a").filter((a) => a.getAttribute("href") === "/dashboard/settings")).toHaveLength(1);
    expect(all("button").filter((b) => b.querySelector("svg.lucide-log-out"))).toHaveLength(1);
  });
});

describe("the Mentees Requests badge (mentor sidebar)", () => {
  const requestsLink = () => document.body.querySelector('a[href="/dashboard/mentor/requests"]') as HTMLElement;
  const mount2 = () => mount(<SidebarProvider><DashboardSidebar /></SidebarProvider>);
  it("shows the real pending unread count next to Mentees Requests", () => {
    h.role = "mentor"; h.requestBadge = 2; mount2();
    const b = requestsLink().querySelector('[data-testid="requests-badge"]');
    expect(b?.textContent).toBe("2"); expect(b?.getAttribute("aria-label")).toBe("2 new requests");
  });
  it("singular label for one request", () => { h.role = "mentor"; h.requestBadge = 1; mount2(); expect(requestsLink().querySelector('[data-testid="requests-badge"]')?.getAttribute("aria-label")).toBe("1 new request"); });
  it("no badge at all when nothing is waiting", () => { h.role = "mentor"; h.requestBadge = 0; mount2(); expect(requestsLink().querySelector('[data-testid="requests-badge"]')).toBeNull(); });
  it("a huge number reads 99+", () => { h.role = "mentor"; h.requestBadge = 140; mount2(); expect(requestsLink().querySelector('[data-testid="requests-badge"]')?.textContent).toBe("99+"); });
  it("it does not move the Messages badge", () => { h.role = "mentor"; h.requestBadge = 3; h.unreadMessages = 0; mount2(); expect(document.body.querySelector('a[href="/dashboard/messages"] .bg-primary.text-xs')).toBeNull(); });
});
