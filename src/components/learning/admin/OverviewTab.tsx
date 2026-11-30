import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useAdminOverview } from "@/hooks/useLearning";
import { STATUS_LABEL, typeLabel } from "@/lib/learning";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./adminShared";
import { itemPath, num } from "./adminUtils";

function Stat({ label, value, onClick, alert }: { label: string; value: number; onClick?: () => void; alert?: boolean }) {
  const body = (
    <CardContent className="p-4">
      <p className={cn("text-2xl font-bold", alert && "text-destructive")}>{num(value)}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{label}</p>
    </CardContent>
  );
  return onClick ? (
    <button type="button" onClick={onClick} aria-label={`${label}: ${value}. Open reports`} className="text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className={cn("h-full transition-colors hover:bg-muted/50", alert && "border-destructive/50 bg-destructive/5")}>{body}</Card>
    </button>
  ) : <Card>{body}</Card>;
}

export function OverviewTab({ onOpenReports }: { onOpenReports: () => void }) {
  const { data, isLoading, isError, error, refetch } = useAdminOverview();
  if (isLoading) return <LoadingBlock label="Loading overview" />;
  if (isError || !data) return <ErrorBlock error={error} onRetry={() => refetch()} />;
  const s = data.by_status ?? {};
  const reports = data.open_reports ?? 0;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {(["published", "draft", "unpublished", "archived"] as const).map((k) => <Stat key={k} label={STATUS_LABEL[k]} value={s[k] ?? 0} />)}
        <Stat label="Mentors" value={data.mentors} />
        <Stat label="Learners" value={data.learners} />
        <Stat label="Completions" value={data.completions} />
        <Stat label="Certificates" value={data.certificates} />
        <Stat label="Comments" value={data.comments} />
        <Stat label="Open reports" value={reports} alert={reports > 0} onClick={reports > 0 ? onOpenReports : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">Top content</CardTitle></CardHeader>
          <CardContent>
            {data.top?.length ? (
              <ol className="space-y-2">
                {data.top.map((i, n) => (
                  <li key={i.id} className="flex items-center justify-between gap-3 text-sm">
                    <Link to={itemPath(i.id)} className="truncate hover:underline"><span className="text-muted-foreground mr-2">{n + 1}.</span>{i.title}</Link>
                    <span className="shrink-0 text-xs text-muted-foreground">{typeLabel(i.type)} · {num(i.views)} views</span>
                  </li>
                ))}
              </ol>
            ) : <EmptyBlock>Nothing published yet.</EmptyBlock>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base">Recent moderation actions</CardTitle></CardHeader>
          <CardContent>
            {data.recent_actions?.length ? (
              <ul className="space-y-3">
                {data.recent_actions.map((a) => (
                  <li key={a.id} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <Link to={itemPath(a.content_id)} className="font-medium capitalize hover:underline">{a.action}</Link>
                      <span className="text-xs text-muted-foreground shrink-0">{formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}</span>
                    </div>
                    {a.reason && <p className="text-xs text-muted-foreground break-words">{a.reason}</p>}
                  </li>
                ))}
              </ul>
            ) : <EmptyBlock>No moderation actions yet.</EmptyBlock>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

