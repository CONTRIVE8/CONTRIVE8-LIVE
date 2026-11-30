import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import {
  type HubFilters, type HubIdea, type VoteType, applyLike, applyVote, friendlyIdeaError, nextVote, searchArgs,
} from "@/lib/ideasHub";

// The Ideas Hub functions are newer than the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rpc<T = any>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

// Everything the Hub caches lives under ["ideas", ...] so one invalidate refreshes it all.
export const IDEAS_KEY = ["ideas"] as const;
const feedKey = (f: HubFilters) => ["ideas", "feed", f.query.trim(), f.domain, f.author?.id ?? null, f.mine, f.sort] as const;
const detailKey = (id: string | null) => ["ideas", "detail", id] as const;

interface FeedPage { total: number; items: HubIdea[]; offset: number }

// ---- reading ------------------------------------------------------------------------------------------------------------------------

export function useHubFacets() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["ideas", "facets"],
    enabled: !!user,
    staleTime: 60_000,
    queryFn: () => rpc<{ domains: { domain: string; count: number }[]; authors: { id: string; full_name: string | null; count: number }[] }>("ideas_hub_facets"),
  });
}

/** Search, filters and sorting all run in the database (search_ideas); this just asks for the next page. */
export function useHubFeed(filters: HubFilters) {
  const { user } = useAuth();
  const q = useInfiniteQuery({
    queryKey: feedKey(filters),
    enabled: !!user,
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<FeedPage> => {
      const res = await rpc<{ total: number; items: HubIdea[] }>("search_ideas", searchArgs(filters, pageParam as number));
      return { total: res?.total ?? 0, items: res?.items ?? [], offset: pageParam as number };
    },
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.items.length, 0);
      return last.items.length > 0 && loaded < last.total ? loaded : undefined;
    },
  });
  const seen = new Set<string>();
  const ideas: HubIdea[] = [];
  for (const p of q.data?.pages ?? []) for (const i of p.items) if (!seen.has(i.id)) { seen.add(i.id); ideas.push(i); }
  const total = q.data?.pages.length ? q.data.pages[q.data.pages.length - 1].total : 0;
  return {
    ideas, total, isLoading: q.isLoading, isError: q.isError, error: q.error, refetch: q.refetch,
    fetchNextPage: q.fetchNextPage, hasNextPage: !!q.hasNextPage, isFetchingNextPage: q.isFetchingNextPage,
    isRefetching: q.isRefetching && !q.isFetchingNextPage,
  };
}

/** One idea by id (for links and notifications that point at an idea that is not on the current page). */
export function useIdeaById(id: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: detailKey(id),
    enabled: !!user && !!id,
    queryFn: () => rpc<HubIdea | null>("get_hub_idea", { _id: id }),
  });
}

export interface IdeaComment { id: string; user_id: string; content: string; created_at: string; author?: { id: string; full_name: string | null; avatar_url: string | null } }

export function useIdeaComments(ideaId: string | null) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["ideas", "comments", ideaId],
    enabled: !!ideaId,
    queryFn: async (): Promise<IdeaComment[]> => {
      const { data, error } = await supabase.from("comments").select("*").eq("target_type", "idea").eq("target_id", ideaId!)
        .is("parent_id", null).order("created_at", { ascending: false });
      if (error) throw error;
      const ids = [...new Set((data ?? []).map((c) => c.user_id))];
      const { data: profiles } = ids.length ? await supabase.from("profiles").select("id, full_name, avatar_url").in("id", ids) : { data: [] };
      const map = new Map((profiles ?? []).map((p) => [p.id, p]));
      return (data ?? []).map((c) => ({ ...c, author: map.get(c.user_id) })) as IdeaComment[];
    },
  });
  const add = useMutation({
    mutationFn: async (content: string) => {
      if (!user || !ideaId) throw new Error("Sign in to comment");
      const { error } = await supabase.from("comments").insert({ user_id: user.id, target_type: "idea", target_id: ideaId, content });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ideas", "comments", ideaId] });
      // the database already recounted - fetch that number rather than guessing it
      void refreshCounts(qc, ideaId!);
    },
  });
  return { comments: q.data ?? [], isLoading: q.isLoading, isError: q.isError, refetch: q.refetch, add };
}

