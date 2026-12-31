import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldAlert, Server, Layers, History, Gauge, Lock, Save, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { rpc } from "@/lib/adminApi";

type Quotas = { rpm: number; tpm: number; rpd: number };
type Config = { primary: string | null; mode: "free_only"; providers: Record<string, boolean>; models: Record<string, boolean>; assignments: Record<string, string | null>; quotas: Record<string, Quotas> };
type Provider = { id: string; display_name: string; api_interface: string; adapter_supported: boolean };
type Model = Quotas & { id: string; provider_id: string; display_name: string; api_model: string; account_verified: boolean; verification_note: string; input_limit: number; output_limit: number; streaming: boolean; structured_json: boolean; tool_calling: boolean };
export type ControlSnapshot = { version: number; config: Config; generation_enabled: false; database_shutdown: boolean; providers: Provider[]; models: Model[]; workloads: string[]; history: { version: number; actor_id: string | null; created_at: string; rollback_of: number | null }[]; usage: { calls: number; input_tokens: number | null; output_tokens: number | null; avg_latency_ms: number | null; recorded_cost: number | null; unknown_cost_calls: number } };
const labels: Record<string,string> = {
  general_chat:"CONTRIVER AI · general chat",coding:"Coding & technical assistance",startup_intelligence:"Startup intelligence",idea_generator:"Idea Generator",idea_validator:"Idea Validator",idea_explorer_evolution:"Idea Explorer & Evolution",pitch_studio:"Pitch Studio",pitch_deck:"Pitch Deck Generator",strategy_builder:"Strategy Builder",role_intelligence:"Role Intelligence",hackradar:"HackRadar",admin_intelligence:"Admin Intelligence",mentor_ai:"Mentor AI",
};
const selectClass = "w-full rounded-md border border-border bg-background px-3 py-2 text-sm disabled:opacity-60";
const fmt = (n: number | null) => n === null ? "—" : n.toLocaleString();

