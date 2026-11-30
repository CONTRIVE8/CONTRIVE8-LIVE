import { Link, useNavigate } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Bookmark, BookOpen, Heart, Lightbulb, MessageCircle, Play, Trophy, ExternalLink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SavedContent } from "@/components/saved/SavedContent";
import { useCommentedItems, useLikedItems, useSavedIdeas, useSavedLearning, useUnsaveIdea, useUnsaveLearning } from "@/hooks/useProfileActivity";
import { thumbnailUrl } from "@/hooks/useLearning";
import { useSavedHackathons, useToggleSave as useToggleHackathonSave } from "@/hooks/useHackRadar";
import { registerTarget, safeExternalUrl } from "@/lib/hackradarRules";
import { typeLabel } from "@/lib/learning";
import { EmptyState } from "@/components/profile/ProfileTabsContent";

const ago = (iso: string) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true }) : "");
const Loading = () => <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-md" />)}</div>;
const Failed = ({ retry }: { retry: () => void }) => <p className="py-10 text-center text-sm text-destructive">Couldn't load this. <button className="underline" onClick={() => retry()}>Retry</button></p>;
const explore = <Button variant="outline" asChild><Link to="/dashboard/social">Explore Feed</Link></Button>;

const DESTINATION: Record<string, string> = { idea: "/dashboard/ideas", post: "/dashboard/social", short: "/dashboard/shorts" };

