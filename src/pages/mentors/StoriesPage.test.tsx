import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import type { StoryCardData } from "@/hooks/useStories";

const card = (id: string, o: Partial<StoryCardData> = {}): StoryCardData => ({
  id, mentor_id: "m" + id, author_user_id: "au" + id, author: { name: "Mia Mentor", username: "mia", avatar_url: null, headline: "Founder, ex-Stripe", verified: true },
  title: "Story " + id, subtitle: null, excerpt: "An excerpt for " + id, cover_url: null, category: "startup-journey", category_label: "Startup Journey", tags: ["hiring"], status: "published",
  moderation_status: "none", moderation_reason: null, published_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), reading_minutes: 4,
  likes_count: 5, comments_count: 2, shares_count: 1, views_count: 9, is_liked: false, is_mine: false, ...o,
});
const h = vi.hoisted(() => ({ items: [] as StoryCardData[], loading: false, error: false, hasNext: false, refresh: vi.fn(), calls: [] as unknown[], fetchNext: vi.fn(), asOf: "2026-11-03T10:00:00.000Z", role: "student" }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ role: h.role, user: { id: "u1" } }) }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: ({ targetUserId }: { targetUserId: string }) => <button>Connect {targetUserId}</button> }));
vi.mock("@/hooks/useConnections", () => ({ useConnections: () => ({ connections: [] }) }));
vi.mock("@/hooks/useStories", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useStories")>()),
  useFeedVisit: () => ({ asOf: h.asOf, refresh: h.refresh }),
  useStoryCategories: () => ({ data: [{ slug: "startup-journey", label: "Startup Journey" }, { slug: "career-guidance", label: "Career Guidance" }] }),
  useStoryFeed: (f: unknown, asOf: string) => { h.calls.push({ f, asOf }); return { items: h.items, isLoading: h.loading, isError: h.error, isFetching: false, isFetchingNextPage: false, hasNextPage: h.hasNext, fetchNextPage: h.fetchNext, refetch: vi.fn() }; },
  useToggleStoryLike: () => ({ mutate: vi.fn(), isPending: false }),
  useShareStory: () => ({ mutate: vi.fn() }),
}));
import StoriesPage from "./StoriesPage";

const open = () => render(<MemoryRouter><StoriesPage /></MemoryRouter>);
beforeEach(() => { h.items = [card("1"), card("2", { title: "Second story", is_liked: true, likes_count: 8 })]; h.loading = false; h.error = false; h.hasNext = false; h.calls = []; h.role = "student"; vi.clearAllMocks(); });
afterEach(cleanup);

describe("Stories & Experiences feed", () => {
  it("shows each story with its author, verified mark, category, reading time and counts", () => {
    open();
    const first = screen.getByRole("heading", { name: "Story 1" }).closest("article") as HTMLElement;
    expect(within(first).getByText("Mia Mentor")).toBeTruthy(); expect(within(first).getByLabelText("Verified mentor")).toBeTruthy(); expect(within(first).getByText(/Founder, ex-Stripe/)).toBeTruthy();
    expect(within(first).getAllByText("Startup Journey").length).toBeGreaterThan(0); expect(within(first).getByText("4 min read")).toBeTruthy(); expect(within(first).getByText("An excerpt for 1")).toBeTruthy();
    expect(within(first).getByRole("button", { name: /Like this story \(5 likes\)/ })).toBeTruthy(); expect(within(first).getByRole("link", { name: /2 comments/ })).toBeTruthy();
    expect(within(first).getByRole("button", { name: /Share this story \(1 shares\)/ })).toBeTruthy();
    expect(within(first).getByText(/Connect au1/)).toBeTruthy(); expect(within(first).getByRole("link", { name: /Read more/ }).getAttribute("href")).toBe("/dashboard/mentors/stories/1");
    expect(within(first).getByRole("link", { name: /Open Mia Mentor's mentor profile/ }).getAttribute("href")).toBe("/dashboard/mentor/m1");
  });
  it("a story you already liked shows as liked", () => { open(); expect(screen.getByRole("button", { name: /Unlike this story \(8 likes\)/ }).getAttribute("aria-pressed")).toBe("true"); });
  it("your own story offers Manage instead of Connect", () => { h.items = [card("9", { is_mine: true })]; open(); expect(screen.getByRole("link", { name: /Manage/ }).getAttribute("href")).toBe("/dashboard/mentor/stories"); expect(screen.queryByText(/Connect au9/)).toBeNull(); });
  it("asks for the feed as of this visit, and the Refresh button starts a new visit", () => {
    open(); expect(h.calls.at(-1)).toMatchObject({ asOf: "2026-11-03T10:00:00.000Z", f: { category: "all", q: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh stories" })); expect(h.refresh).toHaveBeenCalledTimes(1);
  });
  it("choosing a category asks the feed for that category", () => { open(); fireEvent.click(screen.getByRole("button", { name: "Career Guidance" })); expect(h.calls.at(-1)).toMatchObject({ f: { category: "career-guidance" } }); });
  it("has an empty state, an error state with retry, and a loading state", () => {
    h.items = []; open(); expect(screen.getByText("No stories yet")).toBeTruthy(); cleanup();
    h.error = true; open(); expect(screen.getByRole("alert").textContent).toMatch(/couldn't load/); cleanup();
    h.error = false; h.loading = true; open(); expect(screen.getByLabelText("Loading stories")).toBeTruthy();
  });
  it("lets the reader load more, and says when there is nothing left", () => {
    h.hasNext = true; open(); fireEvent.click(screen.getByRole("button", { name: "Load more stories" })); expect(h.fetchNext).toHaveBeenCalled(); cleanup();
    h.hasNext = false; open(); expect(screen.getByText(/all caught up/)).toBeTruthy();
  });
  it("mentors get a link to their own workspace; students do not", () => {
    open(); expect(screen.queryByRole("link", { name: /My stories/ })).toBeNull(); cleanup(); h.role = "mentor"; open(); expect(screen.getByRole("link", { name: /My stories/ }).getAttribute("href")).toBe("/dashboard/mentor/stories");
  });
});