export function AIProviderControlView({ snapshot, readOnly = false, busy = false, onSave, onRollback, onShutdown, onReload, error }: {
 snapshot: ControlSnapshot; readOnly?: boolean; busy?: boolean; onSave?: (c: Config, version: number) => void; onRollback?: (version: number, expected: number) => void; onShutdown?: () => void; onReload?: () => void; error?: string;
}) {
 const [draft, setDraft] = useState(snapshot.config);
 const [baseVersion, setBaseVersion] = useState(snapshot.version);
 const [confirm, setConfirm] = useState<number | "shutdown" | null>(null);
 useEffect(() => { setDraft(snapshot.config); setBaseVersion(snapshot.version); setConfirm(null); }, [snapshot.version, snapshot.config]);
 const disabled = readOnly || busy;
 const dirty = JSON.stringify(draft) !== JSON.stringify(snapshot.config);
 const exclude = (ids: string[], config: Config): Config => ({
   ...config, primary: ids.includes(config.primary ?? "") ? null : config.primary,
   models: {...config.models, ...Object.fromEntries(ids.map(id => [id,false]))},
   assignments: Object.fromEntries(Object.entries(config.assignments).map(([k,v]) => [k, ids.includes(v ?? "") ? null : v])),
 });
 const setProvider = (p: Provider, enabled: boolean) => setDraft(d => enabled
   ? {...d,providers:{...d.providers,[p.id]:true}}
   : exclude(snapshot.models.filter(m=>m.provider_id === p.id).map(m=>m.id), {...d,providers:{...d.providers,[p.id]:false}}));
 const selectModel = (value: string | null, onChange: (v: string | null)=>void, label: string) => (
   <select aria-label={label} className={selectClass} disabled={disabled} value={value ?? ""} onChange={e=>onChange(e.target.value || null)}>
    <option value="">Unassigned (blocked)</option>
    {snapshot.models.filter(m=>draft.models[m.id] && draft.providers[m.provider_id]).map(m=><option key={m.id} value={m.id}>{m.display_name}</option>)}
   </select>
 );
 return <section className="space-y-5" aria-label="AI Provider Control Center">
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div><h2 className="text-2xl font-semibold tracking-tight">AI Control Center</h2><p className="text-sm text-muted-foreground mt-1">Manage candidate routes independently from generation approval.</p></div>
   <Badge variant="outline">Configuration v{snapshot.version}</Badge>
  </div>
  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
   <div className="flex gap-3"><Lock className="h-5 w-5 text-amber-500 shrink-0 mt-1"/><div><p className="font-semibold">Generation blocked · Free-tier only</p><p className="text-sm text-muted-foreground">Database spending shutdown: {snapshot.database_shutdown ? "ON" : "OFF — candidate hold still enforced"}. No provider calls, retries, fallback or embeddings.</p></div></div>
   <Button variant="destructive" disabled={disabled || snapshot.database_shutdown} onClick={()=>setConfirm("shutdown")}><ShieldAlert className="h-4 w-4 mr-2"/>Emergency shutdown</Button>
  </div>
  {readOnly && <p className="text-sm text-muted-foreground">Read-only preview of DEV configuration. No administrator privileges granted.</p>}
  <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
   {[["Provider calls (24h)",fmt(snapshot.usage.calls)],["Input tokens",fmt(snapshot.usage.input_tokens)],["Output tokens",fmt(snapshot.usage.output_tokens)],["Average latency",snapshot.usage.avg_latency_ms === null ? "—" : fmt(snapshot.usage.avg_latency_ms)+" ms"]].map(([label,value])=>
     <Card key={label}><CardContent className="p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-semibold mt-1">{value}</p></CardContent></Card>)}
  </div>
  <div className="grid gap-4 lg:grid-cols-2">
   <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Server className="h-4 w-4"/>Provider registry</CardTitle></CardHeader><CardContent className="space-y-3">
    {snapshot.providers.map(p=><div key={p.id} className="rounded-lg border p-3 flex justify-between gap-3 items-center">
      <div><p className="font-medium">{p.display_name}</p><p className="text-xs text-muted-foreground">{p.api_interface} · {p.adapter_supported ? "Adapter prepared" : "Adapter not implemented"}</p></div>
      <label className="text-xs flex items-center gap-2"><input type="checkbox" aria-label={"Register "+p.display_name+" candidate"} checked={draft.providers[p.id]} disabled={disabled || !p.adapter_supported} onChange={e=>setProvider(p,e.target.checked)}/>Candidate</label>
    </div>)}
    <p className="text-xs text-muted-foreground">Connectivity tests are disabled pending separate approval. No credential values are available to this screen.</p>
   </CardContent></Card>
   <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Layers className="h-4 w-4"/>Primary candidate &amp; governance</CardTitle></CardHeader><CardContent className="space-y-4">
    <label className="block space-y-2"><span className="text-sm">Primary model proposal</span>{selectModel(draft.primary,v=>setDraft(d=>({...d,primary:v})),"Primary model proposal")}</label>
    <div className="flex justify-between gap-3"><span className="text-sm">Billing policy</span><Badge variant="secondary">Free only · locked</Badge></div>
    <div className="flex justify-between gap-3"><span className="text-sm">Recorded cost (24h)</span><span className="text-sm">{snapshot.usage.recorded_cost===null?"No recorded cost":"$"+snapshot.usage.recorded_cost.toFixed(6)}{snapshot.usage.unknown_cost_calls>0?" + unknown":""}</span></div>
    <p className="text-xs text-muted-foreground">Assignments are explicit. The primary candidate is not a fallback. Paid mode and live verification are not available in Phase A2.</p>
   </CardContent></Card>
  </div>
  <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><Gauge className="h-4 w-4"/>Model registry &amp; quota ceilings</CardTitle></CardHeader><CardContent className="grid gap-4 lg:grid-cols-2">
   {snapshot.models.map(m=><div className="rounded-lg border p-4 space-y-3" key={m.id}>
    <div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{m.display_name}</p><p className="text-xs text-muted-foreground font-mono break-all">{m.api_model}</p></div><Badge variant="outline">{m.account_verified?"Account verified":"Unverified"}</Badge></div>
    <div className="flex flex-wrap gap-1">{[m.streaming&&"Streaming",m.structured_json&&"JSON",m.tool_calling&&"Tools",fmt(m.input_limit)+" input",fmt(m.output_limit)+" output"].filter(Boolean).map(x=><Badge variant="secondary" key={String(x)}>{x}</Badge>)}</div>
    <p className="text-xs text-muted-foreground">{m.verification_note}</p>
    <label className="text-sm flex gap-2 items-center"><input type="checkbox" aria-label={"Register "+m.display_name} checked={draft.models[m.id]} disabled={disabled || !draft.providers[m.provider_id]} onChange={e=>setDraft(d=>e.target.checked?{...d,models:{...d.models,[m.id]:true}}:exclude([m.id],d))}/>Available for candidate assignment</label>
    <div className="grid grid-cols-3 gap-2">{(["rpm","tpm","rpd"] as const).map(q=><label key={q} className="space-y-1"><span className="text-xs uppercase text-muted-foreground">{q} (max {fmt(m[q])})</span><input aria-label={m.display_name+" "+q} type="number" min={0} max={m[q]} step={1} value={draft.quotas[m.id][q]} disabled={disabled} className={selectClass} onChange={e=>{const n=e.target.valueAsNumber;if(Number.isInteger(n)&&n>=0&&n<=m[q])setDraft(d=>({...d,quotas:{...d.quotas,[m.id]:{...d.quotas[m.id],[q]:n}}}));}}/></label>)}</div>
   </div>)}
   <p className="text-xs text-muted-foreground lg:col-span-2">Editable ceilings are validated on save. Existing atomic rate and spend controls are independent. Per-model live reservation and accounting are pending activation review.</p>
  </CardContent></Card>
  <Card><CardHeader><CardTitle className="text-base">Workload assignments</CardTitle></CardHeader><CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
   {snapshot.workloads.map(w=><label className="space-y-1" key={w}><span className="text-sm font-medium">{labels[w] ?? w}</span>{selectModel(draft.assignments[w],v=>setDraft(d=>({...d,assignments:{...d.assignments,[w]:v}})),labels[w]??w)}</label>)}
  </CardContent></Card>
  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  {busy && <p role="status" className="text-sm">Updating candidate configuration…</p>}
  <div className="flex flex-wrap gap-2 justify-end">
   <Button variant="outline" disabled={disabled || !dirty} onClick={()=>{setDraft(snapshot.config);}}>Discard changes</Button>
   <Button variant="outline" disabled={busy || !onReload} onClick={onReload}><RefreshCw className="h-4 w-4 mr-2"/>Reload</Button>
   <Button disabled={disabled || !dirty || !onSave} onClick={()=>{onSave?.(draft,baseVersion);}}><Save className="h-4 w-4 mr-2"/>Save candidate configuration</Button>
  </div>
  <Card><CardHeader><CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4"/>Configuration history</CardTitle></CardHeader><CardContent className="space-y-2">
   {snapshot.history.map(h=><div key={h.version} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
      <div><p className="text-sm font-medium">Version {h.version} {h.version===snapshot.version&&<Badge variant="secondary">Current</Badge>}{h.rollback_of!==null&&<span> · restored v{h.rollback_of}</span>}</p><p className="text-xs text-muted-foreground">{new Date(h.created_at).toLocaleString()} · {h.actor_id??"Initial migration"}</p></div>
      <Button size="sm" variant="outline" disabled={disabled||h.version===snapshot.version} onClick={()=>setConfirm(h.version)}>Restore candidate snapshot</Button>
   </div>)}
   <p className="text-xs text-muted-foreground">Restoring creates a new audited version. It never enables generation.</p>
  </CardContent></Card>
  {confirm!==null&&<div role="alertdialog" aria-label="Confirm configuration action" className="rounded-lg border p-4 space-y-3"><p>{confirm==="shutdown"?"Confirm emergency spending shutdown?":"Restore candidate configuration version "+confirm+"? Unsaved edits will be discarded."}</p><div className="flex gap-2"><Button variant="outline" onClick={()=>setConfirm(null)}>Cancel</Button><Button disabled={busy} onClick={()=>{if(confirm==="shutdown")onShutdown?.();else onRollback?.(confirm,baseVersion);setConfirm(null);}}>Confirm</Button></div></div>}
 </section>;
}

export default function AIProviderControl() {
 const query = useQuery({queryKey:["admin-ai-control-plane"],queryFn:()=>rpc<ControlSnapshot>("admin_ai_control_get"),retry:false});
 const mutation = useMutation({mutationFn:({fn,args}:{fn:string;args?:Record<string,unknown>})=>rpc(fn,args),onSuccess:async()=>{await query.refetch();}});
 if(query.isLoading) return <p>Loading AI control configuration…</p>;
 if(query.error || !query.data) return <div role="alert" className="space-y-2"><p>AI control configuration unavailable. Administrator access is required.</p><Button variant="outline" onClick={()=>void query.refetch()}>Retry</Button></div>;
 return <AIProviderControlView snapshot={query.data} busy={mutation.isPending||query.isFetching} error={mutation.error instanceof Error?mutation.error.message:undefined}
 onSave={(config,version)=>mutation.mutate({fn:"admin_ai_control_save",args:{_expected:version,_config:config}})}
 onRollback={(version,expected)=>mutation.mutate({fn:"admin_ai_control_rollback",args:{_version:version,_expected:expected}})}
 onShutdown={()=>mutation.mutate({fn:"admin_ai_control_shutdown"})} onReload={()=>void query.refetch()}/>;
}
