import { useState } from "react";
import { History, Pencil, Plus, SlidersHorizontal } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, formatWhen } from "@/components/admin/AdminUI";
import { usePolicies, usePolicyHistory, usePricing, usePurgeRequests, useSavePolicy, useSavePricing } from "@/hooks/usePlatformUsage";
import { confirmationNeeded, fmtNum, fmtWindow, type PolicyInput, type RatePolicy } from "@/lib/platformUsage";

const ROLES = ["student", "innovator", "startup", "investor", "mentor", "admin"];
const ANY = "__any__";
const num = (s: string): number | null => (s.trim() === "" ? null : Number(s));

interface Form { id: string | null; feature: string; scope: "user" | "ip"; role: string; max: string; window: string; burst: string; daily: string; monthly: string; enabled: boolean; name: string }
const blank: Form = { id: null, feature: "", scope: "user", role: "", max: "20", window: "3600", burst: "", daily: "", monthly: "", enabled: true, name: "" };
const fromPolicy = (p: RatePolicy): Form => ({ id: p.id, feature: p.feature, scope: p.scope, role: p.role_scope ?? "", max: String(p.max_requests), window: String(p.window_seconds), burst: p.burst_limit == null ? "" : String(p.burst_limit), daily: p.daily_quota == null ? "" : String(p.daily_quota), monthly: p.monthly_quota == null ? "" : String(p.monthly_quota), enabled: p.enabled, name: p.name });
/** Same rules the database enforces, so people see the problem before sending. The database still decides. */
export function checkForm(f: Form): string | null {
  if (!/^[a-z0-9][a-z0-9:_.-]{1,63}$/.test(f.feature)) return "The feature id must be 2-64 characters: lowercase letters, numbers, : _ . -";
  const max = Number(f.max), win = Number(f.window);
  if (!Number.isInteger(max) || max < 1 || max > 100000) return "Maximum requests must be a whole number from 1 to 100000. A limit of 0 would lock everyone out.";
  if (!Number.isInteger(win) || win < 10 || win > 86400) return "The time window must be between 10 and 86400 seconds.";
  const burst = num(f.burst), daily = num(f.daily), monthly = num(f.monthly);
  if (burst != null && (!Number.isInteger(burst) || burst < 1 || burst > max)) return "The burst limit must be between 1 and the maximum requests.";
  if (daily != null && (!Number.isInteger(daily) || daily < 1)) return "The daily quota must be a whole number of 1 or more.";
  if (monthly != null && (!Number.isInteger(monthly) || monthly < 1 || (daily != null && monthly < daily))) return "The monthly quota must be at least the daily quota.";
  if (f.scope === "ip" && f.role) return "A per-network policy cannot be limited to a role.";
  return null;
}

