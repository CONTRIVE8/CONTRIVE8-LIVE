import { useState } from "react";
import { Activity, CheckCircle2, Gauge, ShieldAlert, Users, FileText } from "lucide-react";
import { Link } from "react-router-dom";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock, PageHeader, StatTile, EmptyBlock } from "@/components/admin/AdminUI";
import { ChartCard, C, Notice, Stacked, TelemetryNotice, UsageFilters } from "@/components/admin/usage/UsageParts";
import { usePolicies, useRlOverview, useUsageRange } from "@/hooks/usePlatformUsage";
import { fmtNum, fmtUtc } from "@/lib/platformUsage";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import AdvancedQuotas from "@/components/admin/AdvancedQuotas";
import AISpendCaps from "@/components/admin/AISpendCaps";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function RateLimiting() {
  const range = useUsageRange("7d");
  const [feature, setFeature] = useState("");
  const [user, setUser] = useState("");
  const policies = usePolicies();
  const filters = { feature: feature || null, user: UUID.test(user) ? user : null };
  const { data, error, isLoading, isFetching, refetch } = useRlOverview(range.range, filters);
  const features = [...new Set((policies.data ?? []).map((p) => p.feature))].sort();
  const t = data?.totals;

  return (
    <div className="space-y-6">
      <PageHeader icon={Gauge} section="AI & Platform Usage" title="Rate Limiting" description="Every protected request, and how many were stopped by a limit. Limits are enforced on the server; this page only reports what was recorded." />
      <Tabs defaultValue="monitoring" className="space-y-6">
      <TabsList><TabsTrigger value="monitoring">Monitoring</TabsTrigger><TabsTrigger value="quotas">Advanced Quotas</TabsTrigger><TabsTrigger value="spending">AI Spending</TabsTrigger></TabsList>
      <TabsContent value="quotas"><AdvancedQuotas /></TabsContent>
      <TabsContent value="spending"><AISpendCaps /></TabsContent>
      <TabsContent value="monitoring" className="space-y-6">
      <UsageFilters range={range} features={features} feature={feature} onFeature={setFeature} user={user} onUser={setUser} onRefresh={() => { range.refresh(); void refetch(); }} fetching={isFetching} />
      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} title="We couldn't load rate-limiting data" /> : !range.range ? <EmptyBlock title="Choose a valid period" hint={range.error ?? undefined} /> : isLoading || !data || !t ? <LoadingBlock rows={4} label="Loading rate-limiting data" /> : (
        <div className={isFetching ? "opacity-70 transition-opacity space-y-6" : "space-y-6"}>
          <TelemetryNotice startedAt={data.telemetry_started_at} from={data.from} kind="request telemetry" />
          {data.unfinished_requests > 0 && <Notice>{fmtNum(data.unfinished_requests)} request{data.unfinished_requests === 1 ? " was" : "s were"} started but never reported an outcome (the function may have been stopped part-way). They are closed automatically as "abandoned" after 30 minutes.</Notice>}
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <StatTile icon={Activity} label="Total requests" value={fmtNum(t.total)} />
            <StatTile icon={CheckCircle2} label="Allowed" value={fmtNum(t.allowed)} />
            <StatTile icon={ShieldAlert} label="Rate limited" value={fmtNum(t.rate_limited)} hint={t.total > 0 ? `${(100 * t.rate_limited / t.total).toFixed(1)}% of requests` : undefined} />
            <StatTile icon={Users} label="Signed-in people" value={fmtNum(t.unique_users)} hint="Signed-out callers are counted by network, not here" />
            <StatTile icon={Gauge} label="Active policies" value={fmtNum(data.active_policies)} hint="Edit them in Usage Policies" />
            <StatTile icon={FileText} label="Recent violations" value={fmtNum(data.recent_violations.length)} hint="Latest 20 listed below" />
          </div>
          <ChartCard title="Requests over time" unit={`requests per ${data.bucket}`} from={data.from} to={data.to} empty={data.series.length === 0}
            description="Allowed and rate-limited requests.">
            <Stacked data={data.series} bucket={data.bucket} label="Allowed and rate-limited requests over time" keys={[{ key: "allowed", name: "Allowed", color: C.ok }, { key: "rate_limited", name: "Rate limited", color: C.bad }]} />
          </ChartCard>
          <Card className="border-border/50"><CardHeader><CardTitle className="text-base">By feature</CardTitle><CardDescription>Requests and violations per protected feature in this period.</CardDescription></CardHeader>
            <CardContent>{data.by_feature.length === 0 ? <EmptyBlock title="No requests in this period" /> : (
              <Table><TableHeader><TableRow><TableHead>Feature</TableHead><TableHead className="text-right">Requests</TableHead><TableHead className="text-right">Rate limited</TableHead></TableRow></TableHeader>
                <TableBody>{data.by_feature.map((f) => <TableRow key={f.feature}><TableCell className="font-mono text-xs">{f.feature}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.total)}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.rate_limited)}</TableCell></TableRow>)}</TableBody></Table>)}</CardContent></Card>
          <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Recent violations</CardTitle><CardDescription>Who hit a limit most recently. Signed-out callers show only the first characters of a one-way hash of their network address.</CardDescription></CardHeader>
            <CardContent>{data.recent_violations.length === 0 ? <EmptyBlock title="No rate-limit violations in this period" /> : (
              <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>When</TableHead><TableHead>Feature</TableHead><TableHead>Who</TableHead><TableHead className="text-right">Limit</TableHead><TableHead className="text-right">Retry after</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{data.recent_violations.map((v) => (
                  <TableRow key={v.id}><TableCell className="whitespace-nowrap text-xs">{fmtUtc(v.at)}</TableCell><TableCell className="font-mono text-xs">{v.feature}</TableCell>
                    <TableCell>{v.user ? <span>{v.user.name ?? "Unnamed"} <span className="text-xs text-muted-foreground font-mono">{v.user.id.slice(0, 8)}</span></span> : <Badge variant="outline" className="font-mono">net {v.network}</Badge>}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(v.limit)}</TableCell><TableCell className="text-right tabular-nums">{v.retry_after_seconds == null ? "—" : `${v.retry_after_seconds} s`}</TableCell>
                    <TableCell><Link className="text-sm underline" to={`/admin/usage/requests?id=${v.id}`}>Details</Link></TableCell></TableRow>))}</TableBody></Table></div>)}</CardContent></Card>
        </div>
      )}
      </TabsContent>
      </Tabs>
    </div>
  );
}
