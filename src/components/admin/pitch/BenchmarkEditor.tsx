// Admin editor for ONE Pitch Studio benchmark configuration (one context, one version). Four tabs: Criteria, Weights, Benchmarks, Scoring.
// Nothing is pre-filled: every weight, threshold, score and the scale start blank. The live checks use the same validateBenchmark() the server runs.
import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Copy, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { blockingDependencies, CATEGORIES, DIMENSIONS, getContext, SOURCE_LABELS, STAGES, validateBenchmark, type DependencyRow } from "@/lib/pitchStudio";
import {
  dimensionCriterion, emptyBand, emptyCriterion, formToConfig, moveItem, STANDARD_BAND_LABELS, typedTotal, type BandForm, type ConfigForm, type CriterionForm,
} from "@/lib/pitchStudio/benchmarkForm";
import type { BandKey } from "@/lib/pitchStudio";

interface Props { form: ConfigForm; saved: ConfigForm | null; deps: DependencyRow[]; busy: boolean; readOnly?: boolean; onChange: (f: ConfigForm) => void; onClose: () => void; onSave: (f: ConfigForm) => void }

const ALL: BandKey = "all";

function CriteriaTab({ form, set }: { form: ConfigForm; set: (c: CriterionForm[]) => void }) {
  const patch = (i: number, p: Partial<CriterionForm>) => set(form.criteria.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const usedDims = new Set(form.criteria.map((c) => c.dimension).filter(Boolean));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => set([...form.criteria, emptyCriterion()])}><Plus className="mr-1 h-4 w-4" />Add criterion</Button>
        <span className="text-xs text-muted-foreground" title={SOURCE_LABELS.cios.blurb}>Add a criterion scored by CIOS Final:</span>
        {DIMENSIONS.filter((d) => !usedDims.has(d.id)).map((d) => (
          <Button key={d.id} type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => set([...form.criteria, dimensionCriterion(d.id)])}>{d.label}</Button>))}
      </div>
      {form.criteria.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">No criteria yet. Add the criteria for this context. Startup-quality criteria and pitch-presentation criteria are kept apart in the results.</p>}
      {form.criteria.map((c, i) => (
        <div key={i} className={`space-y-2 rounded-md border p-3 ${c.enabled ? "" : "bg-muted/40 opacity-80"}`} data-testid={`criterion-${i}`}>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-col">
              <Button type="button" size="icon" variant="ghost" className="h-6 w-6" aria-label={`Move ${c.name || `criterion ${i + 1}`} up`} disabled={i === 0} onClick={() => set(moveItem(form.criteria, i, i - 1))}><ArrowUp className="h-3 w-3" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-6 w-6" aria-label={`Move ${c.name || `criterion ${i + 1}`} down`} disabled={i === form.criteria.length - 1} onClick={() => set(moveItem(form.criteria, i, i + 1))}><ArrowDown className="h-3 w-3" /></Button>
            </div>
            <Input className="min-w-[10rem] flex-1" aria-label={`Criterion ${i + 1} name`} placeholder="Name" value={c.name} onChange={(e) => patch(i, { name: e.target.value })} />
            <Input className="w-40" aria-label={`Criterion ${i + 1} id`} placeholder="id (e.g. market_size)" value={c.id} onChange={(e) => patch(i, { id: e.target.value })} />
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><Switch checked={c.enabled} aria-label={`Criterion ${i + 1} enabled`} onCheckedChange={(v) => patch(i, { enabled: v })} />{c.enabled ? "Enabled" : "Disabled"}</label>
            <Button type="button" size="icon" variant="ghost" aria-label={`Remove criterion ${i + 1}`} onClick={() => set(form.criteria.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
          </div>
          <div className="space-y-1"><Label className="text-xs">Where the score comes from</Label>
            <Select value={c.source} onValueChange={(v) => patch(i, v === "cios" ? { source: "cios", category: "startup_quality", type: "qualitative", metricName: "", metricUnit: "" } : { source: "pitch" })}>
              <SelectTrigger aria-label={`Criterion ${i + 1} score source`}><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="pitch">{SOURCE_LABELS.pitch.label} (the AI assesses the pitch against your bands)</SelectItem><SelectItem value="cios">{SOURCE_LABELS.cios.label} (the score comes from the saved CIOS evaluation)</SelectItem></SelectContent></Select>
            {c.source === "cios" && <p className="text-xs text-muted-foreground" data-testid={`cios-note-${i}`}>The CIOS engine calculates this score; its formulas and weights are fixed in the CIOS specification and are not edited here. You set only this criterion&apos;s weight in Pitch Studio and the descriptive bands below. Choose the CIOS dimension.</p>}</div>
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="space-y-1"><Label className="text-xs">Category</Label>
              <Select value={c.category} onValueChange={(v) => patch(i, { category: v as CriterionForm["category"] })}><SelectTrigger aria-label={`Criterion ${i + 1} category`} aria-disabled={c.source === "cios"}><SelectValue /></SelectTrigger>
                <SelectContent>{CATEGORIES.map((k) => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1"><Label className="text-xs">CIOS dimension</Label>
              <Select value={c.dimension || "none"} onValueChange={(v) => patch(i, { dimension: v === "none" ? "" : (v as CriterionForm["dimension"]) })}><SelectTrigger aria-label={`Criterion ${i + 1} dimension`}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">None (context-specific)</SelectItem>{DIMENSIONS.map((d) => <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1"><Label className="text-xs">Benchmark type</Label>
              <Select value={c.type} onValueChange={(v) => c.source !== "cios" && patch(i, { type: v as CriterionForm["type"] })}><SelectTrigger aria-label={`Criterion ${i + 1} type`}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="qualitative">Qualitative (scored on the scale)</SelectItem><SelectItem value="quantitative">Quantitative (a measured value)</SelectItem></SelectContent></Select></div>
          </div>
          {c.type === "quantitative" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Input aria-label={`Criterion ${i + 1} metric name`} placeholder="Metric measured (e.g. paying customers)" value={c.metricName} onChange={(e) => patch(i, { metricName: e.target.value })} />
              <Input aria-label={`Criterion ${i + 1} metric unit`} placeholder="Unit (optional)" value={c.metricUnit} onChange={(e) => patch(i, { metricUnit: e.target.value })} />
            </div>)}
          <Textarea aria-label={`Criterion ${i + 1} description`} rows={2} placeholder="What this criterion assesses (shown to students)" value={c.description} onChange={(e) => patch(i, { description: e.target.value })} />
          <Textarea aria-label={`Criterion ${i + 1} evaluation instructions`} rows={2} placeholder="Evaluation instructions for the AI evaluator (how to judge it)" value={c.instructions} onChange={(e) => patch(i, { instructions: e.target.value })} />
          <Textarea aria-label={`Criterion ${i + 1} evidence requirements`} rows={2} placeholder="Evidence requirements (what the pitch must show to earn a good result)" value={c.evidenceRequirements} onChange={(e) => patch(i, { evidenceRequirements: e.target.value })} />
        </div>))}
    </div>
  );
}

function WeightsTab({ form, saved, set }: { form: ConfigForm; saved: ConfigForm | null; set: (c: CriterionForm[]) => void }) {
  const total = typedTotal(form.criteria); const ok = Math.abs(total - 100) < 1e-6;
  const idx = form.criteria.map((c, i) => ({ c, i })).filter((x) => x.c.enabled);
  const setW = (i: number, w: string) => set(form.criteria.map((c, j) => (j === i ? { ...c, weight: w } : c)));
  const reset = () => set(form.criteria.map((c) => ({ ...c, weight: saved?.criteria.find((s) => s.id === c.id)?.weight ?? "" })));
  return (
    <div className="space-y-4">
      {idx.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Enable at least one criterion on the Criteria tab to set its weight. Weights are never suggested or pre-filled.</p> : (
        <div className="space-y-5">
          {idx.map(({ c, i }) => (
            <div key={i} className="space-y-2" data-testid={`weight-${c.id || i}`}>
              <div className="flex items-center justify-between gap-3 text-sm">
                <label htmlFor={`pw-${i}`} className="min-w-0 flex-1 truncate">{c.name || c.id || `Criterion ${i + 1}`} <Badge variant="outline" className="ml-1 text-[10px]">{c.category === "startup_quality" ? "Startup" : "Pitch"}</Badge></label>
                <div className="flex items-center gap-1"><Input id={`pw-${i}`} className="h-8 w-20 text-right tabular-nums" inputMode="decimal" aria-label={`${c.name || c.id || `Criterion ${i + 1}`} weight (%)`} value={c.weight} placeholder="—" onChange={(e) => setW(i, e.target.value)} /><span className="text-xs text-muted-foreground">%</span></div>
              </div>
              <Slider aria-label={`${c.name || c.id || `Criterion ${i + 1}`} weight slider`} value={[Math.min(100, Math.max(0, Number(c.weight) || 0))]} max={100} step={1} onValueChange={([v]) => setW(i, String(v))} />
            </div>))}
        </div>)}
      <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm ${ok ? "border-success/40 bg-success/5" : "border-warning/40 bg-warning/5"}`} role="status" data-testid="weights-total">
        <span>Total <b className="tabular-nums">{total}%</b> {ok ? "— ready" : `— must be exactly 100% (${total < 100 ? `${Number((100 - total).toFixed(6))}% to allocate` : `${Number((total - 100).toFixed(6))}% over`})`}</span>
        <Button type="button" size="sm" variant="outline" onClick={reset}><RotateCcw className="mr-1 h-3 w-3" />Reset to saved</Button>
      </div>
      <p className="text-xs text-muted-foreground">Weights are shares of the final score. They are never redistributed automatically: a configuration cannot be activated until the enabled weights add up to exactly 100%.</p>
    </div>
  );
}

function BandRow({ b, quant, scale, onChange, onRemove, n }: { b: BandForm; quant: boolean; scale: string; onChange: (p: Partial<BandForm>) => void; onRemove: () => void; n: number }) {
  return (
    <div className="space-y-2 rounded-lg border p-2.5">
      <div className="grid gap-2 sm:grid-cols-[1.4fr_1fr_1fr_1fr_auto]">
        <Input aria-label={`Band ${n} label`} placeholder="Label (e.g. Good)" value={b.label} onChange={(e) => onChange({ label: e.target.value })} />
        <Input aria-label={`Band ${n} minimum`} inputMode="decimal" placeholder={quant ? "Value from" : "Score from"} value={b.min} onChange={(e) => onChange({ min: e.target.value })} />
        <Input aria-label={`Band ${n} maximum`} inputMode="decimal" placeholder={quant ? "Value up to" : "Score up to"} value={b.max} onChange={(e) => onChange({ max: e.target.value })} />
        {quant ? <Input aria-label={`Band ${n} score`} inputMode="decimal" placeholder={`Score given (${scale})`} value={b.score} onChange={(e) => onChange({ score: e.target.value })} /> : <span />}
        <Button type="button" size="icon" variant="ghost" aria-label={`Remove band ${n}`} onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input aria-label={`Band ${n} description`} placeholder="Description of this level" value={b.description} onChange={(e) => onChange({ description: e.target.value })} />
        <Input aria-label={`Band ${n} evidence`} placeholder="Evidence typical of this level" value={b.evidence} onChange={(e) => onChange({ evidence: e.target.value })} />
        <Input aria-label={`Band ${n} guidance`} placeholder="Guidance to reach the next level" value={b.guidance} onChange={(e) => onChange({ guidance: e.target.value })} />
        <Input aria-label={`Band ${n} conditions`} placeholder="Conditions (when this band applies)" value={b.conditions} onChange={(e) => onChange({ conditions: e.target.value })} />
      </div>
    </div>
  );
}

function BenchmarksTab({ form, set }: { form: ConfigForm; set: (c: CriterionForm[]) => void }) {
  const [ci, setCi] = useState(0); const [stage, setStage] = useState<BandKey>(ALL);
  const i = Math.min(ci, Math.max(0, form.criteria.length - 1)); const c = form.criteria[i];
  if (!c) return <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Add criteria first; then define the performance bands for each one here.</p>;
  const bands = c.benchmarks[stage] ?? [];
  const setBands = (next: BandForm[]) => set(form.criteria.map((x, j) => (j === i ? { ...x, benchmarks: { ...x.benchmarks, [stage]: next } } : x)));
  const quant = c.type === "quantitative"; const scale = form.scaleMin && form.scaleMax ? `${form.scaleMin}–${form.scaleMax}` : "scale";
  const count = (k: BandKey) => (c.benchmarks[k] ?? []).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="bm-criterion" className="text-xs">Criterion</Label>
        <Select value={String(i)} onValueChange={(v) => setCi(Number(v))}><SelectTrigger id="bm-criterion" className="w-64" aria-label="Criterion to edit benchmarks for"><SelectValue /></SelectTrigger>
          <SelectContent>{form.criteria.map((x, j) => <SelectItem key={j} value={String(j)}>{x.name || x.id || `Criterion ${j + 1}`}{x.enabled ? "" : " (disabled)"}</SelectItem>)}</SelectContent></Select>
        <Badge variant="outline">{quant ? `Quantitative: ${c.metricName || "metric not named"}` : "Qualitative"}</Badge>
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Startup stage">
        {[{ id: ALL, label: "All stages" }, ...STAGES].map((s) => (
          <Button key={s.id} type="button" size="sm" variant={stage === s.id ? "default" : "outline"} className="h-8" aria-pressed={stage === s.id} onClick={() => setStage(s.id as BandKey)}>
            {s.label}{count(s.id as BandKey) > 0 && <span className="ml-1 rounded bg-background/30 px-1 text-[10px]">{count(s.id as BandKey)}</span>}</Button>))}
      </div>
      <p className="text-xs text-muted-foreground">{stage === ALL ? "These bands apply to every stage that has no bands of its own." : "Bands for this stage replace the all-stages bands for it."} {quant ? "A measured value is matched to a band, and the band's score is used." : `Thresholds are positions on the score scale (${scale}); the AI's score is matched to a band for the report.`}</p>
      <div className="space-y-2">
        {bands.map((b, j) => <BandRow key={j} n={j + 1} b={b} quant={quant} scale={scale} onChange={(p) => setBands(bands.map((x, k) => (k === j ? { ...x, ...p } : x)))} onRemove={() => setBands(bands.filter((_, k) => k !== j))} />)}
        {bands.length === 0 && <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No bands for {stage === ALL ? "all stages" : "this stage"} yet.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => setBands([...bands, emptyBand()])}><Plus className="mr-1 h-4 w-4" />Add band</Button>
        {bands.length === 0 && <Button type="button" size="sm" variant="outline" onClick={() => setBands(STANDARD_BAND_LABELS.map((l) => emptyBand(l)))}>Add the five standard bands (labels only)</Button>}
        {stage !== ALL && (c.benchmarks[ALL]?.length ?? 0) > 0 && bands.length === 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setBands((c.benchmarks[ALL] ?? []).map((b) => ({ ...b })))}><Copy className="mr-1 h-3 w-3" />Copy from all stages</Button>}
      </div>
    </div>
  );
}

function ScoringTab({ form, set, deps }: { form: ConfigForm; set: <K extends keyof ConfigForm>(k: K, v: ConfigForm[K]) => void; deps: DependencyRow[] }) {
  const yn = (label: string, k: "conf" | "reality") => (
    <div className="space-y-1"><Label>{label}</Label>
      <Select value={form[k]} onValueChange={(v) => set(k, v as ConfigForm["conf"])}><SelectTrigger aria-label={label}><SelectValue placeholder="Choose yes or no" /></SelectTrigger><SelectContent><SelectItem value="yes">Yes</SelectItem><SelectItem value="no">No</SelectItem></SelectContent></Select></div>);
  const info = form.context ? getContext(form.context) : null;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="bm-name">Configuration name</Label><Input id="bm-name" value={form.name} maxLength={120} onChange={(e) => set("name", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="bm-min">Score scale: minimum</Label><Input id="bm-min" inputMode="decimal" value={form.scaleMin} onChange={(e) => set("scaleMin", e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="bm-max">Score scale: maximum</Label><Input id="bm-max" inputMode="decimal" value={form.scaleMax} onChange={(e) => set("scaleMax", e.target.value)} /></div>
        {yn("Apply the CIOS confidence modifier?", "conf")}
        {yn("Apply the CIOS reality penalty?", "reality")}
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="bm-source">Source and approval of these benchmarks</Label><Input id="bm-source" value={form.source} maxLength={500} onChange={(e) => set("source", e.target.value)} placeholder="where they come from and who approved them" /></div>
      </div>
      <div className="rounded-lg border bg-muted/30 p-3 text-sm">
        <p className="font-medium">Scoring rule: weighted sum (approved, deterministic)</p>
        <p className="mt-1 text-muted-foreground">Raw score = Σ weight × criterion score. Quantitative criteria take the score of the band their measured value falls in. If you answer Yes above, the CIOS formulas are applied exactly as defined: modifier = 0.70 + 0.30 × (confidence ÷ 100), then final = max(0, raw × modifier − penalty). The calculation happens on the server only; the app never calculates a score.</p>
      </div>
      {info && info.dependencies.length > 0 && (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm"><p className="font-medium">{info.label} depends on unresolved CIOS items</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">{deps.filter((d) => d.context === form.context).map((d) => <li key={d.dep_id}>{d.dep_id}: {d.description}: {d.resolved ? "resolved" : "open"}</li>)}</ul></div>)}
    </div>
  );
}

export function BenchmarkEditor({ form, saved, deps, busy, readOnly, onChange, onClose, onSave }: Props) {
  const [tab, setTab] = useState("criteria");
  const cfg = useMemo(() => formToConfig(form), [form]);
  const problems = useMemo(() => validateBenchmark(cfg), [cfg]);
  const blockers = useMemo(() => (form.context && cfg.adjustments ? blockingDependencies({ context: form.context, adjustments: cfg.adjustments, criteria: cfg.criteria }, deps) : []), [form.context, cfg.adjustments, cfg.criteria, deps]);
  const set = <K extends keyof ConfigForm>(k: K, v: ConfigForm[K]) => onChange({ ...form, [k]: v });
  const setCriteria = (c: CriterionForm[]) => set("criteria", c);
  const info = form.context ? getContext(form.context) : null;
  const canSaveDraft = !!form.context && form.name.trim() !== "" && form.source.trim().length >= 3 && Number.isFinite(cfg.scaleMin) && Number.isFinite(cfg.scaleMax) && cfg.scaleMax > cfg.scaleMin && !!cfg.adjustments;
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>{readOnly ? "View" : form.id ? "Edit draft" : "New draft"}: {info?.label ?? "Pitch benchmark"}</DialogTitle>
          <DialogDescription>Enter the approved criteria, weights and benchmark bands exactly as supplied. Nothing is pre-filled. A draft can be saved unfinished; it must be validated, and every check below must pass, before it can be activated.</DialogDescription></DialogHeader>
        <fieldset disabled={readOnly} className="min-w-0 space-y-4 border-0 p-0">
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList className="grid w-full grid-cols-4"><TabsTrigger value="criteria">Criteria</TabsTrigger><TabsTrigger value="weights">Weights</TabsTrigger><TabsTrigger value="benchmarks">Benchmarks</TabsTrigger><TabsTrigger value="scoring">Scoring</TabsTrigger></TabsList>
            <TabsContent value="criteria"><CriteriaTab form={form} set={setCriteria} /></TabsContent>
            <TabsContent value="weights"><WeightsTab form={form} saved={saved} set={setCriteria} /></TabsContent>
            <TabsContent value="benchmarks"><BenchmarksTab form={form} set={setCriteria} /></TabsContent>
            <TabsContent value="scoring"><ScoringTab form={form} set={set} deps={deps} /></TabsContent>
          </Tabs>
        </fieldset>
        <div className={`rounded-lg border p-3 text-sm ${problems.length || blockers.length ? "border-warning/40 bg-warning/5" : "border-success/40 bg-success/5"}`} data-testid="benchmark-checks" role="status">
          {problems.length || blockers.length ? (
            <><p className="font-medium">Not ready to activate:</p><ul className="list-disc pl-5">{problems.map((p) => <li key={p}>{p}</li>)}{blockers.length > 0 && <li>Unresolved CIOS dependencies: {blockers.join(", ")}</li>}</ul></>
          ) : <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="h-4 w-4 text-success" />All checks pass. Save the draft, then validate it on the server.</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose} disabled={busy}>{readOnly ? "Close" : "Cancel"}</Button>{!readOnly && <Button onClick={() => onSave(form)} disabled={!canSaveDraft || busy}>Save draft</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
