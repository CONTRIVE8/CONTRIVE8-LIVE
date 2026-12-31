import { phase1Enabled } from "@/lib/phase1Availability";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Tables } from "@/integrations/supabase/types";

export type AIProject = Tables<"ai_projects">;
export const projectName = (name: string) => name.trim();
export const validProjectName = (name: string) => projectName(name).length > 0 && projectName(name).length <= 100;

/** Server-persisted private projects; permission is enforced by RLS and the composite FK. */
export function useAIProjects() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = ["ai-projects", user?.id] as const;
  const invalidate = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: key }),
      qc.invalidateQueries({ queryKey: ["ai-conversations", user?.id] }),
    ]);
  };
  const list = useQuery({
    queryKey: key,
    enabled: phase1Enabled && !!user,
    queryFn: async (): Promise<AIProject[]> => {
      if (!user) return [];
      const { data, error } = await supabase.from("ai_projects").select("*").eq("user_id", user.id).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const create = useMutation({
    mutationFn: async (name: string) => {
      if (!user || !validProjectName(name)) throw new Error("A valid project name is required");
      const { data, error } = await supabase.from("ai_projects").insert({ user_id: user.id, name: projectName(name) }).select("*").single();
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      if (!user || !validProjectName(name)) throw new Error("A valid project name is required");
      const { error } = await supabase.from("ai_projects").update({ name: projectName(name) }).eq("id", id).eq("user_id", user.id).select("id").single();
      if (error) throw error;
    },
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("ai_projects").delete().eq("id", id).eq("user_id", user.id).select("id").single();
      if (error) throw error;
    },
    onSuccess: invalidate,
  });
  return { list, create, rename, remove };
}
