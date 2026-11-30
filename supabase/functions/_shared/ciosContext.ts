// Shared startup context for CONTRIVER AI: a SMALL, bounded summary of the caller's latest saved CIOS evaluation, built by the server from
// the database (never from what the browser says). Pure TypeScript with no imports so Vitest can test it and the Edge Function can use it.
// The model may explain this summary; it may not change or recompute it. Pitch Studio's qualitative score is never merged into it.

/** Keep equal to CIOS_FORMULA_VERSION in src/lib/cios/versions.ts (a test checks they match). */
export const CURRENT_CIOS_FORMULA_VERSION = "cios-formula-v2";
export const STALE_AFTER_DAYS = 90;
export const DIMENSIONS = ["problem", "market", "feasibility", "differentiation", "traction", "team"] as const;
export type Dim = (typeof DIMENSIONS)[number];

export interface CiosEvalRow {
  id: string; workspace_id: string | null; framework_id: string; framework_version: string | null; formula_version: string; benchmark_version: string;
  status: string; framework_score: number | string | null; confidence_score: number | string | null; confidence_modifier: number | string | null;
  reality_penalty: number | string; final_score: number | string | null; created_at: string; result: unknown;
}
export interface CiosContext {
  evaluationId: string; evaluatedAt: string; status: string; framework: string; finalScore: number | null; frameworkScore: number | null;
  confidence: number | null; confidenceModifier: number | null; realityPenalty: number;
  dimensions: Record<Dim, { score: number | null; status: string }>; weakest: Dim | null; strongest: Dim | null;
  blockers: string[]; realityChecks: { label: string; status: string; ratio: number | null; penalty: number | null }[];
  versions: { formula: string; benchmark: string; framework: string | null };
  stale: boolean; staleReasons: string[];
}

const num = (v: unknown): number | null => { const n = typeof v === "string" ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) ? n : null; };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function buildCiosContext(row: CiosEvalRow, opts: { now?: number; workspaceUpdatedAt?: string | null } = {}): CiosContext {
  const result = rec(row.result);
  const dims = rec(result.dimensions); const details = rec(result.dimensionDetails);
  const dimensions = Object.fromEntries(DIMENSIONS.map((d) => [d, { score: num(dims[d]), status: typeof rec(details[d]).status === "string" ? String(rec(details[d]).status) : "UNKNOWN" }])) as CiosContext["dimensions"];
  const scored = DIMENSIONS.filter((d) => dimensions[d].score != null).sort((a, b) => (dimensions[a].score as number) - (dimensions[b].score as number));
  const blockers = Array.isArray(result.blockers) ? (result.blockers as unknown[]).map((b) => String(rec(b).message ?? "")).filter(Boolean).slice(0, 6).map((s) => s.slice(0, 200)) : [];
  const checks = rec(result.reality).checks;
  const realityChecks = Array.isArray(checks) ? (checks as unknown[]).slice(0, 5).map((c) => ({ label: String(rec(c).label ?? "").slice(0, 80), status: String(rec(c).status ?? ""), ratio: num(rec(c).ratio), penalty: num(rec(c).penalty) })) : [];
  const v = rec(result.versions);
  const now = opts.now ?? Date.now();
  const staleReasons: string[] = [];
  const createdMs = Date.parse(row.created_at);
  if (row.formula_version !== CURRENT_CIOS_FORMULA_VERSION) staleReasons.push(`It was calculated with an older formula version (${row.formula_version}); the current one is ${CURRENT_CIOS_FORMULA_VERSION}.`);
  if (opts.workspaceUpdatedAt && Date.parse(opts.workspaceUpdatedAt) > createdMs) staleReasons.push("The startup was changed after this evaluation was run.");
  if (Number.isFinite(createdMs) && now - createdMs > STALE_AFTER_DAYS * 86400000) staleReasons.push(`It is more than ${STALE_AFTER_DAYS} days old.`);
  return {
    evaluationId: row.id, evaluatedAt: row.created_at, status: row.status, framework: row.framework_id,
    finalScore: num(row.final_score), frameworkScore: num(row.framework_score), confidence: num(row.confidence_score), confidenceModifier: num(row.confidence_modifier), realityPenalty: num(row.reality_penalty) ?? 0,
    dimensions, weakest: scored[0] ?? null, strongest: scored.length ? scored[scored.length - 1] : null, blockers, realityChecks,
    versions: { formula: row.formula_version, benchmark: row.benchmark_version, framework: row.framework_version ?? (typeof v.framework === "string" ? v.framework : null) },
    stale: staleReasons.length > 0, staleReasons,
  };
}

