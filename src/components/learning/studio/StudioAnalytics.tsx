import { Link } from "react-router-dom";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { TypeIcon } from "@/components/learning/TypeIcon";
import type { CreatorStats } from "@/hooks/useLearning";
import { compactCount } from "@/lib/learning";
import { studioEditPath } from "./studioModel";

function Bar({ label, value, max, className }: { label: string; value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.max(value > 0 ? 3 : 0, Math.round((value / max) * 100)) : 0;
  return (
    <div className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-3 text-sm">
      <span className="truncate text-muted-foreground">{label}</span>
      <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden><div className={`h-full rounded-full ${className ?? "bg-primary"}`} style={{ width: `${pct}%` }} /></div>
      <span className="text-right font-medium tabular-nums">{compactCount(value)}</span>
    </div>
  );
}

/** Plain-CSS bars: engagement totals, the status mix, and the best-performing items. */
export function StudioAnalytics({ stats }: { stats: CreatorStats }) {
  const t = stats.totals;
  const engagement = [
    { label: "Views", value: t.views }, { label: "Likes", value: t.likes }, { label: "Comments", value: t.comments },
    { label: "Saves", value: t.saves }, { label: "Completions", value: t.completions },
  ];
  const maxEngagement = Math.max(1, ...engagement.map((e) => e.value));
  const statuses = [
    { label: "Published", value: t.published, cls: "bg-success" }, { label: "Drafts", value: t.drafts, cls: "bg-muted-foreground/50" },
    { label: "Unpublished", value: t.unpublished, cls: "bg-warning" }, { label: "Archived", value: t.archived, cls: "bg-slate-500" },
  ];
  const totalItems = statuses.reduce((s, x) => s + x.value, 0);
  const top = stats.top ?? [];
  const maxViews = Math.max(1, ...top.map((x) => x.views));
  const completionRate = t.views > 0 ? Math.round((t.completions / t.views) * 100) : 0;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-base">Engagement</CardTitle><CardDescription>Across everything you've published. {t.views > 0 && `${completionRate}% of views end in a completion.`}</CardDescription></CardHeader>
        <CardContent className="space-y-3">{engagement.map((e) => <Bar key={e.label} {...e} max={maxEngagement} />)}</CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Your library</CardTitle><CardDescription>{totalItems} {totalItems === 1 ? "item" : "items"} by status</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          {totalItems > 0 ? (
            <div className="flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label={statuses.map((s) => `${s.value} ${s.label.toLowerCase()}`).join(", ")}>
              {statuses.filter((s) => s.value > 0).map((s) => <div key={s.label} className={s.cls} style={{ width: `${(s.value / totalItems) * 100}%` }} />)}
            </div>
          ) : <p className="text-sm text-muted-foreground">Nothing yet.</p>}
          <ul className="grid grid-cols-2 gap-2 text-sm">
            {statuses.map((s) => <li key={s.label} className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${s.cls}`} aria-hidden /><span className="text-muted-foreground">{s.label}</span><span className="ml-auto font-medium tabular-nums">{s.value}</span></li>)}
          </ul>
          <p className="text-sm text-muted-foreground">{stats.learners} {stats.learners === 1 ? "learner has" : "learners have"} started something of yours.</p>
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader><CardTitle className="text-base">Top content</CardTitle><CardDescription>By views</CardDescription></CardHeader>
        <CardContent>
          {top.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground"><BarChart3 className="h-8 w-8" aria-hidden />Publish something and your best performers show up here.</div>
          ) : (
            <ol className="space-y-3">
              {top.map((x, i) => (
                <li key={x.id} className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="w-5 text-muted-foreground tabular-nums">{i + 1}.</span>
                    <TypeIcon type={x.type} className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <Link to={studioEditPath(x.id)} className="min-w-0 flex-1 truncate font-medium hover:text-primary hover:underline">{x.title}</Link>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{compactCount(x.views)} views · {compactCount(x.likes)} likes · {compactCount(x.completions)} done</span>
                  </div>
                  <div className="ml-7 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.max(x.views > 0 ? 3 : 0, Math.round((x.views / maxViews) * 100))}%` }} /></div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
