import { useEffect, useId } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { NON_BELL_FILTER } from "@/lib/notificationRules";
import type { Notification } from "@/hooks/useNotifications";

export const BELL_PAGE_SIZE = 20;
type Cursor = { at: string; id: string } | null;
type Pages = InfiniteData<Notification[], Cursor>;

/**
 * THE BELL PANEL: the person's UNSEEN bell notifications, newest first, loaded a page at a time (keyset paging, so nothing is skipped or
 * repeated while new ones arrive or old ones are removed). A notification leaves this list only after the person has actually seen it
 * (see useSeenTracker) or opened it; it is then marked read in the database - never deleted - so it does not come back after a
 * refresh or on another device. Unseen ones stay, however many there are. The full history stays on the Notifications page.
 * Messages and connection requests are never part of it (they have their own badges).
 */
export function useBellFeed() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const instance = useId();
  const uid = user?.id;
  const feedKey = ["bell-feed", uid];
  const countKey = ["notifications-unread", uid]; // the same exact count the rest of the app uses

  const feed = useInfiniteQuery({
    queryKey: feedKey,
    enabled: !!uid,
    initialPageParam: null as Cursor,
    queryFn: async ({ pageParam }) => {
      let q = supabase
        .from("notifications")
        .select(`*, actor:profiles!notifications_actor_id_fkey(id, full_name, username, avatar_url)`)
        .eq("user_id", uid!)
        .eq("is_read", false)
        .not("type", "in", NON_BELL_FILTER)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(BELL_PAGE_SIZE);
      if (pageParam) q = q.or(`created_at.lt.${pageParam.at},and(created_at.eq.${pageParam.at},id.lt.${pageParam.id})`);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as Notification[];
    },
    getNextPageParam: (last): Cursor | undefined => (last.length >= BELL_PAGE_SIZE ? { at: last[last.length - 1].created_at, id: last[last.length - 1].id } : undefined),
  });

  const count = useQuery({
    queryKey: countKey,
    enabled: !!uid,
    queryFn: async () => {
      const { count, error } = await supabase.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", uid!).eq("is_read", false).not("type", "in", NON_BELL_FILTER);
      if (error) throw error;
      return count ?? 0;
    },
  });

  // newest first, each notification once
  const seen = new Set<string>();
  const notifications = (feed.data?.pages.flat() ?? []).filter((n) => (seen.has(n.id) ? false : (seen.add(n.id), true)));

  // Mark notifications as seen: the dot and the badge drop at once; the notification leaves the list when the database confirms.
  // If the save fails everything is put back, so nothing is lost.
  const markSeen = useMutation({
    mutationFn: async (ids: string[]) => {
      const { error } = await (supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ error: Error | null }> }).rpc("mark_notifications_seen", { _ids: ids });
      if (error) throw error;
    },
    onMutate: async (ids: string[]) => {
      await qc.cancelQueries({ queryKey: feedKey });
      const before = qc.getQueryData<Pages>(feedKey);
      const countBefore = qc.getQueryData<number>(countKey);
      const wasUnread = new Set((before?.pages.flat() ?? []).filter((n) => ids.includes(n.id) && !n.is_read).map((n) => n.id));
      qc.setQueryData<Pages>(feedKey, (old) => old && { ...old, pages: old.pages.map((p) => p.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n))) });
      if (wasUnread.size) qc.setQueryData<number>(countKey, (c) => Math.max(0, (c ?? wasUnread.size) - wasUnread.size));
      return { before, countBefore };
    },
    onError: (_e, _ids, ctx) => {
      if (!ctx) return;
      qc.setQueryData(feedKey, ctx.before);
      qc.setQueryData(countKey, ctx.countBefore);
    },
    onSuccess: (_d, ids) => {
      qc.setQueryData<Pages>(feedKey, (old) => old && { ...old, pages: old.pages.map((p) => p.filter((n) => !ids.includes(n.id))) });
    },
    onSettled: () => { qc.invalidateQueries({ queryKey: countKey }); },
  });

  // Opening a notification marks that one read (it then navigates; see useNotificationNavigation).
  const markAsRead = { mutate: (id: string) => markSeen.mutate([id]) };

  // Live: new notifications and read-state changes (another tab or device) refresh the list once per burst; reconnecting re-reads the truth.
  useEffect(() => {
    if (!uid) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { qc.invalidateQueries({ queryKey: ["bell-feed", uid] }); qc.invalidateQueries({ queryKey: ["notifications-unread", uid] }); }, 300);
    };
    const channel = supabase
      .channel(`bell-feed-${uid}-${instance}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, refresh)
      .subscribe((status?: string) => { if (status === "SUBSCRIBED") refresh(); });
    return () => { if (timer) clearTimeout(timer); supabase.removeChannel(channel); };
  }, [uid, qc, instance]);

  return {
    notifications,
    unreadCount: count.data ?? 0,
    isLoading: feed.isLoading,
    isError: feed.isError,
    hasMore: !!feed.hasNextPage,
    isFetchingMore: feed.isFetchingNextPage,
    loadMore: () => { if (feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage(); },
    refetch: () => { void feed.refetch(); void count.refetch(); },
    markSeen: (ids: string[]) => { if (ids.length) markSeen.mutate(ids); },
    markAsRead,
  };
}
