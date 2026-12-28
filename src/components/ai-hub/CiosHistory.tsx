import {CiosReview} from "./CiosReview";
import {reviewedResult,usePilotReview} from "@/hooks/useCiosReviews";
import {PILOT_FORMULA} from "@/lib/cios/pilot";
// Startup Intelligence panel: past evaluations (immutable snapshots), open one, compare two, and the available frameworks.
import { useState } from "react";
import { useCiosEvaluation, useCiosHistory } from "@/hooks/useCiosEvaluations";
import { compareEvaluations } from "@/lib/cios/snapshot";
import { FRAMEWORK_REGISTRY } from "@/lib/cios/frameworks";
import { CiosReport } from "./CiosReport";

const fmt = (n: number | null | undefined) => (n == null ? "Not calculated" : (Math.round(n * 10) / 10).toString());

export function CiosHistoryPanel({ workspaceId, startupName }: { workspaceId: string | null; startupName?: string | null }) {
  const history = useCiosHistory(workspaceId);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const list = history.data ?? [];
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-2)));
  return (
    <div className="mt-8 text-left space-y-5" aria-label="Startup Intelligence">
      <div>
        <h2 className="text-sm font-semibold">Startup Intelligence{startupName ? ` · ${startupName}` : ""}</h2>
        <p className="text-xs text-muted-foreground">Every CIOS evaluation is saved as a snapshot you can reopen and compare. Re-running never overwrites an earlier one.</p>
      </div>

      {history.isLoading ? <p className="text-xs text-muted-foreground" aria-busy="true">Loading history…</p>
        : history.isError ? <p role="alert" className="text-xs text-destructive">Couldn't load evaluation history. Your results are not lost; try again shortly.</p>
          : list.length === 0 ? <p className="text-xs text-muted-foreground">No evaluations yet. Ask for a CIOS evaluation to create the first one.</p> : (
            <ul className="divide-y rounded-md border">
              {list.map((e) => (
                <li key={e.id} className="flex items-center gap-3 p-3 text-sm">
                  <input type="checkbox" aria-label={`Select the ${new Date(e.created_at).toLocaleDateString()} evaluation to compare`} checked={picked.includes(e.id)} onChange={() => toggle(e.id)} />
                  <div className="flex-1 min-w-0"><p className="font-medium tabular-nums">{e.formula_version===PILOT_FORMULA?"Pilot · "+fmt(e.framework_score):fmt(e.final_score)}{e.final_score != null && "/100"} <span className="text-xs font-normal text-muted-foreground">{e.status.toLowerCase()}</span></p>
                    <p className="text-[11px] text-muted-foreground truncate">{new Date(e.created_at).toLocaleString()} · {e.framework_id} · {e.formula_version}</p></div>
                  <button type="button" className="text-xs underline" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>{open === e.id ? "Close" : "Open"}</button>
                </li>))}
            </ul>)}

      {open && <OpenReport id={open} />}
      {picked.length === 2 && <Compare ids={[picked[0], picked[1]]} />}
      {picked.length === 1 && <p className="text-xs text-muted-foreground">Select one more evaluation to compare.</p>}

      <div>
        <h3 className="text-xs font-semibold mb-1">Original evaluation frameworks</h3>
        <ul className="space-y-1">
          {FRAMEWORK_REGISTRY.map((f) => (
            <li key={f.id} className="text-xs"><span className="font-medium">{f.name}</span> <span className={f.status === "active" ? "text-success " : "text-muted-foreground"}>{f.status === "active" ? "Available" : "Not available yet"}</span>
              <span className="block text-muted-foreground">{f.status === "active" ? f.purpose : f.inactiveReason}</span></li>))}
        </ul>
      </div>
    </div>
  );
}

function OpenReport({ id }: { id: string }) {
  const q = useCiosEvaluation(id);
  if (q.isLoading) return <p className="text-xs text-muted-foreground" aria-busy="true">Loading evaluation…</p>;
  if (q.isError || !q.data) return <p role="alert" className="text-xs text-destructive">Couldn't open this evaluation.</p>;
  if(q.data.formula_version===PILOT_FORMULA)return <CiosReview key={id} row={q.data}/>;
  return <div className="rounded-md border p-4"><CiosReport result={q.data.result} inputs={q.data.inputs} savedAt={q.data.created_at} /></div>;
}

