/** Pure rules for the unified Saved screen (no network, no React) so they are unit-tested. */
export type SavedKind = "reel" | "post";
export type SavedFilter = "all" | "collections" | "reels" | "posts";
export const SAVED_FILTERS: { key: SavedFilter; label: string }[] = [
  { key: "all", label: "All" }, { key: "collections", label: "Collections" }, { key: "reels", label: "Reels" }, { key: "posts", label: "Posts" },
];

export interface SavedItem {
  savedId: string;
  targetType: "post" | "short";
  targetId: string;
  kind: SavedKind;
  title: string;
  thumbnail: string | null;
  authorName: string | null;
  savedAt: string;
  href: string;
}

/** What opens when a saved tile is tapped: the real page of the original. */
export function savedHref(targetType: "post" | "short", id: string): string {
  return targetType === "short" ? `/dashboard/short/${id}` : `/dashboard/post/${id}`;
}

/** Reels = SeedShorts AND video posts (the same videos SeedShorts plays); Posts = image and text posts. */
export function savedKind(targetType: "post" | "short", contentType?: string | null): SavedKind {
  return targetType === "short" || contentType === "video" ? "reel" : "post";
}

export function filterSaved(items: SavedItem[], filter: SavedFilter): SavedItem[] {
  if (filter === "reels") return items.filter((i) => i.kind === "reel");
  if (filter === "posts") return items.filter((i) => i.kind === "post");
  return items;
}

/** Only http(s) pictures are ever put in an <img>. */
export function safeThumb(url: string | null | undefined): string | null {
  if (!url) return null;
  const t = url.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  try { return new URL(t).toString(); } catch { return null; }
}

export const COLLECTION_NAME_MAX = 60;
/** null = fine, otherwise what to tell the person. */
export function collectionNameError(raw: string, existing: string[]): string | null {
  const n = raw.trim();
  if (!n) return "Give the collection a name.";
  if (n.length > COLLECTION_NAME_MAX) return `Keep the name under ${COLLECTION_NAME_MAX} characters.`;
  if (existing.some((e) => e.trim().toLowerCase() === n.toLowerCase())) return "You already have a collection with that name.";
  return null;
}
