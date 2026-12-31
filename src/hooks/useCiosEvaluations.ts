// CIOS evaluation history (table cios_evaluations, migration 20261111100000). Rows are immutable snapshots; saving is idempotent per task.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { CiosInputs, CiosResult } from "@/lib/cios/engine";
import { snapshotPayload } from "@/lib/cios/snapshot";
import type { EvalRecord } from "@/lib/cios/snapshot";

// not in the generated types until they are regenerated
type Res = { data: unknown; error: { message: string; code?: string } | null };
type Q = {
  select: (c: string) => Q; insert: (v: object) => Q; eq: (c: string, v: unknown) => Q; is: (c: string, v: null) => Q;
  order: (c: string, o?: { ascending: boolean }) => Q; limit: (n: number) => Q; single: () => Promise<Res>; maybeSingle: () => Promise<Res>; then: PromiseLike<Res>["then"];
};
const table = () => (supabase as unknown as { from: (t: string) => Q }).from("cios_evaluations");

export interface EvalListItem { id: string; created_at: string; framework_id: string; framework_version: string | null; formula_version: string; benchmark_version: string; status: string; final_score: number | null; framework_score: number | null; confidence_score: number | null; supersedes_id: string | null }
const LIST_COLS = "id, created_at, framework_id, framework_version, formula_version, benchmark_version, status, final_score, framework_score, confidence_score, supersedes_id";
const scope = (q: Q, userId: string, workspaceId: string | null) => (workspaceId ? q.eq("workspace_id", workspaceId) : q.eq("user_id", userId).is("workspace_id", null));

/** Light history list (no inputs or result), newest first. */
export function useCiosHistory(workspaceId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["cios-history", user?.id, workspaceId ?? "none"], enabled: !!user,
    queryFn: async (): Promise<EvalListItem[]> => {
      const { data, error } = await scope(table().select(LIST_COLS), user!.id, workspaceId).order("created_at", { ascending: false }).limit(30);
      if (error) throw new Error(error.message);
      return (data ?? []) as EvalListItem[];
    },
  });
}

/** One full snapshot (inputs and result) on demand. */
export function useCiosEvaluation(id: string | null) {
  const {user}=useAuth();
  return useQuery({
    queryKey: ["cios-evaluation",user?.id,id], enabled: !!user && !!id, staleTime: 0, // a snapshot never changes
    queryFn: async (): Promise<EvalRecord> => {
      const { data, error } = await table().select("id, workspace_id, user_id, created_at, framework_id, framework_version, formula_version, benchmark_version, status, final_score, inputs, result").eq("id", id).single();
      if (error) throw new Error(error.message);
      return data as EvalRecord;
    },
  });
}

export function useSaveCiosEvaluation() {
  const qc = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (a: { result: CiosResult; inputs: CiosInputs; workspaceId: string | null; taskId: string; supersedesId: string | null }): Promise<{ id: string | null; duplicate: boolean }> => {
      if (!user) throw new Error("Not signed in");
      const { data, error } = await table().insert(snapshotPayload({ ...a, userId: user.id })).select("id").single();
      // the same finished task saved twice (a retry) is not an error: the first snapshot stands
      if (error?.code === "23505") return { id: null, duplicate: true };
      if (error) throw new Error(error.message);
      return { id: (data as { id: string }).id, duplicate: false };
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["cios-history"] }); void qc.invalidateQueries({ queryKey: ["cios-latest"] }); },
  });
}

/** Latest evaluation for the active startup (or the person, when none is active), with its result: feeds the shared AI context. */
export function useLatestCiosEvaluation(workspaceId: string | null, workspaceUpdatedAt?: string | null, enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["cios-latest", user?.id, workspaceId ?? "none"], enabled: !!user && enabled,
    queryFn: async (): Promise<(EvalRecord & { stale: boolean }) | null> => {
      const { data, error } = await scope(table().select("id, workspace_id, user_id, created_at, framework_id, framework_version, formula_version, benchmark_version, status, final_score, inputs, result"), user!.id, workspaceId).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (error || !data) return null;
      return data as EvalRecord & { stale: boolean };
    },
    select: (d) => (d ? { ...d, stale: !!workspaceUpdatedAt && Date.parse(workspaceUpdatedAt) > Date.parse(d.created_at) } : null),
  });
}
