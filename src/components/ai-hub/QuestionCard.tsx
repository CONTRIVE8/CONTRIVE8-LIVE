import {extractSuggestions} from "@/lib/questioning/pilot";
import {CiosEvidence} from "./CiosEvidence";
import {validItem} from "@/lib/cios/pilotEvidence";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, ArrowRight, Check, Loader2, Pencil, RotateCcw, SkipForward, BrainCircuit } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { EVIDENCE_SOURCES } from "@/lib/cios/bands";
import type { EvidenceSourceId } from "@/lib/cios/engine";
import { OTHER_ID, allowsOther, describeAnswer, hasAnyAnswer, hasValue, optionsFor, planNext, pruneHidden, validateAnswer, visibleFields, withKnownAnswers } from "@/lib/questioning/engine";
import type { Answer, AnswerMap, FieldSpec, TaskContext, TaskSpec } from "@/lib/questioning/types";

interface Props {
  suggest?:(story:string)=>Promise<string>;
  spec: TaskSpec; answers: AnswerMap; ctx: TaskContext; request: string;
  /** called when the person moves on, so answers are saved and can be resumed later */
  onAnswers: (a: AnswerMap) => void | Promise<void>;
  onRun: (mode: "full" | "partial") => void;
  running?: boolean; error?: string | null; onRetry?: () => void; onCancel?: () => void;
}

