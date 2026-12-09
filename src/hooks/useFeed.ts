import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type InfiniteData, type QueryClient, useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { dedupeById, ExposureQueue, type ExposureEvent, type FeedCursor, type FeedKind, type FeedPage, NEW_POLL_MS, PAGE_SIZE, shouldRefreshOnReturn, shuffled, SHUFFLE_PAGES, SHUFFLE_REQUESTS, shuffleLimit, STALE_MS } from "@/lib/feedRules";
import { devWarn } from "@/lib/logger";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // the feed functions are newer than the generated types

/**
 * One reusable feed: the DATABASE ranks it and hands out pages with a cursor (feed_page). A page already shown never changes under the
 * person's feet, new posts arrive as an "N new" banner (not a jump), and coming back after a minute re-fetches the first page only.
 */
export function useFeed<T extends { id: string }>(kind: FeedKind, opts: { category?: string; creator?: string } = {}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = useMemo(() => ["feed", kind, user?.id ?? null, opts.category ?? "all", opts.creator ?? null] as const, [kind, user?.id, opts.category, opts.creator]);

  const q = useInfiniteQuery<FeedPage<T>, Error, InfiniteData<FeedPage<T>, FeedCursor | null>, typeof key, FeedCursor | null>({
    queryKey: key,
    enabled: !!user,
    initialPageParam: null,
    queryFn: async ({ pageParam, signal }) => {
      const { data, error } = await db
        .rpc("feed_page", { _kind: kind, _limit: PAGE_SIZE[kind], _cursor: pageParam, _category: opts.category && opts.category !== "all" ? opts.category : null, _creator: opts.creator ?? null })
        .abortSignal(signal);
      if (error) throw error;      // a failed query is an ERROR the screen shows (with retry); it is never rendered as an empty feed
      return data as FeedPage<T>;
    },
    getNextPageParam: (last) => (last.has_more ? last.next_cursor ?? undefined : undefined),
    staleTime: STALE_MS,
    refetchOnMount: false, refetchOnWindowFocus: false,
    gcTime: 10 * 60_000,
  });

  const items = useMemo(() => dedupeById((q.data?.pages ?? []).map((p) => p.items)), [q.data]);
  const [shuffling, setShuffling] = useState(false);
  const asOf = q.data?.pages[0]?.as_of ?? null;

  /** Start over from the top: keep only the first (visible) page, then ask for a fresh first page. */
  const refresh = useCallback(async () => {
    qc.setQueryData<InfiniteData<FeedPage<T>, FeedCursor | null>>(key, (d) => (d ? { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) } : d));
    await q.refetch();
  }, [qc, key, q]);

  /**
   * The Refresh button: draw several ranked pages, mix them, and show the mix as the new first page. Every press gives a different order and
   * a different selection, and the pages after it carry on from where the last drawn page ended, so nothing is repeated further down.
   */
  const shuffle = useCallback(async () => {
    if (shuffling) return;
    setShuffling(true);
    try {
      const pool: T[] = []; let cursor: FeedCursor | null = null; let first: FeedPage<T> | null = null; let last: FeedPage<T> | null = null;
      for (let i = 0; i < SHUFFLE_REQUESTS; i++) {
        const { data, error } = await db.rpc("feed_page", { _kind: kind, _limit: shuffleLimit(kind), _cursor: cursor, _category: opts.category && opts.category !== "all" ? opts.category : null, _creator: opts.creator ?? null });
        if (error) throw error;
        const page = data as FeedPage<T>;
        first ??= page; last = page; pool.push(...page.items);
        if (!page.has_more || !page.next_cursor) break;
        cursor = page.next_cursor;
      }
      if (!first || !last) return;
      const previousFirst = qc.getQueryData<InfiniteData<FeedPage<T>, FeedCursor | null>>(key)?.pages[0]?.items[0]?.id ?? null;
      const mixed = shuffled(dedupeById([pool]), previousFirst);
      qc.setQueryData<InfiniteData<FeedPage<T>, FeedCursor | null>>(key, { pages: [{ items: mixed, has_more: last.has_more, next_cursor: last.next_cursor, as_of: first.as_of }], pageParams: [null] });
    } catch (e) {
      devWarn("Could not refresh the feed", e instanceof Error ? e.message : String(e));
    } finally { setShuffling(false); }
  }, [shuffling, kind, opts.category, opts.creator, qc, key]);

  // Coming back to a feed that has been sitting for a while: refresh it once (not on every re-render, not twice in Strict Mode)
  const checked = useRef<string>("");
  useEffect(() => {
    const k = key.join("|");
    if (!user || q.isLoading || checked.current === k) return;
    checked.current = k;
    if (q.data && shouldRefreshOnReturn(q.dataUpdatedAt, Date.now())) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, user, q.isLoading]);

  // "N new since you loaded": a cheap count while the tab is visible
  const fresh = useQuery({
    queryKey: ["feed-new", kind, user?.id ?? null, asOf],
    enabled: !!user && !!asOf && !q.isFetching,
    refetchInterval: () => (typeof document !== "undefined" && document.visibilityState === "visible" ? NEW_POLL_MS : false),
    refetchOnWindowFocus: true,
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await db.rpc("feed_new_count", { _kind: kind, _since: asOf }).abortSignal(signal);
      if (error) throw error;
      return Number(data ?? 0);
    },
  });

  return {
    items, asOf, key,
    isLoading: q.isLoading,
    isError: q.isError && !q.isFetchNextPageError, error: q.error,
    isRefreshing: (q.isRefetching && !q.isFetchingNextPage) || shuffling,
    hasNextPage: !!q.hasNextPage, isFetchingNextPage: q.isFetchingNextPage, nextPageFailed: q.isFetchNextPageError,
    fetchNextPage: () => { if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage(); },
    retry: () => q.refetch(),
    refresh,
    /** the Refresh button: a fresh random mix */
    shuffle,
    newCount: fresh.data ?? 0,
  };
}

