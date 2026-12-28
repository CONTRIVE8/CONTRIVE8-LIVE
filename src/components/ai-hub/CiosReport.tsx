import { CiosPilotReport } from "./CiosPilotReport";
// The full CIOS report. It only DISPLAYS what the deterministic engine returned (result.*); it calculates no score of its own.
// "Not calculated" (missing, invalid or undefined) is always shown differently from a score of 0.
import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Info, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { CiosInputs, CiosNode, CiosResult, DimensionId, DimensionResult } from "@/lib/cios/engine";
import { GAP_BY_ID } from "@/lib/cios/gaps";
import { executiveSummary, improvementPlan } from "@/lib/cios/insights";
import { verifyReproducible } from "@/lib/cios/snapshot";

const fmt = (n: number | null | undefined, d = 1) => (n == null ? "—" : (Math.round(n * 10 ** d) / 10 ** d).toString());
const inr = (n: number | null | undefined) => (n == null ? "—" : `Rs ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);
const DIMS: DimensionId[] = ["problem", "market", "feasibility", "differentiation", "traction", "team"];
const STATUS_TEXT: Record<string, { label: string; tone: string; help: string }> = {
  COMPLETE: { label: "Complete", tone: "text-success ", help: "Every input and rule needed was available." },
  PARTIAL: { label: "Partial", tone: "text-warning ", help: "Some parts were scored; others still need information." },
  INCOMPLETE: { label: "Incomplete", tone: "text-warning ", help: "Not enough information to score this yet." },
  UNSUPPORTED: { label: "Not yet supported", tone: "text-muted-foreground", help: "Part of the CIOS method is not defined yet, so answering more questions cannot fix it." },
  FAILED: { label: "Invalid input", tone: "text-destructive", help: "An input could not be used. Nothing was scored from it." },
};
const Badge = ({ status }: { status: string }) => { const s = STATUS_TEXT[status] ?? { label: status, tone: "", help: "" }; return <span className={cn("text-[11px] font-medium rounded-full border px-2 py-0.5", s.tone)} title={s.help}>{s.label}</span>; };

function Section({ title, children, id }: { title: string; children: React.ReactNode; id: string }) {
  return <section aria-labelledby={id} className="space-y-2"><h4 id={id} className="text-sm font-semibold">{title}</h4>{children}</section>;
}
function ScoreBar({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-baseline justify-between text-sm"><span className="truncate">{label}</span>
        <span className={cn("tabular-nums font-medium", value == null && "text-muted-foreground font-normal")}>{value == null ? "Not calculated" : `${fmt(value)}/100`}</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-muted overflow-hidden" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        {value != null && <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />}
      </div>
    </div>
  );
}

function DimensionPanel({ d, result }: { d: DimensionResult; result: CiosResult }) {
  const [open, setOpen] = useState(false);
  const reasons: [string, string[]][] = [["Missing", d.missing], ["Invalid", d.invalid], ["Not defined by CIOS yet", d.unsupported]];
  return (
    <div className="rounded-md border">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md">
        {open ? <ChevronDown className="h-4 w-4 shrink-0" aria-hidden /> : <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />}
        <ScoreBar label={d.label} value={d.score} /><Badge status={d.status} />
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 text-xs">
          <p className="text-muted-foreground"><span className="font-medium text-foreground">Formula: </span>{d.formula}</p>
          <div className="overflow-x-auto"><table className="w-full">
            <thead><tr className="text-left text-muted-foreground border-b"><th className="py-1 pr-3 font-medium">Component</th><th className="py-1 pr-3 font-medium">Weight</th><th className="py-1 pr-3 font-medium">Score</th><th className="py-1 font-medium">Basis</th></tr></thead>
            <tbody>{d.components.map((c) => (
              <tr key={c.id} className="border-b last:border-0 align-top">
                <td className="py-1.5 pr-3 font-medium">{c.label}</td>
                <td className="py-1.5 pr-3 tabular-nums">{c.weight == null ? "—" : `${Math.round(c.weight * 100)}%`}</td>
                <td className="py-1.5 pr-3 tabular-nums">{c.value == null ? <span className="text-muted-foreground">{c.status === "not_defined" ? "Not defined" : c.status === "invalid" ? "Invalid" : "Missing"}</span> : fmt(c.value)}</td>
                <td className="py-1.5 text-muted-foreground">{c.band ?? ""}{c.reasons.length > 0 && <span className="text-warning ">{c.reasons.join("; ")}</span>}</td>
              </tr>))}</tbody>
          </table></div>
          <SubNodes ids={d.nodeIds} nodes={result.nodes} />
          {reasons.filter(([, l]) => l.length > 0).map(([k, l]) => <div key={k}><p className="font-medium">{k}</p><ul className="list-disc pl-4 text-muted-foreground">{l.map((x) => <li key={x}>{x}</li>)}</ul></div>)}
          {d.gaps.length > 0 && <p className="text-muted-foreground">Open CIOS definitions: {d.gaps.map((g) => `${g} (${GAP_BY_ID[g]?.needs ?? "see docs"})`).join("; ")}</p>}
          {d.warnings.map((w) => <p key={w} className="text-warning ">{w}</p>)}
          {d.evidenceRefs.length > 0 && <p className="text-muted-foreground">Evidence recorded for: {d.evidenceRefs.join(", ")}</p>}
          <p className="text-[11px] text-muted-foreground">Formula {d.formulaVersion} · benchmarks {d.benchmarkVersion}</p>
        </div>
      )}
    </div>
  );
}

function SubNodes({ ids, nodes }: { ids: string[]; nodes: Record<string, CiosNode> }) {
  const list = ids.map((i) => nodes[i]).filter((n) => n && n.status === "computed" && Object.keys(n.inputs).length > 0 && !n.composite);
  if (!list.length) return null;
  return <div><p className="font-medium">Inputs behind each score</p><ul className="text-muted-foreground space-y-0.5">{list.map((n) => <li key={n.id}>{n.label}: {Object.entries(n.inputs).map(([k, v]) => `${k} = ${v}`).join("; ")}{n.band ? ` → ${n.band}` : ""}</li>)}</ul></div>;
}

export function CiosReport({ result, inputs, savedAt }: { result: CiosResult; inputs?: CiosInputs | null; savedAt?: string | null }) {
  if(result.pilotEvidence)return <CiosPilotReport result={result} inputs={inputs} savedAt={savedAt}/>;
  return <LegacyReport result={result} inputs={inputs} savedAt={savedAt}/>;
}
function LegacyReport({result,inputs,savedAt}:{result:CiosResult;inputs?:CiosInputs|null;savedAt?:string|null}){
  const [showNodes, setShowNodes] = useState(false);
  const summary = useMemo(() => executiveSummary(result), [result]);
  const plan = useMemo(() => improvementPlan(result), [result]);
  const repro = useMemo(() => verifyReproducible(inputs, result), [inputs, result]);
  const b = result.breakdown; const c = result.confidence; const st = STATUS_TEXT[result.status];
  const n = result.nodes;
  const market = n.tam_s?.status === "computed" || n.cagr_s?.status === "computed";
  const ev = c.detail.evidence;
  return (
    <div className="space-y-6">
      <div className="rounded-md border p-4 text-center" aria-label="CIOS final score">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">CIOS final score · {result.framework.name ?? result.framework.id} framework</p>
        {result.final != null ? <p className="text-4xl font-semibold tabular-nums mt-1">{fmt(result.final)}<span className="text-lg text-muted-foreground">/100</span></p>
          : <p className="text-lg font-medium mt-1 text-muted-foreground">Not calculated</p>}
        <p className="mt-1 text-xs flex items-center justify-center gap-1.5"><Badge status={result.status} /><span className="text-muted-foreground">{st?.help}</span></p>
        {result.final != null && <p className="mt-2 text-xs text-muted-foreground tabular-nums">{fmt(b.frameworkScore, 2)} framework × {fmt(b.modifier, 3)} confidence modifier = {fmt(b.adjusted, 2)}, minus {b.penalty} reality-check penalty = {fmt(b.final, 2)}</p>}
        {result.final == null && result.blockers.length > 0 && (
          <div className="mt-3 text-left text-xs max-w-xl mx-auto"><p className="font-medium mb-1">What the final score still needs:</p>
            <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">{result.blockers.slice(0, 8).map((x) => <li key={x.message}>{x.message}{x.gap ? ` (${x.gap})` : ""}</li>)}</ul>
            {result.blockers.length > 8 && <p className="mt-1 text-muted-foreground">…and {result.blockers.length - 8} more.</p>}</div>)}
      </div>

      <Section title="Summary" id="cios-summary">
        <p className="text-sm">{summary.headline}</p>
        <div className="grid sm:grid-cols-2 gap-3 text-sm">
          <div><p className="text-xs font-medium text-muted-foreground flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />Strengths</p>
            {summary.strengths.length ? <ul className="list-disc pl-4">{summary.strengths.map((s) => <li key={s.id}>{s.text}</li>)}</ul> : <p className="text-xs text-muted-foreground">No dimension scores 70 or above yet.</p>}</div>
          <div><p className="text-xs font-medium text-muted-foreground flex items-center gap-1"><ShieldAlert className="h-3.5 w-3.5" aria-hidden />Risks</p>
            {summary.risks.length ? <ul className="list-disc pl-4">{summary.risks.map((s) => <li key={s.id}>{s.text}</li>)}</ul> : <p className="text-xs text-muted-foreground">No risks flagged by the scores.</p>}</div>
        </div>
      </Section>

      <Section title="Six dimensions" id="cios-dimensions">
        <div className="space-y-2">{DIMS.map((d) => <DimensionPanel key={d} d={result.dimensionDetails[d]} result={result} />)}</div>
        <p className="text-xs text-muted-foreground flex items-start gap-1"><Info className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />{result.framework.name ?? result.framework.id} weights: {result.framework.contributions.map((x) => `${x.dimension} ${Math.round(x.weight * 100)}%`).join(", ") || "not available"}. A dimension that is not calculated is never counted as 0 and its weight is never shared out.</p>
      </Section>

      {market && (
        <Section title="Market intelligence" id="cios-market">
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            {([["TAM", inputs?.potentialCustomers, n.tam_s], ["SAM", inputs?.serviceableCustomers, n.sam_s], ["SOM", inputs?.obtainableCustomers, n.som_s]] as const).map(([k, cust, node]) => (
              <div key={k} className="rounded-lg border p-2"><p className="text-muted-foreground">{k}</p>
                <p className="text-sm font-semibold tabular-nums">{cust != null && inputs?.revenuePerCustomer != null ? inr(cust * inputs.revenuePerCustomer) : "—"}</p>
                <p className="text-muted-foreground">{node?.value != null ? `score ${fmt(node.value)}` : "not calculated"}</p></div>))}
          </div>
          <ul className="text-xs text-muted-foreground space-y-0.5">
            <li>CAGR: {n.cagr_s?.status === "computed" ? `${n.cagr_s.inputs["CAGR %"]}% → growth score ${fmt(n.cagr_s.value)}` : "not calculated"}</li>
            <li>Investment growth: {n.invg_s?.status === "computed" ? `${n.invg_s.inputs["growth %"]}% → score ${fmt(n.invg_s.value)}` : "not calculated"}</li>
            <li>Demand signal: {n.demand?.value != null ? fmt(n.demand.value) : "not calculated"} (search, community and competitor-based validation)</li>
          </ul>
          <p className="text-xs text-muted-foreground">Sources: {ev.items.filter((e) => /customers|Customers|market|Market|investment|revenuePerCustomer|relevantCompetitors/i.test(e.field)).length ? "the evidence categories below, as chosen by the founder; none was independently checked" : "none recorded, so every market figure is a founder claim"}. No search-volume, community or competitor data was collected automatically.</p>
        </Section>
      )}

      <Section title="Evidence and confidence" id="cios-confidence">
        <p className="text-sm tabular-nums">Confidence {c.score != null ? `${fmt(c.score)}/100 (modifier ${fmt(c.modifier, 3)})` : "not calculated"}</p>
        <div className="grid sm:grid-cols-3 gap-2 text-xs">
          <div className="rounded-lg border p-2"><p className="text-muted-foreground">Completeness (35%)</p><p className="font-semibold tabular-nums">{fmt(c.completeness)}{c.completeness != null && "%"}</p>
            <p className="text-muted-foreground">{c.detail.completeness.reason ?? `${c.detail.completeness.filled} of ${c.detail.completeness.required} required answers given`}</p></div>
          <div className="rounded-lg border p-2"><p className="text-muted-foreground">Evidence quality (45%)</p><p className="font-semibold tabular-nums">{fmt(c.evidenceQuality)}</p>
            <p className="text-muted-foreground">{ev.reason ?? `${ev.items.length} evidence item${ev.items.length === 1 ? "" : "s"}`}</p></div>
          <div className="rounded-lg border p-2"><p className="text-muted-foreground">Consistency (20%)</p><p className="font-semibold tabular-nums">{fmt(c.consistency)}</p>
            <p className="text-muted-foreground">{c.detail.consistency.reason ?? `${c.detail.consistency.agreeing} of ${c.detail.consistency.total} analyses agree`}</p></div>
        </div>
        {c.detail.adjustments.map((a) => <p key={a.reason} className="text-xs text-warning ">−{a.points} confidence points: {a.reason}</p>)}
        {c.missing.length > 0 && <ul className="list-disc pl-4 text-xs text-warning ">{c.missing.map((m) => <li key={m}>{m}</li>)}</ul>}
        {ev.items.length > 0 && (
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-left text-muted-foreground border-b"><th className="py-1 pr-3 font-medium">Supports</th><th className="py-1 pr-3 font-medium">Source category</th><th className="py-1 pr-3 font-medium">Quality</th><th className="py-1 font-medium">Status</th></tr></thead>
            <tbody>{ev.items.map((e) => <tr key={e.id} className="border-b last:border-0"><td className="py-1 pr-3">{e.field}</td><td className="py-1 pr-3">{e.sourceLabel}</td><td className="py-1 pr-3 tabular-nums">{e.sourceScore}</td>
              <td className="py-1 text-muted-foreground">{e.verification === "verified" ? "Verified (reference and date on record)" : e.verification === "claimed" ? "Founder claim" : e.verification === "unavailable" ? "Source unavailable" : "Category chosen by founder; not independently verified"}</td></tr>)}</tbody>
          </table></div>)}
        {ev.warnings.map((w) => <p key={w} className="text-xs text-warning ">{w}</p>)}
      </Section>

      <Section title="Reality Check" id="cios-reality">
        {!result.reality.run ? <p className="text-xs text-muted-foreground">No claim was compared with evidence, so no penalty was applied.</p> : (
          <div className="space-y-1">
            <p className="text-sm">Penalty {result.reality.penalty}{result.reality.penalty > 0 ? " (largest single penalty applied)" : ""}</p>
            {result.reality.checks.map((k) => (
              <p key={k.label} className="text-xs text-muted-foreground">
                {k.label}: {k.status === "insufficient_evidence" ? "claim recorded but no evidence-supported figure was given, so it was not assessed and carries no penalty."
                  : k.status === "invalid" ? `could not be assessed: ${k.note}`
                    : `claimed ${inr(k.claimed)} vs evidence-supported ${inr(k.evidenceSupported)}${k.ratio != null ? ` (${k.ratio.toFixed(2)}×)` : ""} → ${k.band}, penalty ${k.penalty}.`}
              </p>))}
          </div>)}
      </Section>

      <Section title="What to do next" id="cios-plan">
        {plan.length ? <ol className="list-decimal pl-5 space-y-1.5 text-sm">{plan.map((p) => <li key={p.id}>{p.text}<span className="block text-[11px] text-muted-foreground">Because: {p.basis}</span></li>)}</ol> : <p className="text-xs text-muted-foreground">Nothing outstanding from this evaluation.</p>}
        <p className="text-[11px] text-muted-foreground">These come straight from the scores above. Acting on them can change the facts, and then a new evaluation can change the scores; none is guaranteed to.</p>
      </Section>

      <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1">
        <p className="font-medium flex items-center gap-1.5">
          {repro.state === "reproduced" ? <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden /> : repro.state === "differs" ? <AlertTriangle className="h-3.5 w-3.5 text-destructive" aria-hidden /> : <CircleDashed className="h-3.5 w-3.5" aria-hidden />}
          {repro.state === "reproduced" ? "Re-calculated from the saved inputs: the numbers match." : repro.state === "differs" ? "Re-calculated from the saved inputs: the numbers do NOT match." : repro.state === "formula_changed" ? `Calculated with ${repro.stored}; the current formula is ${repro.current}, so it was not re-run.` : `Not re-checked: ${repro.reason}`}
        </p>
        {repro.state === "differs" && <ul className="list-disc pl-4 text-destructive">{repro.differences.slice(0, 5).map((x) => <li key={x}>{x}</li>)}</ul>}
        <p className="text-muted-foreground">Formula {result.versions.formula} · benchmarks {result.versions.benchmark} · framework {result.versions.framework ?? "n/a"} · evidence {result.versions.evidencePolicy} · consistency {result.versions.consistencyPolicy} · reality {result.versions.realityPolicy}{savedAt ? ` · saved ${new Date(savedAt).toLocaleString()}` : ""}</p>
      </div>

      <button type="button" onClick={() => setShowNodes((o) => !o)} aria-expanded={showNodes} className="flex items-center gap-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
        {showNodes ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}Every calculation step
      </button>
      {showNodes && (
        <div className="space-y-3">
          <div className="overflow-x-auto"><table className="w-full text-xs">
            <thead><tr className="text-left text-muted-foreground border-b"><th className="py-1.5 pr-3 font-medium">Step</th><th className="py-1.5 pr-3 font-medium">Result</th><th className="py-1.5 font-medium">How</th></tr></thead>
            <tbody>{Object.values(result.nodes).map((x) => (
              <tr key={x.id} className="border-b last:border-0 align-top"><td className="py-1.5 pr-3 font-medium whitespace-nowrap">{x.label}</td>
                <td className="py-1.5 pr-3 tabular-nums whitespace-nowrap">{x.value == null ? <span className="text-muted-foreground">{x.status === "not_defined" ? "Not defined" : x.status === "invalid" ? "Invalid" : "Missing"}</span> : fmt(x.value, 3)}</td>
                <td className="py-1.5 text-muted-foreground"><div>{x.formula}</div>{x.band && <div>Band: {x.band}</div>}{x.note && <div>{x.note}</div>}{x.missing.length > 0 && <div className="text-warning ">{x.missing.join("; ")}</div>}</td></tr>))}</tbody>
          </table></div>
          <div className="text-xs text-muted-foreground"><p className="font-medium text-foreground flex items-center gap-1"><Info className="h-3.5 w-3.5" />Not yet defined in the CIOS specification</p>
            <ul className="list-disc pl-5 mt-1 space-y-0.5">{result.undefinedInSpec.map((u) => <li key={u}>{u}</li>)}</ul></div>
        </div>)}
    </div>
  );
}
