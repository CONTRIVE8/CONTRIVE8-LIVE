import type { ReactNode } from "react";
import { Info, RefreshCw } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyBlock } from "@/components/admin/AdminUI";
import { fmtBucket, fmtPeriod, fmtUtc, type RangePreset } from "@/lib/platformUsage";
import type { useUsageRange } from "@/hooks/usePlatformUsage";

export const C = { ok: "hsl(142, 72%, 35%)", bad: "hsl(0, 72%, 51%)", warn: "hsl(38, 92%, 50%)", info: "hsl(210, 70%, 50%)", muted: "hsl(270, 40%, 55%)" };
const ALL = "__all__";

/** Date range + optional feature and person filters. Dates are UTC days, and the page says so. */
export function UsageFilters({ range, features, feature, onFeature, user, onUser, onRefresh, fetching, extra }: {
  range: ReturnType<typeof useUsageRange>; features: string[]; feature: string; onFeature: (f: string) => void; user?: string; onUser?: (u: string) => void;
  onRefresh: () => void; fetching?: boolean; extra?: ReactNode;
}) {
  const presets: [RangePreset, string][] = [["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["custom", "Custom range"]];
  const userBad = !!user && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.trim());
  return (
    <Card className="border-border/50"><CardContent className="p-4 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Period">
          {presets.map(([k, label]) => <Button key={k} size="sm" variant={range.preset === k ? "default" : "outline"} aria-pressed={range.preset === k} onClick={() => range.setPreset(k)}>{label}</Button>)}
        </div>
        {range.preset === "custom" && (<>
          <div className="space-y-1.5"><Label htmlFor="u-from">From (UTC day)</Label><Input id="u-from" type="date" value={range.fromDay} max={range.toDay} onChange={(e) => range.setFromDay(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="u-to">To (UTC day)</Label><Input id="u-to" type="date" value={range.toDay} min={range.fromDay} max={range.today} onChange={(e) => range.setToDay(e.target.value)} /></div>
        </>)}
        <div className="space-y-1.5 min-w-[200px]">
          <Label htmlFor="u-feature">Feature or endpoint</Label>
          <Select value={feature || ALL} onValueChange={(v) => onFeature(v === ALL ? "" : v)}>
            <SelectTrigger id="u-feature"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All features</SelectItem>{features.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {onUser && <div className="space-y-1.5 min-w-[260px]"><Label htmlFor="u-user">Person (user id)</Label><Input id="u-user" value={user ?? ""} placeholder="Paste a user id to filter" onChange={(e) => onUser(e.target.value.trim())} aria-invalid={userBad} /></div>}
        {extra}
        <Button variant="outline" size="sm" onClick={onRefresh} disabled={fetching}><RefreshCw className={`h-4 w-4 mr-2 ${fetching ? "animate-spin" : ""}`} />Refresh</Button>
      </div>
      {range.error && <p role="alert" className="text-sm text-destructive">{range.error}</p>}
      {userBad && <p role="alert" className="text-sm text-destructive">That is not a valid user id, so it is not applied.</p>}
      <p className="text-xs text-muted-foreground">All times and day boundaries are in UTC. Charts, cards and tables use the same period and filters.</p>
    </CardContent></Card>
  );
}

/** Tells apart "nothing recorded yet" and "recording started later than this period" from a real zero. */
export function TelemetryNotice({ startedAt, from, kind }: { startedAt: string | null; from: string; kind: string }) {
  if (!startedAt) return <Notice>No {kind} has been recorded yet. The numbers below are not zero usage: nothing has been measured. They fill in as the protected functions are used after the migration and function deploys.</Notice>;
  if (Date.parse(startedAt) > Date.parse(from)) return <Notice>Recording began on {fmtUtc(startedAt)}. Anything earlier in this period was not measured, so it is missing, not zero.</Notice>;
  return null;
}
export function Notice({ children }: { children: ReactNode }) {
  return <div role="note" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm"><Info className="h-4 w-4 mt-0.5 shrink-0 text-warning" aria-hidden /><p>{children}</p></div>;
}

export function ChartCard({ title, description, unit, from, to, empty, emptyHint, children, note }: {
  title: string; description?: string; unit: string; from: string; to: string; empty?: boolean; emptyHint?: string; children: ReactNode; note?: ReactNode;
}) {
  return (
    <Card className="border-border/50">
      <CardHeader><CardTitle className="text-base">{title}</CardTitle><CardDescription>{description ? `${description} ` : ""}Unit: {unit}. Period: {fmtPeriod(from, to)}.</CardDescription></CardHeader>
      <CardContent>
        {empty ? <EmptyBlock title="Nothing to chart for this period" hint={emptyHint ?? "No matching requests were recorded in this period."} /> : <div className="h-64">{children}</div>}
        {note && <p className="text-xs text-muted-foreground mt-2">{note}</p>}
      </CardContent>
    </Card>
  );
}

type Row = Record<string, string | number | null>;
export function Stacked({ data, bucket, keys, label }: { data: Row[]; bucket: "hour" | "day"; keys: { key: string; name: string; color: string }[]; label: string }) {
  const d = data.map((r) => ({ ...r, label: fmtBucket(String(r.bucket), bucket) }));
  return (
    <ResponsiveContainer width="100%" height="100%"><BarChart data={d} aria-label={label}>
      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" /><XAxis dataKey="label" fontSize={11} /><YAxis allowDecimals={false} fontSize={11} width={44} />
      <Tooltip /><Legend />{keys.map((k) => <Bar key={k.key} dataKey={k.key} name={k.name} stackId="a" fill={k.color} />)}
    </BarChart></ResponsiveContainer>
  );
}
/** Lines never connect across a missing value: a bucket with no data is a gap. */
export function Lines({ data, bucket, keys, label, money }: { data: Row[]; bucket: "hour" | "day"; keys: { key: string; name: string; color: string }[]; label: string; money?: boolean }) {
  const d = data.map((r) => ({ ...r, label: fmtBucket(String(r.bucket), bucket) }));
  return (
    <ResponsiveContainer width="100%" height="100%"><LineChart data={d} aria-label={label}>
      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" /><XAxis dataKey="label" fontSize={11} /><YAxis allowDecimals={!!money} fontSize={11} width={money ? 64 : 52} />
      <Tooltip /><Legend />{keys.map((k) => <Line key={k.key} type="monotone" dataKey={k.key} name={k.name} stroke={k.color} dot={d.length < 40} connectNulls={false} />)}
    </LineChart></ResponsiveContainer>
  );
}
export function HBars({ data, keys, label }: { data: Row[]; keys: { key: string; name: string; color: string }[]; label: string }) {
  return (
    <ResponsiveContainer width="100%" height="100%"><BarChart data={data} layout="vertical" aria-label={label}>
      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" /><XAxis type="number" allowDecimals={false} fontSize={11} /><YAxis type="category" dataKey="name" fontSize={11} width={130} />
      <Tooltip /><Legend />{keys.map((k) => <Bar key={k.key} dataKey={k.key} name={k.name} fill={k.color} stackId="a" />)}
    </BarChart></ResponsiveContainer>
  );
}
