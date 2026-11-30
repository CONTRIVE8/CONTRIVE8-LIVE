import { AlertCircle, Loader2 } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PersonLink } from "@/components/profile/PersonLink";
import { STATUS_LABEL } from "@/lib/learning";
import { isRestricted, moderationLabel } from "@/lib/learningModeration";
import { cn } from "@/lib/utils";
import type { LearningPerson } from "@/hooks/useLearning";

export function PersonCell({ person, className }: { person: LearningPerson | null | undefined; className?: string }) {
  if (!person) return <span className="text-muted-foreground text-sm">Unknown</span>;
  const name = person.full_name || person.username || "Member";
  return (
    <PersonLink person={person} className={cn("inline-flex items-center gap-2 min-w-0 hover:underline", className)}>
      <Avatar className="h-6 w-6 shrink-0">
        {person.avatar_url && <AvatarImage src={person.avatar_url} alt="" />}
        <AvatarFallback className="text-[10px]">{name.slice(0, 2).toUpperCase()}</AvatarFallback>
      </Avatar>
      <span className="truncate text-sm">{name}</span>
    </PersonLink>
  );
}

const STATUS_STYLE: Record<string, string> = {
  published: "bg-success/10 text-success border-success/20",
  draft: "bg-muted text-muted-foreground",
  unpublished: "bg-warning/10 text-warning border-warning/20",
  archived: "bg-muted text-muted-foreground",
  deleted: "bg-destructive/10 text-destructive border-destructive/20",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn("font-normal", STATUS_STYLE[status])}>{STATUS_LABEL[status] ?? status}</Badge>;
}

const MOD_STYLE: Record<string, string> = {
  changes_requested: "bg-warning/10 text-warning border-warning/20",
  hidden: "bg-destructive/10 text-destructive border-destructive/20",
  rejected: "bg-destructive/10 text-destructive border-destructive/20",
};
/** Moderation is shown next to (never instead of) the publication status. Renders nothing when there is no restriction. */
export function ModerationBadge({ status }: { status?: string | null }) {
  if (!isRestricted(status)) return null;
  return <Badge variant="outline" className={cn("font-normal", MOD_STYLE[status!])}>{moderationLabel(status)}</Badge>;
}

export function LoadingBlock({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> <span className="text-sm">{label}...</span>
    </div>
  );
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Something went wrong.";
  return (
    <div role="alert" className="flex flex-col items-center gap-2 py-10 text-center">
      <AlertCircle className="h-6 w-6 text-destructive" aria-hidden />
      <p className="text-sm text-muted-foreground max-w-sm break-words">{message}</p>
      {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function EmptyBlock({ children }: { children: React.ReactNode }) {
  return <p className="py-10 text-center text-sm text-muted-foreground">{children}</p>;
}

export function Pager({ offset, limit, total, onChange }: { offset: number; limit: number; total: number; onChange: (offset: number) => void }) {
  if (total <= limit) return null;
  const from = offset + 1;
  const to = Math.min(offset + limit, total);
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-2 pt-3">
      <p className="text-xs text-muted-foreground">{from}-{to} of {total}</p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>Previous</Button>
        <Button size="sm" variant="outline" disabled={to >= total} onClick={() => onChange(offset + limit)}>Next</Button>
      </div>
    </nav>
  );
}
