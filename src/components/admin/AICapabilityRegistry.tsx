// Admin → AI Control → Feature registry. One tree: AI system → module → sub-module → feature. Every switch and role list here is a real setting enforced by the
// backend request gate (supabase/functions/_shared/guard.ts → ai_capability_check); nothing on this screen is decorative. Pitch Studio appears here for AVAILABILITY only:
// its criteria, weights and the CIOS engine are managed in "Pitch Studio benchmarks" and are never changed from this tab.
import { useMemo, useState } from "react";
import { History, Search, ShieldAlert, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog, ErrorBlock, LoadingBlock, formatWhen } from "@/components/admin/AdminUI";
import { useToast } from "@/hooks/use-toast";
import { useAiRegistry, useAiRegistryHistory, useSetCapability } from "@/hooks/useAiRegistry";
import { blockedBy, buildTree, REGISTRY_ROLES, roleLabel, rolesSummary, type Capability, type RegistryRole, type TreeNode } from "@/lib/aiRegistry";

const KIND_LABEL: Record<string, string> = { platform: "AI system", module: "Module", submodule: "Sub-module", feature: "Feature" };

function RolesDialog({ cap, onClose }: { cap: Capability; onClose: () => void }) {
  const set = useSetCapability(); const { toast } = useToast();
  const [roles, setRoles] = useState<RegistryRole[]>(cap.allowed_roles ?? [...REGISTRY_ROLES]);
  const all = roles.length === REGISTRY_ROLES.length;
  const save = () => set.mutate({ key: cap.key, roles: all ? "all" : roles, expectedVersion: cap.version, reason: "Role access changed" }, {
    onSuccess: () => { toast({ title: "Role access saved" }); onClose(); }, onError: (e) => toast({ title: "Role access was not saved", description: e instanceof Error ? e.message : undefined, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Who can use “{cap.display_name}”</DialogTitle>
          <DialogDescription>Checked roles may use it. Limits stack: a person needs access at every level above it too. Admins are never locked out by a role limit, but a switch that is off blocks everyone.</DialogDescription></DialogHeader>
        <div className="space-y-2" role="group" aria-label="Allowed roles">
          {REGISTRY_ROLES.map((r) => (
            <label key={r} className="flex items-center gap-2 text-sm"><Checkbox checked={roles.includes(r)} onCheckedChange={(v) => setRoles(v ? [...roles, r] : roles.filter((x) => x !== r))} aria-label={roleLabel(r)} />{roleLabel(r)}</label>
          ))}
        </div>
        {roles.length === 0 && <p className="text-sm text-destructive">Choose at least one role, or switch the feature off instead.</p>}
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={roles.length === 0 || set.isPending} onClick={save}>Save access</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ cap, onClose }: { cap: Capability; onClose: () => void }) {
  const h = useAiRegistryHistory(cap.key, true);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[80vh] overflow-y-auto">
        <DialogHeader><DialogTitle>History · {cap.display_name}</DialogTitle><DialogDescription>Every change, who made it and why. This record cannot be edited.</DialogDescription></DialogHeader>
        {h.isLoading ? <LoadingBlock rows={3} /> : h.error ? <ErrorBlock error={h.error} onRetry={() => void h.refetch()} /> : !h.data?.length ? <p className="text-sm text-muted-foreground">No changes yet.</p> : (
          <ul className="space-y-2 text-sm" data-testid="registry-history">{h.data.map((r) => (
            <li key={r.id} className="rounded border p-2"><div className="flex flex-wrap items-center gap-2"><Badge variant="outline">v{r.version ?? "?"}</Badge><span className="font-medium">{r.action === "seed" ? "Created" : r.action === "legacy_sync" ? "Changed via older AI module switches" : "Updated"}</span>
              <span className="text-xs text-muted-foreground">{formatWhen(r.created_at)}{r.actor ? ` · ${r.actor}` : ""}</span></div>
              {r.action !== "seed" && <p className="mt-1 text-xs text-muted-foreground">{String(r.before?.enabled ? "On" : "Off")} → {String(r.after?.enabled ? "On" : "Off")} · roles: {rolesSummary((r.before?.allowed_roles as RegistryRole[] | null) ?? null)} → {rolesSummary((r.after?.allowed_roles as RegistryRole[] | null) ?? null)}</p>}
              {r.reason && <p className="mt-1 text-xs">“{r.reason}”</p>}</li>))}</ul>)}
      </DialogContent>
    </Dialog>
  );
}

function Row({ node, byKey, onToggle, onRoles, onHistory, busy }: { node: TreeNode; byKey: Map<string, Capability>; onToggle: (c: Capability, on: boolean) => void; onRoles: (c: Capability) => void; onHistory: (c: Capability) => void; busy: boolean }) {
  const c = node.cap; const parentOff = blockedBy(c, byKey);
  const state = !c.enabled ? "Off" : parentOff ? "Blocked by a parent" : "On";
  return (
    <li>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3" style={{ marginLeft: `${Math.min(node.depth, 3) * 16}px` }} data-testid={`cap-${c.key}`}>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.display_name}</span><Badge variant="outline" className="text-[10px]">{KIND_LABEL[c.kind]}</Badge>
            <Badge variant={state === "On" ? "default" : "secondary"} data-testid={`state-${c.key}`}>{state}</Badge>
            {c.allowed_roles && <Badge variant="outline" className="gap-1 text-[10px]"><Users className="h-3 w-3" />{rolesSummary(c.allowed_roles)}</Badge>}</div>
          {c.description && <p className="mt-0.5 text-xs text-muted-foreground">{c.description}</p>}
          {parentOff && c.enabled && <p className="mt-0.5 text-xs text-warning ">Switched on here, but “{parentOff.display_name}” is off, so this cannot run. Its own setting is kept for when the parent is back on.</p>}
          {c.requests_24h != null && <p className="mt-0.5 text-xs text-muted-foreground">{c.requests_24h} requests in 24h{c.failed_24h ? ` · ${c.failed_24h} failed` : ""}</p>}
        </div>
        <div className="flex items-center gap-1">
          {c.kind !== "platform" && <Button variant="ghost" size="sm" onClick={() => onRoles(c)} aria-label={`Roles for ${c.display_name}`}><Users className="h-4 w-4" /></Button>}
          <Button variant="ghost" size="sm" onClick={() => onHistory(c)} aria-label={`History of ${c.display_name}`}><History className="h-4 w-4" /></Button>
          {c.kind !== "platform" && <Switch aria-label={c.display_name} checked={c.enabled} disabled={busy} onCheckedChange={(v) => onToggle(c, v)} />}
        </div>
      </div>
      {node.children.length > 0 && <ul className="mt-2 space-y-2">{node.children.map((k) => <Row key={k.cap.key} node={k} byKey={byKey} onToggle={onToggle} onRoles={onRoles} onHistory={onHistory} busy={busy} />)}</ul>}
    </li>
  );
}

export default function AICapabilityRegistry() {
  const q = useAiRegistry(); const set = useSetCapability(); const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [off, setOff] = useState<Capability | null>(null);
  const [stop, setStop] = useState(false);
  const [roles, setRoles] = useState<Capability | null>(null);
  const [hist, setHist] = useState<Capability | null>(null);
  const caps = useMemo(() => q.data ?? [], [q.data]);
  const byKey = useMemo(() => new Map(caps.map((c) => [c.key, c])), [caps]);
  const root = caps.find((c) => c.kind === "platform");
  const visible = useMemo(() => {
    const t = search.trim().toLowerCase(); if (!t) return caps;
    const keep = new Set<string>();
    for (const c of caps) if (`${c.display_name} ${c.key} ${c.limiter_feature ?? ""}`.toLowerCase().includes(t)) { let k: Capability | undefined = c; while (k) { keep.add(k.key); k = k.parent_key ? byKey.get(k.parent_key) : undefined; } }
    return caps.filter((c) => keep.has(c.key));
  }, [caps, search, byKey]);
  const tree = useMemo(() => buildTree(visible), [visible]);
  const run = (c: Capability, enabled: boolean, reason?: string, done?: () => void) => set.mutate({ key: c.key, enabled, reason, expectedVersion: c.version }, {
    onSuccess: () => { toast({ title: `${c.display_name} is now ${enabled ? "on" : "off"}` }); done?.(); }, onError: (e) => toast({ title: "The change was not saved", description: e instanceof Error ? e.message : undefined, variant: "destructive" }),
  });
  if (q.isLoading) return <LoadingBlock rows={4} label="Loading the AI feature registry" />;
  if (q.error) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} title="The AI feature registry could not be loaded" />;
  const openModules = caps.filter((c) => c.kind === "module" || c.kind === "submodule"); const offCount = caps.filter((c) => c.kind !== "platform" && !c.enabled).length;
  return (
    <div className="space-y-4" data-testid="ai-registry">
      {root && (
        <Card className={root.enabled ? "" : "border-destructive/50 bg-destructive/5"} data-testid="ai-system-card">
          <CardHeader className="pb-2"><CardTitle className="flex flex-wrap items-center gap-2 text-base"><ShieldAlert className="h-4 w-4" />AI system<Badge variant={root.enabled ? "default" : "destructive"}>{root.enabled ? "Running" : "Stopped"}</Badge></CardTitle>
            <CardDescription>The master switch. Stopping it blocks every AI request on the server, including for admins. The rest of the platform (messages, profiles, booking, browsing saved ideas) keeps working. Your module settings are kept and come back when you restart.</CardDescription></CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">{openModules.length} modules and sub-modules · {offCount} switched off{root.updated_at ? ` · last changed ${formatWhen(root.updated_at)}` : ""}</span>
            {root.enabled ? <Button variant="destructive" onClick={() => setStop(true)}>Emergency stop</Button> : <Button onClick={() => run(root, true, "AI system restarted")}>Restart AI system</Button>}
          </CardContent>
        </Card>
      )}
      <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <Input className="pl-9" placeholder="Search modules and features" aria-label="Search the AI registry" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
      {tree.length === 0 ? <p className="text-sm text-muted-foreground">Nothing matches “{search}”.</p> : <ul className="space-y-2">{tree.map((n) => <Row key={n.cap.key} node={n} byKey={byKey} busy={set.isPending} onToggle={(c, on) => (on ? run(c, true) : setOff(c))} onRoles={setRoles} onHistory={setHist} />)}</ul>}
      <p className="text-xs text-muted-foreground">Switching a module off keeps each feature's own setting. Features can still be turned off one by one while their module stays on. A person who is refused sees a short, friendly message; no internal detail.</p>
      {off && <ConfirmDialog open onOpenChange={(o) => !o && setOff(null)} busy={set.isPending} destructive title={`Switch off “${off.display_name}”?`} confirmLabel="Switch off" reasonHint="Why? (optional, saved in the history)"
        description={off.kind === "feature" ? "This feature stops for everyone straight away. Other features in the same module keep working." : "Everything inside it stops for everyone straight away. Saved data is kept."}
        onConfirm={(reason) => run(off, false, reason, () => setOff(null))} />}
      {stop && root && <ConfirmDialog open onOpenChange={(o) => !o && setStop(false)} busy={set.isPending} destructive requireReason reasonLabel="Reason" title="Stop the whole AI system?" confirmLabel="Stop all AI"
        description="Every AI request on the platform is refused right away until you restart it. Non-AI features keep working. A reason is required and is saved in the history." onConfirm={(reason) => run(root, false, reason, () => setStop(false))} />}
      {roles && <RolesDialog cap={roles} onClose={() => setRoles(null)} />}
      {hist && <HistoryDialog cap={hist} onClose={() => setHist(null)} />}
    </div>
  );
}
