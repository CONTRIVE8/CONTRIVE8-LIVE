import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminMentors } from "@/hooks/useLearning";
import { EmptyBlock, ErrorBlock, LoadingBlock, PersonCell } from "./adminShared";
import { num } from "./adminUtils";

export function MentorsTab() {
  const { data, isLoading, isError, error, refetch } = useAdminMentors();
  if (isLoading) return <LoadingBlock label="Loading mentors" />;
  if (isError) return <ErrorBlock error={error} onRetry={() => refetch()} />;
  const rows = [...(data ?? [])].sort((a, b) => b.total - a.total);
  if (!rows.length) return <EmptyBlock>No mentors yet.</EmptyBlock>;
  const banned = (b: boolean) => b && <Badge variant="destructive">Banned</Badge>;
  return (
    <>
      <div className="hidden md:block rounded-md border">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Mentor</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Published</TableHead>
            <TableHead className="text-right">Views</TableHead><TableHead className="text-right">Completions</TableHead><TableHead>Status</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {rows.map((m) => (
              <TableRow key={m.id}>
                <TableCell className="max-w-[260px]"><PersonCell person={m} /></TableCell>
                <TableCell className="text-right">{num(m.total)}</TableCell><TableCell className="text-right">{num(m.published)}</TableCell>
                <TableCell className="text-right">{num(m.views)}</TableCell><TableCell className="text-right">{num(m.completions)}</TableCell>
                <TableCell>{banned(m.is_banned)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul className="md:hidden space-y-3">
        {rows.map((m) => (
          <li key={m.id}><Card><CardContent className="p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2"><PersonCell person={m} />{banned(m.is_banned)}</div>
            <p className="text-xs text-muted-foreground">{num(m.total)} items · {num(m.published)} published · {num(m.views)} views · {num(m.completions)} completions</p>
          </CardContent></Card></li>
        ))}
      </ul>
    </>
  );
}
