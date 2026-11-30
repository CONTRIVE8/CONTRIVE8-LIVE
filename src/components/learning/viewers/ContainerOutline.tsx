import { Link } from "react-router-dom";
import { Award, CheckCircle2, Circle, CircleDot, Play } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { TypeIcon } from "@/components/learning/TypeIcon";
import type { LearningChild, LearningDetail } from "@/hooks/useLearning";
import { ctaLabel, formatDuration, learningPath, typeLabel } from "@/lib/learning";
import { cn } from "@/lib/utils";

/** The next thing to do in a course or path: the first required item not yet completed (or the first item). */
export function nextChild(children: LearningChild[] | null | undefined): LearningChild | null {
  if (!children?.length) return null;
  return children.find((c) => c.my?.status !== "completed" && c.status === "published") ?? children.find((c) => c.status === "published") ?? null;
}

export function ContainerOutline({ item }: { item: LearningDetail }) {
  const children = item.children ?? [];
  const next = nextChild(children);
  const pct = item.my?.percent ?? 0;
  const done = item.my?.status === "completed";
  const sections = Array.from(new Set(children.map((c) => c.section ?? "")));
  const word = item.type === "path" ? "path" : "course";

  return (
    <div className="space-y-4">
      <div className="space-y-3 rounded-md border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">{done ? `You completed this ${word}` : pct > 0 ? `${pct}% complete` : `${children.length} item${children.length === 1 ? "" : "s"}`}</p>
            {item.certificate && <Badge className="mt-1 gap-1"><Award className="h-3.5 w-3.5" />Certificate · {item.certificate.code}</Badge>}
          </div>
          {next && <Button asChild><Link to={`${learningPath(next.id)}?in=${item.id}`}><Play className="mr-2 h-4 w-4" />{done ? "Review" : pct > 0 ? `Continue: ${next.title.slice(0, 28)}${next.title.length > 28 ? "…" : ""}` : "Start learning"}</Link></Button>}
        </div>
        {pct > 0 && <Progress value={pct} className="h-2" aria-label={`${pct}% complete`} />}
      </div>
      {sections.map((sec) => (
        <div key={sec || "main"} className="space-y-1">
          {sec && <h3 className="pt-2 text-sm font-semibold text-muted-foreground">{sec}</h3>}
          <ol className="divide-y rounded-md border bg-card">
            {children.filter((c) => (c.section ?? "") === sec).map((c) => {
              const isDone = c.my?.status === "completed"; const started = (c.my?.percent ?? 0) > 0;
              const unavailable = c.status !== "published" && !item.is_owner;
              return (
                <li key={c.id}>
                  <Link to={`${learningPath(c.id)}?in=${item.id}`} className={cn("flex items-center gap-3 p-3 transition-colors hover:bg-muted/50", unavailable && "pointer-events-none opacity-50", next?.id === c.id && "bg-primary/5")}>
                    {isDone ? <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-label="Completed" /> : started ? <CircleDot className="h-5 w-5 shrink-0 text-primary" aria-label="In progress" /> : <Circle className="h-5 w-5 shrink-0 text-muted-foreground" aria-label="Not started" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{c.title}</p>
                      <p className="flex items-center gap-2 text-xs text-muted-foreground"><TypeIcon type={c.type} className="h-3 w-3" />{typeLabel(c.type)}{c.duration_minutes ? ` · ${formatDuration(c.duration_minutes)}` : ""}{!c.is_required && " · optional"}{c.status !== "published" && ` · ${c.status}`}</p>
                    </div>
                    <span className="hidden text-xs text-muted-foreground sm:block">{ctaLabel(c.type, c.my?.status, c.my?.percent, c.my?.position)}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      {!children.length && <p className="text-sm text-muted-foreground">Nothing has been added yet.</p>}
    </div>
  );
}
