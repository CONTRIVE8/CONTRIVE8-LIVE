import { Link } from "react-router-dom";
import { Bookmark, BookmarkCheck, CheckCircle2, Clock, Eye, Heart, Layers, HelpCircle, BrainCircuit } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { PersonLink } from "@/components/profile/PersonLink";
import { TypeIcon, typeGradient } from "@/components/learning/TypeIcon";
import { thumbnailUrl, useToggleSave, type LearningCardData } from "@/hooks/useLearning";
import { useAuth } from "@/contexts/AuthContext";
import { compactCount, difficultyLabel, formatDuration, learningPath, typeLabel } from "@/lib/learning";
import { cn } from "@/lib/utils";

const initials = (n?: string | null) => (n ? n.split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2) : "U");

/** One consistent card for every kind of learning content. The whole card opens the item; the mentor's name opens their profile. */
export function LearningCard({ item, className, compact = false, to, showStatus = false }: {
  item: LearningCardData; className?: string; compact?: boolean; to?: string; showStatus?: boolean;
}) {
  const { user } = useAuth();
  const save = useToggleSave(item.id);
  const thumb = thumbnailUrl(item.thumbnail_path);
  const pct = item.my?.percent ?? 0;
  const done = item.my?.status === "completed";
  const dur = formatDuration(item.duration_minutes);
  const href = to ?? learningPath(item.id);

  return (
    <article className={cn("group relative flex flex-col overflow-hidden rounded-md border border-border/60 bg-card transition-all hover:border-primary/40 ", compact ? "w-64 shrink-0 snap-start" : "w-full", className)}>
      <Link to={href} className="absolute inset-0 z-[1]" aria-label={`Open ${item.title}`} />
      <div className={cn("relative aspect-video w-full overflow-hidden ", typeGradient(item.type), "bg-muted/40")}>
        {thumb ? <img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-300 " />
          : <div className="flex h-full w-full items-center justify-center"><TypeIcon type={item.type} className="h-10 w-10 text-foreground/50" /></div>}
        <div className="absolute left-2 top-2 flex gap-1.5">
          <Badge variant="secondary" className="gap-1 bg-background"><TypeIcon type={item.type} className="h-3 w-3" />{typeLabel(item.type)}</Badge>
          {item.is_featured && <Badge className="gap-1"><BrainCircuit className="h-3 w-3" />Featured</Badge>}
        </div>
        {dur && <span className="absolute bottom-2 right-2 rounded bg-background px-1.5 py-0.5 text-xs font-medium">{dur}</span>}
        {done && <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded bg-success/90 px-1.5 py-0.5 text-xs font-medium text-white"><CheckCircle2 className="h-3 w-3" />Completed</span>}
        {user && (
          <button
            type="button"
            className="absolute right-2 top-2 z-[2] rounded-full bg-background p-1.5 transition-colors hover:bg-background"
            aria-label={item.my?.saved ? "Remove from saved" : "Save for later"}
            aria-pressed={!!item.my?.saved}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); save.mutate(!!item.my?.saved); }}
            disabled={save.isPending}
          >
            {item.my?.saved ? <BookmarkCheck className="h-4 w-4 text-primary" /> : <Bookmark className="h-4 w-4" />}
          </button>
        )}
      </div>
      {pct > 0 && !done && <Progress value={pct} className="h-1 rounded-none" aria-label={`${pct}% complete`} />}
      <div className="flex flex-1 flex-col gap-2 p-3">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug">{item.title}</h3>
        {!compact && item.description && <p className="line-clamp-2 text-xs text-muted-foreground">{item.description}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          {item.difficulty && <span>{difficultyLabel(item.difficulty)}</span>}
          {item.lesson_count != null && item.lesson_count > 0 && <span className="flex items-center gap-1"><Layers className="h-3 w-3" />{item.lesson_count} items</span>}
          {item.question_count != null && item.question_count > 0 && <span className="flex items-center gap-1"><HelpCircle className="h-3 w-3" />{item.question_count} questions</span>}
          {item.category && <span className="truncate">{item.category.name}</span>}
        </div>
        {item.reason && <p className="text-xs font-medium text-primary">{item.reason}</p>}
        {showStatus && item.status !== "published" && <Badge variant="outline" className="w-fit capitalize">{item.status}</Badge>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          {item.creator ? (
            <PersonLink person={item.creator} className="relative z-[2] flex min-w-0 items-center gap-1.5 text-xs hover:text-primary">
              <Avatar className="h-5 w-5"><AvatarImage src={item.creator.avatar_url ?? undefined} alt="" /><AvatarFallback className="text-[9px]">{initials(item.creator.full_name)}</AvatarFallback></Avatar>
              <span className="truncate">{item.creator.full_name || item.creator.username}</span>
            </PersonLink>
          ) : <span />}
          <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            {item.views > 0 && <span className="flex items-center gap-0.5"><Eye className="h-3 w-3" />{compactCount(item.views)}</span>}
            {item.likes > 0 && <span className="flex items-center gap-0.5"><Heart className="h-3 w-3" />{compactCount(item.likes)}</span>}
            {item.my && pct > 0 && !done && <span className="flex items-center gap-0.5"><Clock className="h-3 w-3" />{pct}%</span>}
          </span>
        </div>
      </div>
    </article>
  );
}

export function CardGrid({ items, empty, showStatus }: { items: LearningCardData[]; empty?: React.ReactNode; showStatus?: boolean }) {
  if (!items.length) return <>{empty ?? null}</>;
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{items.map((i) => <LearningCard key={i.id} item={i} showStatus={showStatus} />)}</div>;
}
