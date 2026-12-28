import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CiosInputs, CiosResult } from "@/lib/cios/engine";
import { CiosReport } from "./CiosReport";
import type { ScenarioResult } from "@/lib/strategy/finance";
import { summarizeAnswers } from "@/lib/questioning/run";
import {taskSpec} from "@/lib/questioning/pilot";
import type { AITask, TaskContext } from "@/lib/questioning/types";

const DIMENSION_LABEL: Record<string, string> = { problem: "Problem", market: "Market", feasibility: "Feasibility", differentiation: "Differentiation", traction: "Traction", team: "Team" };
const inr = (n: number | null | undefined) => (n == null ? "-" : `Rs ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const crore = (n: number | null | undefined) => (n == null ? "-" : `Rs ${(n / 1e7).toLocaleString("en-IN", { maximumFractionDigits: 2 })} Cr`);

function Shell({ title, children, tone = "default" }: { title: string; children: React.ReactNode; tone?: "default" }) {
  return <section aria-label={title} className={cn("rounded-lg border bg-card/60 overflow-hidden", tone)}><h3 className="px-4 py-2.5 text-sm font-medium border-b bg-muted/30">{title}</h3><div className="p-4 space-y-4">{children}</div></section>;
}

function ScoreBar({ label, value, note }: { label: string; value: number | null; note?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm"><span>{label}</span><span className={cn("tabular-nums font-medium", value == null && "text-muted-foreground font-normal")}>{value == null ? "Not computable" : `${value}/100`}</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        {value != null && <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />}
      </div>
      {note && <p className="text-xs text-muted-foreground mt-1">{note}</p>}
    </div>
  );
}

export function CiosResultView({ result, inputs, savedAt }: { result: CiosResult; weakest?: string | null; inputs?: CiosInputs | null; savedAt?: string | null }) {
  return <CiosReport result={result} inputs={inputs} savedAt={savedAt} />;
}

function MarketView({ d }: { d: { tam: number | null; sam: number | null; som: number | null; result: CiosResult } }) {
  const n = d.result.nodes;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3 text-center">
        {([["TAM", d.tam, n.tam_s], ["SAM", d.sam, n.sam_s], ["SOM", d.som, n.som_s]] as const).map(([k, v, node]) => (
          <div key={k} className="rounded-md border p-3"><p className="text-xs text-muted-foreground">{k}</p><p className="text-lg font-semibold tabular-nums">{crore(v)}</p><p className="text-[11px] text-muted-foreground">{node.value != null ? `Benchmark score ${node.value} (${node.band})` : "Not scored"}</p></div>))}
      </div>
      <ScoreBar label="Market Size score" value={n.market_size.value} note="0.40 x TAM + 0.35 x SAM + 0.25 x SOM" />
      <ScoreBar label="CAGR score" value={n.cagr_s.value} note={n.cagr_s.value != null ? `CAGR ${n.cagr_s.inputs["CAGR %"]}% (${n.cagr_s.band})` : n.cagr_s.missing.join("; ")} />
      <p className="text-xs text-muted-foreground">These figures come from the numbers you entered. Unless an evidence source was chosen they are founder claims, not verified market data.</p>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="rounded-md border p-3 text-center"><p className="text-xs text-muted-foreground">{label}</p><p className="text-xl font-semibold tabular-nums">{value}</p>{note && <p className="text-[11px] text-muted-foreground">{note}</p>}</div>;
}

export function TaskResultCard({ task, ctx }: { task: AITask; ctx: TaskContext }) {
  const spec = taskSpec(task.task_type,task.original_request);
  const [showInputs, setShowInputs] = useState(false);
  const data = task.result as ({ kind: string; assumptions?: string[] } & Record<string, unknown>) | null;
  if (!data) return null;
  const assumptions = (data.assumptions as string[] | undefined) ?? [];
  const used = summarizeAnswers(spec, task.answers, ctx);
  let body: React.ReactNode = null;
  if (data.kind === "cios") body = <CiosResultView result={data.result as CiosResult} inputs={data.inputs as CiosInputs | undefined} savedAt={task.updated_at} />;
  else if (data.kind === "market") body = <MarketView d={data as never} />;
  else if (data.kind === "unit_economics") {
    const r = data.result as { cac: number; ltv: number; ratio: number | null; paybackMonths: number | null; marginPercent: number | null };
    body = <div className="grid grid-cols-2 sm:grid-cols-4 gap-3"><Stat label="CAC" value={inr(r.cac)} /><Stat label="LTV" value={inr(r.ltv)} /><Stat label="LTV : CAC" value={r.ratio != null ? `${r.ratio} : 1` : "-"} /><Stat label="CAC payback" value={r.paybackMonths != null ? `${r.paybackMonths} mo` : "-"} /></div>;
  } else if (data.kind === "pricing") {
    const sc = data.scenarios as ScenarioResult[];
    body = <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground border-b"><th className="py-1.5 pr-3 font-medium">Scenario</th><th className="py-1.5 pr-3 font-medium">Price</th><th className="py-1.5 pr-3 font-medium">Customers</th><th className="py-1.5 pr-3 font-medium">Revenue</th><th className="py-1.5 font-medium">Profit</th></tr></thead>
      <tbody>{sc.map((s) => <tr key={s.label} className="border-b last:border-0"><td className="py-1.5 pr-3 font-medium">{s.label}{s.label === data.best && <span className="ml-1.5 text-[11px] text-primary">highest revenue</span>}</td><td className="py-1.5 pr-3 tabular-nums">{inr(s.price)}</td><td className="py-1.5 pr-3 tabular-nums">{s.customers}</td><td className="py-1.5 pr-3 tabular-nums">{inr(s.revenue)}</td><td className="py-1.5 tabular-nums">{s.profit != null ? inr(s.profit) : "-"}</td></tr>)}</tbody></table></div>;
  }

  return (
    <Shell title={`${spec.title}: ${data.kind === "llm" ? "what I used" : "result"}`}>
      {body}
      {assumptions.length > 0 && <ul className="text-xs text-muted-foreground list-disc pl-4 space-y-0.5">{assumptions.map((a) => <li key={a}>{a}</li>)}</ul>}
      <div>
        <button type="button" onClick={() => setShowInputs((o) => !o)} aria-expanded={showInputs} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
          {showInputs ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}Your answers ({used.length})
        </button>
        {showInputs && <dl className="mt-2 space-y-1">{used.map((u) => <div key={u.label} className="flex gap-2 text-xs"><dt className="text-muted-foreground flex-1">{u.label}</dt><dd className="text-right max-w-[55%] break-words">{u.value} <span className="text-muted-foreground">({u.source})</span></dd></div>)}</dl>}
      </div>
    </Shell>
  );
}
