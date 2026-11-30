// Pitch Studio: database calls and display helpers. NO scoring happens here: the score is produced on the server by pitchEngine.ts and read back.
// The same engine file is re-exported so screens can validate a configuration and compare results without a second implementation.
import { supabase } from "@/integrations/supabase/client";
import { rpc } from "../adminApi";
import {
  compareEvaluations, getContext, validateBenchmark, blockingDependencies, enabledCriteria, totalWeight, bandsFor, bandFor, contextLabel, stageLabel, categoryLabel,
  PITCH_CONTEXTS, PITCH_ENGINE_VERSION, STAGES, CATEGORIES, DIMENSIONS, PENDING_MESSAGE, UNAVAILABLE_MESSAGE, ciosRequirements, sourceOf, SOURCE_LABELS, CIOS_PENDING_MESSAGE,
  type CiosEvidence, type CiosMissing, type CriterionSource, type CiosUsed, type ComparableEvaluation, type ContextId, type CriterionResult, type Qualitative, type BenchmarkConfig, type BenchmarkCriterion, type Band, type Stage, type CategoryScore, type Dimension, type Category, type BandKey,
} from "../../../supabase/functions/_shared/pitchEngine";
import { beforeAfter, type BeforeAfter } from "../../../supabase/functions/_shared/pitchRegen";
import { ciosEvidenceFromRow, CIOS_ROW_COLUMNS } from "../../../supabase/functions/_shared/pitchCios";
import type { CiosEvalRow } from "../../../supabase/functions/_shared/ciosContext";
export {
  compareEvaluations, getContext, validateBenchmark, blockingDependencies, enabledCriteria, totalWeight, bandsFor, bandFor, contextLabel, stageLabel, categoryLabel,
  PITCH_CONTEXTS, PITCH_ENGINE_VERSION, STAGES, CATEGORIES, DIMENSIONS, PENDING_MESSAGE, UNAVAILABLE_MESSAGE, beforeAfter, ciosRequirements, sourceOf, SOURCE_LABELS, CIOS_PENDING_MESSAGE,
};
export type PitchContextInfoLike = (typeof PITCH_CONTEXTS)[number];
export type { CiosEvidence, CiosMissing, CriterionSource, CiosUsed, ComparableEvaluation, ContextId, CriterionResult, Qualitative, BenchmarkConfig, BenchmarkCriterion, Band, Stage, CategoryScore, BeforeAfter, Dimension, Category, BandKey };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export type ScoreStatus = "rubric_pending" | "benchmark_pending" | "incomplete" | "invalid" | "scored";
export type ConfigStatus = "draft" | "validated" | "active" | "archived";
export interface PitchInputRow {
  id: string; title: string; content: string; source: string; file_name: string | null; workspace_id: string | null; parent_id: string | null; content_hash: string; created_at: string;
  kind: "original" | "improved"; root_id: string | null; version_no: number; source_evaluation_id: string | null; context: string | null; benchmark_version: string | null;
  recommendations: { priorityImprovements?: string[]; recommendedChanges?: { section: string; suggestion: string }[] } | null; flags: RegenFlags | null;
}
export interface RegenFlags { newNumbers?: string[]; changes?: { kind: string; note: string }[]; evidenceNeeded?: string[]; assumptions?: string[] }
export interface PitchEvaluationRow {
  id: string; pitch_input_id: string | null; workspace_id: string | null; previous_evaluation_id: string | null; context: string; stage: Stage | null; status: "running" | "completed" | "failed";
  score_status: ScoreStatus | null; benchmark_id: string | null; benchmark_version: string | null; benchmark_snapshot: BenchmarkConfig | null; engine_version: string; pitch_title: string | null;
  raw_score: number | null; adjusted_score: number | null; final_score: number | null; confidence_modifier: number | null; reality_penalty: number | null;
  criteria_results: CriterionResult[]; category_scores: CategoryScore[]; qualitative: Qualitative | null; reasons: string[]; error_category: string | null; created_at: string; completed_at: string | null;
  /** The CIOS side: the saved CIOS evaluation and the CIOS versions this score used (null on results that used no CIOS value). Stored beside benchmark_version. */
  cios_evaluation_id?: string | null; cios_formula_version?: string | null; cios_benchmark_version?: string | null; cios_framework_version?: string | null;
  cios_snapshot?: { evaluatedAt?: string; framework?: string | null; dimensions?: Record<string, { score: number | null; status: string } | null>; confidenceModifier?: number | null; realityPenalty?: number | null; stale?: string[] } | null;
}
export interface IdeaRef { id: string; idea_name: string; one_liner: string | null; domain: string; stage: string }
export interface ConfigRow {
  id: string; context: ContextId; version: string; name: string; status: ConfigStatus; scale_min: number; scale_max: number; criteria: BenchmarkCriterion[]; adjustments: BenchmarkConfig["adjustments"];
  source: string; scoring_rule: string; created_at: string; updated_at: string | null; validated_at: string | null; approved_at: string | null; approval_note: string | null; retired_at: string | null;
  supersedes_id: string | null; evaluations?: number;
}
export interface DependencyRow { context: string; dep_id: string; description: string; resolved: boolean; resolved_at: string | null; resolution_note: string | null }

