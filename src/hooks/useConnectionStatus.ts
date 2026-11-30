import { useCallback, useMemo, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useConnections } from "@/hooks/useConnections";

/** none -> pending (you sent a request) -> connected. `incoming` = they sent YOU a request (one tap accepts it). */
export type ConnectionStatus = "self" | "none" | "pending" | "incoming" | "connected";

/**
 * THE one source of truth for "what is my relationship with this person", used by Home, SeedShorts, Profile, Search,
 * suggestions, the reposts list and every other person card. It reads the same cached connection lists everywhere, so
 * pressing Connect in one place updates every other button on screen immediately.
 */
export function useConnectionStatus(targetUserId: string | null | undefined) {
  const { user } = useAuth();
  const c = useConnections();
  const [busy, setBusy] = useState(false);

  const status: ConnectionStatus = useMemo(() => {
    if (!targetUserId || !user) return "none";
    if (targetUserId === user.id) return "self";
    const s = c.getConnectionStatus(targetUserId);
    return s === "connected" ? "connected" : s === "pending_sent" ? "pending" : s === "pending_received" ? "incoming" : "none";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetUserId, user, c.connections, c.sentRequests, c.pendingRequests]);

  // the pending request row that involves this person (to cancel / accept it)
  const sentId = c.sentRequests.find((r) => r.receiver_id === targetUserId && r.status === "pending")?.id;
  const receivedId = c.pendingRequests.find((r) => r.sender_id === targetUserId)?.id;
  const connectionId = c.connections.find((x) => x.profile?.id === targetUserId)?.id;

  // one action at a time: a double tap can never send two requests
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } finally { setBusy(false); }
  }, [busy]);

  return {
    status,
    busy: busy || c.sendRequest.isPending || c.acceptRequest.isPending || c.cancelRequest.isPending || c.removeConnection.isPending,
    isLoading: c.loadingConnections || c.loadingSent,
    sendRequest: () => (targetUserId ? run(() => c.sendRequest.mutateAsync({ userId: targetUserId })) : Promise.resolve()),
    cancelRequest: () => (sentId ? run(() => c.cancelRequest.mutateAsync(sentId)) : Promise.resolve()),
    acceptRequest: () => (receivedId ? run(() => c.acceptRequest.mutateAsync(receivedId)) : Promise.resolve()),
    removeConnection: () => (connectionId ? run(() => c.removeConnection.mutateAsync(connectionId)) : Promise.resolve()),
  };
}
