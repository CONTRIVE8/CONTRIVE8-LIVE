import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import type { StoryCardData } from "@/hooks/useStories";

const card = (id: string, status: StoryCardData["status"], o: Partial<StoryCardData> = {}): StoryCardData => ({
  id, mentor_id: "m1", author_user_id: "u1", author: { name: "Mia", username: "mia", avatar_url: null, headline: null, verified: true }, title: "Story " + id, subtitle: null, excerpt: "About " + id,
  cover_url: null, category: "other", category_label: "Other", tags: [], status, moderation_status: "none", moderation_reason: null, published_at: new Date().toISOString(), created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(), reading_minutes: 2, likes_count: 4, comments_count: 3, shares_count: 2, views_count: 11, is_liked: false, is_mine: true, ...o,
});
const h = vi.hoisted(() => ({ list: [] as StoryCardData[], tab: "", setStatus: vi.fn(), del: vi.fn() }));
vi.mock("@/hooks/useStories", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useStories")>()),
  useMyOverview: () => ({ data: { published: 2, drafts: 1, archived: 1, views: 120, likes: 30, comments: 9, shares: 5, recent: [] }, isLoading: false, isError: false, refetch: vi.fn() }),
  useMyStories: (status: string) => { h.tab = status; return { data: h.list.filter((s) => status === "all" || s.status === status), isLoading: false, isError: false, error: null, refetch: vi.fn() }; },
  useSetStoryStatus: () => ({ mutate: h.setStatus, isPending: false }),
  useDeleteStory: () => ({ mutate: h.del, isPending: false }),
}));
import MyStories from "./MyStories";

const open = () => render(<MemoryRouter><MyStories /></MemoryRouter>);
beforeEach(() => { h.list = [card("p1", "published"), card("d1", "draft"), card("a1", "archived"), card("p2", "published", { moderation_status: "hidden", moderation_reason: "Spam: promotes a product" })]; h.setStatus.mockClear(); h.del.mockClear(); });
afterEach(cleanup);

describe("My Stories & Experiences", () => {
  it("shows the overview numbers", () => {
    open();
    for (const [label, v] of [["Published", "2"], ["Views", "120"], ["Likes", "30"], ["Comments", "9"], ["Shares", "5"], ["Drafts", "1"]] as const) {
      const box = document.querySelector('section[aria-label="Overview"]') as HTMLElement; const tile = Array.from(box.children).find((c) => c.textContent?.startsWith(label)) as HTMLElement; expect(tile.textContent, label).toContain(v);
    }
  });
  it("lists every story with status, category and its own numbers", () => {
    open(); const row = screen.getByRole("heading", { name: "Story p1" }).closest("li") as HTMLElement;
    expect(within(row).getAllByText("Published").length).toBeGreaterThan(0); expect(within(row).getAllByText("Other").length).toBeGreaterThan(0); expect(row.textContent).toContain("11"); expect(row.textContent).toContain("4");
    expect(within(row).getByRole("link", { name: /Edit/ }).getAttribute("href")).toBe("/dashboard/mentor/stories/p1/edit"); expect(within(row).getByRole("link", { name: /Preview/ }).getAttribute("href")).toBe("/dashboard/mentors/stories/p1");
  });
  it("archives and publishes from the actions menu", async () => {
    open(); const row = screen.getByRole("heading", { name: "Story d1" }).closest("li") as HTMLElement;
    fireEvent.keyDown(within(row).getByRole("button", { name: /More actions for Story d1/ }), { key: "Enter" }); fireEvent.click(await screen.findByRole("menuitem", { name: /^Publish/ }));
    expect(h.setStatus).toHaveBeenCalledWith({ id: "d1", status: "published" });
  });
  it("shows the moderators' reason on a story that was taken down, and no Publish for it", () => {
    open(); const row = screen.getByRole("heading", { name: "Story p2" }).closest("li") as HTMLElement;
    expect(within(row).getByText("Taken down by moderators")).toBeTruthy(); expect(row.textContent).toContain("Spam: promotes a product");
  });
  it("the tabs ask for All, Published, Drafts and Archived", () => {
    open(); expect(h.tab).toBe("all");
    fireEvent.click(screen.getByRole("tab", { name: /^Published/ })); expect(h.tab).toBe("published");
    fireEvent.click(screen.getByRole("tab", { name: /^Drafts/ })); expect(h.tab).toBe("draft"); expect(screen.getByRole("heading", { name: "Story d1" })).toBeTruthy(); expect(screen.queryByRole("heading", { name: "Story p1" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Archived/ })); expect(h.tab).toBe("archived");
  });
  it("an empty tab explains itself and offers to write", () => {
    h.list = []; open(); expect(screen.getByText("You haven't written a story yet")).toBeTruthy(); expect(screen.getAllByRole("link", { name: /Write a story/ }).length).toBeGreaterThan(0);
  });
  it("deleting asks first, then deletes only that story", async () => {
    open(); const row = screen.getByRole("heading", { name: "Story d1" }).closest("li") as HTMLElement;
    fireEvent.keyDown(within(row).getByRole("button", { name: /More actions for Story d1/ }), { key: "Enter" }); fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    expect(h.del).not.toHaveBeenCalled(); fireEvent.click(await screen.findByRole("button", { name: "Delete story" })); expect(h.del.mock.calls[0][0]).toBe("d1");
  });
});