export const configFromRow = (r: ConfigRow): BenchmarkConfig => ({
  id: r.id, context: r.context, version: r.version, name: r.name, status: r.status, scaleMin: Number(r.scale_min), scaleMax: Number(r.scale_max),
  criteria: (r.criteria ?? []).map((c) => ({ ...c, weight: Number(c.weight) })), adjustments: r.adjustments, source: r.source, scoringRule: r.scoring_rule,
});

const fail = (e: { message?: string } | null) => { if (e) throw new Error(e.message || "Something went wrong"); };
const num = (v: unknown) => (v == null ? null : Number(v));
const mapEval = (r: Record<string, unknown>): PitchEvaluationRow => ({
  ...(r as unknown as PitchEvaluationRow),
  raw_score: num(r.raw_score), adjusted_score: num(r.adjusted_score), final_score: num(r.final_score), confidence_modifier: num(r.confidence_modifier), reality_penalty: num(r.reality_penalty),
  criteria_results: (r.criteria_results as CriterionResult[]) ?? [], category_scores: (r.category_scores as CategoryScore[]) ?? [], reasons: (r.reasons as string[]) ?? [],
});

/** Active configurations, one per context at most (members may read only active ones). A context with no row here is "unavailable" to students. */
export async function fetchActiveConfigs(): Promise<Partial<Record<ContextId, BenchmarkConfig>>> {
  const { data, error } = await db.from("pitch_benchmark_configs").select("*").eq("status", "active"); fail(error);
  const out: Partial<Record<ContextId, BenchmarkConfig>> = {};
  for (const r of (data ?? []) as ConfigRow[]) out[r.context] = configFromRow(r);
  return out;
}
export async function fetchMyIdeas(): Promise<IdeaRef[]> {
  const { data, error } = await db.from("idea_workspaces").select("id,idea_name,one_liner,domain,stage").order("updated_at", { ascending: false }).limit(100); fail(error);
  return (data ?? []) as IdeaRef[];
}
export async function createPitchInput(userId: string, p: { title: string; content: string; source: "text" | "file" | "idea"; fileName?: string | null; workspaceId?: string | null; parentId?: string | null; requestKey?: string | null }): Promise<PitchInputRow> {
  const { data, error } = await db.from("pitch_inputs").insert({ user_id: userId, title: p.title.trim(), content: p.content, source: p.source, file_name: p.fileName ?? null, workspace_id: p.workspaceId ?? null, parent_id: p.parentId ?? null, request_key: p.requestKey ?? null, content_hash: "set-by-database" }).select("*").single(); fail(error);
  return data as PitchInputRow;
}
/** Saves an improved version. The version number, root, context, benchmark version and recommendations are filled in by the database from the evaluation it answers. */
export async function saveImprovedVersion(userId: string, p: { title: string; content: string; parentId: string; sourceEvaluationId: string; workspaceId?: string | null; flags?: RegenFlags | null; requestKey: string }): Promise<PitchInputRow> {
  const { data, error } = await db.from("pitch_inputs").insert({
    user_id: userId, title: p.title.trim(), content: p.content, source: "text", workspace_id: p.workspaceId ?? null, kind: "improved", parent_id: p.parentId, source_evaluation_id: p.sourceEvaluationId,
    flags: p.flags ?? null, request_key: p.requestKey, content_hash: "set-by-database",
  }).select("*").single(); fail(error);
  return data as PitchInputRow;
}
export async function fetchMyPitches(): Promise<PitchInputRow[]> {
  const { data, error } = await db.from("pitch_inputs").select("*").order("created_at", { ascending: false }).limit(100); fail(error); return (data ?? []) as PitchInputRow[];
}
export async function fetchEvaluations(): Promise<PitchEvaluationRow[]> {
  const { data, error } = await db.from("pitch_evaluations").select("*").order("created_at", { ascending: false }).limit(100); fail(error); return (data ?? []).map(mapEval);
}
export async function fetchEvaluation(id: string): Promise<PitchEvaluationRow | null> {
  const { data, error } = await db.from("pitch_evaluations").select("*").eq("id", id).maybeSingle(); fail(error); return data ? mapEval(data) : null;
}
export async function deleteEvaluation(id: string) { const { error } = await db.from("pitch_evaluations").delete().eq("id", id); fail(error); }

