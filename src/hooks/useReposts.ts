import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { NO_REPOSTS, describeRepostError, type RepostInfo, type RepostKind, type RepostPerson } from "@/lib/repostRules";

// The repost tables/functions are newer than the generated database types, so go through an untyped handle.
// (After you regenerate the Supabase types this still works unchanged.)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabase as any;

type SummaryRow = { target_id: string; repost_count: number | string; reposted_by_me: boolean; last_repost_at: string | null; recent: RepostPerson[] | null };
const toInfo = (r: SummaryRow): RepostInfo => ({ count: Number(r.repost_count) || 0, byMe: !!r.reposted_by_me, lastAt: r.last_repost_at, recent: Array.isArray(r.recent) ? r.recent : [] });

export const repostKey = (kind: RepostKind, id: string) => ["repost-info", kind, id] as const;

/** Fetch repost info for many items in ONE call and put each into the cache the cards read from. */
export function usePrefetchRepostInfo(kind: RepostKind, ids: string[]) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = [...ids].sort().join(",");
  const q = useQuery({
    queryKey: ["repost-batch", kind, key, user?.id],
    enabled: !!user && ids.length > 0,
    staleTime: 15_000,
    queryFn: async () => {
      const { data, error } = await db().rpc("repost_summary", { _kind: kind, _ids: ids.slice(0, 200) });
      if (error) throw error;
      const rows = new Map<string, RepostInfo>((data as SummaryRow[]).map((r) => [r.target_id, toInfo(r)]));
      for (const id of ids) qc.setQueryData(repostKey(kind, id), rows.get(id) ?? NO_REPOSTS);
      return rows;
    },
  });
  return q;
}

/** What the card needs: count, did I repost, who reposted. Shared cache, so Home / SeedShorts / Profile always agree. */
export function useRepostInfo(kind: RepostKind, id: string | undefined): RepostInfo {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: repostKey(kind, id ?? ""),
    enabled: !!user && !!id,
    staleTime: 15_000,
    queryFn: async (): Promise<RepostInfo> => {
      const { data, error } = await db().rpc("repost_summary", { _kind: kind, _ids: [id] });
      if (error) throw error;
      const row = (data as SummaryRow[])?.[0];
      return row ? toInfo(row) : NO_REPOSTS;
    },
  });
  return q.data ?? NO_REPOSTS;
}

/** Repost / repost with thoughts / undo. Updates the button, count and banner immediately, and rolls back if the database says no. */
export function useRepostActions(kind: RepostKind, id: string) {
  const { user, profile } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = repostKey(kind, id);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ["user-reposts"] });
    qc.invalidateQueries({ queryKey: ["reposters", kind, id] });
    qc.invalidateQueries({ queryKey: ["repost-batch"] });
  };

  const add = useMutation({
    mutationFn: async (thoughts?: string) => {
      if (!user) throw new Error("Not signed in");
      const caption = thoughts?.trim() || null;
      const { error } = await db().from("reposts").insert({
        user_id: user.id,
        ...(kind === "post" ? { original_post_id: id } : { original_short_id: id }),
        caption,
      });
      if (error) throw error;
      return caption;
    },
    onMutate: async (thoughts) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<RepostInfo>(key) ?? NO_REPOSTS;
      const me: RepostPerson = { id: user!.id, full_name: profile?.full_name ?? null, username: profile?.username ?? null, avatar_url: profile?.avatar_url ?? null, caption: thoughts?.trim() || null, created_at: new Date().toISOString() };
      qc.setQueryData<RepostInfo>(key, { count: prev.count + 1, byMe: true, lastAt: me.created_at, recent: [me, ...prev.recent].slice(0, 3) });
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx) qc.setQueryData(key, ctx.prev);
      if (import.meta.env?.DEV) console.error("[repost] failed:", e);
      toast({ variant: "destructive", title: "Couldn't repost", description: describeRepostError(e.message) });
    },
    onSuccess: (caption) => toast({ title: caption ? "Reposted with your thoughts" : "Reposted" }),
    onSettled: refresh,
  });

  const undo = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await db().from("reposts").delete().eq("user_id", user.id).eq(kind === "post" ? "original_post_id" : "original_short_id", id);
      if (error) throw error;
    },
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<RepostInfo>(key) ?? NO_REPOSTS;
      qc.setQueryData<RepostInfo>(key, { ...prev, count: Math.max(0, prev.count - 1), byMe: false, recent: prev.recent.filter((p) => p.id !== user?.id) });
      return { prev };
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx) qc.setQueryData(key, ctx.prev);
      if (import.meta.env?.DEV) console.error("[undo repost] failed:", e);
      toast({ variant: "destructive", title: "Couldn't undo the repost", description: "Please check your connection and try again." });
    },
    onSuccess: () => toast({ title: "Repost removed" }),
    onSettled: refresh,
  });

  return { repost: (thoughts?: string) => add.mutateAsync(thoughts), undoRepost: () => undo.mutateAsync(), pending: add.isPending || undo.isPending };
}

