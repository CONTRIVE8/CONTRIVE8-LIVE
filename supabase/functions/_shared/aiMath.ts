// Pure helpers (no Deno / network imports) so they can be unit tested with vitest as well as run in edge functions.

export type ValidationWeights = { demand: number; feasibility: number; innovation: number; scalability: number };

/** What the platform used before weights became editable. Only used when nothing valid is saved. */
export const DEFAULT_VALIDATION_WEIGHTS: ValidationWeights = { demand: 40, feasibility: 30, innovation: 20, scalability: 10 };

export function parseValidationWeights(raw: unknown): ValidationWeights {
  const w = raw as Record<string, unknown> | null | undefined;
  if (!w || typeof w !== "object") return DEFAULT_VALIDATION_WEIGHTS;
  const out: Record<string, number> = {};
  for (const k of ["demand", "feasibility", "innovation", "scalability"]) {
    const v = Number(w[k]);
    if (!Number.isFinite(v) || v < 0 || v > 100) return DEFAULT_VALIDATION_WEIGHTS;
    out[k] = v;
  }
  const total = out.demand + out.feasibility + out.innovation + out.scalability;
  return total > 0 ? (out as ValidationWeights) : DEFAULT_VALIDATION_WEIGHTS;
}

/** Weighted score out of 100. The weights are divided by their total, so 40/30/20/10 and 4/3/2/1 give the same score. */
export function weightedScore(parts: { demand: number; feasibility: number; innovation: number; scalability: number }, weights: ValidationWeights): number {
  const total = weights.demand + weights.feasibility + weights.innovation + weights.scalability;
  if (total <= 0) return 0;
  const raw = (weights.demand * parts.demand + weights.feasibility * parts.feasibility + weights.innovation * parts.innovation + weights.scalability * parts.scalability) / total;
  return Math.max(0, Math.min(100, Math.round(raw)));
}