export class EvaluateError extends Error {
  evaluationId?: string; status?: number; code?: string; missing?: CiosMissing[];
  constructor(m: string, o: { evaluationId?: string; status?: number; code?: string; missing?: CiosMissing[] } = {}) { super(m); this.evaluationId = o.evaluationId; this.status = o.status; this.code = o.code; this.missing = o.missing; }
}
async function invoke<T>(fn: string, body: Record<string, unknown>, fallback: string): Promise<T> {
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ctx = (error as any).context; let b: { error?: string; code?: string; evaluationId?: string; retry_after_seconds?: number; missing?: CiosMissing[] } | null = null;
    try { b = await ctx?.json?.(); } catch { /* no body */ }
    const { rateLimitMessage } = await import("../rateLimit");
    const friendly = rateLimitMessage(ctx?.status, b, ctx?.headers?.get?.("Retry-After"));
    // no active benchmark: the student sees the unavailable message, never a fallback score
    if (b?.code === "benchmark_pending") throw new EvaluateError(UNAVAILABLE_MESSAGE, { status: 409, code: "benchmark_pending" });
    // the startup's CIOS evaluation cannot supply what this benchmark needs: say exactly what is missing, produce no score
    if (b?.code === "cios_pending") throw new EvaluateError(CIOS_PENDING_MESSAGE, { status: 409, code: "cios_pending", missing: Array.isArray(b.missing) ? b.missing : [] });
    throw new EvaluateError(friendly ?? b?.error ?? fallback, { evaluationId: b?.evaluationId, status: ctx?.status, code: b?.code });
  }
  return data as T;
}
/** Starts (or, for a repeated request key, returns) an evaluation. Never retries by itself: after a refusal the person decides when to try again. */
export async function runEvaluation(p: { pitchInputId: string; context: ContextId; stage: Stage | null; requestKey: string; previousEvaluationId?: string | null }): Promise<{ evaluationId: string; status: string }> {
  const data = await invoke<{ evaluationId?: string; status: string }>("pitch-evaluate", p, "The evaluation could not be completed. Your pitch is saved; please try again.");
  if (!data?.evaluationId) throw new EvaluateError("The evaluation did not return a result. Please try again.");
  return data as { evaluationId: string; status: string };
}
export interface RegenResult { improvedPitch: string; changes: { kind: string; note: string }[]; evidenceNeeded: string[]; assumptions: string[]; newNumbers: string[]; context: string; benchmarkVersion: string | null; sourceEvaluationId: string; parentPitchId: string }
export async function regeneratePitch(evaluationId: string): Promise<RegenResult> {
  const data = await invoke<RegenResult>("pitch-regenerate", { evaluationId }, "The pitch could not be improved right now. Please try again.");
  if (!data?.improvedPitch) throw new EvaluateError("The rewrite did not return a pitch. Please try again.");
  return data;
}

/** The caller's own latest saved CIOS evaluation for a startup (row-level security limits the read to their own), as the evidence the engine uses. null = none saved. */
export async function fetchCiosEvidence(workspaceId: string): Promise<CiosEvidence | null> {
  const { data, error } = await db.from("cios_evaluations").select(CIOS_ROW_COLUMNS).eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(1).maybeSingle(); fail(error);
  return ciosEvidenceFromRow((data ?? null) as CiosEvalRow | null);
}

export const toComparable = (e: PitchEvaluationRow): ComparableEvaluation => ({
  ciosEvaluationId: e.cios_evaluation_id ?? (e.cios_snapshot ? "deleted" : null), ciosFormulaVersion: e.cios_formula_version ?? null, ciosBenchmarkVersion: e.cios_benchmark_version ?? null,
  id: e.id, context: e.context, status: e.status, scoreStatus: e.score_status, benchmarkId: e.benchmark_id, benchmarkVersion: e.benchmark_version, engineVersion: e.engine_version, stage: e.stage,
  scaleMin: e.benchmark_snapshot?.scaleMin ?? null, scaleMax: e.benchmark_snapshot?.scaleMax ?? null, finalScore: e.final_score,
  criteria: e.criteria_results.map((c) => ({ id: c.id, name: c.name, score: c.score, weight: c.weight })),
});
export const fmtScore = (n: number | null | undefined) => (n == null ? "—" : String(Number(n.toFixed(2))));
export const pct = (w: number) => `${Number((w * 100).toFixed(4))}%`;

// ---- admin (admin-only functions; checked again on the server) ----
export const adminListConfigs = () => rpc<{ configs: ConfigRow[]; dependencies: DependencyRow[] }>("admin_benchmark_list");
export const adminSaveConfig = (p: { id: string | null; c: BenchmarkConfig }) => rpc<{ id: string; version: string }>("admin_benchmark_save", {
  _id: p.id, _context: p.c.context, _name: p.c.name, _scale_min: p.c.scaleMin, _scale_max: p.c.scaleMax, _criteria: p.c.criteria, _adjustments: p.c.adjustments, _source: p.c.source, _scoring_rule: "weighted_sum_v1",
});
export const adminNewDraft = (from: string) => rpc<{ id: string; version: string }>("admin_benchmark_new_draft", { _from: from });
export const adminValidateConfig = (id: string) => rpc<{ ok: boolean; errors: string[] }>("admin_benchmark_validate", { _id: id });
export const adminActivateConfig = (id: string, note: string) => rpc("admin_benchmark_activate", { _id: id, _note: note });
export const adminArchiveConfig = (id: string, note: string) => rpc("admin_benchmark_archive", { _id: id, _note: note });
export const adminDeleteDraft = (id: string) => rpc("admin_benchmark_delete_draft", { _id: id });
export const adminSetDependency = (context: string, dep: string, resolved: boolean, note: string) => rpc("admin_benchmark_dependency_set", { _context: context, _dep: dep, _resolved: resolved, _note: note });
