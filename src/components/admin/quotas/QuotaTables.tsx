// Quota overview, global settings, role-based quotas and module-based quotas. All numbers come from the database; the edit dialogs write through audited functions.
import { useMemo, useState } from "react";
import { Activity, Gauge, Hourglass, ShieldAlert, Users, PauseCircle, Percent, Coins } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyBlock, ErrorBlock, LoadingBlock, StatTile, formatWhen } from "@/components/admin/AdminUI";
import { useAiRegistry } from "@/hooks/useAiRegistry";
import { useQuotaOverview, useQuotaPolicies } from "@/hooks/useAiQuotas";
import { GLOBAL_FEATURE, QUOTA_ROLES, draftFrom, reasonLabel, summarizePolicy, type QuotaPolicy, type QuotaRole } from "@/lib/aiQuotas";
import { fmtNum } from "@/lib/platformUsage";
import { PolicyEditor } from "./PolicyEditor";
import type { PolicyDraft } from "@/lib/aiQuotas";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function QuotaOverview() {
  const o = useQuotaOverview();
  if (o.error) return <ErrorBlock error={o.error} onRetry={() => void o.refetch()} title="We couldn't load the quota overview" />;
  if (o.isLoading || !o.data) return <LoadingBlock rows={3} label="Loading quota overview" />;
  const d = o.data;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
        <StatTile icon={Activity} label="AI requests today" value={fmtNum(d.requests_today)} hint="UTC day, allowed requests" />
        <StatTile icon={Coins} label="Tokens today" value={fmtNum(d.tokens_today)} hint={d.tokens_estimated_today > 0 ? `${fmtNum(d.tokens_estimated_today)} requests use estimated counts` : "Provider-reported"} />
        <StatTile icon={Hourglass} label="Running right now" value={fmtNum(d.active_now)} hint="Concurrent AI requests" />
        <StatTile icon={Percent} label="Utilization" value={d.utilization_pct == null ? "—" : `${d.utilization_pct}%`} hint="Used share of limits that exist today" />
        <StatTile icon={Users} label="Approaching a limit" value={fmtNum(d.approaching_people)} hint="80% or more used today / this hour" />
        <StatTile icon={ShieldAlert} label="At a limit" value={fmtNum(d.exhausted_people)} hint="Limit fully used" />
        <StatTile icon={Gauge} label="Rejected by quota today" value={fmtNum(d.rejected_today)} />
        <StatTile icon={PauseCircle} label="AI access paused" value={fmtNum(d.paused_people)} hint="People with an active pause" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Rejected today, by reason</CardTitle></CardHeader><CardContent>
          {Object.keys(d.rejected_by_dimension).length === 0 ? <p className="text-sm text-muted-foreground">Nothing was rejected today.</p> : (
            <ul className="space-y-1 text-sm">{Object.entries(d.rejected_by_dimension).sort((a, b) => b[1] - a[1]).map(([k, n]) => <li key={k} className="flex justify-between"><span>{reasonLabel(k)}</span><span className="tabular-nums">{fmtNum(n)}</span></li>)}</ul>)}</CardContent></Card>
        <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Heaviest users today (tokens)</CardTitle></CardHeader><CardContent>
          {d.top_users_tokens.length === 0 ? <p className="text-sm text-muted-foreground">No token usage recorded today.</p> : (
            <ul className="space-y-1 text-sm">{d.top_users_tokens.map((u) => <li key={u.id} className="flex justify-between"><span>{u.name ?? "Unnamed"} <span className="text-xs text-muted-foreground font-mono">{u.id.slice(0, 8)}</span></span><span className="tabular-nums">{fmtNum(u.tokens)} tokens · {fmtNum(u.requests)} requests</span></li>)}</ul>)}</CardContent></Card>
      </div>
      <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Recent quota changes</CardTitle><CardDescription>Every change is kept in an audit trail that cannot be edited.</CardDescription></CardHeader><CardContent>
        {d.recent_changes.length === 0 ? <p className="text-sm text-muted-foreground">No quota has been changed yet. Existing limits are exactly as they were before this feature.</p> : (
          <ul className="space-y-1 text-sm">{d.recent_changes.map((c, i) => <li key={i}><span className="text-muted-foreground">{formatWhen(c.at)}</span> · {c.actor ?? "An admin"} · {c.action.replace(/_/g, " ")}{c.feature ? ` · ${c.feature}` : ""}{c.user ? ` · ${c.user}` : ""}{c.reason ? <span className="text-muted-foreground">, {c.reason}</span> : null}</li>)}</ul>)}</CardContent></Card>
    </div>
  );
}

