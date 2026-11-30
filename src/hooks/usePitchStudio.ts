import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  adminActivateConfig, adminArchiveConfig, adminDeleteDraft, adminListConfigs, adminNewDraft, adminSaveConfig, adminSetDependency, adminValidateConfig, createPitchInput, deleteEvaluation,
  fetchActiveConfigs, fetchCiosEvidence, fetchEvaluation, fetchEvaluations, fetchMyIdeas, fetchMyPitches, regeneratePitch, runEvaluation, saveImprovedVersion, type BenchmarkConfig,
} from "@/lib/pitchStudio";

/** The active benchmark configuration of each context, read from the backend. Nothing about criteria, weights or bands is hard-coded in the student screens. */
export const useActiveBenchmarks = () => useQuery({ queryKey: ["pitch-benchmarks-active"], queryFn: fetchActiveConfigs, staleTime: 30_000 });
/** The startup's latest saved CIOS evaluation (Layer 1). Only its stored results are read; nothing is calculated here. */
export const useCiosEvidence = (workspaceId: string | null) => useQuery({ queryKey: ["pitch-cios-evidence", workspaceId], queryFn: () => fetchCiosEvidence(workspaceId!), enabled: !!workspaceId, staleTime: 30_000 });
export const useMyIdeas = () => useQuery({ queryKey: ["pitch-ideas"], queryFn: fetchMyIdeas, staleTime: 60_000 });
export const useMyPitches = () => useQuery({ queryKey: ["pitch-inputs"], queryFn: fetchMyPitches });
export const useEvaluations = () => useQuery({ queryKey: ["pitch-evaluations"], queryFn: fetchEvaluations });
/** Follows an evaluation while it is running (every 3 s), then stops. A finished result is read once and kept. */
export const useEvaluation = (id: string | null) => useQuery({
  queryKey: ["pitch-evaluation", id], queryFn: () => fetchEvaluation(id!), enabled: !!id,
  refetchInterval: (q) => (q.state.data?.status === "running" ? 3000 : false),
});
export function useCreatePitch() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (a: { userId: string; title: string; content: string; source: "text" | "file" | "idea"; fileName?: string | null; workspaceId?: string | null; parentId?: string | null; requestKey?: string | null }) =>
    createPitchInput(a.userId, a), onSuccess: () => qc.invalidateQueries({ queryKey: ["pitch-inputs"] }) });
}
export function useSaveImproved() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (a: { userId: string; title: string; content: string; parentId: string; sourceEvaluationId: string; workspaceId?: string | null; requestKey: string; flags?: Parameters<typeof saveImprovedVersion>[1]["flags"] }) =>
    saveImprovedVersion(a.userId, a), onSuccess: () => qc.invalidateQueries({ queryKey: ["pitch-inputs"] }) });
}
export const useRegenerate = () => useMutation({ mutationFn: regeneratePitch });
export function useRunEvaluation() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: runEvaluation, onSettled: () => qc.invalidateQueries({ queryKey: ["pitch-evaluations"] }) });
}
export function useDeleteEvaluation() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: deleteEvaluation, onSuccess: () => qc.invalidateQueries({ queryKey: ["pitch-evaluations"] }) });
}

// ---- admin ----
export const useAdminBenchmarks = () => useQuery({ queryKey: ["admin-pitch-benchmarks"], queryFn: adminListConfigs });
export function useAdminBenchmarkActions() {
  const qc = useQueryClient();
  const done = () => { qc.invalidateQueries({ queryKey: ["admin-pitch-benchmarks"] }); qc.invalidateQueries({ queryKey: ["pitch-benchmarks-active"] }); };
  return {
    save: useMutation({ mutationFn: (p: { id: string | null; c: BenchmarkConfig }) => adminSaveConfig(p), onSuccess: done }),
    newDraft: useMutation({ mutationFn: (from: string) => adminNewDraft(from), onSuccess: done }),
    validate: useMutation({ mutationFn: (id: string) => adminValidateConfig(id), onSuccess: done }),
    activate: useMutation({ mutationFn: (p: { id: string; note: string }) => adminActivateConfig(p.id, p.note), onSuccess: done }),
    archive: useMutation({ mutationFn: (p: { id: string; note: string }) => adminArchiveConfig(p.id, p.note), onSuccess: done }),
    remove: useMutation({ mutationFn: (id: string) => adminDeleteDraft(id), onSuccess: done }),
    dependency: useMutation({ mutationFn: (p: { context: string; dep: string; resolved: boolean; note: string }) => adminSetDependency(p.context, p.dep, p.resolved, p.note), onSuccess: done }),
  };
}
