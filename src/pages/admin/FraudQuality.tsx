import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShieldAlert, CheckCircle2, XCircle, Eye } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar, StatTile, formatWhen } from "@/components/admin/AdminUI";
import { useReports, useResolveReport } from "@/hooks/useAdmin";
import { ExportCsvButton } from "@/components/admin/ExportCsvButton";
import { PAGE_SIZE } from "@/lib/adminUtils";
import type { AdminReport } from "@/lib/adminApi";
import { reportCategoryLabel } from "@/lib/learningModeration";

/** Where an admin can open the reported content. Learning reports go to the full review page, where the decision is made and recorded. */
const contentHref = (r: Pick<AdminReport, "content_type" | "content_id">) =>
  r.content_type === "learning" ? `/admin/learning/review/${r.content_id}` : r.content_type === "post" ? `/dashboard/post/${r.content_id}` : null;

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-warning/10 text-warning", reviewed: "bg-primary/10 text-primary", resolved: "bg-success/10 text-success", dismissed: "bg-muted text-muted-foreground",
};

export default function FraudQuality() {
  const [status, setStatus] = useState("pending");
  const [offset, setOffset] = useState(0);
  const [decision, setDecision] = useState<{ report: AdminReport; status: "resolved" | "dismissed" } | null>(null);
  const { data, isLoading, isFetching, error, refetch } = useReports({ status, limit: PAGE_SIZE, offset });
  const resolve = useResolveReport();
  const navigate = useNavigate();
  const counts = data?.counts;
  const rows = data?.rows ?? [];

  return (
    <div className="space-y-6">
      <PageHeader icon={ShieldAlert} section="Intelligence" title="Fraud & Quality" description="Reports from people on the platform. Every decision is recorded with who made it and why." actions={<ExportCsvButton dataset="reports" filters={{ status }} />} />

      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <StatTile label="Waiting for review" value={counts?.pending ?? 0} loading={isLoading} />
        <StatTile label="Reviewed, open" value={counts?.reviewed ?? 0} loading={isLoading} />
        <StatTile label="Resolved in the last 7 days" value={counts?.resolved_last_7_days ?? 0} loading={isLoading} />
        <StatTile label="Dismissed (all time)" value={counts?.dismissed ?? 0} loading={isLoading} />
      </div>

      <Tabs value={status} onValueChange={(v) => { setStatus(v); setOffset(0); }}>
        <TabsList className="flex-wrap h-auto">
          {["pending", "reviewed", "resolved", "dismissed", "all"].map((s) => (
            <TabsTrigger key={s} value={s} className="capitalize">{s}{counts && s !== "all" ? ` (${counts[s] ?? 0})` : ""}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} />
        : isLoading ? <LoadingBlock label="Loading reports" />
        : rows.length === 0 ? <EmptyBlock icon={CheckCircle2} title={status === "pending" ? "The queue is empty" : `No ${status === "all" ? "" : status + " "}reports`} hint={status === "pending" ? "Nothing is waiting for review right now." : undefined} />
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : ""}>
            <ul className="space-y-3">
              {rows.map((r) => {
                const closed = r.status === "resolved" || r.status === "dismissed";
                const href = contentHref(r);
                const isLearning = r.content_type === "learning";
                return (
                  <li key={r.id}>
                    <Card className={`border-border/50 ${href ? "cursor-pointer transition-colors hover:border-primary/50" : ""}`}
                      onClick={(e) => { if (href && !(e.target as HTMLElement).closest("a,button,[role=button]")) navigate(href); }}><CardContent className="p-4 space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="capitalize">{r.content_type}</Badge>
                        <Badge className={`${STATUS_STYLE[r.status]} border-0 capitalize`}>{r.status}</Badge>
                        <span className="text-xs text-muted-foreground ml-auto" title={formatWhen(r.created_at)}>{formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}</span>
                      </div>
                      <div>
                        <p className="font-medium">{isLearning ? reportCategoryLabel(r.reason) : r.reason}</p>
                        {r.description && <p className="text-sm text-muted-foreground break-words">{r.description}</p>}
                        <p className="text-xs text-muted-foreground mt-1">Reported by {r.reporter?.name || (r.reporter?.username ? `@${r.reporter.username}` : "a member")}</p>
                      </div>
                      {r.preview && <blockquote className="text-sm border-l-2 border-border pl-3 text-muted-foreground break-words line-clamp-4">{r.preview}</blockquote>}
                      {closed && (
                        <div className="text-sm rounded-lg bg-muted/50 p-3">
                          <p><span className="font-medium capitalize">{r.status}</span>{r.reviewer?.name ? ` by ${r.reviewer.name}` : ""}{r.resolved_at ? ` · ${formatWhen(r.resolved_at)}` : ""}</p>
                          {r.resolution && <p className="text-muted-foreground mt-0.5 break-words">{r.resolution}</p>}
                        </div>
                      )}
                      {href && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button asChild size="sm"><Link to={href}><Eye className="h-4 w-4 mr-1.5" />{isLearning ? "Open reported content & review" : "Open reported content"}</Link></Button>
                          {isLearning && !closed && <span className="text-xs text-muted-foreground">Dismiss, request changes, hide or reject from the review page.</span>}
                        </div>
                      )}
                      {!closed && !isLearning && (
                        <div className="flex flex-wrap gap-2">
                          {r.status === "pending" && <Button size="sm" variant="outline" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: r.id, status: "reviewed" })}><Eye className="h-4 w-4 mr-1.5" />Mark reviewed</Button>}
                          <Button size="sm" variant="outline" onClick={() => setDecision({ report: r, status: "dismissed" })}><XCircle className="h-4 w-4 mr-1.5" />Dismiss</Button>
                          <Button size="sm" onClick={() => setDecision({ report: r, status: "resolved" })}><CheckCircle2 className="h-4 w-4 mr-1.5" />Resolve</Button>
                        </div>
                      )}
                    </CardContent></Card>
                  </li>
                );
              })}
            </ul>
            <PaginationBar total={data?.total ?? 0} offset={offset} size={PAGE_SIZE} shown={rows.length} onPage={setOffset} disabled={isFetching} />
          </div>
        )}

      <p className="text-xs text-muted-foreground">"Resolve" records your decision and tells the reporter. To act on the content or the person, use User Management (hide or delete content, suspend an account).</p>

      {decision && (
        <ConfirmDialog
          open onOpenChange={(o) => !o && setDecision(null)} busy={resolve.isPending} requireReason
          title={decision.status === "resolved" ? "Resolve this report?" : "Dismiss this report?"}
          confirmLabel={decision.status === "resolved" ? "Resolve" : "Dismiss"}
          reasonLabel={decision.status === "resolved" ? "What was done?" : "Why is it being dismissed?"}
          description="This is final: a decided report cannot be changed. The reporter is told the outcome."
          onConfirm={(note) => resolve.mutate({ id: decision.report.id, status: decision.status, note }, { onSuccess: () => setDecision(null) })}
        />
      )}
    </div>
  );
}
