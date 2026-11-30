import { BookOpen, ClipboardCheck, Eye, FileEdit, Heart, MessageSquare, Bookmark, Trophy, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { CreatorStats } from "@/hooks/useLearning";
import { compactCount } from "@/lib/learning";

function Tile({ icon: Icon, label, value, accent = false }: { icon: React.ElementType; label: string; value: number; accent?: boolean }) {
  return (
    <Card className={accent ? "border-primary/40 bg-primary/5" : "bg-card/80"}>
      <CardContent className="flex items-center gap-3 p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon className="h-5 w-5" aria-hidden /></span>
        <div className="min-w-0">
          <p className="text-2xl font-bold leading-none tracking-tight tabular-nums" title={String(value)}>{compactCount(value)}</p>
          <p className="mt-1 truncate text-xs text-muted-foreground">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function StudioStats({ stats, loading }: { stats: CreatorStats | undefined; loading: boolean }) {
  if (loading || !stats) {
    return <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-busy="true">{Array.from({ length: 9 }, (_, i) => <Skeleton key={i} className="h-[74px]" />)}</div>;
  }
  const t = stats.totals;
  return (
    <section aria-label="Your numbers" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile icon={BookOpen} label="Published" value={t.published} />
      <Tile icon={FileEdit} label="Drafts" value={t.drafts} />
      <Tile icon={Eye} label="Views" value={t.views} />
      <Tile icon={Heart} label="Likes" value={t.likes} />
      <Tile icon={MessageSquare} label="Comments" value={t.comments} />
      <Tile icon={Bookmark} label="Saves" value={t.saves} />
      <Tile icon={Trophy} label="Completions" value={t.completions} />
      <Tile icon={Users} label="Learners" value={stats.learners} />
      <Tile icon={ClipboardCheck} label="Project reviews pending" value={stats.pending_reviews} accent={stats.pending_reviews > 0} />
    </section>
  );
}