export interface Reposter { user_id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null; caption: string | null; created_at: string; total_count: number }

/** The real list behind "Reposts" (only people whose reposts you're allowed to see). */
export function useReposters(kind: RepostKind, id: string, open: boolean) {
  return useQuery({
    queryKey: ["reposters", kind, id],
    enabled: open && !!id,
    queryFn: async (): Promise<Reposter[]> => {
      const { data, error } = await db().rpc("list_reposters", { _kind: kind, _id: id, _limit: 100, _offset: 0 });
      if (error) throw error;
      return (data ?? []) as Reposter[];
    },
  });
}

export interface UserRepost {
  id: string;
  created_at: string;
  caption: string | null;
  kind: RepostKind;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  post?: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  short?: any;
}

/**
 * A person's Reposts: the repost rows you are allowed to see (row-level security filters them) joined to the ORIGINAL
 * post / SeedShort, which is never copied. Anything whose original you can no longer see is simply left out.
 */
export function useUserReposts(userId: string | undefined) {
  return useQuery({
    queryKey: ["user-reposts", userId],
    enabled: !!userId,
    queryFn: async (): Promise<UserRepost[]> => {
      const { data: rows, error } = await db().from("reposts").select("id, created_at, caption, original_post_id, original_short_id").eq("user_id", userId).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const postIds = (rows as { original_post_id: string | null }[]).map((r) => r.original_post_id).filter(Boolean) as string[];
      const shortIds = (rows as { original_short_id: string | null }[]).map((r) => r.original_short_id).filter(Boolean) as string[];
      const [posts, shorts] = await Promise.all([
        postIds.length ? supabase.from("posts").select("*, author:profiles!posts_user_id_fkey(id, full_name, username, avatar_url, headline)").in("id", postIds).eq("is_published", true) : Promise.resolve({ data: [], error: null }),
        shortIds.length ? supabase.from("shorts").select("*, creator:profiles!shorts_creator_id_fkey(id, full_name, username, avatar_url, headline)").in("id", shortIds).eq("is_published", true) : Promise.resolve({ data: [], error: null }),
      ]);
      if (posts.error) throw posts.error;
      if (shorts.error) throw shorts.error;
      const pm = new Map((posts.data ?? []).map((p) => [p.id, p]));
      const sm = new Map((shorts.data ?? []).map((s) => [s.id, s]));
      const out: UserRepost[] = [];
      for (const r of rows as { id: string; created_at: string; caption: string | null; original_post_id: string | null; original_short_id: string | null }[]) {
        if (r.original_post_id && pm.has(r.original_post_id)) out.push({ id: r.id, created_at: r.created_at, caption: r.caption, kind: "post", post: pm.get(r.original_post_id) });
        else if (r.original_short_id && sm.has(r.original_short_id)) out.push({ id: r.id, created_at: r.created_at, caption: r.caption, kind: "short", short: sm.get(r.original_short_id) });
      }
      return out;
    },
  });
}
