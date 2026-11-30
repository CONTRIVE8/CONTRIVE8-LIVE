import { useState } from "react";
import { Link } from "react-router-dom";
import { Archive, ArchiveRestore, Eye, FileText, Heart, MessageCircle, MoreHorizontal, Newspaper, Pencil, PenSquare, Plus, Send, Share2, Trash2, Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useDeleteStory, useMyOverview, useMyStories, useSetStoryStatus, type StoryCardData } from "@/hooks/useStories";
import { QueryState, EmptyBox } from "@/components/mentor/MentorUi";
import { StoryCover, whenLabel } from "@/components/stories/StoryCard";
import { storyPath, type StoryStatus } from "@/lib/stories";

const TABS: { key: "all" | StoryStatus; label: string }[] = [{ key: "all", label: "All stories" }, { key: "published", label: "Published" }, { key: "draft", label: "Drafts" }, { key: "archived", label: "Archived" }];

function Stat({ icon: Icon, label, value }: { icon: typeof Eye; label: string; value: number | string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground"><Icon className="h-3.5 w-3.5" />{label}</div>
      <p className="mt-1 font-display text-2xl font-bold tabular-nums">{typeof value === "number" ? value.toLocaleString() : value}</p>
    </div>
  );
}

const STATUS_STYLE: Record<StoryStatus, string> = { published: "border-success/40 text-success", draft: "border-warning/40 text-warning", archived: "text-muted-foreground" };

