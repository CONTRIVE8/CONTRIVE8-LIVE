import { useEffect, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PostCard } from "@/components/social";
import { useFeed, useExposure } from "@/hooks/useFeed";
import { useSeenOnView } from "@/hooks/useSeenOnView";
import { usePosts, type Post } from "@/hooks/usePosts";
import { usePrefetchRepostInfo } from "@/hooks/useReposts";
import { newItemsLabel } from "@/lib/feedRules";

/** One post in the feed. It tells the database "this was shown" only after it stayed on screen for a second. */
function FeedItem({ post, onDelete, onHide }: { post: Post; onDelete: (id: string) => void; onHide: (id: string) => void }) {
  const { record } = useExposure();
  const ref = useSeenOnView<HTMLDivElement>(() => record({ t: "post", id: post.id, k: "seen" }));
  return <div ref={ref}><PostCard post={post} onDelete={onDelete} onHide={onHide} /></div>;
}

const PULL_TRIGGER = 80;

export default function SocialFeed() {
  const feed = useFeed<Post>("home");
  const { deletePost } = usePosts();
  const { record } = useExposure();
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [pull, setPull] = useState(0);
  const startY = useRef<number | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const posts = feed.items.filter((p) => !hidden.has(p.id));
  usePrefetchRepostInfo("post", posts.map((p) => p.id));   // one request for every card's repost info

  // infinite scroll: ask for the next page a little before the end is reached
  useEffect(() => {
    const el = sentinel.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) feed.fetchNextPage(); }, { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [feed]);

  // The Refresh button: a fresh random mix every time, then back to the top
  const reshuffle = () => { void feed.shuffle(); topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const hide = (id: string) => { setHidden((s) => new Set(s).add(id)); record({ t: "post", id, k: "hide" }); };

  // pull to refresh (touch screens, at the very top of the page)
  const onTouchStart = (e: React.TouchEvent) => { startY.current = window.scrollY <= 0 ? e.touches[0].clientY : null; };
  const onTouchMove = (e: React.TouchEvent) => { if (startY.current != null) setPull(Math.max(0, Math.min(120, e.touches[0].clientY - startY.current))); };
  const onTouchEnd = () => { if (pull >= PULL_TRIGGER) reshuffle(); startY.current = null; setPull(0); };

  return (
    <div className="max-w-2xl mx-auto space-y-4" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <div ref={topRef} aria-hidden className="scroll-mt-24" />
      {/* Refresh: stays in view while scrolling and takes no room above the first post */}
      <div className="pointer-events-none sticky top-2 z-10 -my-2 flex h-0 justify-end">
        <button type="button" aria-label="Refresh feed" title="Refresh feed" onClick={reshuffle} disabled={feed.isRefreshing}
          className="pointer-events-auto grid h-10 w-10 -translate-y-1 place-items-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-secondary disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${feed.isRefreshing ? "animate-spin" : ""}`} aria-hidden />
        </button>
      </div>
      {/* Home starts directly with the posts (no header, no create button). Refreshing: pull down on a touch screen, the "N new" banner,
          the Refresh link at the end of the feed, and an automatic refresh when you come back after a minute. */}
      {(pull > 0 || feed.isRefreshing) && (
        <div className="flex justify-center text-xs text-muted-foreground" style={{ marginTop: pull ? pull / 3 : 0 }} role="status">
          <RefreshCw className="h-4 w-4 animate-spin mr-2" aria-hidden />{pull >= PULL_TRIGGER ? "Release to refresh" : feed.isRefreshing ? "Refreshing…" : "Pull to refresh"}
        </div>
      )}

      {feed.newCount > 0 && !feed.isRefreshing && (
        <button type="button" onClick={() => { void feed.refresh(); window.scrollTo({ top: 0, behavior: "smooth" }); }} data-testid="new-banner"
          className="sticky top-2 z-10 mx-auto flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-lg">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />{newItemsLabel(feed.newCount, "post")}: show
        </button>
      )}

      {feed.isLoading ? (
        <div className="space-y-4" role="status" aria-label="Loading your feed">{[0, 1, 2].map((i) => <div key={i} className="h-56 animate-pulse rounded-md bg-secondary/40" />)}</div>
      ) : feed.isError ? (
        <div role="alert" className="text-center py-12 space-y-3">
          <p className="text-foreground font-medium">We couldn't load your feed.</p>
          <p className="text-sm text-muted-foreground">This is a connection or server problem, not an empty feed.</p>
          <Button variant="outline" onClick={() => void feed.retry()}>Try again</Button>
        </div>
      ) : posts.length === 0 ? (
        <div className="text-center py-12"><p className="text-muted-foreground">No posts yet. Be the first to share something.</p></div>
      ) : (
        <div className="space-y-6">
          {posts.map((post) => <FeedItem key={post.id} post={post} onDelete={(id) => deletePost.mutate(id)} onHide={hide} />)}
          <div ref={sentinel} aria-hidden className="h-2" />
          {feed.isFetchingNextPage && <div className="flex justify-center py-4" role="status" aria-label="Loading more"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>}
          {feed.nextPageFailed && (
            <div role="alert" className="text-center py-4 space-y-2"><p className="text-sm text-muted-foreground">Couldn't load more posts.</p><Button variant="outline" size="sm" onClick={() => feed.fetchNextPage()}>Try again</Button></div>
          )}
          {!feed.hasNextPage && !feed.nextPageFailed && <div className="text-center py-6 space-y-2" data-testid="end-of-feed"><p className="text-sm text-muted-foreground">You're all caught up.</p><Button variant="ghost" size="sm" onClick={reshuffle} disabled={feed.isRefreshing} className="gap-2"><RefreshCw className={`h-4 w-4 ${feed.isRefreshing ? "animate-spin" : ""}`} aria-hidden />Refresh</Button></div>}
        </div>
      )}
    </div>
  );
}
