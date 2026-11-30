import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";

/**
 * YOUR OWN activity (what you liked, what you commented on, ideas you saved). These are private: they use the signed-in user's id and are
 * only ever requested from the owner's view of the profile.
 */
export interface LikedItem {
  id: string;
  target_type: string;
  target_id: string;
  created_at: string;
  content?: { title?: string; caption?: string | null; description?: string | null; domain?: string };
}

export function useLikedItems(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile-liked", user?.id],
    enabled: enabled && !!user,
    queryFn: async (): Promise<LikedItem[]> => {
      const { data, error } = await supabase.from("likes").select("*").eq("user_id", user!.id)
        .order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      const rows = data ?? [];
      const ids = (type: string) => rows.filter((l) => l.target_type === type).map((l) => l.target_id);
      const [posts, ideas, shorts] = await Promise.all([
        ids("post").length ? supabase.from("posts").select("id, caption, description").in("id", ids("post")) : { data: [] },
        ids("idea").length ? supabase.from("ideas").select("id, title, domain").in("id", ids("idea")) : { data: [] },
        ids("short").length ? supabase.from("shorts").select("id, title").in("id", ids("short")) : { data: [] },
      ]);
      const content = new Map<string, LikedItem["content"]>();
      for (const list of [posts.data, ideas.data, shorts.data]) for (const c of (list ?? []) as { id: string }[]) content.set(c.id, c as LikedItem["content"]);
      return rows.map((l) => ({ id: l.id, target_type: l.target_type, target_id: l.target_id, created_at: l.created_at ?? "", content: content.get(l.target_id) }));
    },
  });
}

export interface CommentedItem { id: string; target_type: string; content: string; created_at: string }

export function useCommentedItems(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile-commented", user?.id],
    enabled: enabled && !!user,
    queryFn: async (): Promise<CommentedItem[]> => {
      const { data, error } = await supabase.from("comments").select("id, target_type, content, created_at")
        .eq("user_id", user!.id).order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []).map((c) => ({ ...c, created_at: c.created_at ?? "" }));
    },
  });
}

export interface SavedIdea { id: string; title: string; description: string; domain: string; savedAt?: string; ownerName?: string | null }

/**
 * Ideas YOU saved in the Idea Hub: only rows with target_type = 'idea' (Home
 * posts and SeedShorts are saved with 'post' / 'short' and never appear here).
 * An idea whose author has since unpublished or deleted it can no longer be read,
 * so it is counted as "unavailable" instead of silently vanishing.
 */
export function useSavedIdeas(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile-saved-ideas", user?.id],
    enabled: enabled && !!user,
    queryFn: async (): Promise<{ ideas: SavedIdea[]; unavailable: number }> => {
      const { data: saved, error } = await supabase.from("saved_posts").select("target_id, created_at")
        .eq("user_id", user!.id).eq("target_type", "idea").order("created_at", { ascending: false });
      if (error) throw error;
      const ids = (saved ?? []).map((s) => s.target_id);
      const savedAt = new Map((saved ?? []).map((s) => [s.target_id, s.created_at ?? ""]));
      if (!ids.length) return { ideas: [], unavailable: 0 };
      const { data: ideas, error: ideaError } = await supabase.from("ideas").select("id, title, description, domain, user_id").in("id", ids);
      if (ideaError) throw ideaError;
      // who wrote each idea (a reference only: saving never makes it yours)
      const ownerIds = [...new Set((ideas ?? []).map((i) => (i as { user_id?: string }).user_id).filter(Boolean) as string[])];
      const { data: owners } = ownerIds.length ? await supabase.from("profiles").select("id, full_name").in("id", ownerIds) : { data: [] };
      const ownerName = new Map((owners ?? []).map((o) => [o.id, o.full_name]));
      const byId = new Map((ideas ?? []).map((i) => [i.id, { id: i.id, title: i.title, description: i.description, domain: i.domain, savedAt: savedAt.get(i.id), ownerName: ownerName.get((i as { user_id?: string }).user_id ?? "") ?? null } as SavedIdea]));
      const ordered = ids.map((id) => byId.get(id)).filter((i): i is SavedIdea => !!i); // keep "most recently saved first"
      return { ideas: ordered, unavailable: ids.length - ordered.length };
    },
  });
}

/** Un-save one idea (deletes only YOUR saved row; the database also enforces that). */
export function useUnsaveIdea() {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ideaId: string) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("saved_posts").delete()
        .eq("user_id", user.id).eq("target_type", "idea").eq("target_id", ideaId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["profile-saved-ideas"] });
      toast({ title: "Removed from saved ideas" });
    },
    onError: (e: Error) => toast({ variant: "destructive", title: "Couldn't remove it", description: e.message }),
  });
}

// ------------------------------------------------------------------------------------------------ saved learning materials
// learning_saves is newer than the generated types
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ldb = supabase as any;

export interface SavedLearning { id: string; title: string; type: string; thumbnail_path: string | null; savedAt: string }

/** Learning materials YOU saved (articles, videos, PDFs...). Only items you may still read come back (the database enforces that). */
export function useSavedLearning(enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["profile-saved-learning", user?.id],
    enabled: enabled && !!user,
    queryFn: async (): Promise<{ items: SavedLearning[]; unavailable: number }> => {
      const { data, error } = await ldb.from("learning_saves")
        .select("created_at, content:learning_content(id, title, type, thumbnail_path, status)")
        .eq("user_id", user!.id).order("created_at", { ascending: false });
      if (error) throw error;
      const rows = (data ?? []) as { created_at: string; content: (Omit<SavedLearning, "savedAt"> & { status: string }) | null }[];
      const items = rows.filter((r) => r.content && r.content.status === "published")
        .map((r) => ({ id: r.content!.id, title: r.content!.title, type: r.content!.type, thumbnail_path: r.content!.thumbnail_path, savedAt: r.created_at }));
      return { items, unavailable: rows.length - items.length };
    },
  });
}

/** Un-save a learning material: the card disappears at once and comes back if the database refuses. */
export function useUnsaveLearning() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = ["profile-saved-learning", user?.id];
  return useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await ldb.from("learning_saves").delete().eq("user_id", user.id).eq("content_id", id);
      if (error) throw error;
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<{ items: SavedLearning[]; unavailable: number }>(key);
      if (prev) qc.setQueryData(key, { ...prev, items: prev.items.filter((i) => i.id !== id) });
      return { prev };
    },
    onError: (e: Error, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      toast({ variant: "destructive", title: "Couldn't remove it", description: e.message });
    },
    onSettled: () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["learning"] }); },
  });
}
