// Admin → AI & Platform Usage → Rate Limiting → AI Spending. Spending caps (global and per provider, daily and monthly), warning thresholds and the emergency
// spending shutdown. The server enforces everything (guard.ts → ai_spend_begin, atomic); this screen only edits settings. Independent of the per-person request quotas.
import { useState } from "react";
import { AlertTriangle, Coins, PowerOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorBlock, LoadingBlock, formatWhen } from "@/components/admin/AdminUI";
import { useToast } from "@/hooks/use-toast";
import { useAckSpendAlert, useClearSpendLimit, useSetSpendLimit, useSetSpendSettings, useSetSpendShutdown, useSpendOverview } from "@/hooks/useAiSpend";
import { money, parseAmount, pctUsed, type SpendScope } from "@/lib/aiSpend";

const msg = (e: unknown) => (e instanceof Error ? e.message : undefined);

function ShutdownCard({ on, reason, at }: { on: boolean; reason: string | null; at: string | null }) {
  const [why, setWhy] = useState(""); const set = useSetSpendShutdown(); const { toast } = useToast();
  const go = (next: boolean) => set.mutate({ on: next, reason: why }, {
    onSuccess: () => { setWhy(""); toast({ title: next ? "AI spending is switched off" : "AI access restored" }); },
    onError: (e) => toast({ title: "The change was not saved", description: msg(e), variant: "destructive" }),
  });
  return (
    <Card className={on ? "border-destructive/50 bg-destructive/5" : "border-border/50"}>
      <CardHeader><CardTitle className="text-base flex items-center gap-2"><PowerOff className="h-4 w-4" aria-hidden />Emergency spending shutdown {on && <Badge variant="destructive">ON</Badge>}</CardTitle>
        <CardDescription>{on ? `Every AI request is refused by the server${at ? ` since ${formatWhen(at)}` : ""}${reason ? `, ${reason}` : ""}.` : "Stops every new AI request on the server, for all providers and features, until you restore it."}</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1"><Label htmlFor="spend-shutdown-reason">Reason (required)</Label><Textarea id="spend-shutdown-reason" value={why} onChange={(e) => setWhy(e.target.value)} rows={2} maxLength={500} /></div>
        <Button variant={on ? "default" : "destructive"} disabled={set.isPending || why.trim().length < 3} onClick={() => go(!on)}>{on ? "Restore AI access" : "Switch AI spending off now"}</Button>
      </CardContent>
    </Card>
  );
}

