import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Circle, Milestone } from "lucide-react";
import type { ProgressBreakdown } from "@/lib/ideasHub";

// What each milestone means. Whether it is reached comes from the database (workspace_progress_calc), the same numbers the progress bar uses.
const MILESTONES = [
  { id: "idea", label: "Idea Defined", description: "The problem and the solution are both written down in Details" },
  { id: "audience", label: "Audience Identified", description: "Target audience is filled in" },
  { id: "validated", label: "Idea Validated", description: "Latest AI validation score is above 50" },
  { id: "strategy", label: "Strategy Started", description: "Competitors and the business model both have content" },
  { id: "pitch", label: "Pitch Ready", description: "A pitch deck has been created" },
  { id: "investor", label: "Investor Ready", description: "The pitch has been shared with an investor" },
];

export function WorkspaceRoadmap({ breakdown }: { breakdown: ProgressBreakdown | null | undefined }) {
  const done = new Map((breakdown?.roadmap?.milestones ?? []).map((m) => [m.id, m.done]));
  const reached = MILESTONES.filter((m) => done.get(m.id)).length;
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 flex-wrap">
        <Milestone className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold">Startup Roadmap</h3>
        <span className="text-sm text-muted-foreground">{breakdown ? `${reached} of ${MILESTONES.length} reached` : "Calculating…"}</span>
      </div>
      <div className="relative">
        <div className="absolute left-5 top-0 bottom-0 w-0.5 bg-border" />
        <ol className="space-y-6">
          {MILESTONES.map((m) => {
            const complete = !!done.get(m.id);
            return (
              <li key={m.id} className="relative flex items-start gap-4 pl-2">
                <div className={`relative z-10 flex items-center justify-center w-7 h-7 rounded-full shrink-0 ${complete ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                  {complete ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
                </div>
                <Card className={`flex-1 ${complete ? "border-primary/30 bg-primary/5" : ""}`}>
                  <CardContent className="p-4">
                    <div className="flex items-center gap-2 mb-1">
                      <h4 className="font-semibold text-sm">{m.label}</h4>
                      {complete && <Badge variant="secondary" className="text-xs">Done</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">{m.description}</p>
                  </CardContent>
                </Card>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