export default function UsagePolicies() {
  const { toast } = useToast();
  const policies = usePolicies(); const pricing = usePricing();
  const save = useSavePolicy(); const savePrice = useSavePricing(); const purge = usePurgeRequests();
  const [form, setForm] = useState<Form | null>(null);
  const [reason, setReason] = useState("");
  const [confirmText, setConfirmText] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<RatePolicy | null>(null);
  const history = usePolicyHistory(historyFor?.id ?? null);
  const [priceOpen, setPriceOpen] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false); const [purgeDays, setPurgeDays] = useState("90");

  const input = (f: Form, confirm: boolean): PolicyInput => ({ id: f.id, feature: f.feature, scope: f.scope, role_scope: f.role || null, max_requests: Number(f.max), window_seconds: Number(f.window), burst_limit: num(f.burst), daily_quota: num(f.daily), monthly_quota: num(f.monthly), enabled: f.enabled, reason, confirm, name: f.name || null });
  const submit = async (confirm: boolean) => {
    if (!form) return;
    setFormError(null);
    try { await save.mutateAsync(input(form, confirm)); toast({ title: form.id ? "Policy updated" : "Policy created", description: "It applies to the next request." }); setForm(null); setReason(""); setConfirmText(null); }
    catch (e) {
      const need = confirmationNeeded(e);
      if (need) setConfirmText(need); else { setConfirmText(null); setFormError(e instanceof Error ? e.message : "Could not save the policy"); }
    }
  };
  const open = (f: Form) => { setForm(f); setReason(""); setFormError(null); setConfirmText(null); };
  const invalid = form ? checkForm(form) : null;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  return (
    <div className="space-y-6">
      <PageHeader icon={SlidersHorizontal} section="AI & Platform Usage" title="Usage Policies" description="Limits enforced by the server on every protected request, model prices for cost estimates, and data retention. Every change is recorded with who made it and why."
        actions={<Button onClick={() => open(blank)}><Plus className="h-4 w-4 mr-2" />New policy</Button>} />
      <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Rate-limit policies</CardTitle>
        <CardDescription>A turned-off or missing policy never means "unlimited": a built-in limit applies instead. Fixed windows: a person can use up to the limit at the end of one window and again at the start of the next, which the burst limit softens.</CardDescription></CardHeader>
        <CardContent>
          {policies.error ? <ErrorBlock error={policies.error} onRetry={() => void policies.refetch()} /> : policies.isLoading ? <LoadingBlock rows={5} label="Loading policies" /> : !policies.data?.length ? <EmptyBlock title="No policies yet" /> : (
            <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Feature</TableHead><TableHead>Applies to</TableHead><TableHead className="text-right">Limit</TableHead><TableHead className="text-right">Burst</TableHead><TableHead className="text-right">Daily</TableHead><TableHead className="text-right">Monthly</TableHead><TableHead>Status</TableHead><TableHead>Last changed</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>{policies.data.map((p) => (
                <TableRow key={p.id}><TableCell className="font-mono text-xs">{p.feature}</TableCell>
                  <TableCell className="text-xs">{p.scope === "ip" ? "Each network (signed out)" : p.role_scope ? `Each ${p.role_scope}` : "Each signed-in person"}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{fmtNum(p.max_requests)} / {fmtWindow(p.window_seconds)}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{p.burst_limit == null ? "—" : `${p.burst_limit} / ${p.burst_window_seconds} s`}</TableCell>
                  <TableCell className="text-right tabular-nums text-xs">{fmtNum(p.daily_quota)}</TableCell><TableCell className="text-right tabular-nums text-xs">{fmtNum(p.monthly_quota)}</TableCell>
                  <TableCell>{p.enabled ? <Badge>Active</Badge> : <Badge variant="secondary" title="The built-in limit applies">Off (built-in limit applies)</Badge>}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{formatWhen(p.updated_at)}{p.updated_by ? <span className="block text-muted-foreground">by {p.updated_by.name ?? "an admin"}</span> : <span className="block text-muted-foreground">default</span>}</TableCell>
                  <TableCell className="whitespace-nowrap"><Button size="sm" variant="ghost" onClick={() => open(fromPolicy(p))} aria-label={`Edit ${p.feature}`}><Pencil className="h-4 w-4" /></Button><Button size="sm" variant="ghost" onClick={() => setHistoryFor(p)} aria-label={`History of ${p.feature}`}><History className="h-4 w-4" /></Button></TableCell></TableRow>))}</TableBody></Table></div>)}
        </CardContent></Card>

      <Card className="border-border/50"><CardHeader className="flex-row items-start justify-between gap-3"><div><CardTitle className="text-base">Model prices (for the cost estimate)</CardTitle>
        <CardDescription>No prices are built in. Cost shows "unavailable" until you record a price you have verified. Older requests keep the price that applied when they were made.</CardDescription></div>
        <Button variant="outline" size="sm" onClick={() => setPriceOpen(true)}><Plus className="h-4 w-4 mr-1" />Add price</Button></CardHeader>
        <CardContent>{pricing.error ? <ErrorBlock error={pricing.error} onRetry={() => void pricing.refetch()} /> : pricing.isLoading ? <LoadingBlock rows={2} /> : !pricing.data?.length ? <EmptyBlock title="No prices recorded" hint="Estimated cost stays unavailable until one is added." /> : (
          <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Provider / model</TableHead><TableHead className="text-right">Input / 1M tokens</TableHead><TableHead className="text-right">Output / 1M</TableHead><TableHead className="text-right">Cached input / 1M</TableHead><TableHead>Valid</TableHead><TableHead>Source, verified</TableHead></TableRow></TableHeader>
            <TableBody>{pricing.data.map((m) => (<TableRow key={m.id}><TableCell className="text-xs">{m.provider} / {m.model}</TableCell><TableCell className="text-right tabular-nums text-xs">{m.currency} {m.input_per_million}</TableCell><TableCell className="text-right tabular-nums text-xs">{m.currency} {m.output_per_million}</TableCell><TableCell className="text-right tabular-nums text-xs">{m.cached_input_per_million == null ? "—" : `${m.currency} ${m.cached_input_per_million}`}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{formatWhen(m.effective_from)} → {m.effective_to ? formatWhen(m.effective_to) : "now"}</TableCell><TableCell className="text-xs max-w-[240px] break-words">{m.source}<span className="block text-muted-foreground">verified {formatWhen(m.verified_at)}</span></TableCell></TableRow>))}</TableBody></Table></div>)}</CardContent></Card>

      <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Data retention</CardTitle><CardDescription>Request history grows over time. Delete entries older than a number of days (7 or more). The action is recorded in the activity log.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3"><div className="space-y-1.5"><Label htmlFor="purge-days">Older than (days)</Label><Input id="purge-days" type="number" min={7} className="w-32" value={purgeDays} onChange={(e) => setPurgeDays(e.target.value)} /></div>
          <Button variant="destructive" disabled={!(Number(purgeDays) >= 7)} onClick={() => setPurgeOpen(true)}>Delete old request history…</Button></CardContent></Card>

      <Dialog open={!!form} onOpenChange={(o) => { if (!o && !save.isPending) setForm(null); }}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{form?.id ? "Edit policy" : "New policy"}</DialogTitle><DialogDescription>Checked again by the server. Changes apply to the next request.</DialogDescription></DialogHeader>
          {form && (
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2 space-y-1.5"><Label htmlFor="p-feature">Feature or endpoint id</Label><Input id="p-feature" value={form.feature} disabled={!!form.id} onChange={(e) => set("feature", e.target.value.trim())} placeholder="e.g. idea-explorer" /></div>
              <div className="space-y-1.5"><Label htmlFor="p-scope">Counted per</Label>
                <Select value={form.scope} onValueChange={(v) => set("scope", v as "user" | "ip")} disabled={!!form.id}><SelectTrigger id="p-scope"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="user">Signed-in person</SelectItem><SelectItem value="ip">Network (signed out)</SelectItem></SelectContent></Select></div>
              <div className="space-y-1.5"><Label htmlFor="p-role">Only for role</Label>
                <Select value={form.role || ANY} onValueChange={(v) => set("role", v === ANY ? "" : v)} disabled={form.scope === "ip"}><SelectTrigger id="p-role"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={ANY}>Everyone</SelectItem>{ROLES.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-1.5"><Label htmlFor="p-max">Maximum requests</Label><Input id="p-max" inputMode="numeric" value={form.max} onChange={(e) => set("max", e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="p-win">Window (seconds)</Label><Input id="p-win" inputMode="numeric" value={form.window} onChange={(e) => set("window", e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="p-burst">Burst limit (per 10 s, optional)</Label><Input id="p-burst" inputMode="numeric" value={form.burst} onChange={(e) => set("burst", e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="p-daily">Daily quota (optional)</Label><Input id="p-daily" inputMode="numeric" value={form.daily} onChange={(e) => set("daily", e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="p-monthly">Monthly quota (optional)</Label><Input id="p-monthly" inputMode="numeric" value={form.monthly} onChange={(e) => set("monthly", e.target.value)} /></div>
              {form.id && <div className="flex items-center gap-2 pt-6"><Switch id="p-enabled" checked={form.enabled} onCheckedChange={(v) => set("enabled", v)} /><Label htmlFor="p-enabled">Enabled</Label></div>}
              <div className="col-span-2 space-y-1.5"><Label htmlFor="p-reason">Reason for this change (required)</Label><Textarea id="p-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Saved in the policy history" /></div>
              {(invalid || formError) && <p role="alert" className="col-span-2 text-sm text-destructive">{formError ?? invalid}</p>}
            </div>)}
          <DialogFooter><Button variant="outline" disabled={save.isPending} onClick={() => setForm(null)}>Cancel</Button><Button disabled={!!invalid || reason.trim().length < 3 || save.isPending} onClick={() => void submit(false)}>{save.isPending ? "Saving…" : "Save policy"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog open={confirmText != null} onOpenChange={(o) => { if (!o) setConfirmText(null); }} title="Confirm a high-impact change" confirmLabel="Yes, apply it" busy={save.isPending}
        description={<p>{confirmText}. The policy history will record this change and your reason.</p>} onConfirm={() => void submit(true)} />

      <Sheet open={!!historyFor} onOpenChange={(o) => { if (!o) setHistoryFor(null); }}>
        <SheetContent className="w-full sm:max-w-lg overflow-y-auto"><SheetHeader><SheetTitle>History: {historyFor?.feature}</SheetTitle><SheetDescription>Every change, newest first. History cannot be edited or deleted.</SheetDescription></SheetHeader>
          {history.isLoading ? <LoadingBlock rows={3} /> : history.error ? <ErrorBlock error={history.error} onRetry={() => void history.refetch()} /> : !history.data?.length ? <EmptyBlock title="No history" /> : (
            <ol className="mt-4 space-y-3">{history.data.map((h) => (
              <li key={h.id} className="rounded border p-3 text-sm space-y-1"><p className="font-medium capitalize">{h.action === "seed" ? "Default created" : h.action} <span className="font-normal text-muted-foreground">· {formatWhen(h.at)} · {h.actor ? (h.actor.name ?? "an admin") : "system"}</span></p>
                {h.reason && <p className="text-muted-foreground">Reason: {h.reason}</p>}
                {h.action === "update" && h.old && h.new && <ul className="text-xs list-disc pl-4">{(["max_requests", "window_seconds", "burst_limit", "daily_quota", "monthly_quota", "enabled", "role_scope"] as const).filter((k) => JSON.stringify(h.old![k]) !== JSON.stringify(h.new![k])).map((k) => <li key={k}>{k.replace(/_/g, " ")}: {String(h.old![k] ?? "none")} → {String(h.new![k] ?? "none")}</li>)}</ul>}
              </li>))}</ol>)}
        </SheetContent></Sheet>

      <PriceDialog open={priceOpen} onOpenChange={setPriceOpen} busy={savePrice.isPending} onSave={async (p) => { try { await savePrice.mutateAsync(p); toast({ title: "Price recorded" }); setPriceOpen(false); } catch (e) { toast({ title: "Could not save the price", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); } }} />
      <ConfirmDialog open={purgeOpen} onOpenChange={setPurgeOpen} title="Delete old request history?" destructive requireReason confirmLabel="Delete" busy={purge.isPending}
        description={<p>Request records older than {purgeDays} days are permanently deleted. Totals for those periods will no longer be available.</p>}
        onConfirm={async (r) => { try { const res = await purge.mutateAsync({ days: Number(purgeDays), reason: r }); toast({ title: `Deleted ${fmtNum(res.deleted)} old request record(s)` }); setPurgeOpen(false); } catch (e) { toast({ title: "Could not delete", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); } }} />
    </div>
  );
}

function PriceDialog({ open, onOpenChange, onSave, busy }: { open: boolean; onOpenChange: (o: boolean) => void; busy: boolean; onSave: (p: Parameters<ReturnType<typeof useSavePricing>["mutateAsync"]>[0]) => void }) {
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ provider: "lovable-gateway", model: "", currency: "USD", input: "", output: "", cached: "", from: today, source: "", verified: today, reason: "" });
  const k = <K extends keyof typeof f>(key: K, v: string) => setF((s) => ({ ...s, [key]: v }));
  const bad = !f.provider.trim() || !f.model.trim() || !/^[A-Za-z]{3}$/.test(f.currency) || !(Number(f.input) >= 0 && f.input !== "") || !(Number(f.output) >= 0 && f.output !== "") || (f.cached !== "" && !(Number(f.cached) >= 0)) || f.source.trim().length < 3 || f.reason.trim().length < 3;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) onOpenChange(o); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Add a model price</DialogTitle><DialogDescription>Enter the provider's published price per million tokens and where you read it. Only verified prices should be recorded.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="m-provider">Provider</Label><Input id="m-provider" value={f.provider} onChange={(e) => k("provider", e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="m-model">Model (exact id)</Label><Input id="m-model" value={f.model} onChange={(e) => k("model", e.target.value)} placeholder="google/gemini-3-flash-preview" /></div>
          <div className="space-y-1.5"><Label htmlFor="m-in">Input price / 1M tokens</Label><Input id="m-in" inputMode="decimal" value={f.input} onChange={(e) => k("input", e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="m-out">Output price / 1M tokens</Label><Input id="m-out" inputMode="decimal" value={f.output} onChange={(e) => k("output", e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="m-cached">Cached input / 1M (optional)</Label><Input id="m-cached" inputMode="decimal" value={f.cached} onChange={(e) => k("cached", e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="m-cur">Currency</Label><Input id="m-cur" maxLength={3} value={f.currency} onChange={(e) => k("currency", e.target.value.toUpperCase())} /></div>
          <div className="space-y-1.5"><Label htmlFor="m-from">Price applies from</Label><Input id="m-from" type="date" value={f.from} onChange={(e) => k("from", e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="m-ver">Last verified</Label><Input id="m-ver" type="date" max={today} value={f.verified} onChange={(e) => k("verified", e.target.value)} /></div>
          <div className="col-span-2 space-y-1.5"><Label htmlFor="m-src">Source (link or note)</Label><Input id="m-src" value={f.source} onChange={(e) => k("source", e.target.value)} /></div>
          <div className="col-span-2 space-y-1.5"><Label htmlFor="m-reason">Reason</Label><Input id="m-reason" value={f.reason} onChange={(e) => k("reason", e.target.value)} placeholder="e.g. initial price list" /></div>
        </div>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button disabled={bad || busy} onClick={() => onSave({ provider: f.provider.trim(), model: f.model.trim(), currency: f.currency, input: Number(f.input), output: Number(f.output), cached: f.cached === "" ? null : Number(f.cached), effectiveFrom: `${f.from}T00:00:00Z`, source: f.source.trim(), verifiedAt: `${f.verified}T00:00:00Z`, reason: f.reason.trim() })}>{busy ? "Saving…" : "Save price"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
