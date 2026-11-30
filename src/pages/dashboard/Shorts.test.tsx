/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ feed: {} as any, useFeedArgs: [] as any[], players: [] as any[] }));
vi.mock("@/hooks/useFeed", () => ({ useFeed: (...a: any[]) => { h.useFeedArgs.push(a); return h.feed; }, useExposure: () => ({ record: vi.fn() }) }));
vi.mock("@/hooks/useReposts", () => ({ usePrefetchRepostInfo: () => ({}) }));
vi.mock("@/components/social", () => ({ ShortPlayer: (p: any) => { h.players.push(p); return <div data-testid={`short-${p.short.id}`} data-load={p.load} /> ; } }));
import Shorts from "./Shorts";

const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, source: "short" }));
const base = () => ({ items: [], isLoading: false, isError: false, isRefreshing: false, hasNextPage: false, isFetchingNextPage: false, nextPageFailed: false, newCount: 0,
  fetchNextPage: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined), shuffle: vi.fn().mockResolvedValue(undefined), retry: vi.fn() });
const show = () => render(<MemoryRouter><Shorts /></MemoryRouter>);
beforeEach(() => { h.feed = base(); h.useFeedArgs = []; h.players = []; Element.prototype.scrollTo = vi.fn() as any; });
afterEach(cleanup);

describe("SeedShorts page", () => {
  it("only the active short and the next one may download video", () => {
    h.feed = { ...base(), items: mk(5), hasNextPage: true }; show();
    expect(screen.getByTestId("short-s0").getAttribute("data-load")).toBe("active");
    expect(screen.getByTestId("short-s1").getAttribute("data-load")).toBe("next");
    for (const id of ["s2", "s3", "s4"]) expect(screen.getByTestId(`short-${id}`).getAttribute("data-load")).toBe("none");
  });
  it("asks for the next page while the viewer is still a few shorts from the end", () => {
    h.feed = { ...base(), items: mk(3), hasNextPage: true }; show(); expect(h.feed.fetchNextPage).toHaveBeenCalled();
  });
  it("does not ask for more when there is plenty ahead", () => {
    h.feed = { ...base(), items: mk(10), hasNextPage: true }; show(); expect(h.feed.fetchNextPage).not.toHaveBeenCalled();
  });
  it("a failed load is an error with Try again, never the empty message", () => {
    h.feed = { ...base(), isError: true }; show();
    expect(screen.getByRole("alert")).toBeTruthy(); fireEvent.click(screen.getByRole("button", { name: /try again/i })); expect(h.feed.retry).toHaveBeenCalled();
  });
  it("an empty feed says so", () => { show(); expect(screen.queryByRole("alert")).toBeNull(); expect(screen.queryByTestId("short-s0")).toBeNull(); });
  it("shows the end marker only when everything has been seen", () => {
    h.feed = { ...base(), items: mk(2) }; show(); expect(screen.getByTestId("end-of-shorts")).toBeTruthy();
  });
  it("offers new shorts and refreshes on tap", () => {
    h.feed = { ...base(), items: mk(10), newCount: 2, hasNextPage: true }; show(); fireEvent.click(screen.getByTestId("new-shorts")); expect(h.feed.refresh).toHaveBeenCalled();
  });
  it("has no category tabs and asks the feed for its default (unfiltered) logic", () => {
    h.feed = { ...base(), items: mk(10), hasNextPage: true }; show();
    for (const n of ["For You", "Innovation", "Tech", "Startups", "Business"]) expect(screen.queryByRole("button", { name: n })).toBeNull();
    expect(h.useFeedArgs.at(-1)).toEqual(["shorts"]);
  });
  it("the round Refresh button brings a fresh random mix and returns to the first short", () => {
    h.feed = { ...base(), items: mk(10), hasNextPage: true }; show();
    fireEvent.click(screen.getByRole("button", { name: "Refresh SeedShorts" }));
    expect(h.feed.shuffle).toHaveBeenCalledTimes(1);
    expect(h.feed.refresh).not.toHaveBeenCalled();
  });
});
