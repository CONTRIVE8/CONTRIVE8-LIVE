// Usage monitoring: real figures from the request ledger for the chosen period. Provider-reported and estimated tokens are drawn as separate series.
import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/admin/AdminUI";
import { C, ChartCard, Lines, Stacked, UsageFilters } from "@/components/admin/usage/UsageParts";
import { useUsageRange } from "@/hooks/usePlatformUsage";
import { useQuotaPolicies, useQuotaUsage } from "@/hooks/useAiQuotas";
import { reasonLabel } from "@/lib/aiQuotas";
import { fmtNum } from "@/lib/platformUsage";

export function QuotaUsage() {
  const range = useUsageRange("7d"); const [feature, setFeature] = useState("");
  const pol = useQuotaPolicies(); const u = useQuotaUsage(range.range, feature || null);
  const features = [...new Set((pol.data ?? []).map((p) => p.feature))].sort();
  return (
    <div className="space-y-4">
      <UsageFilters range={range} features={features} feature={feature} onFeature={setFeature} onRefresh={() => { range.refresh(); void u.refetch(); }} fetching={u.isFetching} />
      {u.error ? <ErrorBlock error={u.error} onRetry={() => void u.refetch()} /> : !range.range ? <EmptyBlock title="Choose a valid period" hint={range.error ?? undefined} /> : u.isLoading || !u.data ? <LoadingBlock rows={3} /> : (
        <div className="space-y-4">
          <ChartCard title="Requests and rejections" unit={`requests per ${u.data.bucket}`} from={u.data.from} to={u.data.to} empty={u.data.series.length === 0} description="Allowed requests and the ones a limit stopped.">
            <Stacked data={u.data.series} bucket={u.data.bucket} label="Allowed and rejected AI requests over time" keys={[{ key: "requests", name: "Allowed", color: C.ok }, { key: "rejected", name: "Rejected by a limit", color: C.bad }]} />
          </ChartCard>
          <ChartCard title="Tokens" unit={`tokens per ${u.data.bucket}`} from={u.data.from} to={u.data.to} empty={u.data.series.every((s) => s.tokens_provider == null && s.tokens_estimated == null)}
            emptyHint="No token counts were recorded in this period." description="Provider-reported and estimated counts are kept apart." note="A gap means no count was recorded for that period, not zero.">
            <Lines data={u.data.series} bucket={u.data.bucket} label="Tokens over time" keys={[{ key: "tokens_provider", name: "Provider-reported", color: C.info }, { key: "tokens_estimated", name: "Estimated", color: C.warn }]} />
          </ChartCard>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Rejections by reason</CardTitle><CardDescription>Which limit stopped requests.</CardDescription></CardHeader><CardContent>
              {u.data.rejected_by_reason.length === 0 ? <p className="text-sm text-muted-foreground">Nothing was rejected in this period.</p> : <ul className="space-y-1 text-sm">{u.data.rejected_by_reason.map((r) => <li key={r.reason} className="flex justify-between"><span>{reasonLabel(r.reason)}</span><span className="tabular-nums">{fmtNum(r.count)}</span></li>)}</ul>}</CardContent></Card>
            <Card className="border-border/50"><CardHeader><CardTitle className="text-base">By feature</CardTitle></CardHeader><CardContent>
              {u.data.by_feature.length === 0 ? <p className="text-sm text-muted-foreground">No requests in this period.</p> : (
                <Table><TableHeader><TableRow><TableHead>Feature</TableHead><TableHead className="text-right">Requests</TableHead><TableHead className="text-right">Rejected</TableHead><TableHead className="text-right">Tokens</TableHead></TableRow></TableHeader>
                  <TableBody>{u.data.by_feature.map((f) => <TableRow key={f.feature}><TableCell className="font-mono text-xs">{f.feature}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.requests)}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.rejected)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(f.tokens)}{f.tokens_estimated_requests > 0 ? <span className="text-xs text-muted-foreground"> ({f.tokens_estimated_requests} est.)</span> : null}</TableCell></TableRow>)}</TableBody></Table>)}</CardContent></Card>
          </div>
        </div>)}
    </div>
  );
}