function usePolicyData() { const p = useQuotaPolicies(); return { policies: p.data ?? [], q: p }; }

export function GlobalQuota() {
  const { policies, q } = usePolicyData(); const reg = useAiRegistry();
  const [edit, setEdit] = useState<PolicyDraft | null>(null);
  const g = policies.find((p) => p.feature === GLOBAL_FEATURE && p.role_scope == null && p.scope === "user") ?? null;
  const platform = reg.data?.find((c) => c.kind === "platform");
  if (q.error) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <LoadingBlock rows={2} />;
  return (
    <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Global quota</CardTitle>
      <CardDescription>One limit that counts every AI request a person makes, on top of each module’s own limits. With no global limit set, only the module limits apply (today’s behaviour).</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">Global AI access:</span>
          {platform ? <Badge variant={platform.enabled ? "default" : "destructive"}>{platform.enabled ? "On" : "Off: nobody can use AI"}</Badge> : <Badge variant="outline">—</Badge>}
          <span className="text-muted-foreground">Switch it in AI Control → Feature registry.</span></div>
        {g ? (<>
          <p className="text-sm"><Badge variant={g.enabled ? "default" : "outline"}>{g.enabled ? "Active" : "Switched off"}</Badge> <span className="ml-2" data-testid="global-summary">{summarizePolicy(g)}</span></p>
          <p className="text-xs text-muted-foreground">Last changed {formatWhen(g.updated_at)}{g.updated_by_name ? ` by ${g.updated_by_name}` : ""}.</p>
          <Button onClick={() => setEdit(draftFrom(g, GLOBAL_FEATURE, null))}>Edit global quota</Button></>) : (<>
          <p className="text-sm text-muted-foreground">No global quota is set.</p>
          <Button onClick={() => setEdit(draftFrom(null, GLOBAL_FEATURE, null))}>Set a global quota</Button></>)}
      </CardContent>
      {edit && <PolicyEditor initial={edit} title="Global quota" onClose={() => setEdit(null)} />}
    </Card>
  );
}