// ---- cache patching ------------------------------------------------------------------------------------------------------------------

/** Applies `fn` to one idea wherever it is cached (every feed, the detail view). */
function patchIdea(qc: QueryClient, id: string, fn: (i: HubIdea) => HubIdea) {
  qc.setQueriesData<{ pages: FeedPage[]; pageParams: unknown[] }>({ queryKey: ["ideas", "feed"] }, (old) => {
    if (!old?.pages) return old;
    return { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.map((i) => (i.id === id ? fn(i) : i)) })) };
  });
  qc.setQueryData<HubIdea | null>(detailKey(id), (old) => (old ? fn(old) : old));
}

/** Re-reads one idea's counters from the database and writes them into the caches. */
async function refreshCounts(qc: QueryClient, id: string) {
  try {
    const fresh = await rpc<HubIdea | null>("get_hub_idea", { _id: id });
    if (fresh) patchIdea(qc, id, (i) => ({ ...i, votes_count: fresh.votes_count, upvotes_count: fresh.upvotes_count, downvotes_count: fresh.downvotes_count, likes_count: fresh.likes_count, comments_count: fresh.comments_count }));
  } catch { /* the next normal refresh will correct it */ }
}

function snapshot(qc: QueryClient) {
  return qc.getQueriesData({ queryKey: ["ideas"] });
}
function restore(qc: QueryClient, snap: ReturnType<typeof snapshot>) {
  snap.forEach(([key, data]) => qc.setQueryData(key, data));
}

// ---- engagement: vote (quality), like (appreciation), save -----------------------------------------------------------------------------

export function useIdeaEngagement() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const fail = (e: unknown, what: string) => toast({ title: what, description: friendlyIdeaError(e), variant: "destructive" });

  /** Up/down: the same arrow again takes the vote back, the other arrow switches it. The database settles the final numbers. */
  const vote = useMutation({
    mutationFn: async ({ idea, type }: { idea: HubIdea; type: VoteType }) => {
      const target = nextVote(idea.my_vote, type);
      return rpc<{ my_vote: VoteType | null; votes_count: number; upvotes_count: number; downvotes_count: number }>("set_idea_vote", { _idea: idea.id, _vote: target });
    },
    onMutate: async ({ idea, type }) => {
      await qc.cancelQueries({ queryKey: ["ideas"] });
      const snap = snapshot(qc);
      patchIdea(qc, idea.id, (i) => applyVote(i, nextVote(i.my_vote, type)));
      return { snap };
    },
    onSuccess: (res, { idea }) => {
      patchIdea(qc, idea.id, (i) => ({ ...i, my_vote: res.my_vote, votes_count: res.votes_count, upvotes_count: res.upvotes_count, downvotes_count: res.downvotes_count }));
    },
    onError: (e, _v, ctx) => { if (ctx) restore(qc, ctx.snap); fail(e, "Couldn't register your vote"); },
  });

  /** Like is a separate, simple appreciation. The notification to the author is created by the database, not here. */
  const like = useMutation({
    mutationFn: async ({ idea, liked }: { idea: HubIdea; liked: boolean }) => {
      if (!user) throw new Error("Sign in to like ideas");
      if (liked) {
        const { error } = await supabase.from("likes").insert({ user_id: user.id, target_type: "idea", target_id: idea.id });
        if (error && error.code !== "23505") throw error;
      } else {
        const { error } = await supabase.from("likes").delete().eq("user_id", user.id).eq("target_type", "idea").eq("target_id", idea.id);
        if (error) throw error;
      }
    },
    onMutate: async ({ idea, liked }) => {
      await qc.cancelQueries({ queryKey: ["ideas"] });
      const snap = snapshot(qc);
      patchIdea(qc, idea.id, (i) => applyLike(i, liked));
      return { snap };
    },
    onSuccess: (_r, { idea }) => { void refreshCounts(qc, idea.id); },
    onError: (e, _v, ctx) => { if (ctx) restore(qc, ctx.snap); fail(e, "Couldn't update your like"); },
    onSettled: () => { qc.invalidateQueries({ queryKey: ["profile-liked"] }); },
  });

  const save = useMutation({
    mutationFn: async ({ idea, saved }: { idea: HubIdea; saved: boolean }) => {
      if (!user) throw new Error("Sign in to save ideas");
      if (saved) {
        const { error } = await supabase.from("saved_posts").insert({ user_id: user.id, target_type: "idea", target_id: idea.id });
        if (error && error.code !== "23505") throw error;
      } else {
        const { error } = await supabase.from("saved_posts").delete().eq("user_id", user.id).eq("target_type", "idea").eq("target_id", idea.id);
        if (error) throw error;
      }
      return saved;
    },
    onMutate: async ({ idea, saved }) => {
      await qc.cancelQueries({ queryKey: ["ideas"] });
      const snap = snapshot(qc);
      patchIdea(qc, idea.id, (i) => ({ ...i, saved }));
      return { snap };
    },
    onSuccess: (saved) => { toast({ title: saved ? "Idea saved" : "Removed from saved" }); },
    onError: (e, _v, ctx) => { if (ctx) restore(qc, ctx.snap); fail(e, "Couldn't update saved ideas"); },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["profile-saved-ideas"] });
      qc.invalidateQueries({ queryKey: ["saved-posts"] });
    },
  });

  return { vote, like, save };
}

