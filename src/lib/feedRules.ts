/**
 * Pure rules for the Home feed and SeedShorts (no network, no React), so they are unit-tested.
 * The DATABASE ranks and pages the feed (feed_page); these helpers only merge pages, batch what a person saw, and decide when to refresh / load.
 */
export type FeedKind = "home" | "shorts";
export interface FeedCursor { score: number | string; id: string; as_of: string }
export interface FeedPage<T> { items: T[]; has_more: boolean; next_cursor: FeedCursor | null; as_of: string }

export const PAGE_SIZE: Record<FeedKind, number> = { home: 10, shorts: 8 };
/** a feed older than this is refreshed when the person comes back to it */
export const STALE_MS = 60_000;
/** how often (while the tab is visible) we ask "is there anything new?" */
export const NEW_POLL_MS = 60_000;
/** an item counts as SHOWN after it stayed on screen this long ... */
export const SEEN_MS = 1000;
/** ... and as a real VIEW of a video after this much playing, or half its length */
export const VIEW_MS = 3000;
export const VIEW_FRACTION = 0.5;
export const MAX_VIDEO_SECONDS = 180;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Merge pages into one list, keeping the first occurrence of an id (a safety net on top of the server's stable paging). */
export function dedupeById<T extends { id: string }>(pages: ReadonlyArray<ReadonlyArray<T>>): T[] {
  const seen = new Set<string>(); const out: T[] = [];
  for (const page of pages) for (const it of page) { if (!seen.has(it.id)) { seen.add(it.id); out.push(it); } }
  return out;
}

export const shouldRefreshOnReturn = (updatedAt: number | undefined, now: number, staleMs = STALE_MS) => !!updatedAt && now - updatedAt > staleMs;
export const newItemsLabel = (n: number, noun: "post" | "short") => (n <= 0 ? "" : `${n > 99 ? "99+" : n} new ${noun}${n === 1 ? "" : "s"}`);

export type ExposureKind = "seen" | "viewed" | "hide" | "unhide";
export interface ExposureEvent { t: "post" | "short"; id: string; k: ExposureKind }

/**
 * Batches what a person saw. The same "seen" / "viewed" for the same item is queued ONCE per page load (a re-render, a scroll back
 * or a second effect run changes nothing); the database is idempotent as well. hide / unhide always go through.
 */
export class ExposureQueue {
  private sent = new Set<string>();
  private pending: ExposureEvent[] = [];
  add(e: ExposureEvent): boolean {
    if (e.k === "seen" || e.k === "viewed") {
      const key = `${e.k}:${e.t}:${e.id}`;
      if (this.sent.has(key)) return false;
      this.sent.add(key);
    }
    this.pending.push(e);
    return true;
  }
  take(max = 100): ExposureEvent[] { return this.pending.splice(0, max); }
  /** put events back after a failed send (once), so nothing is lost on a network blip */
  requeue(events: ExposureEvent[]) { this.pending.unshift(...events); }
  get size() { return this.pending.length; }
}

/** Has the person watched enough for a real view? */
export function watchedEnough(playedMs: number, durationSec: number | null | undefined): boolean {
  if (playedMs >= VIEW_MS) return true;
  return !!durationSec && durationSec > 0 && playedMs >= durationSec * 1000 * VIEW_FRACTION;
}

/** Which videos may load: the one playing and, when practical, only the next. Never the whole feed. */
export type LoadRole = "active" | "next" | "none";
export function loadRole(index: number, active: number, saveData = false): LoadRole {
  if (index === active) return "active";
  if (index === active + 1 && !saveData) return "next";
  return "none";
}

const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
/** Checks before a video is uploaded; null means fine. Duration is read from the file itself (null = could not be read). */
export function videoProblem(f: { type: string; size: number; duration: number | null }): string | null {
  if (!VIDEO_TYPES.includes(f.type)) return "Please choose an MP4, WebM or MOV video.";
  if (f.size > MAX_VIDEO_BYTES) return "Videos can be at most 50 MB.";
  if (f.duration == null || !Number.isFinite(f.duration)) return "We couldn't read this video. Please try another file.";
  if (f.duration > MAX_VIDEO_SECONDS) return `Videos can be at most ${MAX_VIDEO_SECONDS / 60} minutes (this one is ${Math.ceil(f.duration / 60)}).`;
  return null;
}
export function imageProblem(f: { type: string; size: number }): string | null {
  if (!f.type.startsWith("image/")) return "Please choose an image file.";
  if (f.size > MAX_IMAGE_BYTES) return "Images can be at most 10 MB.";
  return null;
}

/** The storage path ("<user>/<file>") of a public media URL in a bucket, so a failed publish can remove its own upload. */
export function storagePathOf(url: string, bucket: string): string | null {
  const marker = `/storage/v1/object/public/${bucket}/`;
  const i = url.indexOf(marker);
  return i < 0 ? null : decodeURIComponent(url.slice(i + marker.length).split("?")[0]);
}

/**
 * A new random order for the Refresh button. Fisher-Yates with the browser's secure random numbers. The first item is never the one that
 * was first before (when there is more than one), so a refresh always visibly changes what the person sees first.
 */
export function shuffled<T extends { id: string }>(items: ReadonlyArray<T>, previousFirstId?: string | null, random: () => number = secureRandom): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  if (a.length > 1 && previousFirstId && a[0].id === previousFirstId) { const j = 1 + Math.floor(random() * (a.length - 1)); [a[0], a[j]] = [a[j], a[0]]; }
  return a;
}
function secureRandom(): number {
  const c = typeof globalThis !== "undefined" ? (globalThis as { crypto?: Crypto }).crypto : undefined;
  if (c?.getRandomValues) { const b = new Uint32Array(1); c.getRandomValues(b); return b[0] / 4294967296; }
  return Math.random();
}

/** How many ranked pages a Refresh draws from before shuffling, so the result is a different MIX and not only a different order. */
export const SHUFFLE_PAGES: Record<FeedKind, number> = { home: 4, shorts: 5 };

/** The Refresh pool is fetched in at most this many feed_page calls (bigger pages, fewer round trips). */
export const SHUFFLE_REQUESTS = 2;
/** Per-call limit used by the Refresh button: same total pool as before (PAGE_SIZE * SHUFFLE_PAGES), split across SHUFFLE_REQUESTS calls. */
export const shuffleLimit = (kind: FeedKind): number => Math.ceil((PAGE_SIZE[kind] * SHUFFLE_PAGES[kind]) / SHUFFLE_REQUESTS);