export function LikedTab() {
  const navigate = useNavigate();
  const q = useLikedItems(true);
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed retry={q.refetch} />;
  const rows = q.data ?? [];
  if (rows.length === 0) return <EmptyState icon={Heart} title="No liked content yet" hint="Like posts, ideas and shorts to see them here." action={explore} />;
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold">Liked ({rows.length})</h2>
      <ul className="space-y-2">
        {rows.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => DESTINATION[item.target_type] && navigate(DESTINATION[item.target_type])}
              className="flex w-full items-center gap-3 rounded-md border border-border/60 p-3 text-left transition hover:bg-muted/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-destructive/10"><Heart className="h-5 w-5 fill-current text-destructive" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{item.content?.title || item.content?.caption || item.content?.description || "Content no longer available"}</span>
                <span className="mt-0.5 flex gap-2"><Badge variant="outline" className="text-xs capitalize">{item.target_type}</Badge>{item.content?.domain && <Badge variant="secondary" className="text-xs">{item.content.domain}</Badge>}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{ago(item.created_at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CommentedTab() {
  const q = useCommentedItems(true);
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed retry={q.refetch} />;
  const rows = q.data ?? [];
  if (rows.length === 0) return <EmptyState icon={MessageCircle} title="No comments yet" hint="Join conversations by commenting on posts and ideas." action={explore} />;
  return (
    <div>
      <h2 className="mb-3 text-sm font-semibold">My comments ({rows.length})</h2>
      <ul className="space-y-2">
        {rows.map((c) => (
          <li key={c.id} className="rounded-md border border-border/60 p-4">
            <div className="mb-2 flex items-center gap-2"><MessageCircle className="h-4 w-4 text-muted-foreground" /><Badge variant="outline" className="text-xs capitalize">{c.target_type}</Badge><span className="ml-auto text-xs text-muted-foreground">{ago(c.created_at)}</span></div>
            <p className="whitespace-pre-wrap break-words text-sm text-foreground/90">{c.content}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * SAVED CONTENT = what you saved from Home and SeedShorts.
 * (Idea Hub ideas live in Saved Ideas - the two never mix.)
 */
export function SavedContentTab() {
  const learning = useSavedLearning(true);
  const learningItems = learning.data?.items ?? [];
  return (
    <div className="space-y-6">
      <SavedContent embedded />
      {learningItems.length > 0 && <SavedLearningList items={learningItems} />}
    </div>
  );
}

function SavedLearningList({ items }: { items: NonNullable<ReturnType<typeof useSavedLearning>["data"]>["items"] }) {
  const unsave = useUnsaveLearning();
  return (
    <section className="space-y-3"><h3 className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><BookOpen className="h-4 w-4" />Learning materials ({items.length})</h3>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((c) => {
          const thumb = thumbnailUrl(c.thumbnail_path);
          return (
            <li key={c.id} className="relative">
              <Link to={`/dashboard/learning/c/${c.id}`} aria-label={`Open ${typeLabel(c.type)}: ${c.title}`}
                className="flex h-full items-center gap-3 rounded-lg border border-border/60 bg-card/60 p-3 pr-12 transition hover:border-primary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {thumb ? <img src={thumb} alt="" loading="lazy" className="h-14 w-20 shrink-0 rounded-lg object-cover" /> : <div className="flex h-14 w-20 shrink-0 items-center justify-center rounded-lg bg-primary/10"><BookOpen className="h-5 w-5 text-primary" /></div>}
                <div className="min-w-0"><p className="line-clamp-2 text-sm font-semibold leading-snug">{c.title}</p><p className="text-xs text-muted-foreground">{typeLabel(c.type)} · saved {ago(c.savedAt)}</p></div>
              </Link>
              <button type="button" aria-label={`Remove ${c.title} from saved`} disabled={unsave.isPending} onClick={() => unsave.mutate(c.id)}
                className="absolute right-3 top-3 rounded-full p-1.5 text-primary transition hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><Bookmark className="h-4 w-4 fill-current" /></button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** SAVED IDEAS = what you saved from the Idea Hub. Never contains posts, photos, videos or SeedShorts. */
export function SavedIdeasTab() {
  const q = useSavedIdeas(true);
  const unsave = useUnsaveIdea();
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed retry={q.refetch} />;
  const { ideas, unavailable } = q.data ?? { ideas: [], unavailable: 0 };
  const hubLink = <Button variant="outline" asChild><Link to="/dashboard/ideas">Explore Idea Hub</Link></Button>;
  if (ideas.length === 0 && unavailable === 0) {
    return <EmptyState icon={Lightbulb} title="No saved ideas yet" hint="Save ideas from the Idea Hub to find them here. Only you can see this tab." action={hubLink} />;
  }
  const note = unavailable > 0 && (
    <p className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground" role="status">
      {unavailable} saved {unavailable === 1 ? "idea is" : "ideas are"} no longer available (the author unpublished or removed {unavailable === 1 ? "it" : "them"}).
    </p>
  );
  if (ideas.length === 0) return <div className="space-y-4">{note}<EmptyState icon={Lightbulb} title="No saved ideas available" hint="Ideas you save from the Idea Hub appear here." action={hubLink} /></div>;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Saved ideas</h2><Badge variant="outline" className="gap-1"><Lightbulb className="h-3 w-3" />{ideas.length} {ideas.length === 1 ? "idea" : "ideas"}</Badge></div>
      {note}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {ideas.map((idea) => (
          <li key={idea.id} className="relative">
            <Link to={`/dashboard/ideas?idea=${idea.id}`} aria-label={`Open idea: ${idea.title}`}
              className="block h-full rounded-lg border border-border/60 bg-card/60 p-4 pr-12 transition hover:border-primary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <div className="mb-2 flex items-start justify-between gap-2"><h3 className="font-semibold leading-snug">{idea.title}</h3></div>
              <Badge variant="secondary" className="mb-2">{idea.domain}</Badge>
              <p className="line-clamp-3 text-sm text-muted-foreground">{idea.description}</p>
              {(idea.ownerName || idea.savedAt) && <p className="mt-2 text-xs text-muted-foreground">{[idea.ownerName && `by ${idea.ownerName}`, idea.savedAt && `saved ${ago(idea.savedAt)}`].filter(Boolean).join(" · ")}</p>}
            </Link>
            <button type="button" aria-label={`Remove ${idea.title} from saved ideas`} disabled={unsave.isPending} onClick={() => unsave.mutate(idea.id)}
              className="absolute right-3 top-3 rounded-full p-1.5 text-primary transition hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              <Bookmark className="h-4 w-4 fill-current" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** SAVED HACKATHONS = HackRadar listings you bookmarked. They are the same records HackRadar shows (nothing is copied). */
export function SavedHackathonsTab() {
  const q = useSavedHackathons();
  const toggle = useToggleHackathonSave();
  if (q.isLoading) return <Loading />;
  if (q.isError) return <Failed retry={q.refetch} />;
  const items = q.data ?? [];
  if (items.length === 0) {
    return <EmptyState icon={Trophy} title="No saved hackathons yet" hint="Bookmark a hackathon in HackRadar to find it here. Only you can see this tab."
      action={<Button variant="outline" asChild><Link to="/dashboard/hackathons">Open HackRadar</Link></Button>} />;
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><h2 className="text-sm font-semibold">Saved hackathons</h2><Badge variant="outline" className="gap-1"><Trophy className="h-3 w-3" />{items.length} {items.length === 1 ? "hackathon" : "hackathons"}</Badge></div>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {items.map((h) => {
          const target = registerTarget(h);
          const thumb = safeExternalUrl(h.image_url);
          const dl = h.registration_deadline ? new Date(h.registration_deadline) : null;
          const closed = !!dl && !isNaN(+dl) && +dl < Date.now();
          return (
            <li key={h.id} className="relative">
              <Link to={`/dashboard/hackathon/${h.id}`} aria-label={`Open hackathon: ${h.title}`}
                className="flex h-full gap-3 rounded-lg border border-border/60 bg-card/60 p-3 pr-12 transition hover:border-primary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                {thumb ? <img src={thumb} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-lg object-cover" /> : <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg bg-primary/10"><Trophy className="h-6 w-6 text-primary" /></div>}
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-semibold leading-snug">{h.title}</p>
                  {h.organizer && <p className="truncate text-xs text-muted-foreground">by {h.organizer}</p>}
                  <p className="mt-1 text-xs text-muted-foreground">{closed ? "Registration closed" : dl && !isNaN(+dl) ? `Register by ${dl.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "Deadline not listed"}</p>
                  {target && <span className="mt-1 inline-flex items-center gap-1 text-xs text-primary"><ExternalLink className="h-3 w-3" />{target.platform}</span>}
                </div>
              </Link>
              <button type="button" aria-label={`Remove ${h.title} from saved hackathons`} disabled={toggle.isPending} onClick={() => toggle.mutate({ id: h.id, save: false })}
                className="absolute right-3 top-3 rounded-full p-1.5 text-primary transition hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><Bookmark className="h-4 w-4 fill-current" /></button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
