/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({
  feed: {} as any, record: vi.fn(), deleteMutate: vi.fn(),
}));
vi.mock("@/hooks/useFeed", () => ({ useFeed: () => h.feed, useExposure: () => ({ record: h.record }) }));
vi.mock("@/hooks/useSeenOnView", () => ({ useSeenOnView: () => ({ current: null }) }));
vi.mock("@/hooks/usePosts", () => ({ usePosts: () => ({ deletePost: { mutate: h.deleteMutate } }) }));
vi.mock("@/hooks/useReposts", () => ({ usePrefetchRepostInfo: () => ({ data: new Map() }) }));
vi.mock("@/components/social", () => ({ PostCard: ({ post, onHide }: any) => <article>{post.caption}<span data-testid={`hide-${post.id}`} role="presentation" onClick={() => onHide(post.id)} /></article> }));
import SocialFeed from "./SocialFeed";

const base = () => ({ items: [], isLoading: false, isError: false, isRefreshing: false, hasNextPage: false, isFetchingNextPage: false, nextPageFailed: false, newCount: 0,
  fetchNextPage: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined), shuffle: vi.fn().mockResolvedValue(undefined), retry: vi.fn() });
const show = () => render(<MemoryRouter><SocialFeed /></MemoryRouter>);
beforeEach(() => { h.feed = base(); h.record.mockReset(); window.scrollTo = vi.fn() as any; Element.prototype.scrollIntoView = vi.fn() as any; });
afterEach(cleanup);

describe("Home feed", () => {
  it("starts directly with the posts: nothing above the first post, no Create Post button", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "First post" }, { id: "2", caption: "Second post" }] };
    const { container } = show();
    expect(screen.queryByText(/create post/i)).toBeNull();
    expect(container.querySelector("article")?.textContent).toContain("First post");
    expect(screen.getByText("Second post")).toBeTruthy();
  });
  it("shows a loading skeleton, and a real error with Try again that is NOT the empty message", () => {
    h.feed = { ...base(), isLoading: true }; show(); expect(screen.getByRole("status", { name: "Loading your feed" })).toBeTruthy(); cleanup();
    h.feed = { ...base(), isError: true }; show();
    expect(screen.getByRole("alert").textContent).toMatch(/couldn't load your feed/i); expect(screen.queryByText(/No posts yet/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(h.feed.retry).toHaveBeenCalled();
  });
  it("an empty feed says so honestly", () => { show(); expect(screen.getByText(/No posts yet/)).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull(); });
  it("ends with 'all caught up' and a Refresh button", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "A" }] }; show();
    expect(screen.getByTestId("end-of-feed").textContent).toMatch(/all caught up/i);
    fireEvent.click(screen.getByTestId("end-of-feed").querySelector("button")!); expect(h.feed.shuffle).toHaveBeenCalled();
  });
  it("offers 'N new posts' when something arrived, and tapping it refreshes", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "A" }], newCount: 3, hasNextPage: true }; show();
    fireEvent.click(screen.getByTestId("new-banner")); expect(screen.getByTestId("new-banner").textContent).toMatch(/3 new posts/); expect(h.feed.refresh).toHaveBeenCalled();
  });
  it("a failed 'load more' shows a retry and does not look like the end of the feed", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "A" }], hasNextPage: true, nextPageFailed: true }; show();
    expect(screen.queryByTestId("end-of-feed")).toBeNull(); fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(h.feed.fetchNextPage).toHaveBeenCalled();
  });
  it("'Not interested' removes the post at once and tells the database", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "Keep me" }, { id: "2", caption: "Hide me" }] }; show();
    fireEvent.click(screen.getByTestId("hide-2"));
    expect(screen.queryByText("Hide me")).toBeNull(); expect(screen.getByText("Keep me")).toBeTruthy();
    expect(h.record).toHaveBeenCalledWith({ t: "post", id: "2", k: "hide" });
  });
  it("has a Refresh button that brings a fresh random mix and goes back to the top", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "A" }, { id: "2", caption: "B" }], hasNextPage: true }; show();
    fireEvent.click(screen.getByRole("button", { name: "Refresh feed" }));
    expect(h.feed.shuffle).toHaveBeenCalledTimes(1);
    expect(h.feed.refresh).not.toHaveBeenCalled();
    expect((Element.prototype.scrollIntoView as any)).toHaveBeenCalled();
  });
  it("the Refresh button is unavailable while it is already refreshing", () => {
    h.feed = { ...base(), items: [{ id: "1", caption: "A" }], isRefreshing: true, hasNextPage: true }; show();
    expect((screen.getByRole("button", { name: "Refresh feed" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
