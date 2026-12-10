import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

export interface Comment {
  id: string;
  user_id: string;
  target_type: "post" | "short";
  target_id: string;
  parent_id: string | null;
  content: string;
  likes_count: number;
  created_at: string;
  author?: {
    id: string;
    full_name: string | null;
    username?: string | null;
    headline?: string | null;
    avatar_url: string | null;
  };
  replies?: Comment[];
  is_liked?: boolean;
}

/** Top-level comments loaded per page. Replies for a page are fetched in ONE batched query (no N+1). */
export const COMMENTS_PAGE_SIZE = 20;

type CommentCursor = { at: string; id: string } | null;
interface CommentPage { items: Comment[]; next: CommentCursor }

const COMMENT_SELECT = `
          *,
          author:profiles!comments_user_id_fkey(id, full_name, username, avatar_url, headline)
        `;

export function useComments(targetType: "post" | "short", targetId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const query = useInfiniteQuery({
    queryKey: ["comments", targetType, targetId],
    initialPageParam: null as CommentCursor,
    queryFn: async ({ pageParam }): Promise<CommentPage> => {
      let q = supabase
        .from("comments")
        .select(COMMENT_SELECT)
        .eq("target_type", targetType)
        .eq("target_id", targetId)
        .is("parent_id", null);
      if (pageParam) {
        q = q.or(`created_at.lt.${pageParam.at},and(created_at.eq.${pageParam.at},id.lt.${pageParam.id})`);
      }
      const { data, error } = await q
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(COMMENTS_PAGE_SIZE + 1);

      if (error) throw error;

      const rows = data || [];
      const hasMore = rows.length > COMMENTS_PAGE_SIZE;
      const parents = hasMore ? rows.slice(0, COMMENTS_PAGE_SIZE) : rows;
      const parentIds = parents.map((c) => c.id);

      let replies: typeof rows = [];
      if (parentIds.length > 0) {
        const { data: replyRows } = await supabase
          .from("comments")
          .select(COMMENT_SELECT)
          .in("parent_id", parentIds)
          .order("created_at", { ascending: true });
        replies = replyRows || [];
      }

      const repliesByParent = new Map<string, typeof rows>();
      for (const r of replies) {
        const key = r.parent_id as string;
        const list = repliesByParent.get(key);
        if (list) list.push(r);
        else repliesByParent.set(key, [r]);
      }

      let likedIds = new Set<string>();
      if (user && parentIds.length > 0) {
        const allCommentIds = [...parentIds, ...replies.map((r) => r.id)];
        const { data: likes } = await supabase
          .from("likes")
          .select("target_id")
          .eq("user_id", user.id)
          .eq("target_type", "comment")
          .in("target_id", allCommentIds);
        likedIds = new Set(likes?.map((l) => l.target_id) || []);
      }

      const items = parents.map((comment) => ({
        ...comment,
        target_type: comment.target_type as "post" | "short",
        is_liked: user ? likedIds.has(comment.id) : undefined,
        replies: (repliesByParent.get(comment.id) || []).map((reply) => ({
          ...reply,
          target_type: reply.target_type as "post" | "short",
          is_liked: user ? likedIds.has(reply.id) : undefined,
        })),
      })) as Comment[];

      const last = parents[parents.length - 1];
      return { items, next: hasMore && last ? { at: last.created_at, id: last.id } : null };
    },
    getNextPageParam: (lastPage) => lastPage.next ?? undefined,
    enabled: !!targetId,
  });

  const seen = new Set<string>();
  const comments = (query.data?.pages ?? [])
    .flatMap((p) => p.items)
    .filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));

  const addComment = useMutation({
    mutationFn: async ({
      content,
      parentId,
      ownerId,
    }: {
      content: string;
      parentId?: string;
      ownerId?: string;
    }) => {
      if (!user) throw new Error("Not authenticated");

      const { data, error } = await supabase
        .from("comments")
        .insert({
          user_id: user.id,
          target_type: targetType,
          target_id: targetId,
          parent_id: parentId || null,
          content,
        })
        .select()
        .single();

      if (error) throw error;

      if (ownerId && ownerId !== user.id) {
        await supabase.from("notifications").insert({
          user_id: ownerId,
          actor_id: user.id,
          type: "comment",
          title: "New comment",
          message: content.substring(0, 50) + (content.length > 50 ? "..." : ""),
          target_type: targetType,
          target_id: targetId,
        });
      }

      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comments", targetType, targetId] });
      if (targetType === "post") {
        queryClient.invalidateQueries({ queryKey: ["posts"] });
      } else {
        queryClient.invalidateQueries({ queryKey: ["shorts"] });
      }
    },
  });

  const deleteComment = useMutation({
    mutationFn: async (commentId: string) => {
      const { error } = await supabase
        .from("comments")
        .delete()
        .eq("id", commentId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comments", targetType, targetId] });
      if (targetType === "post") {
        queryClient.invalidateQueries({ queryKey: ["posts"] });
      } else {
        queryClient.invalidateQueries({ queryKey: ["shorts"] });
      }
    },
  });

  return {
    comments,
    isLoading: query.isLoading,
    error: query.error,
    refetch: query.refetch,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: !!query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    addComment,
    deleteComment,
  };
}
