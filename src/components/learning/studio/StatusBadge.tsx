import { Badge } from "@/components/ui/badge";
import { STATUS_LABEL } from "@/lib/learning";
import { cn } from "@/lib/utils";

const TONE: Record<string, string> = {
  published: "border-success/40 bg-success/10 text-success ",
  draft: "border-border bg-muted text-muted-foreground",
  unpublished: "border-warning/40 bg-warning/10 text-warning ",
  archived: "border-slate-500/40 bg-slate-500/10 text-slate-600 dark:text-slate-300",
  deleted: "border-destructive/40 bg-destructive/10 text-destructive",
};

/** The status of one piece of content, as a coloured pill with its name in words (never colour alone). */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return <Badge variant="outline" className={cn("font-medium", TONE[status] ?? TONE.draft, className)}>{STATUS_LABEL[status] ?? status}</Badge>;
}