// ---- publishing and moderation -------------------------------------------------------------------------------------------------------

export interface PublishInput { title: string; description: string; domain: string; target_market?: string; problem_statement?: string; solution?: string; is_ai_generated?: boolean }

/** The only way to post an idea. The author is the signed-in person and the AI label can only be set here, by the person who chose to publish. */
export function usePublishIdea() {
  const { toast } = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (i: PublishInput) => rpc<string>("publish_idea", {
      _title: i.title.trim(), _description: i.description.trim(), _domain: i.domain.trim(),
      _target_market: i.target_market?.trim() || null, _problem: i.problem_statement?.trim() || null, _solution: i.solution?.trim() || null,
      _is_ai: !!i.is_ai_generated,
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: IDEAS_KEY }); toast({ title: "Idea published" }); },
    onError: (e) => toast({ title: "Couldn't publish", description: friendlyIdeaError(e), variant: "destructive" }),
  });
}

export function useSetPublished() {
  const { toast } = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, published }: { id: string; published: boolean }) => rpc("set_idea_published", { _idea: id, _published: published }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: IDEAS_KEY });
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      toast({ title: v.published ? "Idea is public" : "Idea is now private" });
    },
    onError: (e) => toast({ title: "Couldn't change visibility", description: friendlyIdeaError(e), variant: "destructive" }),
  });
}

export function useReportIdea() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: ({ id, reason, details }: { id: string; reason: string; details?: string }) =>
      rpc("report_idea", { _idea: id, _reason: reason, _details: details?.trim() || null }),
    onSuccess: () => toast({ title: "Report sent", description: "Thanks - our team will review it." }),
    // the dialog shows the message in place (e.g. "You have already reported this idea"), so no toast for errors
  });
}

export function useDeleteIdea() {
  const { toast } = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("ideas").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: IDEAS_KEY }); qc.invalidateQueries({ queryKey: ["idea-workspaces"] }); toast({ title: "Idea deleted" }); },
    onError: (e) => toast({ title: "Couldn't delete", description: friendlyIdeaError(e), variant: "destructive" }),
  });
}

/** "Start a Workspace" on a Hub idea. One workspace per person per idea - a second click returns the existing one. */
export function useStartWorkspace() {
  const { toast } = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ideaId: string) => rpc<{ workspace_id: string; created: boolean }>("start_workspace_from_idea", { _idea: ideaId }),
    onSuccess: (res, ideaId) => {
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      patchIdea(qc, ideaId, (i) => ({ ...i, my_workspace_id: res.workspace_id }));
      toast({ title: res.created ? "Workspace created" : "You already have a workspace for this idea" });
    },
    onError: (e) => toast({ title: "Couldn't start a workspace", description: friendlyIdeaError(e), variant: "destructive" }),
  });
}
