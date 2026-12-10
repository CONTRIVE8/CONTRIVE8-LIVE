import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { refreshInteractions } from "@/lib/interactionCache";
import { savedHref, savedKind, safeThumb, type SavedItem } from "@/lib/savedItems";

// saved_collections / saved_collection_items are newer than the generated types
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export interface SavedCollection { id: string; name: string; created_at: string; itemIds: string[] }

/** How many saved_posts rows are fetched per page. */
export const SAVED_PAGE_SIZE = 20;

interface SavedPage { items: SavedItem[]; unavailable: number; nextCursor: string | null }

/**
 * EVERYTHING you saved from Home and SeedShorts, paginated 20 at a time.
 * Each page fetches saved_posts rows, then resolves posts/shorts in one batched query per type.
 * unavailable counts originals that are gone on the loaded pages only.
 */
export function useSavedItems() {
  const { user } = useAuth();
  return useInfiniteQuery({
    queryKey: ["saved-items", user?.id],
    enabled: !!user,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<SavedPage> => {
      let q = supabase
        .from("saved_posts")
        .select("id, target_type, target_id, created_at")
        .eq("user_id", user!.id)
        .in("target_type", ["post", "short"])
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(SAVED_PAGE_SIZE + 1);

      if (pageParam) {
        const [at, id] = pageParam.split("__");
        q = q.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${id})`);
      }

      const { data, error } = await q;
      if (error) throw error;

      const rows = (data ?? []) as {
        id: string; target_type: "post" | "short"; target_id: string; created_at: string
      }[];
      const hasMore = rows.length > SAVED_PAGE_SIZE;
      const page = hasMore ? rows.slice(0, SAVED_PAGE_SIZE) : rows;

      const ids = (t: string) => page.filter((r) => r.target_type === t).map((r) => r.target_id);
      const postIds = ids("post");
      const shortIds = ids("short");

      const [posts, shorts] = await Promise.all([
        postIds.length
          ? supabase.from("posts").select("id, content_type, media_url, thumbnail_url, caption, author:profiles!posts_user_id_fkey(full_name)").in("id", postIds)
          : { data: [] },
        shortIds.length
          ? supabase.from("shorts").select("id, title, thumbnail_url, creator:profiles!shorts_creator_id_fkey(full_name)").in("id", shortIds)
          : { data: [] },
      ]);

      const pm = new Map(
        ((posts.data ?? []) as unknown as { id: string; content_type: string; media_url: string | null; thumbnail_url: string | null; caption: string | null; author?: { full_name: string | null } | null }[])
          .map((p) => [p.id, p])
      );
      const sm = new Map(
        ((shorts.data ?? []) as unknown as { id: string; title: string; thumbnail_url: string | null; creator?: { full_name: string | null } | null }[])
          .map((s) => [s.id, s])
      );

      const items: SavedItem[] = [];
      for (const r of page) {
        if (r.target_type === "short") {
          const s = sm.get(r.target_id); if (!s) continue;
          items.push({ savedId: r.id, targetType: "short", targetId: r.target_id, kind: "reel", title: s.title, thumbnail: safeThumb(s.thumbnail_url), authorName: s.creator?.full_name ?? null, savedAt: r.created_at, href: savedHref("short", r.target_id) });
        } else {
          const p = pm.get(r.target_id); if (!p) continue;
          const kind = savedKind("post", p.content_type);
          items.push({ savedId: r.id, targetType: "post", targetId: r.target_id, kind, title: p.caption?.trim() || (kind === "reel" ? "Video" : "Post"), thumbnail: safeThumb(p.content_type === "image" ? p.media_url : p.thumbnail_url), authorName: p.author?.full_name ?? null, savedAt: r.created_at, href: savedHref("post", r.target_id) });
        }
      }

      const last = page[page.length - 1];
      return {
        items,
        unavailable: page.length - items.length,
        nextCursor: hasMore && last ? `${last.created_at}__${last.id}` : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useSavedCollections() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["saved-items", user?.id, "collections"],
    enabled: !!user,
    queryFn: async (): Promise<SavedCollection[]> => {
      const [c, i] = await Promise.all([
        db.from("saved_collections").select("id, name, created_at").order("created_at", { ascending: false }),
        db.from("saved_collection_items").select("collection_id, saved_id"),
      ]);
      if (c.error) throw c.error;
      if (i.error) throw i.error;
      const by = new Map<string, string[]>();
      for (const r of (i.data ?? []) as { collection_id: string; saved_id: string }[]) by.set(r.collection_id, [...(by.get(r.collection_id) ?? []), r.saved_id]);
      return ((c.data ?? []) as { id: string; name: string; created_at: string }[]).map((x) => ({ ...x, itemIds: by.get(x.id) ?? [] }));
    },
  });
}

export function useSavedActions() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast } = useToast();
  const listKey = ["saved-items", user?.id];
  const fail = (title: string) => (e: Error) => toast({ variant: "destructive", title, description: e.message });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["saved-items"] }); };

  const unsave = useMutation({
    mutationFn: async (savedIds: string[]) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("saved_posts").delete().eq("user_id", user.id).in("id", savedIds);
      if (error) throw error;
    },
    onMutate: async (savedIds) => {
      await qc.cancelQueries({ queryKey: listKey });
      const prev = qc.getQueryData(listKey);
      qc.setQueryData(listKey, (old: { pages: SavedPage[]; pageParams: unknown[] } | undefined) => {
        if (!old) return old;
        return {
          ...old,
          pages: old.pages.map((p) => ({ ...p, items: p.items.filter((i) => !savedIds.includes(i.savedId)) })),
        };
      });
      return { prev };
    },
    onError: (_e: Error, _v, ctx) => { if (ctx?.prev) qc.setQueryData(listKey, ctx.prev); fail("Couldn't remove it from saved")(_e); },
    onSettled: () => { refresh(); refreshInteractions(qc); },
  });

  const createCollection = useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await db.from("saved_collections").insert({ name: name.trim() }).select("id, name, created_at").single();
      if (error) throw error;
      return data as { id: string; name: string; created_at: string };
    },
    onSuccess: refresh,
    onError: (e: Error) => fail("Couldn't create the collection")(/duplicate|unique/i.test(e.message) ? new Error("You already have a collection with that name.") : e),
  });
  const renameCollection = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => { const { error } = await db.from("saved_collections").update({ name: name.trim() }).eq("id", id); if (error) throw error; },
    onSuccess: refresh, onError: fail("Couldn't rename it"),
  });
  const deleteCollection = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("saved_collections").delete().eq("id", id); if (error) throw error; },
    onSuccess: refresh, onError: fail("Couldn't delete the collection"),
  });
  const addToCollection = useMutation({
    mutationFn: async ({ collectionId, savedIds }: { collectionId: string; savedIds: string[] }) => {
      const { error } = await db.from("saved_collection_items").upsert(savedIds.map((saved_id) => ({ collection_id: collectionId, saved_id })), { onConflict: "collection_id,saved_id", ignoreDuplicates: true });
      if (error) throw error;
    },
    onSuccess: () => { refresh(); toast({ title: "Added to collection" }); }, onError: fail("Couldn't add to the collection"),
  });
  const removeFromCollection = useMutation({
    mutationFn: async ({ collectionId, savedIds }: { collectionId: string; savedIds: string[] }) => {
      const { error } = await db.from("saved_collection_items").delete().eq("collection_id", collectionId).in("saved_id", savedIds);
      if (error) throw error;
    },
    onSuccess: refresh, onError: fail("Couldn't remove it from the collection"),
  });
  return { unsave, createCollection, renameCollection, deleteCollection, addToCollection, removeFromCollection };
}
