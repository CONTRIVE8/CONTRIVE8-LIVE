import { AlertTriangle, CheckCircle2, CircleDashed, Lock, ShieldAlert, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  bandsFor, beforeAfter, categoryLabel, compareEvaluations, contextLabel, enabledCriteria, fmtScore, getContext, pct, stageLabel, toComparable, PENDING_MESSAGE, UNAVAILABLE_MESSAGE, PITCH_ENGINE_VERSION,
  CATEGORIES, ciosRequirements, sourceOf, SOURCE_LABELS, type CiosEvidence, type CriterionSource, type BenchmarkConfig, type PitchEvaluationRow, type PitchContextInfoLike, type Stage,
} from "@/lib/pitchStudio";
import { Link } from "react-router-dom";

export const PENDING_TEXT = PENDING_MESSAGE;
export const UNAVAILABLE_TEXT = UNAVAILABLE_MESSAGE;

/** Says where a score comes from: the canonical CIOS engine, or the administrator's Pitch Studio rubric (assessed by the AI). */
export function SourceBadge({ source }: { source: CriterionSource | undefined }) {
  const k: CriterionSource = source === "cios" ? "cios" : "pitch";
  return <Badge variant={k === "cios" ? "secondary" : "outline"} className="gap-1 text-[10px]" title={SOURCE_LABELS[k].blurb} data-testid={`source-${k}`}>{k === "cios" ? <ShieldCheck className="h-3 w-3" aria-hidden /> : null}{SOURCE_LABELS[k].label}</Badge>;
}

/** What the CIOS layer must supply before this benchmark can score, taken from the student's own saved CIOS evaluation. Read-only; nothing is calculated here. */
export function CiosStatusPanel({ config, evidence, loading, linked }: { config: BenchmarkConfig; evidence: CiosEvidence | null; loading: boolean; linked: boolean }) {
  const need = ciosRequirements(config, evidence);
  if (!need.required) return null;
  const used = enabledCriteria(config).filter((c) => sourceOf(c) === "cios");
  return (
    <Card className={need.ok ? "border-success/40 bg-success/5" : "border-warning/40 bg-warning/5"} data-testid="cios-status">
      <CardHeader className="pb-2"><CardTitle className="flex flex-wrap items-center gap-2 text-base">{need.ok ? <ShieldCheck className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}Your CIOS evaluation
        {evidence && <Badge variant="secondary">{evidence.formulaVersion}</Badge>}</CardTitle>
        <CardDescription>{used.length ? `${used.map((c) => c.name).join(", ")} ${used.length === 1 ? "is" : "are"} scored by the CIOS engine from your saved CIOS evaluation, not by the AI and not by the administrator's weights table.` : "This benchmark applies CIOS adjustments taken from your saved CIOS evaluation."}</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        {loading ? <p className="text-muted-foreground">Checking your saved CIOS evaluation…</p>
          : !linked ? <p>Link the idea you ran Startup Intelligence (CIOS) for, in the previous step, so its saved evaluation can be used.</p>
          : need.ok ? <p>Ready. Using the CIOS evaluation from {evidence ? new Date(evidence.evaluatedAt).toLocaleDateString() : "—"} ({evidence?.framework ?? "framework"}).{evidence && evidence.stale.length > 0 ? ` Note: ${evidence.stale.join(" ")}` : ""}</p>
          : <><p className="font-medium">An evaluation cannot be run yet. No score is produced until this is resolved:</p>
            <ul className="list-disc pl-5">{need.missing.map((m) => <li key={m.id}><b>{m.name}</b>: {m.reason}</li>)}</ul>
            <Link to="/dashboard/ai/market" className="inline-block text-primary underline-offset-2 hover:underline">Open Startup Intelligence (CIOS)</Link></>}
      </CardContent>
    </Card>
  );
}

