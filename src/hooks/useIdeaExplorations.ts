import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { sanitizeSearch } from "@/hooks/useHackRadar";

// idea_explorations is newer than the generated types; regenerate them and this cast can go.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const EXPLORATION_PAGE_SIZE = 10;
const COLUMNS = "id, original_input, title, analysis, exploration_type, created_at";

export interface Exploration {
  id: string;
  original_input: string;
  title: string;
  analysis: unknown;
  exploration_type: string | null;
  created_at: string;
}

const key = (uid?: string) => ["idea-explorations", uid];

/** History, newest first, 10 at a time, optionally filtered by title / original input. Own rows only (RLS). */
export function useExplorationHistory(search: string) {
  const { user } = useAuth();
  const term = sanitizeSearch(search);
  return useInfiniteQuery({
    queryKey: [...key(user?.id), "list", term],
    enabled: !!user,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      let q = db.from("idea_explorations").select(COLUMNS).order("created_at", { ascending: false }).range(pageParam, pageParam + EXPLORATION_PAGE_SIZE - 1);
      if (term) q = q.or(`title.ilike.%${term}%,original_input.ilike.%${term}%`);
      const { data, error } = await q;
      if (error) throw error;
      return (data || []) as Exploration[];
    },
    getNextPageParam: (last, all) => (last.length === EXPLORATION_PAGE_SIZE ? all.length * EXPLORATION_PAGE_SIZE : undefined),
  });
}

/** One stored exploration (for the restored view and for refresh / direct links). No AI call. */
export function useExploration(id: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key(user?.id), "one", id],
    enabled: !!user && !!id,
    queryFn: async () => {
      const { data, error } = await db.from("idea_explorations").select(COLUMNS).eq("id", id).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Exploration | null;
    },
  });
}

export function useSaveExploration() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    // user_id is not sent: the column defaults to auth.uid() and RLS rejects anything else.
    mutationFn: async (v: { original_input: string; title: string; analysis: unknown; exploration_type: string | null }) => {
      const { data, error } = await db.from("idea_explorations").insert(v).select(COLUMNS).single();
      if (error) throw error;
      return data as Exploration;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key(user?.id) }),
  });
}

export function useDeleteExploration() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("idea_explorations").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key(user?.id) }),
  });
}

/** Clears only the signed-in user's exploration history (RLS scopes the delete; My Ideas / Saved Ideas are other tables). */
export function useClearExplorations() {
  const { user } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in required");
      const { error } = await db.from("idea_explorations").delete().eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key(user?.id) }),
  });
}