export function RoleQuotas() {
  const { policies, q } = usePolicyData();
  const [edit, setEdit] = useState<{ d: PolicyDraft; title: string } | null>(null);
  const [role, setRole] = useState<QuotaRole>("student"); const [feature, setFeature] = useState("all-ai");
  const reg = useAiRegistry();
  const features = useMemo(() => [GLOBAL_FEATURE, ...new Set([...(reg.data ?? []).map((c) => c.limiter_feature).filter((x): x is string => !!x), ...policies.map((p) => p.feature)])].filter((v, i, a) => a.indexOf(v) === i), [reg.data, policies]);
  const rows = policies.filter((p) => p.role_scope != null);
  if (q.error) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <LoadingBlock rows={3} />;
  const existing = (r: QuotaRole, f: string) => policies.find((p) => p.role_scope === r && p.feature === f && p.scope === "user") ?? null;
  return (
    <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Role-based quotas</CardTitle>
      <CardDescription>A role limit applies to everyone with that role and replaces the module’s everyone-limit for them. A person’s own override still wins over it.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="rq-role">Role</label>
            <Select value={role} onValueChange={(v) => setRole(v as QuotaRole)}><SelectTrigger id="rq-role" className="w-40"><SelectValue /></SelectTrigger><SelectContent>{QUOTA_ROLES.map((r) => <SelectItem key={r} value={r}>{cap(r)}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="rq-feature">Applies to</label>
            <Select value={feature} onValueChange={setFeature}><SelectTrigger id="rq-feature" className="w-56"><SelectValue /></SelectTrigger><SelectContent>{features.map((f) => <SelectItem key={f} value={f}>{f === GLOBAL_FEATURE ? "All AI (global)" : f}</SelectItem>)}</SelectContent></Select></div>
          <Button onClick={() => { const e = existing(role, feature); setEdit({ d: draftFrom(e, feature, role), title: `${cap(role)} · ${feature === GLOBAL_FEATURE ? "all AI" : feature}` }); }}>{existing(role, feature) ? "Edit this role limit" : "Add role limit"}</Button>
        </div>
        {rows.length === 0 ? <EmptyBlock title="No role limits yet" hint="Everyone currently gets the module limits. Add a role limit above to treat a role differently." /> : (
          <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Role</TableHead><TableHead>Applies to</TableHead><TableHead>Limits</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{rows.map((p) => (
              <TableRow key={p.id}><TableCell>{cap(p.role_scope!)}</TableCell><TableCell className="font-mono text-xs">{p.feature === GLOBAL_FEATURE ? "all AI (global)" : p.feature}</TableCell><TableCell className="text-sm">{summarizePolicy(p)}</TableCell>
                <TableCell><Badge variant={p.enabled ? "default" : "outline"}>{p.enabled ? "Active" : "Off"}</Badge></TableCell>
                <TableCell className="space-x-2 whitespace-nowrap">
                  <Button size="sm" variant="outline" onClick={() => setEdit({ d: draftFrom(p, p.feature, p.role_scope), title: `${cap(p.role_scope!)} · ${p.feature}` })}>Edit</Button>
                  <Select onValueChange={(r) => { const t = r as QuotaRole; const e = existing(t, p.feature); if (e) { setEdit({ d: { ...draftFrom(p, p.feature, t), id: e.id }, title: `Copy to ${cap(t)} · replaces their existing limit` }); } else setEdit({ d: { ...draftFrom(p, p.feature, t), id: null, enabled: p.enabled }, title: `Duplicate to ${cap(t)} · ${p.feature}` }); }}>
                    <SelectTrigger className="inline-flex w-36 h-8" aria-label={`Duplicate ${p.feature} limit to another role`}><SelectValue placeholder="Duplicate to…" /></SelectTrigger>
                    <SelectContent>{QUOTA_ROLES.filter((r) => r !== p.role_scope).map((r) => <SelectItem key={r} value={r}>{cap(r)}</SelectItem>)}</SelectContent></Select>
                </TableCell></TableRow>))}</TableBody></Table></div>)}
      </CardContent>
      {edit && <PolicyEditor initial={edit.d} title={edit.title} onClose={() => setEdit(null)} />}
    </Card>
  );
}

export function ModuleQuotas() {
  const { policies, q } = usePolicyData(); const reg = useAiRegistry();
  const [search, setSearch] = useState(""); const [edit, setEdit] = useState<{ d: PolicyDraft; title: string } | null>(null);
  const rows = useMemo(() => {
    const names = new Map((reg.data ?? []).filter((c) => c.limiter_feature).map((c) => [c.limiter_feature!, c.display_name]));
    const feats = [...new Set([...names.keys(), ...policies.filter((p) => p.feature !== GLOBAL_FEATURE).map((p) => p.feature)])].sort();
    return feats.map((f) => ({ feature: f, name: names.get(f) ?? f, policy: policies.find((p) => p.feature === f && p.role_scope == null && p.scope === "user") ?? null, roles: policies.filter((p) => p.feature === f && p.role_scope != null).length }));
  }, [reg.data, policies]);
  const t = search.trim().toLowerCase();
  const shown = t ? rows.filter((r) => r.feature.toLowerCase().includes(t) || r.name.toLowerCase().includes(t)) : rows;
  if (q.error) return <ErrorBlock error={q.error} onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <LoadingBlock rows={4} />;
  return (
    <Card className="border-border/50"><CardHeader><CardTitle className="text-base">Module-based quotas</CardTitle>
      <CardDescription>Every real AI function. “Built-in default” means no admin limit is set and the platform’s standard limit applies.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <Input placeholder="Search modules" aria-label="Search modules" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" />
        {shown.length === 0 ? <EmptyBlock title="No module matches" /> : (
          <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Module</TableHead><TableHead>Limits for everyone</TableHead><TableHead>Role limits</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{shown.map((r) => (
              <TableRow key={r.feature}><TableCell><div className="font-medium">{r.name}</div><div className="font-mono text-xs text-muted-foreground">{r.feature}</div></TableCell>
                <TableCell className="text-sm">{r.policy ? <>{summarizePolicy(r.policy)} {!r.policy.enabled && <Badge variant="outline">Off</Badge>}</> : <span className="text-muted-foreground">Built-in default</span>}</TableCell>
                <TableCell className="tabular-nums">{r.roles || "—"}</TableCell>
                <TableCell><Button size="sm" variant="outline" onClick={() => setEdit({ d: draftFrom(r.policy, r.feature, null), title: r.name })}>{r.policy ? "Edit" : "Set limits"}</Button></TableCell></TableRow>))}</TableBody></Table></div>)}
      </CardContent>
      {edit && <PolicyEditor initial={edit.d} title={edit.title} onClose={() => setEdit(null)} />}
    </Card>
  );
}
