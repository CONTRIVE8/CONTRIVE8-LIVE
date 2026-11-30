import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface PublicItem {
  kind: "post" | "short";
  id: string;
  authorId: string;
  caption: string | null;        // a short's title is the caption
  description: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  contentType: string;           // image | video | text
  likes: number;
  comments: number;
  createdAt: string;
  author: { name: string | null; username: string | null; avatar: string | null; headline: string | null };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabase as any;

/**
 * One post / SeedShort for anyone with the link, signed in or not. The database function returns a row ONLY if this
 * viewer may see it (public item, public un-banned author), so a deleted, private or connections-only item looks
 * exactly like one that never existed: `null`.
 */
export function usePublicItem(kind: "post" | "short", id: string | undefined) {
  return useQuery({
    queryKey: ["public-item", kind, id],
    enabled: !!id,
    retry: false,
    staleTime: 60_000,
    queryFn: async (): Promise<PublicItem | null> => {
      const { data, error } = await db().rpc(kind === "post" ? "get_public_post" : "get_public_short", { _id: id });
      if (error) throw error;
      const r = Array.isArray(data) ? data[0] : data;
      if (!r) return null;
      const author = { name: r.author_name ?? null, username: r.author_username ?? null, avatar: r.author_avatar ?? null, headline: r.author_headline ?? null };
      return kind === "post"
        ? { kind, id: r.id, authorId: r.user_id, caption: r.caption, description: r.description, mediaUrl: r.media_url, thumbnailUrl: r.thumbnail_url, contentType: r.content_type, likes: r.likes_count ?? 0, comments: r.comments_count ?? 0, createdAt: r.created_at, author }
        : { kind, id: r.id, authorId: r.creator_id, caption: r.title, description: r.description, mediaUrl: r.video_url, thumbnailUrl: r.thumbnail_url, contentType: "video", likes: r.likes_count ?? 0, comments: r.comments_count ?? 0, createdAt: r.created_at, author };
    },
  });
}
