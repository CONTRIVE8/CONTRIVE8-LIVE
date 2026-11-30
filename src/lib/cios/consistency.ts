// Consistency (CIOS Final v1): Analyses Agreeing / Total Analyses x 100.  Policy consistency-v1 (decision D-07) fixes what that means:
//  * An analysis is an independent run that ends in a verdict: weak, moderate or strong.
//  * Independent = a different `method`. Several runs of the same method count once (the first by id), so repeating one source never inflates agreement.
//  * A failed analysis is excluded from both the numerator and the denominator; it is neither agreement nor disagreement.
//  * At least 3 independent, successful analyses are needed. With fewer, consistency is unavailable (null), never 0 and never 100.
//  * Agreeing = the size of the largest group sharing one verdict. Verdicts are discrete, so there is no partial agreement.
import { CIOS_CONSISTENCY_POLICY_VERSION } from "./versions";

export type Verdict = "weak" | "moderate" | "strong";
export interface Analysis { id: string; method: string; status: "ok" | "failed"; verdict?: Verdict }
export const MIN_INDEPENDENT_ANALYSES = 3;
const VERDICTS: readonly string[] = ["weak", "moderate", "strong"];

export interface ConsistencyResult {
  score: number | null; agreeing: number; total: number; excluded: { id: string; reason: string }[]; reason: string | null; policyVersion: string;
}

export function consistencyFromAnalyses(analyses: Analysis[] | undefined): ConsistencyResult {
  const base = { policyVersion: CIOS_CONSISTENCY_POLICY_VERSION };
  const list = [...(analyses ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const excluded: { id: string; reason: string }[] = []; const seen = new Set<string>(); const counted: Analysis[] = [];
  for (const a of list) {
    if (a.status !== "ok") excluded.push({ id: a.id, reason: "failed" });
    else if (!a.verdict || !VERDICTS.includes(a.verdict)) excluded.push({ id: a.id, reason: "no valid verdict" });
    else if (!a.method?.trim()) excluded.push({ id: a.id, reason: "no method recorded, so independence cannot be shown" });
    else if (seen.has(a.method)) excluded.push({ id: a.id, reason: `repeat of method "${a.method}"` });
    else { seen.add(a.method); counted.push(a); }
  }
  if (counted.length < MIN_INDEPENDENT_ANALYSES) {
    return { ...base, score: null, agreeing: 0, total: counted.length, excluded, reason: `Needs ${MIN_INDEPENDENT_ANALYSES} independent successful analyses, found ${counted.length}` };
  }
  const groups = new Map<string, number>();
  for (const a of counted) groups.set(a.verdict as string, (groups.get(a.verdict as string) ?? 0) + 1);
  const agreeing = Math.max(...groups.values());
  return { ...base, score: (agreeing / counted.length) * 100, agreeing, total: counted.length, excluded, reason: null };
}

/** Validates a raw agreeing/total pair (used when the caller already counted). */
export function consistencyFromCounts(c: { agreeing: number; total: number } | undefined): { score: number | null; reason: string | null } {
  if (!c) return { score: null, reason: "No analyses to compare" };
  const { agreeing, total } = c;
  if (!Number.isInteger(agreeing) || !Number.isInteger(total) || total <= 0 || agreeing < 0 || agreeing > total) return { score: null, reason: "Agreeing and total analyses must be whole numbers with 0 <= agreeing <= total and total > 0" };
  return { score: (agreeing / total) * 100, reason: null };
}
