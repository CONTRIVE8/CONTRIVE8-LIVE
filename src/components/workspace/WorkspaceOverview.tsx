import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { TrendingUp, Activity, Target, CheckCircle } from "lucide-react";
import type { IdeaWorkspace } from "@/hooks/useIdeaWorkspace";
import { STAGE_META, STAGE_ORDER, healthHint, healthView, progressParts } from "@/lib/ideasHub";

export function WorkspaceOverview({ workspace, tasks, validations }: {
  workspace: IdeaWorkspace;
  tasks: { status: string }[];
  validations: { overall_score?: number | null }[];
}) {
  const completedTasks = tasks.filter((t) => t.status === "done").length;
  const latestValidation = validations[0];
  const stageIndex = STAGE_ORDER.indexOf(workspace.stage as (typeof STAGE_ORDER)[number]);
  const parts = progressParts(workspace.progress_breakdown);
  const health = healthView(workspace.health_score);
  const healthTone = { good: "text-success", warn: "text-warning", bad: "text-destructive", none: "text-muted-foreground" }[health.tone];

  return (
    <div className="space-y-6">
      <Card className="bg-card border-border/50">
        <CardHeader>
          <CardTitle className="text-2xl">{workspace.idea_name}</CardTitle>
          {workspace.one_liner && <p className="text-muted-foreground">{workspace.one_liner}</p>}
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            <Badge variant="secondary">{workspace.domain}</Badge>
            <Badge variant="outline">{STAGE_META[workspace.stage]?.label || workspace.stage}</Badge>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-card border-border/50">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg"><Target className="h-5 w-5 text-primary" /> Stage &amp; Progress</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ol className="flex items-center justify-between" aria-label="Stages">
            {STAGE_ORDER.map((s, i) => (
              <li key={s} className="flex flex-col items-center gap-1 flex-1" aria-current={i === stageIndex ? "step" : undefined}>
                <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${i <= stageIndex ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                  {i < stageIndex ? <CheckCircle className="h-4 w-4" /> : i + 1}
                </div>
                <span className="text-xs text-muted-foreground capitalize hidden sm:block">{s}</span>
              </li>
            ))}
          </ol>
          {workspace.progress_breakdown?.stage_reason && <p className="text-xs text-muted-foreground text-center">{workspace.progress_breakdown.stage_reason}</p>}
          <Progress value={workspace.progress_percent} className="h-2" aria-label="Overall progress" />
          <p className="text-sm text-muted-foreground text-center">{workspace.progress_percent}% complete</p>

          {parts.length > 0 && (
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2" aria-label="How progress is calculated">
              {parts.map((p) => (
                <li key={p.key} className="rounded-lg border border-border/50 p-3 space-y-1.5">
                  <div className="flex justify-between text-sm"><span className="font-medium">{p.label}</span><span className="tabular-nums text-muted-foreground">{p.earned}/{p.max}</span></div>
                  <Progress value={p.max ? (p.earned / p.max) * 100 : 0} className="h-1.5" />
                  <p className="text-xs text-muted-foreground">{p.hint}</p>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="bg-card/80 border-border/50">
          <CardContent className="pt-6 text-center">
            <TrendingUp className="h-8 w-8 mx-auto text-primary mb-2" />
            <p className="text-2xl font-bold">{latestValidation?.overall_score ?? "-"}</p>
            <p className="text-sm text-muted-foreground">Validation Score</p>
          </CardContent>
        </Card>
        <Card className="bg-card/80 border-border/50">
          <CardContent className="pt-6 text-center">
            <Activity className={`h-8 w-8 mx-auto mb-2 ${healthTone}`} />
            <p className="text-2xl font-bold" data-testid="health-value">{health.value}</p>
            <p className="text-sm text-muted-foreground">Health - {health.label}</p>
            <p className="text-xs text-muted-foreground mt-1">{healthHint(workspace.progress_breakdown)}</p>
          </CardContent>
        </Card>
        <Card className="bg-card/80 border-border/50">
          <CardContent className="pt-6 text-center">
            <CheckCircle className="h-8 w-8 mx-auto text-success mb-2" />
            <p className="text-2xl font-bold">{completedTasks}/{tasks.length}</p>
            <p className="text-sm text-muted-foreground">Tasks Done</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
