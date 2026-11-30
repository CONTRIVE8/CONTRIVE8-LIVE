import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { ReelRef } from "@/lib/sharedContent";

// resolve_shared_reels is newer than the generated types
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface ResolvedReel {
  kind: "short" | "post"; id: string; title: string; thumbnail_url: string | null;
  creator_id: string; creator_name: string | null; creator_username: string | null; creator_avatar: string | null;
}

// Every card on screen asks in the same tick; they are answered with ONE call (and each answer is cached by react-query).
let pending: Array<{ ref: ReelRef; resolve: (r: ResolvedReel | null) => void; reject: (e: unknown) => void }> = [];
let scheduled = false;
async function flush() {
  const batch = pending; pending = []; scheduled = false;
  try {
    const { data, error } = await db.rpc("resolve_shared_reels", {
      _shorts: [...new Set(batch.filter((b) => b.ref.kind === "short").map((b) => b.ref.id))],
      _posts: [...new Set(batch.filter((b) => b.ref.kind === "post").map((b) => b.ref.id))],
    });
    if (error) throw error;
    const rows = (data || []) as ResolvedReel[];
    for (const b of batch) b.resolve(rows.find((r) => r.kind === b.ref.kind && r.id === b.ref.id) ?? null);
  } catch (e) { for (const b of batch) b.reject(e); }
}
export function resolveReel(ref: ReelRef): Promise<ResolvedReel | null> {
  return new Promise((resolve, reject) => {
    pending.push({ ref, resolve, reject });
    if (!scheduled) { scheduled = true; queueMicrotask(() => setTimeout(flush, 0)); }
  });
}

/** null = the original is deleted / private / not visible to you (the card shows "unavailable"). */
export function useSharedReel(ref: ReelRef | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["shared-reel", user?.id, ref?.kind, ref?.id],
    enabled: !!ref && !!user,
    staleTime: 5 * 60_000,
    queryFn: () => resolveReel(ref as ReelRef),
  });
}
