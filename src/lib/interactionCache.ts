import type { QueryClient } from "@tanstack/react-query";

/**
 * Home and SeedShorts are two views of the SAME records: a video post lives in the `posts` cache (Home) and also in the `shorts` cache
 * (SeedShorts, flagged source "post"). When someone likes / unlikes, every cached copy of that item is patched at once, so the other
 * screen is right the instant it is opened (and re-checked against the server straight after).
 */
type Item = { id: string; is_liked?: boolean; likes_count?: number; source?: "short" | "post" };
export type ItemKind = "post" | "short";

/** Does this cached item represent (kind, id)? In the shorts cache a video post has source "post"; a real short has source "short". */
function matches(item: Item, kind: ItemKind, id: string, cache: "posts" | "shorts"): boolean {
  if (!item || item.id !== id) return false;
  if (cache === "posts") return kind === "post";
  return kind === "post" ? item.source === "post" : item.source !== "post";
}

/** Patch every cached copy; returns an undo function (used if the database refuses). */
export function patchLikeEverywhere(qc: QueryClient, kind: ItemKind, id: string, liked: boolean): () => void {
  const snapshots: Array<[readonly unknown[], unknown]> = [];
  for (const cache of ["posts", "shorts"] as const) {
    for (const [key, data] of qc.getQueriesData<Item[]>({ queryKey: [cache] })) {
      if (!Array.isArray(data) || !data.some((i) => matches(i, kind, id, cache))) continue;
      snapshots.push([key, data]);
      qc.setQueryData<Item[]>(key, data.map((i) => (matches(i, kind, id, cache)
        ? { ...i, is_liked: liked, likes_count: Math.max(0, (i.likes_count ?? 0) + (liked === !!i.is_liked ? 0 : liked ? 1 : -1)) }
        : i)));
    }
  }
  return () => snapshots.forEach(([key, data]) => qc.setQueryData(key, data));
}

/** After any like / save change: re-read both feeds and every saved list, so no screen can stay stale. */
export function refreshInteractions(qc: QueryClient) {
  for (const k of ["posts", "shorts", "saved-posts", "saved-post-ids", "saved-items", "profile-liked"]) qc.invalidateQueries({ queryKey: [k] });
}
