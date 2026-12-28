import {PILOT_FORMULA} from "./pilot";
// Saving, reproducing and comparing evaluations. Pure functions: the database table (cios_evaluations) is written by the hook.
import { evaluateCios, type CiosInputs, type CiosResult } from "./engine";
import { CIOS_FORMULA_VERSION } from "./versions";

export interface SnapshotArgs { result: CiosResult; inputs: CiosInputs; userId: string; workspaceId: string | null; taskId: string | null; supersedesId: string | null }

/** The row to insert. The scalar columns are copied from the result (the database re-checks them against the CIOS final formula). */
export function snapshotPayload(a: SnapshotArgs): Record<string, unknown> {
  const r = a.result;
  if (r.versions.formula===PILOT_FORMULA) {
    if(!a.inputs.pilot?.mode || r.final!==null || r.confidence.modifier!==null || verifyReproducible(a.inputs,r).state!=="reproduced") throw new Error("Only reproducible founder snapshots can be saved");
  } else if (r.versions.formula !== CIOS_FORMULA_VERSION) throw new Error("Unknown formula");
  return {
    user_id: a.userId, workspace_id: a.workspaceId, task_id: a.taskId, supersedes_id: a.supersedesId,
    framework_id: r.framework.id, framework_version: r.framework.version, formula_version: r.versions.formula, benchmark_version: r.versions.benchmark,
    status: r.status, framework_score: r.framework.score, confidence_score: r.confidence.score, confidence_modifier: r.confidence.modifier,
    reality_penalty: r.reality.penalty, final_score: r.final, inputs: a.inputs, result: r,
  };
}

export type Reproduction = { state: "reproduced" } | { state: "differs"; differences: string[] } | { state: "formula_changed"; stored: string; current: string } | { state: "not_checkable"; reason: string };
const near = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null ? a == b : Math.abs(a - b) < 1e-6);

/** Re-runs the engine on the stored inputs. A match proves the stored numbers follow from the stored inputs under the same rules. */
export function verifyReproducible(inputs: CiosInputs | null | undefined, stored: CiosResult | null | undefined): Reproduction {
  if (!inputs || !stored || !stored.versions) return { state: "not_checkable", reason: "The inputs were not saved with this result." };
  if (stored.versions.decisions?.length) return { state: "not_checkable", reason: "It used approved decisions that are not available here." };
  const pilot=stored.versions.formula===PILOT_FORMULA;
  if (!pilot && stored.versions.formula !== CIOS_FORMULA_VERSION) return { state: "formula_changed", stored: stored.versions.formula, current: CIOS_FORMULA_VERSION };
  const now = evaluateCios(inputs,pilot?{pilot:true,approvedDecisionIds:[]}:undefined);
  const diffs: string[] = [];
  for (const k of Object.keys(now.dimensions) as (keyof typeof now.dimensions)[]) if (!near(now.dimensions[k], stored.dimensions?.[k])) diffs.push(`${k}: saved ${stored.dimensions?.[k] ?? "none"}, recalculated ${now.dimensions[k] ?? "none"}`);
  for (const k of ["frameworkScore", "confidence", "modifier", "penalty", "final"] as const) if (!near(now.breakdown[k], stored.breakdown?.[k])) diffs.push(`${k}: saved ${stored.breakdown?.[k] ?? "none"}, recalculated ${now.breakdown[k] ?? "none"}`);
  if (now.status !== stored.status) diffs.push(`status: saved ${stored.status}, recalculated ${now.status}`);
  return diffs.length ? { state: "differs", differences: diffs } : { state: "reproduced" };
}

export interface EvalRecord { workspace_id?:string|null; user_id?: string; id: string; created_at: string; framework_id: string; framework_version: string | null; formula_version: string; benchmark_version: string; status: string; final_score: number | null; inputs: CiosInputs; result: CiosResult }
export interface Comparison {
  comparable: boolean; reasons: string[]; versionChanges: string[];
  inputChanges: { field: string; from: unknown; to: unknown }[];
  dimensionChanges: { dimension: string; from: number | null; to: number | null; delta: number | null }[];
  finalDelta: number | null;
}

/** Score changes are reported only between evaluations made under the same framework and the same formula and benchmark versions. */
export function compareEvaluations(older: EvalRecord, newer: EvalRecord): Comparison {
  const reasons: string[] = []; const versionChanges: string[] = [];
  if (older.framework_id !== newer.framework_id) reasons.push(`Different frameworks (${older.framework_id} and ${newer.framework_id}); their weights differ, so their scores are not comparable.`);
  if (older.framework_version !== newer.framework_version) versionChanges.push(`Framework version ${older.framework_version ?? "n/a"} → ${newer.framework_version ?? "n/a"}`);
  if (older.formula_version !== newer.formula_version) { versionChanges.push(`Formula ${older.formula_version} → ${newer.formula_version}`); reasons.push("The formula version changed between these evaluations."); }
  if (older.benchmark_version !== newer.benchmark_version) { versionChanges.push(`Benchmarks ${older.benchmark_version} → ${newer.benchmark_version}`); reasons.push("The benchmark version changed between these evaluations."); }
  if(older.framework_version!==newer.framework_version)reasons.push("Framework version changed.");
  if(older.inputs?.pilot?.profile!==newer.inputs?.pilot?.profile || older.inputs?.pilot?.mode!==newer.inputs?.pilot?.mode) reasons.push("Demand profile or assessment mode changed.");
  const keys = [...new Set([...Object.keys(older.inputs ?? {}), ...Object.keys(newer.inputs ?? {})])].sort();
  const inputChanges = keys.filter((k) => JSON.stringify((older.inputs as Record<string, unknown>)[k]) !== JSON.stringify((newer.inputs as Record<string, unknown>)[k]))
    .map((k) => ({ field: k, from: (older.inputs as Record<string, unknown>)[k] ?? null, to: (newer.inputs as Record<string, unknown>)[k] ?? null }));
  const comparable = reasons.length === 0;
  const dimensionChanges = Object.keys(newer.result.dimensions).map((d) => {
    const a = older.result.dimensions[d as keyof CiosResult["dimensions"]] ?? null; const b = newer.result.dimensions[d as keyof CiosResult["dimensions"]] ?? null;
    return { dimension: d, from: a, to: b, delta: comparable && a != null && b != null ? Math.round((b - a) * 1e6) / 1e6 : null };
  });
  const finalDelta = comparable && older.final_score != null && newer.final_score != null ? Math.round((newer.final_score - older.final_score) * 1e6) / 1e6 : null;
  return { comparable, reasons, versionChanges, inputChanges, dimensionChanges, finalDelta };
}