function Row({ s, onDelete }: { s: StoryCardData; onDelete: (s: StoryCardData) => void }) {
  const set = useSetStoryStatus();
  const down = s.moderation_status !== "none";
  return (
    <li className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:flex-row">
      <div className="aspect-[16/9] w-full shrink-0 overflow-hidden rounded-md bg-muted sm:aspect-auto sm:h-28 sm:w-48"><StoryCover story={s} /></div>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className={STATUS_STYLE[s.status]}>{s.status === "published" ? "Published" : s.status === "draft" ? "Draft" : "Archived"}</Badge>
          {down && <Badge variant="destructive">Taken down by moderators</Badge>}
          {s.category_label && <Badge variant="secondary" className="bg-primary/10 text-primary">{s.category_label}</Badge>}
          <span className="text-xs text-muted-foreground">{s.status === "published" ? `Published ${whenLabel(s.published_at)}` : `Edited ${whenLabel(s.updated_at)}`}</span>
        </div>
        <h3 className="font-display text-lg font-semibold leading-snug"><Link to={`/dashboard/mentor/stories/${s.id}/edit`} className="hover:underline">{s.title || "Untitled story"}</Link></h3>
        <p className="line-clamp-2 text-sm text-muted-foreground">{s.excerpt || "No description yet."}</p>
        {down && s.moderation_reason && <p className="text-sm text-destructive">Reason: {s.moderation_reason}</p>}
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <div className="flex items-center gap-1.5"><dt className="sr-only">Views</dt><Eye className="h-3.5 w-3.5" /><dd>{s.views_count}</dd></div>
          <div className="flex items-center gap-1.5"><dt className="sr-only">Likes</dt><Heart className="h-3.5 w-3.5" /><dd>{s.likes_count}</dd></div>
          <div className="flex items-center gap-1.5"><dt className="sr-only">Comments</dt><MessageCircle className="h-3.5 w-3.5" /><dd>{s.comments_count}</dd></div>
          <div className="flex items-center gap-1.5"><dt className="sr-only">Shares</dt><Share2 className="h-3.5 w-3.5" /><dd>{s.shares_count}</dd></div>
        </dl>
      </div>
      <div className="flex shrink-0 items-start gap-2 sm:flex-col">
        <Button asChild size="sm"><Link to={`/dashboard/mentor/stories/${s.id}/edit`}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Link></Button>
        <Button asChild size="sm" variant="outline"><Link to={storyPath(s.id)}><Eye className="mr-1 h-3.5 w-3.5" />Preview</Link></Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`More actions for ${s.title}`}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {s.status !== "published" && !down && <DropdownMenuItem onClick={() => set.mutate({ id: s.id, status: "published" })}><Send className="mr-2 h-4 w-4" />Publish</DropdownMenuItem>}
            {s.status === "published" && <DropdownMenuItem onClick={() => set.mutate({ id: s.id, status: "draft" })}><Undo2 className="mr-2 h-4 w-4" />Move to drafts</DropdownMenuItem>}
            {s.status !== "archived" && <DropdownMenuItem onClick={() => set.mutate({ id: s.id, status: "archived" })}><Archive className="mr-2 h-4 w-4" />Archive</DropdownMenuItem>}
            {s.status === "archived" && <DropdownMenuItem onClick={() => set.mutate({ id: s.id, status: "draft" })}><ArchiveRestore className="mr-2 h-4 w-4" />Restore as draft</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onDelete(s)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

/** Mentor Dashboard: My Stories & Experiences. The overview, the four tabs and every action on the author's own stories. */
export default function MyStories() {
  const [tab, setTab] = useState<"all" | StoryStatus>("all");
  const ov = useMyOverview(); const list = useMyStories(tab); const del = useDeleteStory();
  const [deleting, setDeleting] = useState<StoryCardData | null>(null);
  const o = ov.data;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-2xl font-bold sm:text-3xl">My Stories &amp; Experiences</h1><p className="text-sm text-muted-foreground">Write, publish and manage what you share with students and innovators.</p></div>
        <div className="flex gap-2"><Button asChild variant="outline"><Link to="/dashboard/mentors/stories"><Newspaper className="mr-1.5 h-4 w-4" />Browse all stories</Link></Button><Button asChild><Link to="/dashboard/mentor/stories/new"><Plus className="mr-1.5 h-4 w-4" />Write a story</Link></Button></div>
      </header>

      <section aria-label="Overview" className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {ov.isLoading ? Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-lg" />) : (
          <>
            <Stat icon={FileText} label="Published" value={o?.published ?? 0} /><Stat icon={Eye} label="Views" value={o?.views ?? 0} /><Stat icon={Heart} label="Likes" value={o?.likes ?? 0} />
            <Stat icon={MessageCircle} label="Comments" value={o?.comments ?? 0} /><Stat icon={Share2} label="Shares" value={o?.shares ?? 0} /><Stat icon={PenSquare} label="Drafts" value={o?.drafts ?? 0} /><Stat icon={Archive} label="Archived" value={o?.archived ?? 0} />
          </>
        )}
      </section>
      {ov.isError && <p role="alert" className="text-sm text-destructive">We couldn't load your numbers. <button className="underline" onClick={() => ov.refetch()}>Try again</button></p>}
      {(o?.recent?.length ?? 0) > 0 && (
        <section aria-label="Recently published" className="space-y-2"><h2 className="text-sm font-semibold text-muted-foreground">Recently published</h2>
          <ul className="grid gap-2 md:grid-cols-3">{o!.recent.map((r) => <li key={r.id}><Link to={storyPath(r.id)} className="flex items-center justify-between gap-3 rounded-md border bg-card px-4 py-3 text-sm hover:border-primary/40"><span className="truncate font-medium">{r.title}</span><span className="flex shrink-0 items-center gap-1 text-muted-foreground"><Heart className="h-3 w-3" />{r.likes_count}</span></Link></li>)}</ul></section>
      )}

      <div role="tablist" aria-label="Story status" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={`-mb-px shrink-0 border-b-2 px-4 py-2 text-sm font-medium transition-colors ${tab === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
            {t.label}{o ? <span className="ml-1.5 text-xs text-muted-foreground">{t.key === "all" ? o.published + o.drafts + o.archived : o[t.key === "published" ? "published" : t.key === "draft" ? "drafts" : "archived"]}</span> : null}
          </button>
        ))}
      </div>
      <QueryState query={list} empty={(list.data ?? []).length === 0} emptyTitle={tab === "all" ? "You haven't written a story yet" : `No ${tab === "draft" ? "drafts" : tab} stories`}
        emptyHint="Share a journey, a lesson from failure or advice you wish you'd had. Drafts stay private until you publish." emptyAction={<Button asChild size="sm"><Link to="/dashboard/mentor/stories/new"><Plus className="mr-1 h-4 w-4" />Write a story</Link></Button>}>
        <ul className="space-y-3">{(list.data ?? []).map((s) => <Row key={s.id} s={s} onDelete={setDeleting} />)}</ul>
      </QueryState>
      {list.data && list.data.length === 0 && tab === "all" ? null : null}

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete this story?</AlertDialogTitle><AlertDialogDescription>“{deleting?.title}” and all of its likes and comments will be removed for good. To hide it instead, archive it.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel><AlertDialogAction onClick={() => deleting && del.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}>Delete story</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
