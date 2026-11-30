// Bridge between a saved CIOS evaluation (Layer 1, calculated by src/lib/cios/engine.ts and stored in cios_evaluations) and Pitch Studio (Layer 2).
// It only READS what the CIOS engine already calculated: no CIOS formula, band table or weight lives here or in pitchEngine.ts.
// Pure TypeScript (imports only other pure shared files) so the edge functions and the app use the same code.
import { buildCiosContext, CURRENT_CIOS_FORMULA_VERSION, DIMENSIONS as CIOS_DIMENSIONS, type CiosEvalRow } from "./ciosContext.ts";
import type { CiosEvidence, Dimension } from "./pitchEngine.ts";

/** The columns a caller must select from cios_evaluations. */
export const CIOS_ROW_COLUMNS = "id,workspace_id,framework_id,framework_version,formula_version,benchmark_version,status,framework_score,confidence_score,confidence_modifier,reality_penalty,final_score,created_at,result";

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => { const n = typeof v === "string" ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) ? n : null; };

/** null when the startup has no saved CIOS evaluation. */
export function ciosEvidenceFromRow(row: CiosEvalRow | null | undefined, opts: { workspaceUpdatedAt?: string | null; now?: number } = {}): CiosEvidence | null {
  if (!row) return null;
  const ctx = buildCiosContext(row, opts);
  const dimensions: CiosEvidence["dimensions"] = {};
  for (const d of CIOS_DIMENSIONS) dimensions[d as Dimension] = { score: ctx.dimensions[d].score, status: ctx.dimensions[d].status };
  const realityStatus = typeof rec(rec(row.result).reality).status === "string" ? String(rec(rec(row.result).reality).status) : null;
  return {
    evaluationId: row.id, evaluatedAt: row.created_at, formulaVersion: row.formula_version, benchmarkVersion: row.benchmark_version, frameworkVersion: ctx.versions.framework, framework: row.framework_id,
    currentFormulaVersion: CURRENT_CIOS_FORMULA_VERSION, dimensions, confidenceModifier: num(row.confidence_modifier), realityPenalty: num(row.reality_penalty), realityStatus, stale: ctx.staleReasons,
  };
}
