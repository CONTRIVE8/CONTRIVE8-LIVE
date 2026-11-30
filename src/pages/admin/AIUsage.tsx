import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Brain, CheckCircle2, Clock, Coins, Hash, ShieldAlert, XCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock, PageHeader, StatTile, EmptyBlock } from "@/components/admin/AdminUI";
import { ChartCard, C, HBars, Lines, Notice, Stacked, TelemetryNotice, UsageFilters } from "@/components/admin/usage/UsageParts";
import { useAiOverview, usePolicies, useUsageRange } from "@/hooks/usePlatformUsage";
import { costOf, fmtMoney, fmtMs, fmtNum, fmtPct, fmtUtc, type AiOverview } from "@/lib/platformUsage";
import { Link } from "react-router-dom";

type SortKey = "feature" | "requests" | "succeeded" | "failed" | "success_rate" | "input_tokens" | "output_tokens" | "avg_latency_ms" | "estimated_cost";
type FeatureRow = AiOverview["by_feature"][number];

export default function AIUsage() {
  const range = useUsageRange("7d");
  const [feature, setFeature] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "requests", dir: -1 });
  const policies = usePolicies();
  const { data, error, isLoading, isFetching, refetch } = useAiOverview(range.range, { feature: feature || null });
  const features = [...new Set((policies.data ?? []).map((p) => p.feature))].sort();
  const rows = useMemo<FeatureRow[]>(() => {
    const list = [...(data?.by_feature ?? [])];
    // an unavailable value (null) always sorts last, in either direction
    return list.sort((a, b) => {
      const x = a[sort.key] as number | string | null; const y = b[sort.key] as number | string | null;
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number)) * sort.dir;
    });
  }, [data, sort]);
  const t = data?.totals;
  const cost = t ? costOf(t) : null;
  const th = (k: SortKey, label: string, right = true) => (
    <TableHead className={right ? "text-right" : ""} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="inline-flex items-center gap-1 font-medium hover:text-foreground" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? (s.dir === 1 ? -1 : 1) : -1 }))}>
        {label}{sort.key === k && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)}</button></TableHead>);

  return (
    <div className="space-y-6">
      <PageHeader icon={Brain} section="AI & Platform Usage" title="AI Usage" description="AI requests recorded by the server, with the token counts the provider reported. Missing data is shown as unavailable, never as zero." />
      <UsageFilters range={range} features={features} feature={feature} onFeature={setFeature} onRefresh={() => { range.refresh(); void refetch(); }} fetching={isFetching} />
      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} title="We couldn't load AI usage" /> : !range.range ? <EmptyBlock title="Choose a valid period" hint={range.error ?? undefined} /> : isLoading || !data || !t || !cost ? <LoadingBlock rows={5} label="Loading AI usage" /> : (
        <div className={isFetching ? "opacity-70 transition-opacity space-y-6" : "space-y-6"}>
          <TelemetryNotice startedAt={data.telemetry_started_at} from={data.from} kind="AI usage" />
          <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
            <StatTile icon={Brain} label="Recorded AI requests" value={fmtNum(t.recorded)} hint={t.in_progress > 0 ? `${t.in_progress} still running` : "Each user action counts once, even with retries"} />
            <StatTile icon={CheckCircle2} label="Successful" value={fmtNum(t.succeeded)} />
            <StatTile icon={XCircle} label="Failed" value={fmtNum(t.failed)} hint={t.cancelled > 0 ? `${t.cancelled} cancelled` : undefined} />
            <StatTile icon={CheckCircle2} label="Success rate" value={fmtPct(t.success_rate)} hint="Successful ÷ (successful + failed). Rate-limited requests are not provider failures." />
            <StatTile icon={Hash} label="Input tokens" value={fmtNum(t.provider_input_tokens)} hint={`Provider-reported, ${fmtNum(t.requests_with_provider_tokens)} request${t.requests_with_provider_tokens === 1 ? "" : "s"}`} />
            <StatTile icon={Hash} label="Output tokens" value={fmtNum(t.provider_output_tokens)} hint="Provider-reported" />
            <StatTile icon={Hash} label="Total tokens" value={fmtNum(t.provider_total_tokens)} hint="Provider-reported only" />
            <StatTile icon={Clock} label="Average latency" value={fmtMs(t.avg_latency_ms)} hint="Succeeded and failed requests" />
            <StatTile icon={Coins} label="Estimated AI cost" value={fmtMoney(cost.value, cost.currency)} hint={cost.note ?? `An estimate from provider-reported tokens × recorded prices, not a provider bill. ${fmtNum(t.requests_without_cost)} request(s) had no cost.`} />
            <StatTile icon={ShieldAlert} label="Rate-limited AI requests" value={fmtNum(t.rate_limited)} hint="Stopped before any AI call" />
          </div>
          {(t.requests_with_estimated_tokens > 0 || t.requests_without_tokens > 0 || t.requests_with_partial_cost > 0) && (
            <Notice>
              {t.requests_with_estimated_tokens > 0 && <>{fmtNum(t.requests_with_estimated_tokens)} request(s) only have an <strong>estimated</strong> token count (the provider did not report usage); they are left out of the token and cost figures. </>}
              {t.requests_without_tokens > 0 && <>{fmtNum(t.requests_without_tokens)} finished request(s) have no token data at all. </>}
              {t.requests_with_partial_cost > 0 && <>{fmtNum(t.requests_with_partial_cost)} request(s) have a partial cost because one of their calls had no usage or price. </>}
              Missing values are never counted as zero.
            </Notice>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard title="AI requests over time" unit={`requests per ${data.bucket}`} from={data.from} to={data.to} empty={data.series.length === 0}>
              <Lines data={data.series} bucket={data.bucket} label="AI requests over time" keys={[{ key: "recorded", name: "Recorded", color: C.info }]} />
            </ChartCard>
            <ChartCard title="Successful vs failed" unit={`requests per ${data.bucket}`} from={data.from} to={data.to} empty={data.series.length === 0}>
              <Stacked data={data.series} bucket={data.bucket} label="Successful, failed and rate-limited requests" keys={[{ key: "succeeded", name: "Succeeded", color: C.ok }, { key: "failed", name: "Failed", color: C.bad }, { key: "rate_limited", name: "Rate limited", color: C.warn }]} />
            </ChartCard>
            <ChartCard title="Usage by AI feature" unit="requests" from={data.from} to={data.to} empty={data.by_feature.length === 0}>
              <HBars data={data.by_feature.map((f) => ({ name: f.feature, succeeded: f.succeeded, failed: f.failed, rate_limited: f.rate_limited }))} label="Requests by AI feature" keys={[{ key: "succeeded", name: "Succeeded", color: C.ok }, { key: "failed", name: "Failed", color: C.bad }, { key: "rate_limited", name: "Rate limited", color: C.warn }]} />
            </ChartCard>
            <ChartCard title="Token consumption over time" unit={`provider-reported tokens per ${data.bucket}`} from={data.from} to={data.to} empty={!data.series.some((s) => s.input_tokens != null || s.output_tokens != null)}
              emptyHint="No provider-reported token counts were recorded in this period, so there is nothing to plot. Gaps in the line mean unavailable, not zero.">
              <Lines data={data.series} bucket={data.bucket} label="Provider-reported tokens over time" keys={[{ key: "input_tokens", name: "Input tokens", color: C.info }, { key: "output_tokens", name: "Output tokens", color: C.muted }]} />
            </ChartCard>
            <ChartCard title="Estimated AI cost over time" unit={cost.currency ? `${cost.currency} per ${data.bucket} (estimate)` : "estimate"} from={data.from} to={data.to} empty={!cost.currency || !data.series.some((s) => s.cost != null)}
              emptyHint={cost.note ?? "Cost needs provider-reported tokens and a recorded price for the model (Usage Policies, Model prices)."}
              note="Calculated locally from provider-reported tokens and the price in force when each call was made. It is not an invoice.">
              <Lines money data={data.series} bucket={data.bucket} label="Estimated AI cost over time" keys={[{ key: "cost", name: `Estimated cost (${cost.currency ?? ""})`, color: C.warn }]} />
            </ChartCard>
          </div>
          <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Feature breakdown</CardTitle><CardDescription>Click a column to sort. Unavailable values sort last.</CardDescription></CardHeader>
            <CardContent>{rows.length === 0 ? <EmptyBlock title="No AI requests in this period" /> : (
              <div className="overflow-x-auto"><Table><TableHeader><TableRow>{th("feature", "Feature", false)}{th("requests", "Requests")}{th("succeeded", "Successful")}{th("failed", "Failed")}{th("success_rate", "Success rate")}{th("input_tokens", "Input tokens")}{th("output_tokens", "Output tokens")}{th("avg_latency_ms", "Avg latency")}{th("estimated_cost", "Estimated cost")}</TableRow></TableHeader>
                <TableBody>{rows.map((f) => (
                  <TableRow key={f.feature}><TableCell className="font-mono text-xs">{f.feature}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(f.requests)}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.succeeded)}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.failed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtPct(f.success_rate)}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.input_tokens)}</TableCell><TableCell className="text-right tabular-nums">{fmtNum(f.output_tokens)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtMs(f.avg_latency_ms)}</TableCell><TableCell className="text-right tabular-nums">{fmtMoney(f.estimated_cost, f.cost_currency)}</TableCell></TableRow>))}</TableBody></Table></div>)}</CardContent></Card>
          <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Recent failures</CardTitle><CardDescription>The 10 most recent failed AI requests. Only a safe error category is stored, never the prompt or the answer.</CardDescription></CardHeader>
            <CardContent>{data.recent_failures.length === 0 ? <EmptyBlock title="No failed AI requests in this period" /> : (
              <Table><TableHeader><TableRow><TableHead>When</TableHead><TableHead>Feature</TableHead><TableHead>Model</TableHead><TableHead>Error category</TableHead><TableHead /></TableRow></TableHeader>
                <TableBody>{data.recent_failures.map((f) => <TableRow key={f.id}><TableCell className="whitespace-nowrap text-xs">{fmtUtc(f.at)}</TableCell><TableCell className="font-mono text-xs">{f.feature}</TableCell><TableCell className="text-xs">{f.model ?? "—"}</TableCell><TableCell className="text-xs">{f.error_category ?? "—"}</TableCell><TableCell><Link className="text-sm underline" to={`/admin/usage/requests?id=${f.id}`}>Details</Link></TableCell></TableRow>)}</TableBody></Table>)}</CardContent></Card>
        </div>
      )}
    </div>
  );
}
