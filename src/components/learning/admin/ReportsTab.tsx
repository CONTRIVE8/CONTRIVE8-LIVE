import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useLearningReports, type AdminReport } from "@/hooks/useLearning";
import { reportCategoryLabel } from "@/lib/learningModeration";
import { ModerationDialog } from "./ModerationDialog";
import { EmptyBlock, ErrorBlock, LoadingBlock, ModerationBadge, PersonCell, StatusBadge } from "./adminShared";
import { reviewPath } from "./adminUtils";
import type { ModerateAction } from "@/hooks/useLearning";

/** The reported-content queue. Reporting never changes the content; every decision below is explicit, recorded and (where it matters) sent to the mentor. */
export function ReportsTab() {
  const [all, setAll] = useState(false);
  const { data, isLoading, isError, error, refetch } = useLearningReports(all ? "all" : "pending");
  const [target, setTarget] = useState<{ report: AdminReport; action: ModerateAction } | null>(null);
  const rows = data?.items ?? [];
  const navigate = useNavigate();
  // a single click anywhere on the card opens the content review, except on links/buttons inside it
  const openCard = (e: React.MouseEvent, id?: string) => {
    if (!id || (e.target as HTMLElement).closest("a,button,[role=button],input,textarea")) return;
    navigate(reviewPath(id));
  };
  const act = (report: AdminReport, action: ModerateAction) => setTarget({ report, action });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Switch id="reports-all" checked={all} onCheckedChange={setAll} />
        <Label htmlFor="reports-all">Include reviewed, resolved and dismissed</Label>
      </div>
      {isLoading ? <LoadingBlock label="Loading reports" />
        : isError ? <ErrorBlock error={error} onRetry={() => refetch()} />
        : rows.length === 0 ? <EmptyBlock>{all ? "No reports yet." : "No pending reports. Nice."}</EmptyBlock>
        : (
          <ul className="space-y-3">
            {rows.map((r) => {
              const open = r.status === "pending" || r.status === "reviewed";
              const c = r.content;
              const alreadyRestricted = !!c && (c.moderation_status === "hidden" || c.moderation_status === "rejected" || c.status === "deleted");
              return (
                <li key={r.id}><Card className={c ? "cursor-pointer transition-colors hover:border-primary/50" : undefined} onClick={(e) => openCard(e, c?.id)}><CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {c ? <Link to={reviewPath(c.id)} className="font-medium break-words hover:underline">{c.title}</Link> : <p className="font-medium break-words">Content no longer available</p>}
                    {c && <StatusBadge status={c.status} />}
                    {c && <ModerationBadge status={c.moderation_status} />}
                    {c?.changes_completed_at && c.moderation_status === "changes_requested" && <Badge variant="secondary">Mentor says changes are done</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={r.status === "pending" ? "destructive" : "outline"}>{reportCategoryLabel(r.reason)}</Badge>
                    <Badge variant="outline" className="capitalize">{r.status}</Badge>
                    <span className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}</span>
                    {r.other_reports > 0 && <span className="text-xs text-muted-foreground">+ {r.other_reports} other report{r.other_reports === 1 ? "" : "s"} on this content</span>}
                  </div>
                  {r.description && <p className="text-sm break-words">&ldquo;{r.description}&rdquo;</p>}
                  {r.resolution && <p className="text-xs text-muted-foreground break-words">Decision note: {r.resolution}</p>}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                    <span className="text-muted-foreground">Reported by</span><PersonCell person={r.reporter} />
                    {c?.creator && <><span className="text-muted-foreground">Mentor</span><PersonCell person={c.creator} /></>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {c && <Button asChild size="sm"><Link to={reviewPath(c.id)}>Review content</Link></Button>}
                    {open && c && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => act(r, "dismiss_report")}>Dismiss</Button>
                        {!alreadyRestricted && c.moderation_status === "none" && c.status === "published" && <Button size="sm" variant="outline" onClick={() => act(r, "request_changes")}>Request changes</Button>}
                        {!alreadyRestricted && (c.status === "published" || c.status === "unpublished") && <Button size="sm" variant="outline" onClick={() => act(r, "hide")}>Hide</Button>}
                        {!alreadyRestricted && <Button size="sm" variant="destructive" onClick={() => act(r, "reject")}>Reject</Button>}
                        {c.moderation_status === "changes_requested" && <Button size="sm" variant="outline" onClick={() => act(r, "resolve")}>Close case</Button>}
                      </>
                    )}
                  </div>
                </CardContent></Card></li>
              );
            })}
          </ul>
        )}

      <ModerationDialog
        open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }}
        item={target?.report.content ? { id: target.report.content.id, title: target.report.content.title } : null}
        action={target?.action ?? "dismiss_report"} reportId={target?.report.id ?? null}
      />
    </div>
  );
}
