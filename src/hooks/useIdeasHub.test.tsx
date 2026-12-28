/** Optimistic updates for vote / like / save use the same cache as the list, and are rolled back (or replaced by the server's numbers) correctly. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@/test/renderHook";
import { waitFor } from "@/test/dom";
import type { HubIdea } from "@/lib/ideasHub";

const h = vi.hoisted(() => ({ rpc: vi.fn(), insertLike: vi.fn(), deleteLike: vi.fn(), toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => {
  const chain = (terminal: () => unknown) => { const c = new Proxy(() => undefined, { get: (_t, p) => (p === "then" ? (res) => res(terminal()) : () => c), apply: () => c }); return c; };
  return { supabase: { rpc: h.rpc, from: (t: string) => ({ insert: () => chain(() => h.insertLike(t)), delete: () => chain(() => h.deleteLike(t)) }) } };
});

import { useHubFeed, useIdeaEngagement, usePublishIdea, useStartWorkspace } from "./useIdeasHub";
import { DEFAULT_FILTERS } from "@/lib/ideasHub";

const idea = (o: Partial<HubIdea> = {}): HubIdea => ({
  id: "i1", user_id: "a", title: "T", description: "D", domain: "EdTech", target_market: null, problem_statement: null, solution: null,
  is_ai_generated: false, is_published: true, admin_hidden: false, votes_count: 1, upvotes_count: 1, downvotes_count: 0, likes_count: 0, comments_count: 0,
  created_at: "", updated_at: "", author: null, my_vote: null, liked: false, saved: false, my_workspace_id: null, ...o,
});

let qc: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
const seed = (items: HubIdea[]) => qc.setQueryData(["ideas", "feed", "", "all", null, false, "trending"], { pages: [{ total: items.length, items, offset: 0 }], pageParams: [0] });
const cached = (): HubIdea => (qc.getQueryData<{ pages: { items: HubIdea[] }[] }>(["ideas", "feed", "", "all", null, false, "trending"])).pages[0].items[0];

beforeEach(() => {
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } } });
  h.rpc.mockReset(); h.insertLike.mockReset(); h.deleteLike.mockReset(); h.toast.mockReset();
  h.insertLike.mockReturnValue({ error: null }); h.deleteLike.mockReturnValue({ error: null });
});

describe("voting", () => {
  it("a new downvote updates the card at once and then takes the server's exact counts", async () => {
    seed([idea()]);
    h.rpc.mockResolvedValue({ data: { idea_id: "i1", my_vote: "down", votes_count: 0, upvotes_count: 1, downvotes_count: 1 }, error: null });
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.vote.mutate({ idea: idea(), type: "down" }); });
    await waitFor(() => expect(h.rpc).toHaveBeenCalled());
    expect(h.rpc).toHaveBeenCalledWith("set_idea_vote", { _idea: "i1", _vote: "down" });
    await waitFor(() => expect(cached()).toMatchObject({ my_vote: "down", upvotes_count: 1, downvotes_count: 1, votes_count: 0 }));
  });

  it("clicking your current vote sends NULL (remove), and the other arrow switches", async () => {
    seed([idea({ my_vote: "up" })]);
    h.rpc.mockResolvedValue({ data: { my_vote: null, votes_count: 0, upvotes_count: 0, downvotes_count: 0 }, error: null });
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.vote.mutate({ idea: idea({ my_vote: "up" }), type: "up" }); });
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("set_idea_vote", { _idea: "i1", _vote: null }));
    h.rpc.mockClear();
    await act(async () => { result.current.vote.mutate({ idea: idea({ my_vote: "up" }), type: "down" }); });
    await waitFor(() => expect(h.rpc).toHaveBeenCalledWith("set_idea_vote", { _idea: "i1", _vote: "down" }));
  });

  it("if the server refuses, the card goes back to exactly how it was and the person is told why", async () => {
    seed([idea({ user_id: "me" })]);
    h.rpc.mockResolvedValue({ data: null, error: { message: "You cannot vote on your own idea", code: "42501" } });
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.vote.mutate({ idea: idea({ user_id: "me" }), type: "up" }); });
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(cached()).toMatchObject({ my_vote: null, upvotes_count: 1, downvotes_count: 0, votes_count: 1 });
    expect(h.toast.mock.calls[0][0]).toMatchObject({ variant: "destructive", description: "You cannot vote on your own idea" });
  });
});

describe("like and save", () => {
  it("liking adds one to the like count only (votes are untouched) and writes to the likes table", async () => {
    seed([idea({ votes_count: 5, upvotes_count: 5 })]);
    h.rpc.mockResolvedValue({ data: null, error: null });
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.like.mutate({ idea: idea({ votes_count: 5, upvotes_count: 5 }), liked: true }); });
    await waitFor(() => expect(h.insertLike).toHaveBeenCalledWith("likes"));
    expect(cached()).toMatchObject({ liked: true, likes_count: 1, votes_count: 5, upvotes_count: 5 });
  });
  it("a failed like is rolled back", async () => {
    seed([idea()]);
    h.insertLike.mockReturnValue({ error: { message: "boom", code: "XX000" } });
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.like.mutate({ idea: idea(), liked: true }); });
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    expect(cached()).toMatchObject({ liked: false, likes_count: 0 });
  });
  it("an 'already liked' race (23505) is not an error", async () => {
    seed([idea()]);
    h.insertLike.mockReturnValue({ error: { message: "duplicate", code: "23505" } });
    h.rpc.mockResolvedValue({ data: null, error: null });
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.like.mutate({ idea: idea(), liked: true }); });
    await waitFor(() => expect(cached().liked).toBe(true));
    expect(h.toast).not.toHaveBeenCalled();
  });
  it("saving marks it saved and refreshes the Saved lists", async () => {
    seed([idea()]);
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useIdeaEngagement(), { wrapper });
    await act(async () => { result.current.save.mutate({ idea: idea(), saved: true }); });
    await waitFor(() => expect(cached().saved).toBe(true));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["saved-posts"] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["profile-saved-ideas"] });
  });
});

describe("publishing and workspaces use the secure functions", () => {
  it("publish_idea gets trimmed text and the AI flag only when asked", async () => {
    h.rpc.mockResolvedValue({ data: "new-id", error: null });
    const { result } = renderHook(() => usePublishIdea(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ title: " Hi there ", description: " A long enough description ", domain: "EdTech", target_market: " ", is_ai_generated: true }); });
    expect(h.rpc).toHaveBeenCalledWith("publish_idea", { _title: "Hi there", _description: "A long enough description", _domain: "EdTech", _target_market: null, _problem: null, _solution: null, _is_ai: true });
  });
  it("no user id is ever sent - the database uses the signed-in person", async () => {
    h.rpc.mockResolvedValue({ data: "x", error: null });
    const { result } = renderHook(() => usePublishIdea(), { wrapper });
    await act(async () => { await result.current.mutateAsync({ title: "Title", description: "Description text", domain: "EdTech" }); });
    expect(JSON.stringify(h.rpc.mock.calls)).not.toMatch(/user_id|_user/);
  });
  it("starting a workspace marks the idea as having one in the list", async () => {
    seed([idea()]);
    h.rpc.mockResolvedValue({ data: { workspace_id: "ws1", created: true }, error: null });
    const { result } = renderHook(() => useStartWorkspace(), { wrapper });
    await act(async () => { await result.current.mutateAsync("i1"); });
    expect(h.rpc).toHaveBeenCalledWith("start_workspace_from_idea", { _idea: "i1" });
    expect(cached().my_workspace_id).toBe("ws1");
  });
});

describe("the feed", () => {
  it("sends the filters to search_ideas and pages by how many were already loaded", async () => {
    const page = (n: number, total: number) => ({ data: { total, items: Array.from({ length: n }, (_, i) => idea({ id: `p${i}-${Math.random()}` })) }, error: null });
    h.rpc.mockResolvedValueOnce(page(12, 30)).mockResolvedValueOnce(page(12, 30));
    const { result } = renderHook(() => useHubFeed({ ...DEFAULT_FILTERS, query: " lockers ", domain: "EdTech", sort: "top" }), { wrapper });
    await waitFor(() => expect(result.current.ideas).toHaveLength(12));
    expect(h.rpc).toHaveBeenNthCalledWith(1, "search_ideas", { _query: "lockers", _domain: "EdTech", _author: null, _mine: false, _sort: "top", _limit: 12, _offset: 0 });
    expect(result.current.total).toBe(30);
    expect(result.current.hasNextPage).toBe(true);
    await act(async () => { await result.current.fetchNextPage(); });
    await waitFor(() => expect(result.current.ideas).toHaveLength(24));
    expect(h.rpc).toHaveBeenNthCalledWith(2, "search_ideas", expect.objectContaining({ _offset: 12 }));
  });
  it("stops when everything has loaded, and never shows the same idea twice", async () => {
    h.rpc.mockResolvedValue({ data: { total: 2, items: [idea({ id: "a" }), idea({ id: "a" }), idea({ id: "b" })] }, error: null });
    const { result } = renderHook(() => useHubFeed(DEFAULT_FILTERS), { wrapper });
    await waitFor(() => expect(result.current.ideas.map((i) => i.id)).toEqual(["a", "b"]));
    expect(result.current.hasNextPage).toBe(false);
  });
  it("a failing query reports an error that can be retried", async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } });
    const { result } = renderHook(() => useHubFeed(DEFAULT_FILTERS), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    h.rpc.mockResolvedValueOnce({ data: { total: 1, items: [idea()] }, error: null });
    await act(async () => { await result.current.refetch(); });
    await waitFor(() => expect(result.current.ideas).toHaveLength(1));
  });
});
