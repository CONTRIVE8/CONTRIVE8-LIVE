import { useEffect, useId } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useConnections } from "@/hooks/useConnections";

export interface RequestSender { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null }
export interface IncomingRequest { id: string; created_at: string; sender: RequestSender }
interface IncomingData { requests: IncomingRequest[]; total: number }

/**
 * MY NETWORK: pending connection requests addressed to ME.
 * Counts only incoming + pending, so outgoing, accepted, ignored and cancelled
 * requests never appear. Identity fields only (no email, no phone).
 */
export function useIncomingRequests(limit = 20) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const instance = useId();
  const { acceptRequest, declineRequest } = useConnections();
  const key = ["incoming-requests", user?.id, limit];

  const query = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: async (): Promise<IncomingData> => {
      const { data, error, count } = await supabase
        .from("connection_requests")
        .select("id, sender_id, created_at", { count: "exact" })
        .eq("receiver_id", user!.id).eq("status", "pending")
        .order("created_at", { ascending: false }).limit(limit);
      if (error) throw error;
      const ids = (data ?? []).map((r) => r.sender_id);
      const { data: people } = ids.length
        ? await supabase.from("profiles").select("id, full_name, username, avatar_url, headline").in("id", ids)
        : { data: [] as RequestSender[] };
      const byId = new Map((people ?? []).map((p) => [p.id, p as RequestSender]));
      const requests = (data ?? []).map((r) => ({
        id: r.id, created_at: r.created_at ?? "",
        sender: byId.get(r.sender_id) ?? { id: r.sender_id, full_name: null, username: null, avatar_url: null, headline: null },
      }));
      return { requests, total: count ?? requests.length };
    },
  });

  const receiverId = user?.id;
  // New requests arrive live; so do answers made on another device.
  useEffect(() => {
    if (!receiverId) return;
    const refresh = () => queryClient.invalidateQueries({ queryKey: ["incoming-requests"] });
    const channel = supabase
      .channel(`network-${receiverId}-${instance}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "connection_requests", filter: `receiver_id=eq.${receiverId}` }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "connection_requests", filter: `receiver_id=eq.${receiverId}` }, refresh)
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [receiverId, instance, queryClient]);

  /** Everything that shows connection state or counts must refresh after an answer. */
  const refreshRelated = () => {
    for (const k of ["incoming-requests", "connection-state", "profile-counts", "connection-list", "connections", "connection-requests", "profile-page", "mutual"]) {
      queryClient.invalidateQueries({ queryKey: [k] });
    }
  };

  // The card disappears (and the badge drops) the moment you click; if the database
  // refuses, it comes back and the shared connection mutation shows the reason.
  const answer = async (requestId: string, run: () => Promise<unknown>) => {
    await queryClient.cancelQueries({ queryKey: ["incoming-requests"] });
    const snapshots = queryClient.getQueriesData<IncomingData>({ queryKey: ["incoming-requests"] });
    queryClient.setQueriesData<IncomingData>({ queryKey: ["incoming-requests"] }, (old) =>
      old ? { requests: old.requests.filter((r) => r.id !== requestId), total: Math.max(0, old.total - 1) } : old);
    try { await run(); }
    catch { snapshots.forEach(([k, v]) => queryClient.setQueryData(k, v)); }
    finally { refreshRelated(); }
  };

  return {
    requests: query.data?.requests ?? [],
    total: query.data?.total ?? 0,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
    busy: acceptRequest.isPending || declineRequest.isPending,
    accept: (requestId: string) => answer(requestId, () => acceptRequest.mutateAsync(requestId)),
    ignore: (requestId: string) => answer(requestId, () => declineRequest.mutateAsync(requestId)),
  };
}
