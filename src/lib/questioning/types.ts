import type { EvidenceSourceId } from "@/lib/cios/engine";

export type FieldKind = "single" | "multi" | "text" | "textarea" | "number" | "currency" | "percent";
export interface Option { id: string; label: string; hint?: string }
export type AnswerMap = Record<string, Answer>;

/** What the assistant already knows from saved records (never typed by the user in this task). */
export interface TaskContext {
  workspaceId?:string|null;
  startupName?: string; startupDescription?: string; targetUsers?: string; industry?: string; stage?: string;
  workspace?: { idea_name?: string; one_liner?: string | null; domain?: string; stage?: string } | null;
  /** Latest saved CIOS result for this startup, when one exists. */
  ciosSummary?: {
    final: number | null; dimensions: Record<string, number | null>; weakest?: string | null; computedAt?: string;
    /** COMPLETE, PARTIAL, INCOMPLETE, UNSUPPORTED or FAILED */
    status?: string; evaluationId?: string; formulaVersion?: string;
    /** the startup changed after this evaluation, or it used an older formula: say so before relying on it */
    stale?: boolean;
  } | null;
}

export interface Answer {
  portfolio?: import("../cios/pilotEvidence").Portfolio;
  /** chosen option ids (single or multi) */
  optionIds?: string[];
  /** free text: the "Other" text, or the whole answer for text fields */
  text?: string;
  number?: number;
  skipped?: boolean;
  /** user = typed or chosen in this task; saved = taken from a saved record; request = taken from the original message */
  source: "user" | "saved" | "request";
  /** for numbers: where the founder says the number comes from. Defaults to a founder claim, never to verified. */
  evidence?: EvidenceSourceId;
}

export interface FieldSpec {
  id: string; label: string; kind: FieldKind; required?: boolean;
  /** one short sentence on why the question is asked, when not obvious */
  why?: string; step: string;
  options?: Option[] | ((a: AnswerMap, ctx: TaskContext) => Option[]);
  /** Single and multi questions always allow a custom answer unless this is false. */
  allowOther?: boolean;
  visible?: (a: AnswerMap, ctx: TaskContext) => boolean;
  prefill?: (ctx: TaskContext) => Partial<Answer> | undefined;
  /** take the user's original message (minus the leading intent) as the answer when it is long enough */
  seedFromRequest?: boolean;
  evidence?: boolean; unit?: string; min?: number; max?: number; integer?: boolean; placeholder?: string;
}

export interface StepSpec { id: string; title: string; description?: string }
export type TaskType =
  | "idea_validation" | "idea_discovery" | "cios_evaluation" | "market_sizing" | "unit_economics" | "pricing_scenario" | "strategy_plan" | "roadmap" | "pitch_support";
export type EngineKind = "cios" | "market" | "unit_economics" | "pricing" | "llm";
export interface TaskSpec {
  type: TaskType; module: string; title: string; engine: EngineKind; steps: StepSpec[]; fields: FieldSpec[];
  /** Explains what happens when questions are skipped. */
  partialNote?: string;
}

export type TaskStatus = "collecting" | "running" | "done" | "failed" | "cancelled";
export interface AITask {
  id: string; user_id: string; conversation_id: string | null; workspace_id: string | null; module_type: string; task_type: TaskType;
  original_request: string; answers: AnswerMap; status: TaskStatus; result: Record<string, unknown> | null; error: string | null;
  created_at: string; updated_at: string;
}
