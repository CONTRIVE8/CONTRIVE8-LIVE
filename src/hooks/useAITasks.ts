import { useCallback, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useUserMemory } from "@/hooks/useUserMemory";
import { useActiveWorkspace } from "@/contexts/ActiveWorkspaceContext";
import type { AITask, AnswerMap, TaskContext, TaskStatus, TaskType } from "@/lib/questioning/types";
import type { CiosResult } from "@/lib/cios/engine";
import { CIOS_FORMULA_VERSION } from "@/lib/cios/versions";
import { useLatestCiosEvaluation } from "@/hooks/useCiosEvaluations";
import { weakestDimension } from "@/lib/questioning/run";

// ai_tasks is created by the 20260927 migration and is not in the generated types until they are regenerated.
type Table = {
  select: (c: string) => Table; insert: (v: object) => Table; update: (v: object) => Table; delete: () => Table; eq: (c: string, v: unknown) => Table;
  in: (c: string, v: unknown[]) => Table; order: (c: string, o?: { ascending: boolean }) => Table; limit: (n: number) => Table; single: () => Promise<{ data: unknown; error: { message: string } | null }>;
  maybeSingle: () => Promise<{ data: unknown; error: { message: string } | null }>; then: PromiseLike<{ data: unknown; error: { message: string } | null }>["then"];
};
const tasks = () => (supabase as unknown as { from: (t: string) => Table }).from("ai_tasks");

export function useConversationTasks(conversationId: string | null) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["ai-tasks", conversationId],
    enabled: !!user && !!conversationId,
    queryFn: async (): Promise<AITask[]> => {
      const { data, error } = await tasks().select("*").eq("conversation_id", conversationId).order("created_at", { ascending: true });
      if (error) throw new Error(error.message);
      return (data ?? []) as AITask[];
    },
  });
}

export function useAITaskMutations() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const invalidate = (conversationId: string | null) => qc.invalidateQueries({ queryKey: ["ai-tasks", conversationId] });

  const create = useMutation({
    mutationFn: async (input: { conversationId: string; workspaceId: string | null; moduleType: string; taskType: TaskType; request: string; answers?: AnswerMap }): Promise<AITask> => {
      if (!user) throw new Error("Not signed in");
      const { data, error } = await tasks().insert({
        user_id: user.id, conversation_id: input.conversationId, workspace_id: input.workspaceId, module_type: input.moduleType,
        task_type: input.taskType, original_request: input.request.slice(0, 8000), answers: input.answers ?? {}, status: "collecting",
      }).select("*").single();
      if (error) throw new Error(error.message);
      return data as AITask;
    },
    onSuccess: (t) => invalidate(t.conversation_id),
  });

  const patch = useMutation({
    mutationFn: async (input: { id: string; conversationId: string | null; answers?: AnswerMap; status?: TaskStatus; result?: Record<string, unknown> | null; error?: string | null }) => {
      const body: Record<string, unknown> = {};
      if (input.answers !== undefined) body.answers = input.answers;
      if (input.status !== undefined) body.status = input.status;
      if (input.result !== undefined) body.result = input.result;
      if (input.error !== undefined) body.error = input.error;
      const { error } = await tasks().update(body).eq("id", input.id).select("id").single();
      if (error) throw new Error(error.message);
      return input.conversationId;
    },
    onSuccess: (cid) => invalidate(cid),
  });
  return { create, patch };
}

/** What CONTRIVE8 already knows, assembled from saved records only: the active startup workspace, long-term memory, and the latest saved CIOS evaluation (an immutable snapshot, not a task answer). */
export function useTaskContext(workspaceOverride?: string | null, enabled = true): { ctx: TaskContext; ready: boolean } {
  const { data: memory, isLoading: memLoading } = useUserMemory(enabled);
  const { activeWorkspace: selectedWorkspace, workspaces, isLoading: wsLoading } = useActiveWorkspace();
  const activeWorkspace = workspaceOverride === undefined ? selectedWorkspace : workspaces.find((w) => w.id === workspaceOverride) ?? null;
  const workspaceId = workspaceOverride === undefined ? selectedWorkspace?.id ?? null : workspaceOverride;
  const latest = useLatestCiosEvaluation(workspaceId, activeWorkspace?.updated_at ?? null, enabled);
  const ctx = useMemo<TaskContext>(() => {
    if (!enabled) return {};
    const ev = latest.data;
    const res = ev?.result as CiosResult | undefined;
    return {
      startupName: memory?.startup_name ?? undefined, startupDescription: memory?.startup_description ?? undefined, targetUsers: memory?.target_users ?? undefined,
      industry: memory?.industry ?? memory?.preferred_industry ?? undefined, stage: memory?.startup_stage ?? undefined,
      workspace: activeWorkspace ? { idea_name: activeWorkspace.idea_name, one_liner: activeWorkspace.one_liner, domain: activeWorkspace.domain, stage: activeWorkspace.stage } : null,
      ciosSummary: ev && res ? {
        final: res.final, dimensions: res.dimensions, weakest: weakestDimension(res), computedAt: ev.created_at, status: res.status, evaluationId: ev.id,
        formulaVersion: ev.formula_version, stale: ev.stale || ev.formula_version !== CIOS_FORMULA_VERSION,
      } : null,
    };
  }, [enabled, memory, activeWorkspace, latest.data]);
  return { ctx, ready: !memLoading && !wsLoading };
}

/** Debounce-free helper: saves answers after each step, not on every keystroke. */
export function useTaskSaver() {
  const { patch } = useAITaskMutations();
  return useCallback((t: AITask, answers: AnswerMap) => patch.mutateAsync({ id: t.id, conversationId: t.conversation_id, answers }), [patch]);
}