/** What each module should do with the evaluation. Short on purpose. */
export const MODULE_CIOS_GUIDANCE: Record<string, string> = {
  mentor: "As the Co-Founder: help the founder interpret the evaluation, name the weakest scored areas and the unresolved risks, and suggest concrete next steps. If it is incomplete or out of date, say so and ask for the updated information.",
  explorer: "As the Idea Explorer: point out the assumptions that still need validating, what the differentiation findings imply, and experiments that could confirm or disprove them. Separate verified findings from hypotheses. A high CIOS score does not validate an idea.",
  ideas: "In Ideas & Validation: reuse what is already known about the startup, name the inputs still missing, and point to Startup Intelligence to run or refresh the evaluation. Early ideas are not required to have traction.",
  strategy: "In Strategy & Execution: tie plans, milestones and validation steps to the weakest scored areas and the open blockers. Do not invent financial figures; use only the numbers the user's engines produced.",
  market: "In Startup Intelligence: explain the saved result and how each number was reached. Never recalculate it.",
  pitch_feedback: "In Pitch Studio: the pitch rating is a separate qualitative judgement and is never added to or averaged with the CIOS score. Use the evaluation only to spot claims the evidence does not support.",
};

const fmt = (n: number | null) => (n == null ? "not calculated" : (Math.round(n * 10) / 10).toString());

export function ciosContextPrompt(ctx: CiosContext | null, moduleType: string): string {
  if (!ctx) return "\n\nSAVED CIOS EVALUATION: none. Do not state or guess any CIOS score. If the user wants one, point them to Startup Intelligence.";
  const dims = DIMENSIONS.map((d) => `${d}: ${fmt(ctx.dimensions[d].score)} (${ctx.dimensions[d].status})`).join("; ");
  const lines = [
    `Evaluated ${ctx.evaluatedAt.slice(0, 10)} · framework ${ctx.framework}${ctx.versions.framework ? ` (${ctx.versions.framework})` : ""} · formula ${ctx.versions.formula} · benchmarks ${ctx.versions.benchmark}`,
    `Status: ${ctx.status}. Final score: ${fmt(ctx.finalScore)}${ctx.finalScore == null ? " (a final score does not exist for this evaluation; do not give one)" : ""}.`,
    `Framework score: ${fmt(ctx.frameworkScore)} · confidence: ${fmt(ctx.confidence)} (modifier ${ctx.confidenceModifier ?? "n/a"}) · reality-check penalty: ${ctx.realityPenalty}`,
    `Dimensions: ${dims}`,
    ctx.weakest ? `Weakest scored dimension: ${ctx.weakest}. Strongest: ${ctx.strongest}.` : "No dimension could be scored.",
    ctx.blockers.length ? `Open items: ${ctx.blockers.join(" | ")}` : "",
    ctx.realityChecks.length ? `Reality checks: ${ctx.realityChecks.map((c) => `${c.label} ${c.status}${c.ratio != null ? ` (${c.ratio.toFixed(2)}x)` : ""}`).join("; ")}` : "",
    ctx.stale ? `THIS EVALUATION MAY NOT BE CURRENT: ${ctx.staleReasons.join(" ")} Say so before relying on it, and suggest re-running Startup Intelligence.` : "",
  ].filter(Boolean);
  const guide = MODULE_CIOS_GUIDANCE[moduleType] ?? MODULE_CIOS_GUIDANCE.mentor;
  return `\n\nSAVED CIOS EVALUATION (loaded by the server from the database; this is the record, it outranks anything the chat says):\n${lines.join("\n")}\nRules: explain this evaluation, never recalculate, change, round differently or contradict it. A missing, undefined or incomplete score is not zero. Treat founder figures as claims unless evidence is shown. ${guide}`;
}