function LimitRow({ s, currency }: { s: SpendScope; currency: string }) {
  const [daily, setDaily] = useState(s.daily_limit?.toString() ?? ""); const [monthly, setMonthly] = useState(s.monthly_limit?.toString() ?? ""); const [warn, setWarn] = useState(String(s.warn_percent));
  const [why, setWhy] = useState(""); const save = useSetSpendLimit(); const clear = useClearSpendLimit(); const { toast } = useToast();
  const d = parseAmount(daily), m = parseAmount(monthly), w = Number(warn);
  const bad = d === undefined || m === undefined || !(w >= 1 && w <= 99) || why.trim().length < 3;
  const dp = pctUsed(s.day_spent, s.daily_limit), mp = pctUsed(s.month_spent, s.monthly_limit);
  return (
    <TableRow>
      <TableCell className="font-medium align-top">{s.scope === "global" ? "All providers" : s.scope}<div className="text-xs text-muted-foreground">{s.scope === "global" ? "global cap" : "provider cap"}</div></TableCell>
      <TableCell className="align-top text-sm">{money(s.day_spent, currency)}{dp != null && <span className={dp >= s.warn_percent ? "text-destructive" : "text-muted-foreground"}> ({dp}%)</span>}
        {s.day_fallback > 0 && <div className="text-xs text-muted-foreground">incl. {money(s.day_fallback, currency)} at fallback rate</div>}
        {s.day_unpriced_calls > 0 && <div className="text-xs text-warning">{s.day_unpriced_calls} call(s) could not be priced</div>}</TableCell>
      <TableCell className="align-top text-sm">{money(s.month_spent, currency)}{mp != null && <span className={mp >= s.warn_percent ? "text-destructive" : "text-muted-foreground"}> ({mp}%)</span>}</TableCell>
      <TableCell className="align-top"><div className="grid gap-2 sm:grid-cols-3 min-w-[260px]">
        <Input aria-label={`Daily limit for ${s.scope}`} inputMode="decimal" placeholder="Daily" value={daily} onChange={(e) => setDaily(e.target.value)} />
        <Input aria-label={`Monthly limit for ${s.scope}`} inputMode="decimal" placeholder="Monthly" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        <Input aria-label={`Warning percent for ${s.scope}`} inputMode="numeric" placeholder="Warn %" value={warn} onChange={(e) => setWarn(e.target.value)} />
        <Input className="sm:col-span-3" aria-label={`Reason for changing ${s.scope}`} placeholder="Reason for the change" value={why} onChange={(e) => setWhy(e.target.value)} />
        <div className="sm:col-span-3 flex gap-2">
          <Button size="sm" disabled={bad || save.isPending} onClick={() => save.mutate({ scope: s.scope, daily: d ?? null, monthly: m ?? null, warn: w, reason: why }, { onSuccess: () => { setWhy(""); toast({ title: "Limit saved" }); }, onError: (e) => toast({ title: "Not saved", description: msg(e), variant: "destructive" }) })}>Save</Button>
          {(s.daily_limit != null || s.monthly_limit != null) && <Button size="sm" variant="outline" disabled={why.trim().length < 3 || clear.isPending} onClick={() => clear.mutate({ scope: s.scope, reason: why }, { onSuccess: () => { setWhy(""); toast({ title: "Limit removed" }); }, onError: (e) => toast({ title: "Not removed", description: msg(e), variant: "destructive" }) })}>Remove limit</Button>}
        </div></div></TableCell>
    </TableRow>
  );
}

function NewProvider({ onAdd }: { onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  const ok = /^[a-z0-9][a-z0-9:_.-]{1,59}$/.test(name);
  return (<div className="flex gap-2 items-end"><div className="space-y-1"><Label htmlFor="spend-new-provider">Add a provider cap (the provider name as shown in usage logs, e.g. lovable-gateway)</Label><Input id="spend-new-provider" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} placeholder="provider-name" /></div><Button variant="outline" disabled={!ok} onClick={() => { onAdd(name); setName(""); }}>Add</Button></div>);
}

function SettingsCard({ reserve, fin, fout, currency }: { reserve: number; fin: number | null; fout: number | null; currency: string }) {
  const [r, setR] = useState(String(reserve)); const [i, setI] = useState(fin?.toString() ?? ""); const [o, setO] = useState(fout?.toString() ?? ""); const [why, setWhy] = useState("");
  const save = useSetSpendSettings(); const { toast } = useToast();
  const rr = parseAmount(r), ii = parseAmount(i), oo = parseAmount(o);
  const bad = rr == null || rr === undefined || ii === undefined || oo === undefined || (ii == null) !== (oo == null) || why.trim().length < 3;
  return (
    <Card className="border-border/50"><CardHeader><CardTitle className="text-base">How spending is estimated</CardTitle>
      <CardDescription>The cost of a request is only known after it finishes, so each running request reserves an amount first (this is what stops simultaneous requests from overshooting a cap). Calls whose model has no recorded price can use a fallback price per million tokens ({currency}); without one they cannot be counted and are listed above.</CardDescription></CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1"><Label htmlFor="spend-reserve">Reserved per request</Label><Input id="spend-reserve" inputMode="decimal" value={r} onChange={(e) => setR(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="spend-fin">Fallback input price / 1M tokens</Label><Input id="spend-fin" inputMode="decimal" value={i} onChange={(e) => setI(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="spend-fout">Fallback output price / 1M tokens</Label><Input id="spend-fout" inputMode="decimal" value={o} onChange={(e) => setO(e.target.value)} /></div>
        <div className="sm:col-span-3 flex gap-2"><Input aria-label="Reason" placeholder="Reason for the change" value={why} onChange={(e) => setWhy(e.target.value)} />
          <Button disabled={bad || save.isPending} onClick={() => save.mutate({ reserve: rr as number, fallbackIn: ii ?? null, fallbackOut: oo ?? null, reason: why }, { onSuccess: () => { setWhy(""); toast({ title: "Settings saved" }); }, onError: (e) => toast({ title: "Not saved", description: msg(e), variant: "destructive" }) })}>Save</Button></div>
      </CardContent></Card>
  );
}