/** One reusable card for every module: shows the next relevant questions, with selectable options and a custom answer, never a fixed form. */
export function QuestionCard({ suggest,spec, answers, ctx, request, onAnswers, onRun, running, error, onRetry, onCancel }: Props) {
  const [suggestions,setSuggestions]=useState<Record<string,string>>({});
  const [thinking,setThinking]=useState(false);
  const known = useMemo(() => withKnownAnswers(spec, answers, ctx, request), [spec, answers, ctx, request]);
  const plan = useMemo(() => planNext(spec, answers, ctx, request), [spec, answers, ctx, request]);
  const [viewStep, setViewStep] = useState<string | null>(null);
  const [draft, setDraft] = useState<AnswerMap>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [editingPrefilled, setEditingPrefilled] = useState<Record<string, boolean>>({});
  const cardRef = useRef<HTMLDivElement>(null);

  const review = plan.complete && viewStep === null;
  const stepId = viewStep ?? plan.batchStepId ?? spec.steps[spec.steps.length - 1].id;
  const stepIndex = spec.steps.findIndex((s) => s.id === stepId);
  const merged = useMemo(() => ({ ...known, ...draft }), [known, draft]);
  const fields = useMemo(() => visibleFields(spec, merged, ctx).filter((f) => f.step === stepId), [spec, merged, ctx, stepId]);

  useEffect(() => { setDraft({}); setErrors({}); setEditingPrefilled({}); }, [stepId]);
  useEffect(() => { cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [stepId, review]);

  const setAns = (id: string, a: Answer | undefined) => { setDraft((d) => { const n = { ...d }; if (a) n[id] = a; else delete n[id]; return n; }); setErrors((e) => { const n = { ...e }; delete n[id]; return n; }); };

  /** validates the visible fields and returns the merged answers, or null when something needs fixing */
  const commit = (fs: FieldSpec[], skipAll = false): AnswerMap | null => {
    const next: AnswerMap = { ...answers }; const errs: Record<string, string> = {};
    for (const f of fs) {
      const cur = draft[f.id] ?? (known[f.id]?.source === "user" ? known[f.id] : undefined);
      const kept = !draft[f.id] && known[f.id] && known[f.id].source !== "user" ? known[f.id] : undefined; // saved or request-derived value the person left as is
      if (skipAll && !f.required) { if (!hasValue(cur) && !kept) next[f.id] = { source: "user", skipped: true }; else if (cur) next[f.id] = cur; continue; }
      const a = cur ?? kept;
      if (!a || (!hasValue(a) && !a.skipped)) { if (f.required) errs[f.id] = "This question is needed for the result."; else next[f.id] = { source: "user", skipped: true }; continue; }
      if (a.skipped) { if (f.required) errs[f.id] = "This question is needed for the result."; else next[f.id] = a; continue; }
      if(a.portfolio?.items.some(i=>!validItem(i)||i.date>new Date().toISOString().slice(0,10))){errs[f.id]="Complete each evidence record with a valid collection date, or remove it.";continue;}
      const e = validateAnswer(f, a);
      if (e) errs[f.id] = e; else next[f.id] = a.source === "user" ? a : { ...a };
    }
    if (Object.keys(errs).length) { setErrors(errs); return null; }
    const { kept, dropped } = pruneHidden(spec, next, ctx);
    if (dropped.length) setNotice(`${dropped.length} answer${dropped.length > 1 ? "s" : ""} no longer applied after your change and ${dropped.length > 1 ? "were" : "was"} removed.`); else setNotice(null);
    return kept;
  };

  const goOn = async (skipAll = false) => {
    const next = commit(fields, skipAll);
    if (!next) return;
    await onAnswers(next);
    setViewStep(null);
  };
  /** a lone single-choice question continues as soon as an option is picked */
  const pickAndContinue = async (f: FieldSpec, a: Answer) => {
    if (fields.length === 1 && f.kind === "single" && !a.optionIds?.includes(OTHER_ID)) {
      const next = { ...answers, [f.id]: a }; const { kept } = pruneHidden(spec, next, ctx);
      await onAnswers(kept); setViewStep(null); setDraft({});
    } else setAns(f.id, a);
  };

  const prevStep = () => { const i = stepIndex - 1; if (i >= 0) setViewStep(spec.steps[i].id); };
  const canPartial = (!suggest || (spec.steps[0].id!=="quick0" && !Object.keys(draft).length)) && hasAnyAnswer(spec, answers, ctx, request) && plan.ready;
  const hasRequiredHere = fields.some((f) => f.required);
  const stepsMeta = plan.steps;
  const doneCount = stepsMeta.filter((s) => s.done).length;

  return (
    <section ref={cardRef} aria-label={`${spec.title}: questions`} className="rounded-lg border bg-card/60 shadow-sm overflow-hidden">
      <header className="flex items-center justify-between gap-3 px-4 py-2.5 border-b bg-muted/30">
        <div className="flex items-center gap-2 min-w-0">
          <BrainCircuit className="h-4 w-4 text-primary shrink-0" aria-hidden />
          <h3 className="text-sm font-medium truncate">{spec.title}</h3>
        </div>
        {plan.showProgress && <span className="text-xs text-muted-foreground shrink-0">Step {Math.max(1, stepIndex + 1)} of {spec.steps.length}</span>}
      </header>
      {plan.showProgress && <Progress value={(doneCount / Math.max(1, stepsMeta.length)) * 100} className="h-0.5 rounded-none" aria-label="Questions answered" />}

      {stepsMeta.length > 1 && (
        <nav aria-label="Sections" className="flex flex-wrap gap-1.5 px-4 pt-3">
          {stepsMeta.map((s) => (
            <button key={s.stepId} type="button" onClick={() => setViewStep(s.stepId)}
              className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                s.stepId === stepId && !review ? "border-primary bg-primary/10 text-primary" : "hover:bg-accent/50 text-muted-foreground")}
              aria-current={s.stepId === stepId && !review ? "step" : undefined}>
              {s.done && !s.skipped && <Check className="h-3 w-3" aria-hidden />}{s.skipped && <SkipForward className="h-3 w-3" aria-hidden />}{s.title}
            </button>
          ))}
        </nav>
      )}

      <div className="px-4 py-4 space-y-4">
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
            <AlertCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" aria-hidden />
            <div className="flex-1"><p>{error}</p><p className="text-xs text-muted-foreground mt-0.5">Your answers are saved.</p></div>
            {onRetry && <Button size="sm" variant="outline" onClick={onRetry} disabled={running}><RotateCcw className="h-3.5 w-3.5 mr-1" />Retry</Button>}
          </div>
        )}
        {suggest && !review && (stepId==="basics"||stepId==="quick3") && merged.problemStory?.text && <div className="space-y-2 text-sm">
          {["customer","beneficiary","payer"].some(k=>!hasValue(merged[k]))&&<Button type="button" variant="outline" size="sm" disabled={thinking} onClick={async()=>{
            setThinking(true);const story=merged.problemStory.text!.slice(0,3000);
            try {const next=extractSuggestions(await suggest(story),story,merged);setSuggestions(next);setNotice(Object.keys(next).length?"Check these excerpts before using them.":"I could not identify the missing roles. Who chooses, benefits and pays?");}
            catch{setNotice("AI suggestions unavailable. You can still enter the roles yourself.");}finally{setThinking(false)}
          }}>{thinking?"Reading…":"Suggest roles from my story"}</Button>}
          {Object.entries(suggestions).map(([k,v])=>!hasValue(merged[k])&&merged.problemStory.text?.includes(v)&&<button type="button" className="block underline" key={k} onClick={()=>{if(stepId==="quick3")void onAnswers({...answers,[k]:{source:"user",text:v}});else setAns(k,{source:"user",text:v})}}>Confirm {k} · {v}</button>)}
          {Object.values(merged).some(a=>/^(many|some|lots|a few|unclear)$/i.test(a.text?.trim()??""))&&<p>Can you name one specific example, or skip this answer if unknown?</p>}
        </div>}
        {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}

        {review ? (
          <ReviewPanel spec={spec} known={known} ctx={ctx} onEdit={(s) => setViewStep(s)} />
        ) : (
          fields.map((f) => (
            <FieldControl key={f.id} f={f} ctx={ctx} all={merged}
              value={draft[f.id] ?? (known[f.id]?.source === "user" ? known[f.id] : undefined)}
              prefilled={!draft[f.id] && known[f.id] && known[f.id].source !== "user" && !editingPrefilled[f.id] ? known[f.id] : undefined}
              error={errors[f.id]} onChange={(a) => pickAndContinue(f, a as Answer)} onClear={() => setAns(f.id, undefined)}
              onEditPrefilled={() => setEditingPrefilled((p) => ({ ...p, [f.id]: true }))} onSkip={() => setAns(f.id, { source: "user", skipped: true })}
              onSubmit={() => goOn()} />
          ))
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-2 px-4 py-3 border-t bg-muted/20">
        {!review && stepIndex > 0 && <Button type="button" variant="ghost" size="sm" onClick={prevStep}><ArrowLeft className="h-3.5 w-3.5 mr-1" />Back</Button>}
        {onCancel && <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={running}>Cancel</Button>}
        <div className="flex-1" />
        {!review && !hasRequiredHere && fields.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => goOn(true)}><SkipForward className="h-3.5 w-3.5 mr-1" />Skip this section</Button>}
        {!review && <Button type="button" size="sm" onClick={() => goOn()}>Continue<ArrowRight className="h-3.5 w-3.5 ml-1" /></Button>}
        {!review && spec.engine !== "llm" && canPartial && !plan.complete && <Button type="button" variant="outline" size="sm" onClick={() => onRun("partial")} disabled={running}>{running && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}Calculate with what I have</Button>}
        {!review && spec.engine === "llm" && !plan.complete && <Button type="button" variant="outline" size="sm" onClick={() => onRun("partial")} disabled={running}>{running && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}Answer now with assumptions</Button>}
        {review && <Button type="button" size="sm" onClick={() => onRun("full")} disabled={running || !plan.ready}>{running ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <BrainCircuit className="h-3.5 w-3.5 mr-1" />}{spec.engine === "llm" ? "Continue" : "Calculate"}</Button>}
      </footer>
      {spec.engine !== "llm" && !plan.ready && (
        <p className="px-4 pb-3 text-xs text-muted-foreground">Needed before CONTRIVE8 can calculate: {plan.missingRequired.map((f) => f.label).join("; ")}. It will not guess these.</p>
      )}
      {spec.partialNote && !review && <p className="px-4 pb-3 text-xs text-muted-foreground">{spec.partialNote}</p>}
    </section>
  );
}

