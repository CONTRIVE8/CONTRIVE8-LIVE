/** Wording and shape of the repost UI. Pure, so it is tested without a screen. */
export interface RepostPerson { id: string; full_name: string | null; username: string | null; avatar_url: string | null; caption: string | null; created_at: string }
export interface RepostInfo { count: number; byMe: boolean; lastAt: string | null; recent: RepostPerson[] }
export const NO_REPOSTS: RepostInfo = { count: 0, byMe: false, lastAt: null, recent: [] };
export type RepostKind = "post" | "short";

const nameOf = (p: RepostPerson) => p.full_name?.trim() || (p.username ? `@${p.username}` : "Someone");

/**
 * "↻ You reposted" / "Aditya reposted" / "Aditya and Kishu reposted" / "Aditya and 2 others reposted".
 * `null` when nobody reposted (the plain Repost button is shown instead of any banner).
 */
export function repostHeadline(info: RepostInfo, meId: string | null | undefined): string | null {
  if (!info || info.count <= 0) return null;
  const mine = info.byMe || info.recent.some((p) => p.id === meId);
  const others = info.recent.filter((p) => p.id !== meId);
  if (mine) {
    if (info.count === 1) return "You reposted";
    const more = info.count - 1;
    return more === 1 && others[0] ? `You and ${nameOf(others[0])} reposted` : `You and ${more} ${more === 1 ? "other" : "others"} reposted`;
  }
  const first = others[0];
  if (!first) return `${info.count} ${info.count === 1 ? "repost" : "reposts"}`;
  if (info.count === 1) return `${nameOf(first)} reposted`;
  if (info.count === 2 && others[1]) return `${nameOf(first)} and ${nameOf(others[1])} reposted`;
  const more = info.count - 1;
  return `${nameOf(first)} and ${more} ${more === 1 ? "other" : "others"} reposted`;
}

/** The thoughts to show above the original: the newest reposter's, if they wrote any. */
export function featuredThoughts(info: RepostInfo): RepostPerson | null {
  const p = info.recent.find((x) => x.caption && x.caption.trim());
  return p ?? null;
}

/** A repost can't be made of your own content (the database refuses it too). */
export const canRepostOwn = false;
export const MAX_THOUGHTS = 500;

/** Feed order: an old post that someone just reposted comes back up. */
export function bumpTime(createdAt: string, info: RepostInfo | undefined): number {
  const c = new Date(createdAt).getTime();
  const r = info?.lastAt ? new Date(info.lastAt).getTime() : 0;
  return Math.max(c, r);
}

export function describeRepostError(message: string | undefined): string {
  const m = (message ?? "").toLowerCase();
  if (m.includes("duplicate") || m.includes("unique")) return "You've already reposted this.";
  if (m.includes("row-level security") || m.includes("permission")) return "This can't be reposted. Only public posts from public profiles can be.";
  if (m.includes("network") || m.includes("fetch")) return "Couldn't reach the server. Check your connection and try again.";
  return "Couldn't repost this. Please try again.";
}
