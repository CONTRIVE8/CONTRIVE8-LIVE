import { useEffect, useId } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { NON_BELL_FILTER } from "@/lib/notificationRules";

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  message: string | null;
  snippet?: string | null;
  actor_id: string | null;
  target_type: string | null;
  target_id: string | null;
  is_read: boolean;
  created_at: string;
  actor?: { id: string; full_name: string | null; username?: string | null; avatar_url: string | null };
}

/**
 * THE BELL: mentions and other social activity.
 * Messages belong to the Messages badge and connection requests to My Network, so
 * those notification types are never loaded or counted here.
 */
export function useNotifications() {
  const queryClient = useQueryClient();
  const instance = useId();
  const { user } = useAuth();
  const listKey = ["notifications", user?.id];
  const countKey = ["notifications-unread", user?.id];

  const { data: notifications, isLoading, error, refetch } = useQuery({
    queryKey: listKey,
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notifications")
        .select(`*, actor:profiles!notifications_actor_id_fkey(id, full_name, username, avatar_url)`)
        .eq("user_id", user!.id)
        .not("type", "in", NON_BELL_FILTER)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data as Notification[];
    },
  });

  // An exact count from the database - not "unread among the 50 we happened to load".
  const { data: unreadCount } = useQuery({
    queryKey: countKey,
    enabled: !!user,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", user!.id)
        .eq("is_read", false)
        .not("type", "in", NON_BELL_FILTER);
      if (error) throw error;
      return count ?? 0;
    },
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: listKey });
    queryClient.invalidateQueries({ queryKey: countKey });
  };

  // Opening a notification updates the badge instantly (and rolls back if the save fails).
  const markAsRead = useMutation({
    mutationFn: async (notificationId: string) => {
      const { error } = await supabase.from("notifications").update({ is_read: true })
        .eq("id", notificationId).eq("user_id", user!.id);
      if (error) throw error;
    },
    onMutate: async (notificationId: string) => {
      await queryClient.cancelQueries({ queryKey: listKey });
      const before = queryClient.getQueryData<Notification[]>(listKey);
      const wasUnread = before?.some((n) => n.id === notificationId && !n.is_read);
      const countBefore = queryClient.getQueryData<number>(countKey);
      queryClient.setQueryData<Notification[]>(listKey, (old) => old?.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n)));
      if (wasUnread) queryClient.setQueryData<number>(countKey, (c) => Math.max(0, (c ?? 1) - 1));
      return { before, countBefore };
    },
    onError: (_e, _id, ctx) => {
      if (ctx) { queryClient.setQueryData(listKey, ctx.before); queryClient.setQueryData(countKey, ctx.countBefore); }
    },
    onSettled: refreshAll,
  });

  const markAllAsRead = useMutation({
    mutationFn: async () => {
      if (!user) return;
      const { error } = await supabase.from("notifications").update({ is_read: true })
        .eq("user_id", user.id).eq("is_read", false).not("type", "in", NON_BELL_FILTER); // never touches message / request notifications
      if (error) throw error;
    },
    onSuccess: refreshAll,
  });

  const deleteNotification = useMutation({
    mutationFn: async (notificationId: string) => {
      const { error } = await supabase.from("notifications").delete().eq("id", notificationId).eq("user_id", user!.id);
      if (error) throw error;
    },
    onSuccess: refreshAll,
  });

  // Live: new notifications AND read-state changes (e.g. read on another device).
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`bell-${user.id}-${instance}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` }, refreshAll)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` }, refreshAll)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    notifications: notifications || [],
    unreadCount: unreadCount ?? 0,
    isLoading,
    error,
    refetch,
    markAsRead,
    markAllAsRead,
    deleteNotification,
  };
}