function ReviewPanel({ spec, known, ctx, onEdit }: { spec: TaskSpec; known: AnswerMap; ctx: TaskContext; onEdit: (stepId: string) => void }) {
  const vis = visibleFields(spec, known, ctx);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Ready. Check your answers, or edit any section.</p>
      {spec.steps.map((s) => {
        const fs = vis.filter((f) => f.step === s.id);
        if (!fs.length) return null;
        return (
          <div key={s.id} className="rounded-lg border p-3">
            <div className="flex items-center justify-between mb-1.5"><span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{s.title}</span>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => onEdit(s.id)}><Pencil className="h-3 w-3 mr-1" />Edit</Button></div>
            <dl className="space-y-1">{fs.map((f) => (
              <div key={f.id} className="flex gap-2 text-sm"><dt className="text-muted-foreground flex-1 min-w-0">{f.label}</dt><dd className={cn("font-medium text-right max-w-[50%] break-words", !hasValue(known[f.id]) && "text-muted-foreground font-normal")}>{hasValue(known[f.id]) ? describeAnswer(f, known[f.id], ctx, known) : known[f.id]?.skipped ? "Skipped" : "-"}</dd></div>
            ))}</dl>
          </div>
        );
      })}
    </div>
  );
}

interface FieldProps {
  f: FieldSpec; ctx: TaskContext; all: AnswerMap; value?: Answer; prefilled?: Answer; error?: string;
  onChange: (a: Answer) => void; onClear: () => void; onEditPrefilled: () => void; onSkip: () => void; onSubmit: () => void;
}
function FieldControl({ f, ctx, all, value, prefilled, error, onChange, onClear, onEditPrefilled, onSkip, onSubmit }: FieldProps) {
  const labelId = `q-${f.id}`; const errId = `${labelId}-err`;
  const opts = optionsFor(f, all, ctx);

  if (f.id==="portfolio") return <><CiosEvidence workspaceId={ctx.workspaceId} value={value?.portfolio??{items:[]}} onChange={portfolio=>onChange({source:"user",text:portfolio.items.length+" evidence records",portfolio})}/>{error&&<p role="alert">{error}</p>}</>;
  if (prefilled) {
    return (
      <div className="flex items-start gap-2 rounded-lg bg-muted/40 px-3 py-2 text-sm">
        <Check className="h-4 w-4 text-success mt-0.5 shrink-0" aria-hidden />
        <div className="flex-1 min-w-0"><p className="text-xs text-muted-foreground">{f.label}</p><p className="break-words">{describeAnswer(f, prefilled, ctx, all)}</p>
          <p className="text-[11px] text-muted-foreground">{prefilled.source === "saved" ? "From your saved startup details" : "From your message"}</p></div>
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onEditPrefilled}>Change</Button>
      </div>
    );
  }
  if (value?.skipped) {
    return <div className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-sm"><span className="text-muted-foreground">{f.label} <em>(skipped)</em></span><Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onClear}>Answer</Button></div>;
  }

  const selected = value?.optionIds ?? [];
  const toggle = (id: string) => {
    if (f.kind === "single") onChange({ source: "user", optionIds: [id], text: id === OTHER_ID ? value?.text : undefined });
    else { const has = selected.includes(id); const ids = has ? selected.filter((x) => x !== id) : [...selected, id]; onChange({ source: "user", optionIds: ids, text: value?.text }); }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label id={labelId} htmlFor={f.kind === "single" || f.kind === "multi" ? undefined : `${labelId}-input`} className="text-sm font-medium">{f.label}{f.required && <span className="text-destructive" aria-hidden> *</span>}</label>
        {!f.required && <button type="button" onClick={onSkip} className="text-xs text-muted-foreground hover:text-foreground underline-offset-2 hover:underline shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">Skip</button>}
      </div>
      {f.why && <p className="text-xs text-muted-foreground">{f.why}</p>}

      {(f.kind === "single" || f.kind === "multi") && (
        <div role={f.kind === "single" ? "radiogroup" : "group"} aria-labelledby={labelId} aria-describedby={error ? errId : undefined} className="flex flex-wrap gap-1.5">
          {opts.map((o) => {
            const on = selected.includes(o.id);
            return <button key={o.id} type="button" role={f.kind === "single" ? "radio" : "checkbox"} aria-checked={on} onClick={() => toggle(o.id)}
              className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", on ? "border-primary bg-primary/10 text-primary font-medium" : "hover:bg-accent/50")}>{o.label}</button>;
          })}
          {allowsOther(f) && (
            <button type="button" role={f.kind === "single" ? "radio" : "checkbox"} aria-checked={selected.includes(OTHER_ID)} onClick={() => toggle(OTHER_ID)}
              className={cn("rounded-full border border-dashed px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", selected.includes(OTHER_ID) ? "border-primary bg-primary/10 text-primary font-medium" : "hover:bg-accent/50 text-muted-foreground")}>Other / Something else</button>
          )}
        </div>
      )}
      {(f.kind === "single" || f.kind === "multi") && selected.includes(OTHER_ID) && (
        <Input autoFocus value={value?.text ?? ""} onChange={(e) => onChange({ source: "user", optionIds: selected, text: e.target.value })} aria-label={`${f.label} (your own answer)`} placeholder="Describe it in your own words" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSubmit(); } }} />
      )}
      {f.kind === "text" && <Input id={`${labelId}-input`} value={value?.text ?? ""} placeholder={f.placeholder} aria-invalid={!!error} aria-describedby={error ? errId : undefined} onChange={(e) => onChange({ source: "user", text: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSubmit(); } }} />}
      {f.kind === "textarea" && <Textarea id={`${labelId}-input`} value={value?.text ?? ""} placeholder={f.placeholder} rows={3} aria-invalid={!!error} aria-describedby={error ? errId : undefined} className="resize-y max-h-60" onChange={(e) => onChange({ source: "user", text: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit(); } }} />}
      {(f.kind === "number" || f.kind === "currency" || f.kind === "percent") && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44">
            {f.kind === "currency" && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden>Rs</span>}
            <Input id={`${labelId}-input`} type="number" inputMode="decimal" step="any" min={f.min} max={f.max} value={value?.number ?? ""} placeholder={f.placeholder} aria-invalid={!!error} aria-describedby={error ? errId : undefined}
              className={cn(f.kind === "currency" && "pl-9", f.kind === "percent" && "pr-8")}
              onChange={(e) => { const raw = e.target.value; if (raw === "") onClear(); else onChange({ source: "user", number: Number(raw), evidence: value?.evidence }); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSubmit(); } }} />
            {f.kind === "percent" && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden>%</span>}
          </div>
          {f.evidence && typeof value?.number === "number" && (
            <Select value={value.evidence ?? "founder_claim"} onValueChange={(v) => onChange({ ...value, evidence: v as EvidenceSourceId })}>
              <SelectTrigger className="h-9 w-52 text-xs" aria-label="Where does this number come from?"><SelectValue /></SelectTrigger>
              <SelectContent>{EVIDENCE_SOURCES.map((s) => <SelectItem key={s.id} value={s.id} className="text-xs">{s.label}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </div>
      )}
      {error && <p id={errId} role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
