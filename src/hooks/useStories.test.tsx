import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { cleanup } from "@/test/dom";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn(), from: vi.fn(), storage: { from: vi.fn() } } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import { SK, patchStory, useFeedVisit, type StoryCardData } from "./useStories";

const card = (id: string, o: Partial<StoryCardData> = {}) => ({ id, title: "t" + id, likes_count: 3, comments_count: 0, is_liked: false, ...o }) as StoryCardData;

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("patchStory (the optimistic like and the comment counter)", () => {
  it("changes the story everywhere it is cached and can put it back", () => {
    const qc = new QueryClient();
    qc.setQueryData([SK, "feed", "u1", "x"], { pages: [{ items: [card("a"), card("b")], next_cursor: null }, { items: [card("c")], next_cursor: null }], pageParams: [null, null] });
    qc.setQueryData([SK, "one", "b", "u1"], { ...card("b"), content: "body" });
    qc.setQueryData([SK, "related", "a"], [card("b"), card("c")]);
    qc.setQueryData([SK, "mine", "u1", "all"], [card("b")]);
    qc.setQueryData([SK, "overview", "u1"], { published: 1, recent: [card("b")] });
    const undo = patchStory(qc, "b", (s) => ({ ...s, is_liked: true, likes_count: s.likes_count + 1 }));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const feed: any = qc.getQueryData([SK, "feed", "u1", "x"]);
    expect(feed.pages[0].items[1]).toMatchObject({ id: "b", is_liked: true, likes_count: 4 });
    expect(feed.pages[0].items[0].likes_count).toBe(3); expect(feed.pages[1].items[0].likes_count).toBe(3);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((qc.getQueryData([SK, "one", "b", "u1"]) as any).likes_count).toBe(4);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((qc.getQueryData([SK, "related", "a"]) as any)[0].likes_count).toBe(4);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((qc.getQueryData([SK, "mine", "u1", "all"]) as any)[0].likes_count).toBe(4);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((qc.getQueryData([SK, "overview", "u1"]) as any).recent[0].likes_count).toBe(4);
    undo();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((qc.getQueryData([SK, "feed", "u1", "x"]) as any).pages[0].items[1]).toMatchObject({ is_liked: false, likes_count: 3 });
  });
});

describe("useFeedVisit: a fresh feed on every visit", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-03T10:00:00Z")); });
  it("a new visit gets a new 'as of'; coming straight back from an article keeps the old one", () => {
    const first = renderHook(() => useFeedVisit()); const a1 = first.result.current.asOf; first.unmount();
    vi.setSystemTime(new Date("2026-11-03T10:00:20Z"));                         // 20 s later: back from reading an article
    const back = renderHook(() => useFeedVisit()); expect(back.result.current.asOf).toBe(a1); back.unmount();
    vi.setSystemTime(new Date("2026-11-03T10:05:00Z"));                         // switched to another dashboard section and returned later
    const again = renderHook(() => useFeedVisit()); expect(again.result.current.asOf).not.toBe(a1); expect(new Date(again.result.current.asOf).getTime()).toBe(Date.now()); again.unmount();
  });
  it("Refresh starts a new visit on the spot", () => {
    vi.setSystemTime(new Date("2026-11-03T12:00:00Z"));
    const h = renderHook(() => useFeedVisit()); const a = h.result.current.asOf;
    vi.setSystemTime(new Date("2026-11-03T12:00:05Z")); act(() => h.result.current.refresh());
    expect(h.result.current.asOf).not.toBe(a);
  });
  it("a tab left in the background for over five minutes refreshes when it comes back", () => {
    vi.setSystemTime(new Date("2026-11-03T14:00:00Z"));
    const h = renderHook(() => useFeedVisit()); const a = h.result.current.asOf;
    vi.setSystemTime(new Date("2026-11-03T14:06:00Z"));
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(h.result.current.asOf).not.toBe(a);
  });
});
