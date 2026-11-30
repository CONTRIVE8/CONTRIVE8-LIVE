// Individual user quotas: find a person, see their usage and exactly which limit applies and where it comes from, then override, pause/restore or reset.
import { useState } from "react";
import { Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog, ErrorBlock, LoadingBlock, formatWhen } from "@/components/admin/AdminUI";
import { useToast } from "@/hooks/use-toast";
import { useAiRegistry } from "@/hooks/useAiRegistry";
import { useClearOverride, useFindPeople, usePersonQuota, useResetCounters, useSaveOverride } from "@/hooks/useAiQuotas";
import { GLOBAL_FEATURE, LIMIT_KEYS, LIMIT_LABELS, isoToLocal, localToIso, originLabel, overrideActive, positiveOrNull, type LimitKey, type Override, type PersonQuota } from "@/lib/aiQuotas";
import { fmtNum } from "@/lib/platformUsage";

const ALL_MODULES = "__all__";

function OverrideEditor({ person, feature, existing, onClose }: { person: PersonQuota; feature: string | null; existing: Override | null; onClose: () => void }) {
  const save = useSaveOverride(); const { toast } = useToast();
  const [text, setText] = useState<Record<LimitKey, string>>(() => Object.fromEntries(LIMIT_KEYS.map((k) => [k, existing?.[k] == null ? "" : String(existing[k])])) as Record<LimitKey, string>);
  const [starts, setStarts] = useState(isoToLocal(existing?.starts_at ?? null)); const [expires, setExpires] = useState(isoToLocal(existing?.expires_at ?? null));
  const [suspended, setSuspended] = useState(existing?.suspended ?? false); const [confirm, setConfirm] = useState(false);
  const values: Partial<Record<LimitKey, number | null>> = {}; const problems: string[] = [];
  for (const k of LIMIT_KEYS) { const v = positiveOrNull(text[k]); if (v === "bad") problems.push(`${LIMIT_LABELS[k]} must be a whole number of 1 or more (or empty).`); else values[k] = v; }
  const s = localToIso(starts), e = localToIso(expires);
  if (starts && !s) problems.push("The start time is not valid."); if (expires && !e) problems.push("The end time is not valid.");
  if (s && e && Date.parse(e) <= Date.parse(s)) problems.push("The end must be after the start.");
  if (e && Date.parse(e) <= Date.now()) problems.push("The end time is already in the past.");
  const run = (reason: string) => save.mutate({ user: person.user.id, feature, values, suspended, starts: s, expires: e, reason }, {
    onSuccess: () => { toast({ title: suspended ? "AI access paused" : "Override saved" }); setConfirm(false); onClose(); },
    onError: (err) => { setConfirm(false); toast({ title: "The override was not saved", description: err instanceof Error ? err.message : undefined, variant: "destructive" }); },
  });
  const who = person.user.name ?? person.user.username ?? "this person";
  return (<>
    <Dialog open={!confirm} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Override for {who}</DialogTitle>
          <DialogDescription>{feature ? `Applies to ${feature} only.` : "Applies to every module."} Empty boxes keep the role or module value. A value here can be higher or lower than the normal limit. Role and module changes never overwrite it.</DialogDescription></DialogHeader>
        <div className="flex items-center justify-between rounded-lg border p-3"><div><p className="text-sm font-medium">Pause AI access</p><p className="text-xs text-muted-foreground">Refuses every request {feature ? "for this module" : "for this person"} until restored. Their conversations are kept.</p></div>
          <Switch checked={suspended} onCheckedChange={setSuspended} aria-label="Pause AI access" /></div>
        <div className="grid gap-3 sm:grid-cols-2">{LIMIT_KEYS.map((k) => (
          <div key={k} className="space-y-1.5"><Label htmlFor={`o-${k}`}>{LIMIT_LABELS[k]}</Label><Input id={`o-${k}`} inputMode="numeric" placeholder="no override" value={text[k]} onChange={(ev) => setText({ ...text, [k]: ev.target.value })} /></div>))}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="o-start">Starts (optional, your time)</Label><Input id="o-start" type="datetime-local" value={starts} onChange={(ev) => setStarts(ev.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="o-end">Ends (optional, your time)</Label><Input id="o-end" type="datetime-local" value={expires} onChange={(ev) => setExpires(ev.target.value)} /></div></div>
        {problems.length > 0 && <ul className="text-sm text-destructive list-disc pl-5" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={problems.length > 0} onClick={() => setConfirm(true)}>Review and save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={suspended ? "Pause AI access?" : "Save this override?"} confirmLabel={suspended ? "Pause access" : "Save override"} destructive={suspended} requireReason busy={save.isPending} onConfirm={run}
      description={<span>{who} · {feature ?? "all modules"}{e ? ` · until ${formatWhen(e)}` : " · no end date"}. This is recorded in the audit trail.</span>} />
  </>);
}

export function PeopleQuotas() {
  const [term, setTerm] = useState(""); const [picked, setPicked] = useState<string | null>(null); const [feature, setFeature] = useState(GLOBAL_FEATURE);
  const hits = useFindPeople(term); const person = usePersonQuota(picked, feature); const reg = useAiRegistry();
  const [editing, setEditing] = useState<{ feature: string | null; existing: Override | null } | null>(null);
  const [clearing, setClearing] = useState<Override | null>(null); const [resetting, setResetting] = useState(false);
  const clear = useClearOverride(); const reset = useResetCounters(); const { toast } = useToast();
  const features = [GLOBAL_FEATURE, ...new Set((reg.data ?? []).map((c) => c.limiter_feature).filter((x): x is string => !!x))];
  const p = person.data;
  const failed = (title: string) => (err: unknown) => toast({ title, description: err instanceof Error ? err.message : undefined, variant: "destructive" });
  return (
    <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Individual user quotas</CardTitle>
      <CardDescription>Order of precedence: global defaults → role limit → this person’s override. Search by name, username or user id.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="relative max-w-md"><Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden /><Input className="pl-9" placeholder="Search people (2+ characters)" aria-label="Search people" value={term} onChange={(e) => setTerm(e.target.value)} /></div>
        {term.trim().length >= 2 && (hits.error ? <p className="text-sm text-destructive">{hits.error instanceof Error ? hits.error.message : "Search failed"}</p> : hits.isLoading ? <p className="text-sm text-muted-foreground">Searching…</p> : !hits.data?.length ? <p className="text-sm text-muted-foreground">No one matches.</p> : (
          <ul className="divide-y rounded-lg border max-w-md">{hits.data.map((h) => (
            <li key={h.id}><button type="button" className="w-full text-left px-3 py-2 hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2" onClick={() => { setPicked(h.id); setTerm(""); }}>
              <span className="font-medium">{h.name ?? "Unnamed"}</span> <span className="text-xs text-muted-foreground">@{h.username ?? "—"} · {h.roles.join(", ") || "no role"}</span></button></li>))}</ul>))}
        {picked && (person.error ? <ErrorBlock error={person.error} onRetry={() => void person.refetch()} /> : person.isLoading || !p ? <LoadingBlock rows={3} /> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-lg font-semibold">{p.user.name ?? "Unnamed"}</h3><span className="text-xs text-muted-foreground font-mono">{p.user.id.slice(0, 8)}</span>
              {p.roles.map((r) => <Badge key={r} variant="outline">{r}</Badge>)}
              {p.overrides.some((o) => o.suspended && overrideActive(o)) ? <Badge variant="destructive">AI access paused</Badge> : <Badge>AI access on</Badge>}
              {p.overrides.some((o) => overrideActive(o) && !o.suspended) && <Badge variant="secondary">Has override</Badge>}</div>
            <div className="grid gap-3 grid-cols-3 text-sm"><div><p className="text-muted-foreground">Requests today</p><p className="text-xl font-semibold tabular-nums">{fmtNum(p.requests_today)}</p></div>
              <div><p className="text-muted-foreground">Tokens today</p><p className="text-xl font-semibold tabular-nums">{fmtNum(p.tokens_today)}</p></div>
              <div><p className="text-muted-foreground">Running now</p><p className="text-xl font-semibold tabular-nums">{fmtNum(p.active_now)}</p></div></div>
            <div className="space-y-2"><div className="flex flex-wrap items-end gap-3"><div className="space-y-1.5"><Label htmlFor="pq-feature">Effective limits for</Label>
              <Select value={feature} onValueChange={setFeature}><SelectTrigger id="pq-feature" className="w-60"><SelectValue /></SelectTrigger><SelectContent>{features.map((f) => <SelectItem key={f} value={f}>{f === GLOBAL_FEATURE ? "All AI (global)" : f}</SelectItem>)}</SelectContent></Select></div></div>
              {p.effective.unlimited ? <p className="text-sm text-muted-foreground">No global limit is set, so nothing applies here.</p> : (
                <Table2 person={p} />)}</div>
            <div className="space-y-2"><div className="flex items-center justify-between"><h4 className="text-sm font-semibold">Overrides</h4>
              <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setEditing({ feature: feature === GLOBAL_FEATURE ? null : feature, existing: p.overrides.find((o) => o.feature === (feature === GLOBAL_FEATURE ? null : feature)) ?? null })}>{feature === GLOBAL_FEATURE ? "Add override (all modules)" : `Add override (${feature})`}</Button>
                <Button size="sm" variant="outline" onClick={() => setResetting(true)}>Reset usage counters</Button></div></div>
              {p.overrides.length === 0 ? <p className="text-sm text-muted-foreground">No overrides. The role and module limits apply.</p> : (
                <ul className="divide-y rounded-lg border text-sm">{p.overrides.map((o) => (
                  <li key={o.id} className="p-3 flex flex-wrap items-center justify-between gap-2"><div><span className="font-medium">{o.feature ?? "All modules"}</span> {o.suspended && <Badge variant="destructive">Paused</Badge>} {!overrideActive(o) && <Badge variant="outline">Not active now</Badge>}
                    <p className="text-xs text-muted-foreground">{LIMIT_KEYS.filter((k) => o[k] != null).map((k) => `${LIMIT_LABELS[k]}: ${o[k]}`).join(" · ") || (o.suspended ? "Access paused" : "Counters reset only")}{o.expires_at ? ` · until ${formatWhen(o.expires_at)}` : ""}{o.reason ? ` · ${o.reason}` : ""}</p></div>
                    <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setEditing({ feature: o.feature, existing: o })}>Edit</Button><Button size="sm" variant="outline" onClick={() => setClearing(o)}>{o.suspended ? "Restore access" : "Remove"}</Button></div></li>))}</ul>)}</div>
          </div>))}
      </CardContent>
      {editing && p && <OverrideEditor person={p} feature={editing.feature} existing={editing.existing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={!!clearing} onOpenChange={(o) => !o && setClearing(null)} title={clearing?.suspended ? "Restore AI access?" : "Remove this override?"} confirmLabel={clearing?.suspended ? "Restore access" : "Remove override"} requireReason busy={clear.isPending}
        description="The person goes back to the role and module limits. This is recorded in the audit trail."
        onConfirm={(reason) => clearing && clear.mutate({ user: clearing.user_id, feature: clearing.feature, reason }, { onSuccess: () => { toast({ title: clearing.suspended ? "AI access restored" : "Override removed" }); setClearing(null); }, onError: failed("That did not work") })} />
      <ConfirmDialog open={resetting} onOpenChange={setResetting} title="Reset this person’s usage counters?" confirmLabel="Reset counters" destructive requireReason busy={reset.isPending}
        description="Their request counters are cleared and token counting restarts now. The request history is kept."
        onConfirm={(reason) => picked && reset.mutate({ user: picked, reason }, { onSuccess: () => { toast({ title: "Counters reset" }); setResetting(false); }, onError: failed("The counters were not reset") })} />
    </Card>
  );
}

function Table2({ person }: { person: PersonQuota }) {
  const e = person.effective;
  const rows = LIMIT_KEYS.map((k) => ({ k, v: e[k] as number | null | undefined, o: e[`origin_${k}`] as string | undefined }));
  return (
    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-4 font-medium">Limit</th><th className="py-1 pr-4 font-medium">Effective value</th><th className="py-1 font-medium">Comes from</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.k} className="border-t"><td className="py-1 pr-4">{LIMIT_LABELS[r.k]}</td><td className="py-1 pr-4 tabular-nums">{r.v == null ? "Off" : fmtNum(r.v)}</td><td className="py-1">{originLabel(r.o)}</td></tr>)}</tbody></table></div>
  );
}