/** One evaluation context. A context with no active benchmark configuration says so plainly, cannot be chosen, and shows no score or weight. */
export function ContextCard({ info, config, selected, onSelect }: { info: PitchContextInfoLike; config?: BenchmarkConfig; selected: boolean; onSelect: () => void }) {
  const on = !!config;
  return (
    <button type="button" onClick={onSelect} disabled={!on} aria-pressed={selected} data-testid={`context-${info.id}`}
      className={`text-left rounded-md border p-4 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-80 ${selected ? "border-primary bg-primary/5 shadow-sm" : on ? "hover:border-primary/50 hover:bg-muted/40" : "bg-muted/20"}`}>
      <div className="flex items-start justify-between gap-2">
        <div><p className="font-semibold leading-tight">{info.label}</p><p className="text-xs text-muted-foreground">{info.short}</p></div>
        {on ? <Badge variant="secondary" className="shrink-0 gap-1"><ShieldCheck className="h-3 w-3" />{config!.version}</Badge>
          : <Badge variant="outline" className="shrink-0 gap-1 border-warning/60 text-warning "><CircleDashed className="h-3 w-3" />Unavailable</Badge>}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">{info.purpose}</p>
      <p className="mt-2 text-xs text-muted-foreground">{on ? `${enabledCriteria(config!).length} criteria · scored ${config!.scaleMin} to ${config!.scaleMax}` : UNAVAILABLE_TEXT}</p>
    </button>
  );
}

/** Shown when no context can be evaluated, or the chosen one has no active configuration. No fallback score is ever offered. */
export function UnavailablePanel({ label }: { label?: string }) {
  return (
    <Card className="border-warning/40 bg-warning/5" data-testid="pending-panel">
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Lock className="h-4 w-4" />{label ? `${label}: evaluation unavailable` : "Evaluation unavailable"}</CardTitle>
        <CardDescription>{UNAVAILABLE_TEXT}</CardDescription></CardHeader>
      <CardContent className="text-sm text-muted-foreground">No score, weight or rating is produced until the administrator activates a validated benchmark configuration for this evaluation type.</CardContent>
    </Card>
  );
}

/** The active benchmark configuration, read-only, before the evaluation runs. Everything shown comes from the backend. */
export function BenchmarkPanel({ config, stage }: { config: BenchmarkConfig; stage: Stage | null }) {
  const criteria = enabledCriteria(config);
  return (
    <Card data-testid="rubric-panel">
      <CardHeader className="pb-2"><CardTitle className="flex flex-wrap items-center gap-2 text-base"><ShieldCheck className="h-4 w-4" />{config.name}<Badge variant="secondary">{config.version}</Badge></CardTitle>
        <CardDescription>Scored {config.scaleMin} to {config.scaleMax} · stage: {stageLabel(stage)} · source: {config.source}. Read-only; an administrator maintains it.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {CATEGORIES.map((cat) => {
          const rows = criteria.filter((c) => c.category === cat.id);
          if (!rows.length) return null;
          return (
            <div key={cat.id}><h4 className="mb-1 text-sm font-semibold">{cat.label} <span className="font-normal text-muted-foreground">· {cat.blurb}</span></h4>
              <div className="space-y-2">{rows.map((c) => {
                const found = bandsFor(c, stage);
                return (
                  <details key={c.id} className="rounded-lg border p-3 text-sm">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2"><span className="font-medium">{c.name}</span><Badge variant="outline" className="tabular-nums">{pct(c.weight)}</Badge>
                      <SourceBadge source={sourceOf(c)} />{c.dimension && <Badge variant="secondary" className="capitalize">CIOS {c.dimension}</Badge>}<span className="basis-full text-muted-foreground sm:basis-auto sm:flex-1">{c.description}</span></summary>
                    {sourceOf(c) === "cios" && <p className="mt-2 text-xs text-muted-foreground">{SOURCE_LABELS.cios.blurb} The levels below only describe the score.</p>}
                    {c.evidenceRequirements && <p className="mt-2"><span className="font-medium">Evidence expected: </span>{c.evidenceRequirements}</p>}
                    {c.type === "quantitative" && c.metric?.name && <p className="mt-1"><span className="font-medium">Measured by: </span>{c.metric.name}{c.metric.unit ? ` (${c.metric.unit})` : ""}</p>}
                    {found && !found.bands.length ? <p className="mt-2 text-xs text-muted-foreground">Scored from {c.dimension && sourceOf(c) === "cios" ? "your CIOS evaluation" : "the evidence in your pitch"} on a scale of {config.scaleMin} to {config.scaleMax}; no performance levels are defined for this criterion.</p>
                      : found ? <ul className="mt-2 grid gap-1 sm:grid-cols-2">{found.bands.map((b) => <li key={b.label} className="rounded border px-2 py-1 text-xs"><b>{b.label}</b> · {b.min}–{b.max}{b.description ? ` · ${b.description}` : ""}</li>)}</ul>
                      : <p className="mt-2 text-xs text-warning ">No benchmark is defined for the {stageLabel(stage)} stage.</p>}
                  </details>);
              })}</div></div>);
        })}
        <p className="text-xs text-muted-foreground">
          Adjustments: {config.adjustments.confidenceModifier || config.adjustments.realityPenalty
            ? [config.adjustments.confidenceModifier && "CIOS confidence modifier", config.adjustments.realityPenalty && "CIOS reality penalty"].filter(Boolean).join(" and ") : "none (the score is the weighted sum)"}.
          The AI assesses only the Pitch Studio rubric criteria; CIOS-scored criteria use your saved CIOS evaluation. The weights and the arithmetic are applied by the server, not by the AI.
        </p>
      </CardContent>
    </Card>
  );
}

