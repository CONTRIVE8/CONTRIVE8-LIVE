import { Link } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminOverview } from "@/hooks/useLearning";
import { STATUS_LABEL, typeLabel } from "@/lib/learning";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./adminShared";
import { itemPath, num } from "./adminUtils";

export function BarList({ title, data, label }: { title: string; data: Record<string, number>; label: (k: string) => string }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent>
        {entries.length === 0 ? <EmptyBlock>No data yet.</EmptyBlock> : (
          <ul className="space-y-2">
            {entries.map(([k, v]) => (
              <li key={k} className="grid grid-cols-[110px_1fr_auto] items-center gap-2 text-sm">
                <span className="truncate">{label(k)}</span>
                <div className="h-2.5 rounded-full bg-muted" role="img" aria-label={`${label(k)}: ${v}`}>
                  <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (v / max) * 100)}%` }} />
                </div>
                <span className="tabular-nums text-muted-foreground">{num(v)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function AnalyticsTab() {
  const { data, isLoading, isError, error, refetch } = useAdminOverview();
  if (isLoading) return <LoadingBlock label="Loading analytics" />;
  if (isError || !data) return <ErrorBlock error={error} onRetry={() => refetch()} />;
  const totals = [
    ["Completions", data.completions], ["Certificates", data.certificates], ["Comments", data.comments], ["Learners", data.learners], ["Mentors", data.mentors],
  ] as const;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <BarList title="Content by type" data={data.by_type ?? {}} label={typeLabel} />
        <BarList title="Content by status" data={data.by_status ?? {}} label={(k) => STATUS_LABEL[k] ?? k} />
      </div>
      <Card>
        <CardHeader><CardTitle className="text-base">Engagement totals</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {totals.map(([l, v]) => (<div key={l}><dt className="text-xs text-muted-foreground">{l}</dt><dd className="text-xl font-semibold">{num(v)}</dd></div>))}
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Top content</CardTitle></CardHeader>
        <CardContent>
          {data.top?.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Title</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Views</TableHead>
                  <TableHead className="text-right">Likes</TableHead><TableHead className="text-right">Completions</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {data.top.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell className="max-w-[260px]"><Link to={itemPath(i.id)} className="hover:underline line-clamp-2">{i.title}</Link></TableCell>
                      <TableCell>{typeLabel(i.type)}</TableCell>
                      <TableCell className="text-right">{num(i.views)}</TableCell><TableCell className="text-right">{num(i.likes)}</TableCell><TableCell className="text-right">{num(i.completions)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : <EmptyBlock>Nothing published yet.</EmptyBlock>}
        </CardContent>
      </Card>
    </div>
  );
}
