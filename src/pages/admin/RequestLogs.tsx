import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ScrollText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar } from "@/components/admin/AdminUI";
import { TelemetryNotice, UsageFilters } from "@/components/admin/usage/UsageParts";
import { usePolicies, useRequestDetail, useRequestLog, useUsageRange } from "@/hooks/usePlatformUsage";
import { fmtMoney, fmtMs, fmtNum, fmtUtc, sourceLabel, type RequestStatus } from "@/lib/platformUsage";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 25;
const STATUSES: RequestStatus[] = ["succeeded", "failed", "rate_limited", "cancelled", "started"];
const ALL = "__all__";
const tone = (s: string) => (s === "succeeded" ? "default" : s === "failed" ? "destructive" : "secondary") as "default" | "destructive" | "secondary";

export default function RequestLogs() {
  const [params, setParams] = useSearchParams();
  const range = useUsageRange("7d");
  const [feature, setFeature] = useState(""); const [user, setUser] = useState(""); const [provider, setProvider] = useState(""); const [model, setModel] = useState("");
  const [status, setStatus] = useState<RequestStatus | ""> (""); const [limited, setLimited] = useState<"" | "yes" | "no">("");
  const [offset, setOffset] = useState(0);
  const policies = usePolicies();
  const filters = { feature: feature || null, user: UUID.test(user) ? user : null, provider: provider.trim() || null, model: model.trim() || null, status: status || null, rateLimited: limited === "" ? null : limited === "yes" };
  const { data, error, isLoading, isFetching, refetch } = useRequestLog(range.range, filters, PAGE, offset);
  const openId = params.get("id");
  const detail = useRequestDetail(openId && UUID.test(openId) ? openId : null);
  const features = [...new Set((policies.data ?? []).map((p) => p.feature))].sort();
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setOffset(0); };

  return (
    <div className="space-y-6">
      <PageHeader icon={ScrollText} section="AI & Platform Usage" title="Request Logs" description="One row per request. Prompts, answers, headers and keys are never stored here, only the metadata needed to monitor and debug." />
      <UsageFilters range={range} features={features} feature={feature} onFeature={reset(setFeature)} user={user} onUser={reset(setUser)} onRefresh={() => { range.refresh(); void refetch(); }} fetching={isFetching}
        extra={<>
          <div className="space-y-1.5"><Label htmlFor="f-provider">Provider</Label><Input id="f-provider" className="w-36" value={provider} onChange={(e) => reset(setProvider)(e.target.value)} placeholder="e.g. lovable-gateway" /></div>
          <div className="space-y-1.5"><Label htmlFor="f-model">Model</Label><Input id="f-model" className="w-44" value={model} onChange={(e) => reset(setModel)(e.target.value)} placeholder="exact model name" /></div>
          <div className="space-y-1.5 w-40"><Label htmlFor="f-status">Status</Label>
            <Select value={status || ALL} onValueChange={(v) => reset(setStatus)(v === ALL ? "" : (v as RequestStatus))}><SelectTrigger id="f-status"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>Any status</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{s.replace("_", " ")}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5 w-40"><Label htmlFor="f-limited">Rate limited</Label>
            <Select value={limited || ALL} onValueChange={(v) => reset(setLimited)(v === ALL ? "" : (v as "yes" | "no"))}><SelectTrigger id="f-limited"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={ALL}>Either</SelectItem><SelectItem value="yes">Only rate limited</SelectItem><SelectItem value="no">Not rate limited</SelectItem></SelectContent></Select></div>
        </>} />
      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} title="We couldn't load the request log" /> : !range.range ? <EmptyBlock title="Choose a valid period" hint={range.error ?? undefined} /> : isLoading || !data ? <LoadingBlock rows={6} label="Loading requests" /> : (
        <div className={isFetching ? "opacity-70 transition-opacity space-y-4" : "space-y-4"}>
          {data.total === 0 && <TelemetryNotice startedAt={null} from={data.from} kind="requests matching these filters" />}
          <Card className="border-border/50"><CardContent className="p-0 sm:p-2">
            {data.rows.length === 0 ? <div className="p-6"><EmptyBlock title="No requests match" hint="Try a wider period or fewer filters." /></div> : (
              <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Request</TableHead><TableHead>Time (UTC)</TableHead><TableHead>Feature</TableHead><TableHead>Person</TableHead><TableHead>Provider / model</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Duration</TableHead><TableHead className="text-right">Tokens in / out</TableHead><TableHead className="text-right">Est. cost</TableHead><TableHead>Error</TableHead></TableRow></TableHeader>
                <TableBody>{data.rows.map((r) => (
                  <TableRow key={r.id} className="cursor-pointer" onClick={() => setParams({ id: r.id })}>
                    <TableCell><button type="button" className="font-mono text-xs underline" onClick={(e) => { e.stopPropagation(); setParams({ id: r.id }); }} aria-label={`Open request ${r.id.slice(0, 8)}`}>{r.id.slice(0, 8)}</button></TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{fmtUtc(r.at)}</TableCell><TableCell className="font-mono text-xs">{r.feature}</TableCell>
                    <TableCell className="text-xs">{r.user ? (r.user.name ?? "Unnamed") : r.network ? <Badge variant="outline" className="font-mono">net {r.network}</Badge> : "—"}</TableCell>
                    <TableCell className="text-xs">{r.provider ? `${r.provider} / ${r.model ?? "—"}` : "—"}</TableCell>
                    <TableCell><Badge variant={tone(r.status)}>{r.status.replace("_", " ")}</Badge></TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{fmtMs(r.duration_ms)}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{r.token_source === "provider" ? `${fmtNum(r.input_tokens)} / ${fmtNum(r.output_tokens)}` : r.token_source === "estimated" ? <span title="Estimated, not provider-reported">~{fmtNum(r.input_tokens)} / ~{fmtNum(r.output_tokens)}</span> : "—"}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs">{fmtMoney(r.estimated_cost, r.cost_currency)}{r.cost_partial && " *"}</TableCell>
                    <TableCell className="text-xs">{r.error_category ?? "—"}</TableCell></TableRow>))}</TableBody></Table></div>)}
          </CardContent></Card>
          <p className="text-xs text-muted-foreground">"—" means unavailable, not zero. "~" marks an estimated token count. "*" marks a cost that covers only part of the request.</p>
          <PaginationBar total={data.total} offset={offset} size={PAGE} shown={data.rows.length} onPage={setOffset} disabled={isFetching} />
        </div>
      )}
      <Sheet open={!!openId} onOpenChange={(o) => { if (!o) setParams({}); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
          <SheetHeader><SheetTitle>Request details</SheetTitle><SheetDescription>Diagnostic metadata only. No prompt, answer, header or key is stored.</SheetDescription></SheetHeader>
          {!openId || !UUID.test(openId) ? <p className="text-sm text-destructive mt-4">That is not a valid request id.</p>
            : detail.isLoading ? <LoadingBlock rows={5} label="Loading request" /> : detail.error ? <div className="mt-4"><ErrorBlock error={detail.error} onRetry={() => void detail.refetch()} /></div> : detail.data && (() => {
              const d = detail.data;
              const rows: [string, string][] = [["Request id", d.id], ["Correlation id", d.correlation_id ?? "—"], ["Kind", d.kind === "ai" ? "AI request" : "Other protected request"], ["Feature", d.feature], ["Operation", d.operation ?? "—"],
                ["Status", d.status.replace("_", " ")], ["Rate limited", d.rate_limited ? `Yes (limit ${fmtNum(d.limit)}, retry after ${d.retry_after_seconds ?? "—"} s)` : "No"], ["Person", d.user ? `${d.user.name ?? "Unnamed"} (${d.user.id})` : d.network ? `Network ${d.network}` : "—"],
                ["Started", fmtUtc(d.started_at)], ["Completed", fmtUtc(d.completed_at)], ["Duration", fmtMs(d.duration_ms)], ["Error category", d.error_category ?? "—"], ["Provider calls", String(d.provider_call_count)],
                ["Input tokens", fmtNum(d.input_tokens)], ["Output tokens", fmtNum(d.output_tokens)], ["Cached input tokens", fmtNum(d.cached_input_tokens)], ["Token source", sourceLabel(d.token_source)],
                ["Estimated cost", d.estimated_cost == null ? "Unavailable" : `${fmtMoney(d.estimated_cost, d.cost_currency)}${d.cost_partial ? " (partial)" : ""}`]];
              return (
                <div className="mt-4 space-y-5">
                  <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 text-sm">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-all">{v}</dd></div>)}</dl>
                  {Object.keys(d.metadata ?? {}).length > 0 && <div><h3 className="text-sm font-semibold mb-1">Metadata</h3><pre className="text-xs bg-muted/50 rounded p-2 overflow-x-auto">{JSON.stringify(d.metadata, null, 2)}</pre></div>}
                  <div><h3 className="text-sm font-semibold mb-1">Provider calls</h3>
                    {d.provider_calls.length === 0 ? <p className="text-sm text-muted-foreground">No provider call was made (for example, a cached reply or a request stopped by a limit).</p> : (
                      <ol className="space-y-2">{d.provider_calls.map((c) => (
                        <li key={c.seq} className="rounded border p-2 text-xs space-y-0.5"><p className="font-medium">#{c.seq} {c.provider} / {c.model} <Badge variant={tone(c.status)} className="ml-1">{c.status}</Badge></p>
                          <p>Duration {fmtMs(c.duration_ms)} · tokens {fmtNum(c.input_tokens)} in / {fmtNum(c.output_tokens)} out ({sourceLabel(c.token_source as "provider" | "estimated" | null)})</p>
                          <p>Cost {c.estimated_cost == null ? "unavailable" : fmtMoney(c.estimated_cost, c.cost_currency)}{c.error_category ? ` · error ${c.error_category}` : ""}{c.provider_request_id ? ` · provider ref ${c.provider_request_id}` : ""}</p></li>))}</ol>)}</div>
                  <Button variant="outline" onClick={() => setParams({})}>Close</Button>
                </div>);
            })()}
        </SheetContent>
      </Sheet>
    </div>
  );
}