export default function AISpendCaps() {
  const q = useSpendOverview(); const ack = useAckSpendAlert(); const [extra, setExtra] = useState<string[]>([]);
  if (q.error) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} title="We couldn't load AI spending" />;
  if (q.isLoading || !q.data) return <LoadingBlock rows={3} label="Loading AI spending" />;
  const d = q.data;
  const scopes: SpendScope[] = [...d.scopes, ...extra.filter((n) => !d.scopes.some((s) => s.scope === n)).map((scope) => ({ scope, daily_limit: null, monthly_limit: null, warn_percent: 80, day_spent: 0, day_fallback: 0, day_unpriced_calls: 0, month_spent: 0, month_fallback: 0, month_unpriced_calls: 0, reserved: 0 }))];
  return (
    <div className="space-y-4">
      <Card className="border-border/50 bg-muted/30"><CardContent className="p-4 text-sm flex gap-2"><Coins className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />
        <p><strong>These figures are estimates, not your provider's bill.</strong> They are the provider-reported token counts multiplied by the prices recorded in Admin → AI usage (or the fallback price below). Check your provider's dashboard for the verified amount, and set a hard cap there too. Per-person request limits work separately and are unchanged.</p></CardContent></Card>
      {d.alerts.length > 0 && <Card className="border-warning/40 bg-warning/5"><CardHeader><CardTitle className="text-base flex items-center gap-2"><AlertTriangle className="h-4 w-4" aria-hidden />Spending alerts</CardTitle></CardHeader><CardContent>
        <ul className="space-y-2 text-sm">{d.alerts.map((a) => <li key={a.id} className="flex items-center justify-between gap-2"><span>{a.level === "cap_reached" ? "Cap reached" : "Warning"} · {a.scope === "global" ? "all providers" : a.scope} · {a.period === "day" ? "today" : "this month"}: {money(a.spent, d.currency)} of {money(a.limit_value, d.currency)} <span className="text-muted-foreground">({formatWhen(a.created_at)})</span></span><Button size="sm" variant="outline" onClick={() => ack.mutate(a.id)}>Dismiss</Button></li>)}</ul></CardContent></Card>}
      <ShutdownCard on={d.shutdown} reason={d.shutdown_reason} at={d.shutdown_at} />
      <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Spending limits (UTC day and month)</CardTitle><CardDescription>Leave a field empty for no limit. When a cap is reached the server refuses new AI requests until the period resets or you raise the cap.</CardDescription></CardHeader>
        <CardContent className="space-y-4 overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Scope</TableHead><TableHead>Today (est.)</TableHead><TableHead>This month (est.)</TableHead><TableHead>Limits</TableHead></TableRow></TableHeader>
          <TableBody>{scopes.map((s) => <LimitRow key={s.scope} s={s} currency={d.currency} />)}</TableBody></Table>
          <NewProvider onAdd={(n) => setExtra((e) => [...e, n])} /></CardContent></Card>
      <SettingsCard reserve={d.per_request_reserve} fin={d.fallback_input_per_million} fout={d.fallback_output_per_million} currency={d.currency} />
      <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Recent changes</CardTitle></CardHeader><CardContent>
        {d.recent_changes.length === 0 ? <p className="text-sm text-muted-foreground">No spending setting has been changed yet.</p> : <ul className="space-y-1 text-sm">{d.recent_changes.map((c, i) => <li key={i}><span className="text-muted-foreground">{formatWhen(c.at)}</span> · {c.action.replace(/_/g, " ")}{c.scope ? ` · ${c.scope}` : ""}{c.reason ? `, ${c.reason}` : ""}</li>)}</ul>}</CardContent></Card>
    </div>
  );
}
