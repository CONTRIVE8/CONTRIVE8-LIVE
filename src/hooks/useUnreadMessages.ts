import { useEffect, useId } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

/**
 * MESSAGES badge: how many unread MESSAGES I have across direct and group chats.
 * The database counts them from each person's own read cursor per conversation (muted chats, my own messages and deleted messages
 * are left out), so the number only drops when a conversation is actually read, and is the same on every tab and device.
 * It is completely separate from the bell.
 *
 * Realtime only ever tells us "something changed"; the number itself is always re-read from the database. That makes it impossible
 * to double count (two tabs, a replayed event, a reconnect) and keeps it correct after a dropped connection: every (re)subscribe
 * reconciles with the database. Bursts of events are coalesced into one request.
 */
export function useUnreadMessages() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const instance = useId();
  const userId = user?.id;

  const { data, isLoading, isError } = useQuery({
    queryKey: ["unread-messages", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("unread_message_count");
      if (error) throw error;
      return Number(data ?? 0);
    },
  });

  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => queryClient.invalidateQueries({ queryKey: ["unread-messages", userId] }), 250);
    };
    const channel = supabase
      .channel(`unread-messages-${userId}-${instance}`)
      // Realtime only delivers rows this user is allowed to see, so no filter is needed.
      // My own new message cannot change my count, so it does not trigger a request.
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload: { new?: { sender_id?: string } }) => {
        if (payload?.new?.sender_id !== userId) refresh();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" }, refresh) // unsent
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "conversation_participants", filter: `user_id=eq.${userId}` }, refresh) // I read it (any device or tab)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_member_prefs", filter: `user_id=eq.${userId}` }, refresh) // muted / unmuted / cleared
      .subscribe((status?: string) => {
        // First connection and every reconnection: events may have been missed while offline, so re-read the truth.
        if (status === "SUBSCRIBED") queryClient.invalidateQueries({ queryKey: ["unread-messages", userId] });
      });
    return () => { if (timer) clearTimeout(timer); supabase.removeChannel(channel); };
  }, [userId, queryClient, instance]);

  return { unreadCount: data ?? 0, isLoading, isError };
}
