import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { AchievementClean } from "@/lib/achievements";

export interface Achievement {
  id: string; user_id: string; title: string; description: string | null; achieved_on: string | null; url: string | null; created_at: string;
}

/**
 * Achievements on a profile. Readable by anyone who may see that profile (the database decides: a private
 * profile's achievements are hidden from non-connections). Only the OWNER can add, edit or delete; every write
 * uses the signed-in user's id, never an id passed in by the page.
 */
export function useAchievements(profileId?: string) {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["achievements", profileId],
    enabled: !!profileId,
    queryFn: async (): Promise<Achievement[]> => {
      const { data, error } = await supabase
        .from("profile_achievements")
        .select("id, user_id, title, description, achieved_on, url, created_at")
        .eq("user_id", profileId!)
        .order("achieved_on", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []) as Achievement[];
    },
  });

  const done = (title: string) => { queryClient.invalidateQueries({ queryKey: ["achievements"] }); toast({ title }); };
  const failed = (action: string) => (e: Error) => toast({ variant: "destructive", title: `Couldn't ${action}`, description: e.message });

  const add = useMutation({
    mutationFn: async (value: AchievementClean) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("profile_achievements").insert({ ...value, user_id: user.id });
      if (error) throw error;
    },
    onSuccess: () => done("Achievement added"),
    onError: failed("add that achievement"),
  });

  const update = useMutation({
    mutationFn: async ({ id, value }: { id: string; value: AchievementClean }) => {
      if (!user) throw new Error("Not signed in");
      const { data, error } = await supabase.from("profile_achievements").update(value).eq("id", id).eq("user_id", user.id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("You can only edit your own achievements.");
    },
    onSuccess: () => done("Achievement updated"),
    onError: failed("save your changes"),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (!user) throw new Error("Not signed in");
      const { data, error } = await supabase.from("profile_achievements").delete().eq("id", id).eq("user_id", user.id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("You can only delete your own achievements.");
    },
    onSuccess: () => done("Achievement deleted"),
    onError: failed("delete it"),
  });

  return { achievements: query.data ?? [], isLoading: query.isLoading, isError: query.isError, refetch: query.refetch, add, update, remove };
}
