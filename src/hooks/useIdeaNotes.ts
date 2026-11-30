import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { friendlyTeamError, isConflictError } from "@/lib/teamWorkspace";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface IdeaNote {
  id: string;
  workspace_id: string;
  user_id: string;
  title: string;
  content: string;
  /** private = only the author sees it; shared = every member of the workspace sees it */
  visibility?: "private" | "shared";
  version?: number;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

/** Notes of one workspace: my private notes plus everyone's shared notes (the database decides which rows I may see). */
export function useIdeaNotes(workspaceId: string | undefined) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = ["idea-notes", workspaceId];

  const list = useQuery({
    queryKey: key,
    queryFn: async (): Promise<IdeaNote[]> => {
      if (!workspaceId) return [];
      const { data, error } = await db.from("idea_notes").select("*").eq("workspace_id", workspaceId).order("updated_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as IdeaNote[];
    },
    enabled: !!workspaceId,
  });

  const create = useMutation({
    mutationFn: async (input: { title?: string; content?: string; visibility?: "private" | "shared" }) => {
      if (!user || !workspaceId) throw new Error("Missing context");
      const { data, error } = await db.from("idea_notes")
        .insert({ workspace_id: workspaceId, user_id: user.id, title: input.title ?? "Untitled note", content: input.content ?? "", visibility: input.visibility ?? "private" })
        .select().single();
      if (error) throw error;
      return data as IdeaNote;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e: Error) => toast({ title: "Couldn't create the note", description: friendlyTeamError(e), variant: "destructive" }),
  });

  /** Carries the version the editor was based on: if a teammate saved first, nothing is overwritten and the caller gets a conflict error. */
  const update = useMutation({
    mutationFn: async (input: { id: string; patch: Partial<IdeaNote>; version?: number | null }) => {
      const cached = qc.getQueryData<IdeaNote[]>(key)?.find((n) => n.id === input.id);
      const version = input.version !== undefined ? input.version : cached?.version;
      const { data, error } = await db.from("idea_notes").update({ ...input.patch, ...(version != null ? { version } : {}) }).eq("id", input.id).select().single();
      if (error) throw error;
      return data as IdeaNote;
    },
    onSuccess: (row) => qc.setQueryData<IdeaNote[]>(key, (old) => (old ? old.map((n) => (n.id === row.id ? row : n)) : old)),
    onError: (e: Error) => {
      if (isConflictError(e)) qc.invalidateQueries({ queryKey: key });
      else toast({ title: "Couldn't save the note", description: friendlyTeamError(e), variant: "destructive" });
    },
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("idea_notes").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e: Error) => toast({ title: "Couldn't delete the note", description: friendlyTeamError(e), variant: "destructive" }),
  });

  return { list, create, update, remove };
}
