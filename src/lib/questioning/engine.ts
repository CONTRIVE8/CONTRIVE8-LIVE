// The adaptive questioning engine. Pure functions only: given a task spec, the answers so far and the saved context, decide what
// (if anything) still has to be asked. It never invents a value; a question that is skipped stays unanswered.
import type { Answer, AnswerMap, FieldSpec, Option, TaskContext, TaskSpec } from "./types";

export const OTHER_ID = "__other";

export function optionsFor(f: FieldSpec, a: AnswerMap, ctx: TaskContext): Option[] {
  if (!f.options) return [];
  return typeof f.options === "function" ? f.options(a, ctx) : f.options;
}
export const allowsOther = (f: FieldSpec) => (f.kind === "single" || f.kind === "multi") && f.allowOther !== false;

/** Answers coming from saved records and the original message fill gaps; anything the user has typed wins. */
export function withKnownAnswers(spec: TaskSpec, answers: AnswerMap, ctx: TaskContext, request?: string): AnswerMap {
  const out: AnswerMap = { ...answers };
  const seeded = request ? seedText(request) : "";
  for (const f of spec.fields) {
    if (out[f.id]) continue;
    const pre = f.prefill?.(ctx);
    if (pre && hasValue({ source: "saved", ...pre } as Answer)) { out[f.id] = { source: "saved", ...pre } as Answer; continue; }
    if (f.seedFromRequest && seeded.length >= 25) out[f.id] = { source: "request", text: seeded };
  }
  return out;
}

/** The request without a leading instruction such as "Validate my idea:" */
export function seedText(request: string): string {
  return request.replace(/^\s*[\w\s'&-]{3,40}:\s*/, "").trim();
}

export function hasValue(a: Answer | undefined): boolean {
  if (!a || a.skipped) return false;
  return (a.optionIds?.length ?? 0) > 0 || !!a.text?.trim() || (typeof a.number === "number" && Number.isFinite(a.number));
}

export function visibleFields(spec: TaskSpec, answers: AnswerMap, ctx: TaskContext): FieldSpec[] {
  return spec.fields.filter((f) => (f.visible ? f.visible(answers, ctx) : true));
}

export function validateAnswer(f: FieldSpec, a: Answer | undefined): string | null {
  if (!a || a.skipped) return f.required ? "This question is needed for the result." : null;
  if (f.kind === "single" || f.kind === "multi") {
    const ids = a.optionIds ?? [];
    const usesOther = ids.includes(OTHER_ID);
    if (!ids.length) return "Choose an option or describe your own.";
    if (f.kind === "single" && ids.length > 1) return "Choose one option.";
    if (usesOther && !a.text?.trim()) return "Describe your answer in the box.";
    return null;
  }
  if (f.kind === "text" || f.kind === "textarea") {
    if (!a.text?.trim()) return "Please write an answer.";
    return null;
  }
  if (typeof a.number !== "number" || !Number.isFinite(a.number)) return "Enter a number.";
  if (f.integer && !Number.isInteger(a.number)) return "Use a whole number.";
  if (f.min != null && a.number < f.min) return `Must be at least ${f.min}.`;
  if (f.max != null && a.number > f.max) return `Must be at most ${f.max}.`;
  return null;
}

export interface StepProgress { stepId: string; title: string; done: boolean; skipped: boolean; fieldCount: number }
export interface Plan {
  /** required questions still unanswered */
  missingRequired: FieldSpec[];
  /** unanswered visible questions of the first step that still has any (what the card shows next) */
  batch: FieldSpec[];
  batchStepId: string | null;
  /** can the engine run with what it has */
  ready: boolean;
  /** every visible question is answered or skipped */
  complete: boolean;
  steps: StepProgress[];
  /** progress is only worth showing for a genuinely multi-step flow */
  showProgress: boolean;
}

const isHandled = (a: Answer | undefined) => !!a && (a.skipped || hasValue(a));

export function planNext(spec: TaskSpec, rawAnswers: AnswerMap, ctx: TaskContext, request?: string): Plan {
  const answers = withKnownAnswers(spec, rawAnswers, ctx, request);
  const vis = visibleFields(spec, answers, ctx);
  const missingRequired = vis.filter((f) => f.required && !hasValue(answers[f.id]));
  const pending = vis.filter((f) => !isHandled(answers[f.id]));
  const steps: StepProgress[] = spec.steps.map((s) => {
    const inStep = vis.filter((f) => f.step === s.id);
    return {
      stepId: s.id, title: s.title, fieldCount: inStep.length,
      done: inStep.length > 0 && inStep.every((f) => isHandled(answers[f.id])),
      skipped: inStep.length > 0 && inStep.every((f) => answers[f.id]?.skipped),
    };
  }).filter((s) => s.fieldCount > 0);
  const firstStep = spec.steps.find((s) => pending.some((f) => f.step === s.id));
  const batch = firstStep ? pending.filter((f) => f.step === firstStep.id) : [];
  // Within a step, a follow-up that depends on an unanswered question appears only after that answer, because `visible` hides it.
  return {
    missingRequired, batch, batchStepId: firstStep?.id ?? null,
    ready: missingRequired.length === 0, complete: pending.length === 0, steps,
    showProgress: steps.length > 1 && steps.filter((s) => !s.done).length > 1,
  };
}

/** At least one real answer exists, so a partial run has something to work with. */
export function hasAnyAnswer(spec: TaskSpec, answers: AnswerMap, ctx: TaskContext, request?: string): boolean {
  const all = withKnownAnswers(spec, answers, ctx, request);
  return visibleFields(spec, all, ctx).some((f) => hasValue(all[f.id]));
}

/** Drop answers to questions that are no longer shown (e.g. the user changed an earlier choice). Kept as a separate step so edits never lose data silently. */
export function pruneHidden(spec: TaskSpec, answers: AnswerMap, ctx: TaskContext): { kept: AnswerMap; dropped: string[] } {
  const vis = new Set(visibleFields(spec, answers, ctx).map((f) => f.id));
  const kept: AnswerMap = {}; const dropped: string[] = [];
  for (const [k, v] of Object.entries(answers)) { if (vis.has(k)) kept[k] = v; else dropped.push(k); }
  return { kept, dropped };
}

export const chosenIds = (a: AnswerMap, id: string): string[] => a[id]?.optionIds ?? [];
export const numberOf = (a: AnswerMap, id: string): number | undefined => (hasValue(a[id]) && typeof a[id].number === "number" ? a[id].number : undefined);

/** Readable form of an answer for summaries, edit chips and the prompt context. */
export function describeAnswer(f: FieldSpec, a: Answer | undefined, ctx: TaskContext, all: AnswerMap): string {
  if (!a) return "Not answered";
  if (a.skipped) return "Skipped";
  if (f.kind === "single" || f.kind === "multi") {
    const opts = optionsFor(f, all, ctx);
    return (a.optionIds ?? []).map((id) => (id === OTHER_ID ? a.text?.trim() || "Other" : opts.find((o) => o.id === id)?.label ?? id)).join(", ");
  }
  if (f.kind === "text" || f.kind === "textarea") return a.text?.trim() ?? "";
  if (typeof a.number === "number") return `${f.kind === "currency" ? "Rs " : ""}${a.number.toLocaleString("en-IN")}${f.kind === "percent" ? "%" : f.unit ? ` ${f.unit}` : ""}`;
  return "";
}
