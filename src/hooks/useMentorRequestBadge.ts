import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

// The mentor functions are newer than the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface MentorRequestBadge {
  /** requests still waiting for the mentor AND whose alert has not been opened: this is the sidebar number */
  pending_unread: number;
  /** requests still waiting for the mentor, opened or not (a different thing: opening a request never changes it) */
  pending: number;
}
export const requestBadgeKey = (uid: string | undefined) => ["mentor-request-badge", uid] as const;

/** The real counts from the database. Refreshed by realtime alerts, on reconnect, on focus, and on a slow timer as a safety net. */
export function useMentorRequestBadge(enabled = true) {
  const { user } = useAuth();
  const q = useQuery({
    queryKey: requestBadgeKey(user?.id), enabled: enabled && !!user, staleTime: 15_000, refetchInterval: 60_000, refetchOnWindowFocus: true,
    queryFn: async () => {
      const { data, error } = await db.rpc("mentor_request_badge");
      if (error) throw error;
      const d = (data ?? {}) as Partial<MentorRequestBadge>;
      return { pending_unread: Number(d.pending_unread ?? 0), pending: Number(d.pending ?? 0) } satisfies MentorRequestBadge;
    },
  });
  return { pendingUnread: q.data?.pending_unread ?? 0, pending: q.data?.pending ?? 0, isLoading: q.isLoading, refetch: q.refetch };
}

/** Opening the requests page (or one request) marks its alerts read. The request itself stays pending. */
export function useMarkMentorRequestsSeen() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: async (target?: string | null) => {
      const { data, error } = await db.rpc("mentor_mark_requests_seen", { _target: target ?? null });
      if (error) throw error;
      return Number(data ?? 0);
    },
    onSuccess: (n) => {
      if (n > 0) {
        qc.invalidateQueries({ queryKey: requestBadgeKey(user?.id) });
        qc.invalidateQueries({ queryKey: ["notifications", user?.id] });
        qc.invalidateQueries({ queryKey: ["notifications-unread", user?.id] });
      }
    },
  });
  return useCallback((target?: string | null) => m.mutate(target), [m.mutate]); // eslint-disable-line react-hooks/exhaustive-deps
}
