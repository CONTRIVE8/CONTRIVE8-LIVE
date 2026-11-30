import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Post } from "@/hooks/usePosts";

/**
 * One post by id. Row-level security decides whether you may see it: a private post,
 * a connections-only post you're not connected for, or someone else's draft simply
 * comes back as "not found" - the page never learns it exists.
 */
export function usePost(postId: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["post", postId, user?.id],
    enabled: !!postId && !!user,
    queryFn: async (): Promise<Post | null> => {
      const { data, error } = await supabase
        .from("posts")
        .select(`*, author:profiles!posts_user_id_fkey(id, full_name, username, avatar_url, headline)`)
        .eq("id", postId!).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { data: like } = await supabase.from("likes").select("id")
        .eq("user_id", user!.id).eq("target_type", "post").eq("target_id", postId!).maybeSingle();
      return { ...data, is_liked: !!like } as Post;
    },
  });
}
