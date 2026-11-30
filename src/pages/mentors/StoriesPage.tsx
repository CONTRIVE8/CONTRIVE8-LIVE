import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Loader2, Newspaper, PenSquare, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/contexts/AuthContext";
import { useStoryCategories, useStoryFeed, useFeedVisit } from "@/hooks/useStories";
import { EmptyBox } from "@/components/mentor/MentorUi";
import { StoryCard } from "@/components/stories/StoryCard";

/** Stories & Experiences: published by approved mentors, read by everyone. A fresh, ranked feed every visit, loaded as you scroll. */
export default function StoriesPage() {
  const { role } = useAuth();
  const [params, setParams] = useSearchParams();
  const mentorId = params.get("mentor") ?? undefined; const tag = params.get("tag") ?? undefined;
  const [category, setCategory] = useState("all");
  const [text, setText] = useState(""); const [q, setQ] = useState("");
  const { asOf, refresh } = useFeedVisit();
  const cats = useStoryCategories();
  const feed = useStoryFeed({ category, q, mentorId, tag }, asOf);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);

  // load the next page just before the end of the list comes into view
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = feed;
  useEffect(() => {
    const el = sentinel.current; if (!el || !hasNextPage || typeof IntersectionObserver === "undefined") return;   // without it the "Load more" button does the job
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting && !isFetchingNextPage) void fetchNextPage(); }, { rootMargin: "600px 0px" });
    io.observe(el); return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, feed.items.length]);

  const filtered = !!q || category !== "all" || !!mentorId || !!tag;
  const clear = () => { setText(""); setQ(""); setCategory("all"); setParams({}); };
  const refreshing = feed.isFetching && !feed.isFetchingNextPage && !feed.isLoading;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search stories, topics and mentors" className="pl-10" aria-label="Search stories" /></div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={refresh} disabled={feed.isFetching} aria-label="Refresh stories"><RefreshCw className={`mr-1.5 h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />Refresh</Button>
          {role === "mentor" && <Button asChild><Link to="/dashboard/mentor/stories"><PenSquare className="mr-1.5 h-4 w-4" />My stories</Link></Button>}
        </div>
      </div>

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Category">
        {[{ slug: "all", label: "All" }, ...(cats.data ?? [])].map((c) => (
          <Button key={c.slug} size="sm" variant={category === c.slug ? "default" : "outline"} className="shrink-0 rounded-full" aria-pressed={category === c.slug} onClick={() => setCategory(c.slug)}>{c.label}</Button>
        ))}
      </div>
      {(mentorId || tag) && <div className="flex items-center gap-2 text-sm"><span className="text-muted-foreground">{mentorId ? "Showing stories by one mentor." : `Showing #${tag}.`}</span><Button size="sm" variant="ghost" onClick={() => setParams({})}><X className="mr-1 h-3 w-3" />Show everyone</Button></div>}

      {feed.isLoading ? (
        <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading stories">{Array.from({ length: 6 }).map((_, i) => <li key={i}><Skeleton className="h-96 w-full rounded-lg" /></li>)}</ul>
      ) : feed.isError ? (
        <div role="alert" className="flex flex-col items-center gap-3 rounded-md border border-dashed p-8 text-center"><p className="text-sm text-muted-foreground">We couldn't load the stories. Please try again.</p><Button variant="outline" size="sm" onClick={() => feed.refetch()}>Try again</Button></div>
      ) : feed.items.length === 0 ? (
        <EmptyBox title={filtered ? "No stories match" : "No stories yet"} hint={filtered ? "Try a different search or category." : "Approved mentors share their experiences here. Check back soon."}
          action={filtered ? <Button size="sm" variant="outline" onClick={clear}>Clear filters</Button> : <Newspaper className="h-5 w-5 text-muted-foreground" />} />
      ) : (
        <>
          <ul className={`grid gap-5 md:grid-cols-2 xl:grid-cols-3 ${refreshing ? "opacity-70 transition-opacity" : ""}`}>
            {feed.items.map((s, i) => <li key={s.id}><StoryCard story={s} priority={i < 3} /></li>)}
          </ul>
          <div ref={sentinel} className="flex min-h-12 items-center justify-center">
            {isFetchingNextPage ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading more stories" />
              : hasNextPage ? <Button variant="outline" size="sm" onClick={() => fetchNextPage()}>Load more stories</Button>
              : <p className="text-sm text-muted-foreground">You're all caught up. <button type="button" className="text-primary underline" onClick={refresh}>Refresh for new stories</button></p>}
          </div>
        </>
      )}
    </div>
  );
}
