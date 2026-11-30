import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShortPlayer } from "@/components/social";
import { useFeed, useExposure } from "@/hooks/useFeed";
import { type Short } from "@/hooks/useShorts";
import { usePrefetchRepostInfo } from "@/hooks/useReposts";
import { loadRole, newItemsLabel } from "@/lib/feedRules";
import { cn } from "@/lib/utils";

type Conn = { saveData?: boolean };

export default function Shorts() {
  const [currentIndex, setCurrentIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const feed = useFeed<Short>("shorts");
  const { record } = useExposure();
  const shorts = feed.items;
  const saveData = typeof navigator !== "undefined" && !!(navigator as Navigator & { connection?: Conn }).connection?.saveData;

  // repost info for the whole feed in two calls (SeedShorts + the video posts SeedShorts also shows)
  usePrefetchRepostInfo("short", shorts.filter((s) => s.source !== "post").map((s) => s.id));
  usePrefetchRepostInfo("post", shorts.filter((s) => s.source === "post").map((s) => s.id));

  // the next page is requested while the person is still a few shorts away from the end
  useEffect(() => { if (shorts.length && currentIndex >= shorts.length - 3) feed.fetchNextPage(); }, [currentIndex, shorts.length, feed]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const c = e.currentTarget;
    const i = Math.round(c.scrollTop / Math.max(c.clientHeight, 1));
    if (i !== currentIndex && i >= 0 && i < shorts.length) setCurrentIndex(i);
  };
  const go = useCallback((delta: number) => {
    const c = containerRef.current; if (!c) return;
    const i = Math.min(Math.max(currentIndex + delta, 0), Math.max(shorts.length - 1, 0));
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    c.scrollTo({ top: i * c.clientHeight, behavior: reduce ? "auto" : "smooth" });
  }, [currentIndex, shorts.length]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === "ArrowDown" || e.key === "j" || e.key === "PageDown") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowUp" || e.key === "k" || e.key === "PageUp") { e.preventDefault(); go(-1); }
  };

  // "N new": the newest items, in order. The round Refresh button: a fresh random mix every time.
  const showNew = () => { void feed.refresh(); setCurrentIndex(0); containerRef.current?.scrollTo({ top: 0 }); };
  const reshuffle = () => { void feed.shuffle(); setCurrentIndex(0); containerRef.current?.scrollTo({ top: 0 }); };

  const body = feed.isLoading ? (
    <div className="flex-1 flex items-center justify-center" role="status" aria-label="Loading SeedShorts"><Loader2 className="h-8 w-8 animate-spin text-white/80" /></div>
  ) : feed.isError ? (
    <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6">
      <p className="font-medium text-white">We couldn't load SeedShorts.</p>
      <p className="text-sm text-white/70">This is a connection or server problem, not an empty feed.</p>
      <Button variant="outline" className="border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => void feed.retry()}>Try again</Button>
    </div>
  ) : shorts.length === 0 ? (
    <div className="flex-1 flex flex-col items-center justify-center gap-4"><p className="text-white/70">No shorts available yet.</p></div>
  ) : (
    <div className="relative flex-1 min-h-0">
      <div ref={containerRef} onScroll={handleScroll} onKeyDown={onKey} tabIndex={0} aria-label="SeedShorts. Use the up and down arrow keys to move between shorts."
        className="h-full overflow-y-scroll overscroll-contain snap-y snap-mandatory outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/40" style={{ scrollSnapType: "y mandatory" }}>
        {shorts.map((short, index) => (
          <div key={short.id} className="h-full w-full snap-start snap-always">
            <ShortPlayer
              short={short}
              isActive={index === currentIndex}
              load={loadRole(index, currentIndex, saveData)}
              onSeen={() => record({ t: short.source === "post" ? "post" : "short", id: short.id, k: "seen" })}
              onViewed={() => record({ t: short.source === "post" ? "post" : "short", id: short.id, k: "viewed" })}
            />
          </div>
        ))}
        {feed.isFetchingNextPage && <div className="flex justify-center py-4"><Loader2 className="h-6 w-6 animate-spin text-white/80" aria-label="Loading more" /></div>}
        {feed.nextPageFailed && <div role="alert" className="text-center py-4"><Button variant="outline" size="sm" className="border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white" onClick={() => feed.fetchNextPage()}>Couldn't load more. Try again</Button></div>}
        {!feed.hasNextPage && !feed.nextPageFailed && <p className="py-6 text-center text-sm text-white/60" data-testid="end-of-shorts">You've seen everything for now. Check back soon.</p>}
      </div>
      {/* laptop navigation: round up / down buttons on the right edge (phones and tablets swipe) */}
      <div className="absolute right-6 top-1/2 z-20 hidden -translate-y-1/2 flex-col gap-3 lg:flex">
        <button type="button" aria-label="Previous short" disabled={currentIndex === 0} onClick={() => go(-1)} className="grid h-12 w-12 place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 disabled:opacity-30"><ChevronUp className="h-6 w-6" /></button>
        <button type="button" aria-label="Next short" disabled={currentIndex >= shorts.length - 1} onClick={() => go(1)} className="grid h-12 w-12 place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25 disabled:opacity-30"><ChevronDown className="h-6 w-6" /></button>
      </div>
    </div>
  );

  return (
    <div className="relative flex h-[calc(100dvh-4rem)] flex-col bg-[#141311] text-white">
      {/* No tab bar: the feed starts right under the header. Refresh / "N new" floats over the video instead of reserving a row. */}
      <div className="pointer-events-none absolute right-3 top-3 z-30 md:right-6 md:top-4">
        {feed.newCount > 0 ? (
          <button type="button" onClick={showNew} data-testid="new-shorts" className="pointer-events-auto flex items-center gap-1.5 whitespace-nowrap rounded-full bg-primary px-3 py-2 text-xs font-medium text-primary-foreground">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden />{newItemsLabel(feed.newCount, "short")}
          </button>
        ) : (
          <Button variant="ghost" size="icon" className="pointer-events-auto h-9 w-9 rounded-full bg-black/40 text-white hover:bg-black/60 hover:text-white md:bg-white/15 md:hover:bg-white/25" aria-label="Refresh SeedShorts" disabled={feed.isRefreshing} onClick={reshuffle}><RefreshCw className={cn("h-4 w-4", feed.isRefreshing && "animate-spin")} /></Button>
        )}
      </div>
      {body}
    </div>
  );
}
