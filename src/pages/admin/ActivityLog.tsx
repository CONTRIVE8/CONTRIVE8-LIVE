import { useEffect, useState } from "react";
import { Activity, ChevronDown, ChevronUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar, formatWhen } from "@/components/admin/AdminUI";
import { useActivity } from "@/hooks/useAdmin";
import { ExportCsvButton } from "@/components/admin/ExportCsvButton";
import { ACTION_GROUPS, PAGE_SIZE, actionLabel, endOfDayExclusive, startOfDay } from "@/lib/adminUtils";
import type { AuditEntry } from "@/lib/adminApi";

function Entry({ e }: { e: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const hasDetail = e.before != null || e.after != null;
  return (
    <Card className="border-border/50">
      <CardContent className="p-4 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{actionLabel(e.action)}</Badge>
          {e.severity === "critical" && <Badge className="bg-destructive/10 text-destructive border-0">Critical</Badge>}
          {e.outcome !== "success" && <Badge variant="destructive">{e.outcome === "failure" ? "Refused / failed" : e.outcome}</Badge>}
          <span className="text-xs text-muted-foreground ml-auto">{formatWhen(e.created_at)}</span>
        </div>
        <p className="text-sm">
          <span className="font-medium">{e.actor?.name || "System"}</span>
          {e.target_user?.name ? <> → <span className="font-medium">{e.target_user.name}</span></> : e.target_id ? <> → <span className="text-muted-foreground">{e.target_type} {e.target_id.slice(0, 8)}</span></> : null}
        </p>
        {e.reason && <p className="text-sm text-muted-foreground break-words">“{e.reason}”</p>}
        {hasDetail && (
          <>
            <Button variant="ghost" size="sm" className="h-7 px-2 -ml-2" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? <ChevronUp className="h-4 w-4 mr-1" /> : <ChevronDown className="h-4 w-4 mr-1" />}{open ? "Hide details" : "Show details"}
            </Button>
            {open && (
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <pre className="bg-muted/60 rounded-lg p-3 overflow-auto max-h-48 whitespace-pre-wrap break-words"><b>Before</b>{"\n"}{e.before == null ? "—" : JSON.stringify(e.before, null, 2)}</pre>
                <pre className="bg-muted/60 rounded-lg p-3 overflow-auto max-h-48 whitespace-pre-wrap break-words"><b>After</b>{"\n"}{e.after == null ? "—" : JSON.stringify(e.after, null, 2)}</pre>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function ActivityLog() {
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [severity, setSeverity] = useState("all");
  const [outcome, setOutcome] = useState("all");
  const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setSearch(searchInput); setOffset(0); }, 350); return () => clearTimeout(t); }, [searchInput]);

  const badRange = !!from && !!to && to < from;
  const { data, isLoading, isFetching, error, refetch } = useActivity({
    search, action, severity, outcome, from: startOfDay(from), to: endOfDayExclusive(to), limit: PAGE_SIZE, offset,
  });
  const rows = data?.rows ?? [];
  const filtersActive = !!search || action !== "all" || !!from || !!to || severity !== "all" || outcome !== "all";
  const exportFilters = { search, action, severity, outcome, from: startOfDay(from) ?? "", to: endOfDayExclusive(to) ?? "" };

  return (
    <div className="space-y-6">
      <PageHeader icon={Activity} section="Management" title="Activity Log" description="A permanent record of what admins did, to whom and why. Entries cannot be edited or deleted." actions={<ExportCsvButton dataset="activity_log" filters={exportFilters} />} />
      <Card className="border-border/50">
        <CardContent className="p-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4 items-end">
          <div className="xl:col-span-2 space-y-1.5">
            <Label htmlFor="log-search">Search</Label>
            <Input id="log-search" placeholder="Action, reason or admin name" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={action} onValueChange={(v) => { setAction(v); setOffset(0); }}>
              <SelectTrigger aria-label="Filter by type"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Everything</SelectItem>
                {ACTION_GROUPS.map((g) => <SelectItem key={g} value={g} className="capitalize">{g}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Importance</Label>
            <Select value={severity} onValueChange={(v) => { setSeverity(v); setOffset(0); }}>
              <SelectTrigger aria-label="Filter by importance"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="critical">Critical (security, settings, exports)</SelectItem><SelectItem value="notice">Notable (moderation, content)</SelectItem><SelectItem value="info">Routine</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Outcome</Label>
            <Select value={outcome} onValueChange={(v) => { setOutcome(v); setOffset(0); }}>
              <SelectTrigger aria-label="Filter by outcome"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="success">Succeeded</SelectItem><SelectItem value="failure">Refused / failed</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label htmlFor="log-from">From</Label><Input id="log-from" type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setOffset(0); }} /></div>
          <div className="space-y-1.5"><Label htmlFor="log-to">To</Label><Input id="log-to" type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setOffset(0); }} /></div>
          {filtersActive && <Button variant="ghost" className="md:col-span-2 xl:col-span-4 justify-self-start" onClick={() => { setSearchInput(""); setSearch(""); setAction("all"); setSeverity("all"); setOutcome("all"); setFrom(""); setTo(""); setOffset(0); }}>Clear filters</Button>}
        </CardContent>
      </Card>
      {badRange && <p role="alert" className="text-sm text-destructive">The end date is before the start date.</p>}

      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} />
        : isLoading ? <LoadingBlock label="Loading activity" />
        : rows.length === 0 ? <EmptyBlock icon={Activity} title={filtersActive ? "Nothing matches these filters" : "No admin activity recorded yet"} hint={filtersActive ? undefined : "Role changes, suspensions, verifications and setting changes will appear here."} />
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : ""}>
            <ul className="space-y-3">{rows.map((e) => <li key={e.id}><Entry e={e} /></li>)}</ul>
            <PaginationBar total={data?.total ?? 0} offset={offset} size={PAGE_SIZE} shown={rows.length} onPage={setOffset} disabled={isFetching} />
          </div>
        )}
    </div>
  );
}
