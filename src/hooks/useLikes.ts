import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { patchLikeEverywhere, refreshInteractions } from "@/lib/interactionCache";

export function useLike() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const toggleLike = useMutation({
    mutationFn: async ({
      targetId,
      targetType,
      isLiked,
    }: {
      targetId: string;
      targetType: "post" | "short" | "comment";
      isLiked: boolean;
      /** @deprecated likes are announced by the database; kept so existing callers compile */
      ownerId?: string;
    }) => {
      if (!user) throw new Error("Not authenticated");

      if (isLiked) {
        // Unlike
        const { error } = await supabase
          .from("likes")
          .delete()
          .eq("user_id", user.id)
          .eq("target_type", targetType)
          .eq("target_id", targetId);

        if (error) throw error;
      } else {
        // Like
        const { error } = await supabase.from("likes").insert({
          user_id: user.id,
          target_type: targetType,
          target_id: targetId,
        });

        // 23505 = "already liked" (a second tab, a double click): that is the state we wanted, not a failure.
        if (error && error.code !== "23505") throw error;
        // The like notification is created by the database (trigger notify_like), once, and honours the
        // recipient's settings - the browser no longer inserts it.
      }

      return !isLiked;
    },
    // Both screens show the same item, so patch every cached copy at once; undo if the database says no.
    onMutate: (v) => (v.targetType === "post" || v.targetType === "short"
      ? { undo: patchLikeEverywhere(queryClient, v.targetType, v.targetId, !v.isLiked) } : { undo: () => {} }),
    onError: (_e, _v, ctx) => ctx?.undo(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["comments"] }); },
    onSettled: () => refreshInteractions(queryClient),
  });

  return { toggleLike };
}