function Compare({ ids }: { ids: [string, string] }) {
  const a = useCiosEvaluation(ids[0]); const b = useCiosEvaluation(ids[1]);
  const ar=usePilotReview(a.data), br=usePilotReview(b.data);
  if (!a.data || !b.data) return a.isError || b.isError ? <p role="alert" className="text-xs text-destructive">Couldn't load both evaluations.</p> : <p className="text-xs text-muted-foreground" aria-busy="true">Loading comparison…</p>;
  const first={...a.data,result:reviewedResult(a.data,ar.data?.accepted[0])},second={...b.data,result:reviewedResult(b.data,br.data?.accepted[0])};
  const [older,newer]=Date.parse(first.created_at)<=Date.parse(second.created_at)?[first,second]:[second,first];
  const previous=older.inputs.pilot?.portfolio?.items??[];
  const added=newer.inputs.pilot?.portfolio?.items.filter(i=>!previous.some(p=>p.origin===i.origin&&p.date===i.date&&p.claim===i.claim));
  const resolved=older.result.framework.missing.filter(m=>!newer.result.framework.missing.includes(m));
  const c = compareEvaluations(older, newer);
  return (
    <section aria-label="Comparison" className="rounded-md border p-4 space-y-2 text-xs">
      <h3 className="text-sm font-semibold">Older → newer</h3>
      {!c.comparable && <div className="text-warning "><p className="font-medium">Scores are not compared because:</p><ul className="list-disc pl-4">{c.reasons.map((r) => <li key={r}>{r}</li>)}</ul></div>}
      {c.versionChanges.length > 0 && <ul className="list-disc pl-4 text-muted-foreground">{c.versionChanges.map((v) => <li key={v}>{v}</li>)}</ul>}
      <table className="w-full"><thead><tr className="text-left text-muted-foreground border-b"><th className="py-1 font-medium">Dimension</th><th className="font-medium">Before</th><th className="font-medium">After</th><th className="font-medium">Change</th></tr></thead>
        <tbody>{c.dimensionChanges.map((d) => <tr key={d.dimension} className="border-b last:border-0"><td className="py-1 capitalize">{d.dimension}</td><td>{fmt(d.from)}</td><td>{fmt(d.to)}</td><td>{d.delta == null ? "—" : `${d.delta > 0 ? "+" : ""}${Math.round(d.delta * 10) / 10}`}</td></tr>)}</tbody></table>
      {(ar.isError||br.isError||!!ar.data?.rejected||!!br.data?.rejected)&&<p role="alert">Review history unavailable. Figures may omit reviews.</p>}
      {c.comparable&&newer.inputs.pilot&&<div><p>Assessment {fmt(older.result.framework.score)} → {fmt(newer.result.framework.score)} · Confidence {fmt(older.result.confidence.score)} → {fmt(newer.result.confidence.score)}</p>
      <p>New evidence · {added?.map(i=>i.claim).join(", ")||"None"}</p><p>Resolved · {resolved.join(", ")||"None"}</p>
      <p>Experiments · {newer.inputs.pilot.portfolio?.experiments||"None recorded"}</p></div>}
      {!newer.inputs.pilot&&<p>Final score: {fmt(older.final_score)} → {fmt(newer.final_score)}{c.finalDelta != null && ` (${c.finalDelta > 0 ? "+" : ""}${Math.round(c.finalDelta * 10) / 10})`}</p>}
      {c.inputChanges.length > 0 ? <details><summary className="cursor-pointer">{c.inputChanges.length} input{c.inputChanges.length === 1 ? "" : "s"} changed</summary><ul className="list-disc pl-4 text-muted-foreground">{c.inputChanges.slice(0, 40).map((i) => <li key={i.field}>{i.field}: {JSON.stringify(i.from)} → {JSON.stringify(i.to)}</li>)}</ul></details> : <p className="text-muted-foreground">No inputs changed.</p>}
    </section>
  );
}
