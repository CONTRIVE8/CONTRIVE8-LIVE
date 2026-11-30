import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminLearners } from "@/hooks/useLearning";
import { EmptyBlock, ErrorBlock, LoadingBlock, PersonCell } from "./adminShared";
import { num } from "./adminUtils";

const ago = (d: string | null | undefined) => (d ? formatDistanceToNow(new Date(d), { addSuffix: true }) : "-");

export function LearnersTab() {
  const [q, setQ] = useState("");
  const { data, isLoading, isError, error, refetch } = useAdminLearners(q);
  const rows = data ?? [];
  return (
    <div className="space-y-4">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
        <Input aria-label="Search learners" className="pl-9" placeholder="Search by name or username" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">Counts only - what individuals watch is private.</p>
      {isLoading ? <LoadingBlock label="Loading learners" />
        : isError ? <ErrorBlock error={error} onRetry={() => refetch()} />
        : rows.length === 0 ? <EmptyBlock>No learners found.</EmptyBlock>
        : (
          <>
            <div className="hidden md:block rounded-md border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Learner</TableHead><TableHead className="text-right">Started</TableHead><TableHead className="text-right">Completed</TableHead>
                  <TableHead className="text-right">Certificates</TableHead><TableHead>Last active</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="max-w-[260px]"><PersonCell person={l} /></TableCell>
                      <TableCell className="text-right">{num(l.started)}</TableCell><TableCell className="text-right">{num(l.completed)}</TableCell>
                      <TableCell className="text-right">{num(l.certificates)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">{ago(l.last_active)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="md:hidden space-y-3">
              {rows.map((l) => (
                <li key={l.id}><Card><CardContent className="p-4 space-y-1.5">
                  <PersonCell person={l} />
                  <p className="text-xs text-muted-foreground">{num(l.started)} started · {num(l.completed)} completed · {num(l.certificates)} certificates · active {ago(l.last_active)}</p>
                </CardContent></Card></li>
              ))}
            </ul>
          </>
        )}
    </div>
  );
}