const List = ({ title, items, tone }: { title: string; items: string[]; tone?: "good" | "warn" }) => items.length === 0 ? null : (
  <div><h4 className="mb-1 text-sm font-semibold">{title}</h4>
    <ul className={`list-disc space-y-1 pl-5 text-sm ${tone === "good" ? "marker:text-success" : tone === "warn" ? "marker:text-warning" : ""}`}>{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
);

const isPending = (s: string | null) => s === "rubric_pending" || s === "benchmark_pending";

/** Both layers' versions, recorded when the evaluation ran, and which rules came from where. They never change afterwards. */
export function VersionsUsed({ e }: { e: PitchEvaluationRow }) {
  const cios = e.criteria_results.filter((c) => c.source === "cios"); const rubric = e.criteria_results.filter((c) => c.source !== "cios");
  const snap = e.cios_snapshot;
  return (
    <Card data-testid="versions-used"><CardHeader className="pb-2"><CardTitle className="text-base">Versions and rule sources</CardTitle>
      <CardDescription>Recorded when this evaluation ran. Changing either configuration later does not change this result.</CardDescription></CardHeader>
      <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-lg border p-3"><p className="flex items-center gap-2 font-medium"><SourceBadge source="pitch" />Administrator-approved configuration</p>
          <p className="mt-1 text-muted-foreground">Pitch Studio benchmark <b className="text-foreground">{e.benchmark_version ?? "—"}</b> · engine {e.engine_version}</p>
          <p className="mt-1 text-muted-foreground">{rubric.length ? `Rules: ${rubric.map((c) => c.name).join(", ")}; the criteria weights; the performance bands.` : "Rules: the criteria weights and the performance bands."}</p></div>
        <div className="rounded-lg border p-3"><p className="flex items-center gap-2 font-medium"><SourceBadge source="cios" />CIOS Final</p>
          {e.cios_formula_version ? <>
            <p className="mt-1 text-muted-foreground">Formula <b className="text-foreground">{e.cios_formula_version}</b> · benchmarks <b className="text-foreground">{e.cios_benchmark_version ?? "—"}</b>{e.cios_framework_version ? ` · framework ${e.cios_framework_version}` : ""}</p>
            <p className="mt-1 text-muted-foreground">{snap?.evaluatedAt ? `From your CIOS evaluation of ${new Date(snap.evaluatedAt).toLocaleDateString()}. ` : ""}{cios.length ? `Scored by CIOS: ${cios.map((c) => c.name).join(", ")}.` : "Adjustments only."}</p>
            {snap?.stale && snap.stale.length > 0 && <p className="mt-1 text-warning ">It may be out of date: {snap.stale.join(" ")}</p>}</>
            : <p className="mt-1 text-muted-foreground">No CIOS value was used in this evaluation.</p>}</div>
      </CardContent></Card>
  );
}

/** A finished evaluation. If it has no score, that is the headline. A missing number is never shown as 0. */
export function ResultView({ e }: { e: PitchEvaluationRow }) {
  const info = getContext(e.context);
  const q = e.qualitative;
  const snap = e.benchmark_snapshot;
  return (
    <div className="space-y-4" data-testid="result-view">
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center gap-2"><CardTitle className="text-lg">{contextLabel(e.context)}</CardTitle>{e.stage && <Badge variant="outline">{stageLabel(e.stage)}</Badge>}</div>
          <CardDescription>{e.pitch_title ? `“${e.pitch_title}” · ` : ""}Evaluated {new Date(e.created_at).toLocaleString()} · {e.benchmark_version ? `benchmark ${e.benchmark_version}` : "no benchmark"} · engine {e.engine_version}</CardDescription>
        </CardHeader>
        <CardContent>
          {e.score_status === "scored" && snap ? (
            <div className="space-y-4" data-testid="score-block">
              <div className="flex flex-wrap items-end gap-6">
                <div><p className="text-xs uppercase tracking-wide text-muted-foreground">Overall score</p><p className="text-4xl font-bold tabular-nums">{fmtScore(e.final_score)}<span className="text-base font-normal text-muted-foreground"> / {snap.scaleMax}</span></p></div>
                {e.adjusted_score != null && <div><p className="text-xs uppercase tracking-wide text-muted-foreground">Raw weighted score</p><p className="text-xl font-semibold tabular-nums">{fmtScore(e.raw_score)}</p>
                  <p className="text-xs text-muted-foreground">{e.confidence_modifier != null ? `× confidence modifier ${fmtScore(e.confidence_modifier)}` : ""}{e.reality_penalty != null ? ` − reality penalty ${fmtScore(e.reality_penalty)}` : ""}</p></div>}
              </div>
              {e.category_scores.length > 0 && (
                <div className="grid gap-3 sm:grid-cols-2" data-testid="category-scores">{e.category_scores.map((c) => (
                  <div key={c.category} className="rounded-lg border p-3"><p className="text-xs uppercase tracking-wide text-muted-foreground">{c.category === "startup_quality" ? "Startup Quality Score" : "Pitch Presentation Quality Score"}</p>
                    <p className="text-2xl font-semibold tabular-nums">{fmtScore(c.score)}<span className="text-sm font-normal text-muted-foreground"> / {snap.scaleMax}</span></p>
                    <p className="text-xs text-muted-foreground">{pct(c.weight)} of the overall score</p></div>))}</div>)}
            </div>
          ) : isPending(e.score_status) ? (
            <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm" data-testid="pending-result"><Lock className="mt-0.5 h-4 w-4 shrink-0" />
              <div><p className="font-medium">{PENDING_TEXT}</p><p className="text-muted-foreground">No benchmark configuration was active for this context, so no score was generated.</p></div></div>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm" data-testid="withheld-result"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div><p className="font-medium">Score withheld</p><ul className="list-disc pl-5 text-muted-foreground">{(e.reasons.length ? e.reasons : ["The evaluation was incomplete."]).map((r, i) => <li key={i}>{r}</li>)}</ul></div></div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">This is an AI-generated opinion, not a prediction of any investor, mentor or competition outcome. The scores shown were calculated on the server with benchmark {e.benchmark_version ?? "—"} and stay as they are even if an administrator later changes the benchmarks. Scores from different contexts use different benchmarks and are not comparable.</p>
        </CardContent>
      </Card>

      {e.status === "completed" && <VersionsUsed e={e} />}

      {e.criteria_results.length > 0 && (
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">Criteria</CardTitle></CardHeader><CardContent className="space-y-4">
          <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Criterion</TableHead><TableHead className="text-right">Score</TableHead><TableHead>Benchmark achieved</TableHead><TableHead className="text-right">Weight applied</TableHead><TableHead className="text-right">Contribution</TableHead></TableRow></TableHeader>
            <TableBody>{e.criteria_results.map((c) => (
              <TableRow key={c.id}><TableCell className="font-medium">{c.name}<span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs font-normal text-muted-foreground">{c.category && categoryLabel(c.category)}<SourceBadge source={c.source} /></span></TableCell>
                <TableCell className="text-right tabular-nums">{c.score != null ? fmtScore(c.score) : <span className="text-warning ">{c.status === "insufficient_evidence" ? "Not enough evidence" : c.status === "invalid" ? "Invalid" : "Not assessed"}</span>}</TableCell>
                <TableCell>{c.band ? <span><Badge variant="outline">{c.band.label}</Badge> <span className="text-xs text-muted-foreground">{c.band.min}–{c.band.max}</span></span> : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{pct(c.weight)}</TableCell><TableCell className="text-right tabular-nums">{c.contribution != null ? fmtScore(c.contribution) : "—"}</TableCell></TableRow>))}</TableBody></Table></div>
          {e.criteria_results.map((c) => (
            <div key={c.id} className="rounded-lg border p-3 text-sm"><p className="font-semibold">{c.name}</p>
              {c.metricValue != null && <p className="mt-1 text-muted-foreground">Measured {c.metricName ?? "value"}: <b>{c.metricValue}</b></p>}
              {c.band?.description && <p className="mt-1 text-muted-foreground">{c.band.label}: {c.band.description}</p>}
              {c.explanation && <p className="mt-1 text-muted-foreground">{c.explanation}</p>}
              {c.band?.guidance && <p className="mt-1"><span className="font-medium">To reach the next level: </span>{c.band.guidance}</p>}
              {c.evidence.length > 0 && <ul className="mt-2 space-y-1">{c.evidence.map((ev, i) => (
                <li key={i} className="flex gap-2">{ev.verified ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-label="quote found in the pitch" /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-label="quote not found in the pitch" />}
                  <span>{ev.quote ? <q className="italic">{ev.quote}</q> : null} {ev.note}{!ev.verified && ev.quote ? <span className="text-warning "> (not found word for word in the pitch)</span> : null}</span></li>))}</ul>}
              <div className="mt-2 grid gap-3 sm:grid-cols-2"><List title="Gaps" items={c.gaps} tone="warn" /><List title="Recommendations" items={c.recommendations} tone="good" /></div>
            </div>))}
        </CardContent></Card>
      )}

      {q && (
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">Written evaluation</CardTitle></CardHeader><CardContent className="space-y-4">
          <div><h4 className="mb-1 text-sm font-semibold">Executive assessment</h4><p className="text-sm">{q.executiveAssessment}</p></div>
          {q.readinessAssessment && <div><h4 className="mb-1 text-sm font-semibold">Readiness for {info?.label ?? "this context"}</h4><p className="text-sm">{q.readinessAssessment}</p></div>}
          <div className="grid gap-4 sm:grid-cols-2"><List title="Strengths" items={q.strengths} tone="good" /><List title="Weaknesses" items={q.weaknesses} tone="warn" /></div>
          <div className="grid gap-4 sm:grid-cols-2"><List title="Missing evidence" items={q.missingInformation} tone="warn" /><List title="Unsupported claims" items={q.unsupportedClaims} tone="warn" /></div>
          <List title="Assumptions (not verified)" items={q.assumptions} />
          <List title={`What ${info?.label ?? "the evaluator"} is likely to object to`} items={q.evaluatorObjections} />
          <List title="Priority improvements" items={q.priorityImprovements} tone="good" />
          {q.recommendedChanges.length > 0 && <div><h4 className="mb-1 text-sm font-semibold">Recommended changes to the pitch</h4>
            <ul className="space-y-2 text-sm">{q.recommendedChanges.map((c, i) => <li key={i} className="rounded-md bg-muted/50 p-2">{c.section && <span className="font-medium">{c.section}: </span>}{c.suggestion}</li>)}</ul></div>}
        </CardContent></Card>
      )}
    </div>
  );
}

/** Side-by-side comparison. A difference is shown only for scored results on the same scale; it is called controlled only when the benchmark version is unchanged. */
export function CompareView({ a, b, reevaluation }: { a: PitchEvaluationRow; b: PitchEvaluationRow; reevaluation?: boolean }) {
  const c = compareEvaluations(toComparable(a), toComparable(b));
  const ba = c.comparable && reevaluation && a.qualitative && b.qualitative
    ? beforeAfter(c, { weaknesses: a.qualitative.weaknesses, missingInformation: a.qualitative.missingInformation }, { weaknesses: b.qualitative.weaknesses, missingInformation: b.qualitative.missingInformation }) : null;
  return (
    <Card data-testid="compare-view"><CardHeader className="pb-2"><CardTitle className="text-base">{reevaluation ? "Original vs improved" : "Comparison"}</CardTitle>
      <CardDescription>{contextLabel(a.context)} · {new Date(a.created_at).toLocaleDateString()} ({a.benchmark_version ?? "—"}) → {contextLabel(b.context)} · {new Date(b.created_at).toLocaleDateString()} ({b.benchmark_version ?? "—"})</CardDescription></CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!c.comparable ? (
          <div className="flex gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3" data-testid="not-comparable"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><p>{c.reason}</p></div>
        ) : (
          <>
            {!c.controlled && (
              <div className="flex gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3" data-testid="caveats"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div><p className="font-medium">Not a controlled comparison</p><ul className="list-disc pl-5">{c.caveats.map((x) => <li key={x}>{x}</li>)}</ul></div></div>)}
            <p>Overall: <span className="font-semibold tabular-nums">{fmtScore(a.final_score)}</span> → <span className="font-semibold tabular-nums">{fmtScore(b.final_score)}</span>
              {" "}(<span data-testid="overall-delta" className={`tabular-nums ${c.overallDelta! > 0 ? "text-success" : c.overallDelta! < 0 ? "text-destructive" : ""}`}>{c.overallDelta! > 0 ? "+" : ""}{fmtScore(c.overallDelta)}</span>){c.controlled ? <> on the same benchmark ({a.benchmark_version}).</> : "."}</p>
            <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Criterion</TableHead><TableHead className="text-right">Before</TableHead><TableHead className="text-right">After</TableHead><TableHead className="text-right">Change</TableHead></TableRow></TableHeader>
              <TableBody>{c.criteria.map((r) => <TableRow key={r.id}><TableCell>{r.name}</TableCell><TableCell className="text-right tabular-nums">{fmtScore(r.a)}</TableCell><TableCell className="text-right tabular-nums">{fmtScore(r.b)}</TableCell>
                <TableCell className="text-right tabular-nums">{r.delta == null ? "—" : `${r.delta > 0 ? "+" : ""}${fmtScore(r.delta)}`}</TableCell></TableRow>)}</TableBody></Table></div>
            {ba && (
              <div className="grid gap-3 sm:grid-cols-2" data-testid="before-after">
                <List title="Improved criteria" items={ba.improved.map((x) => `${x.name} (+${fmtScore(x.delta)})`)} tone="good" />
                <List title="Criteria that went down" items={ba.declined.map((x) => `${x.name} (${fmtScore(x.delta)})`)} tone="warn" />
                <List title="Weaknesses still present" items={ba.remainingWeaknesses} tone="warn" />
                <List title="New gaps found" items={ba.newGaps} tone="warn" />
              </div>)}
          </>
        )}
        <p className="text-xs text-muted-foreground">Engine {PITCH_ENGINE_VERSION}. A score change reflects the AI's reading of a different pitch text; it is an opinion, not a measurement, and an improved pitch is never guaranteed a higher score.</p>
      </CardContent></Card>
  );
}