/** After this person publishes or deletes something, every cached feed restarts from a fresh first page. */
export function refreshAllFeeds(qc: QueryClient) {
  qc.setQueriesData<InfiniteData<FeedPage<{ id: string }>, FeedCursor | null>>({ queryKey: ["feed"] }, (d) => (d && d.pages ? { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) } : d));
  void qc.invalidateQueries({ queryKey: ["feed"] });
  void qc.invalidateQueries({ queryKey: ["feed-new"] });
}

// ---------------------------------------------------------------------------------------------------------------------------
// What the person was shown / watched / hid. Batched (every few seconds, and when the page is left), once per item per page load.
// ---------------------------------------------------------------------------------------------------------------------------
const queue = new ExposureQueue();
let timer: ReturnType<typeof setTimeout> | null = null;
let retried = false;
let listening = false;

async function flush() {
  timer = null;
  const events = queue.take(100);
  if (!events.length) return;
  const { error } = await db.rpc("record_content_exposure", { _events: events });
  if (error) { if (!retried) { retried = true; queue.requeue(events); schedule(); } else devWarn("Could not record what you viewed", error.message); }
  else retried = false;
  if (queue.size > 0) schedule();
}
function schedule(ms = 4000) { if (!timer) timer = setTimeout(() => { void flush(); }, ms); }
function listen() {
  if (listening || typeof document === "undefined") return;
  listening = true;
  const now = () => { if (timer) { clearTimeout(timer); timer = null; } void flush(); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") now(); });
  window.addEventListener("pagehide", now);
}

export function useExposure() {
  const { user } = useAuth();
  useEffect(() => { listen(); }, []);
  const record = useCallback((e: ExposureEvent) => { if (user && queue.add(e)) schedule(); }, [user]);
  return { record };
}
