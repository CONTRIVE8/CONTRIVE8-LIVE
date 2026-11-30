// Helpers for "Improve & Regenerate Pitch". Pure: no imports, no Deno or browser APIs.
// The AI rewrites a pitch; this file checks the rewrite does not smuggle in NEW numbers (revenue, users, percentages, dates) that the founder never stated.
// A number is "new" when it appears in the rewrite but in neither the original pitch nor the startup context. Numbers inside [square brackets] are placeholders and are ignored.

export const REGEN_VERSION = "pitch-regen-v1";

const NUM = /(?<![\w.])\$?\d[\d,]*(?:\.\d+)?\s?(?:%|k|m|bn|b|x)?(?![\w])/gi;

/** Canonical form so "$1,200", "1200" and "1.2k" style differences in punctuation do not cause false alarms: digits, decimal point, and the suffix. */
const canon = (t: string): string => {
  const x = t.toLowerCase().replace(/[$,\s]/g, "");
  const m = x.match(/^(\d+(?:\.\d+)?)(%|k|m|bn|b|x)?$/);
  if (!m) return x;
  const n = String(Number(m[1]));                                  // 05 -> 5, 1.50 -> 1.5
  return n + (m[2] ?? "");
};
const strip = (t: string) => t.replace(/\[[^\]]*\]/g, " ");        // placeholders such as [add real user count] hold no claim
export const numbersIn = (text: string): string[] => [...new Set((strip(text).match(NUM) ?? []).map(canon))];

/** Numbers present in the rewrite that are in none of the allowed source texts. Small list markers (1-9 followed by a dot or bracket) are not counted. */
export function findNewNumbers(improved: string, ...allowed: string[]): string[] {
  const known = new Set(allowed.flatMap((a) => numbersIn(a)));
  const body = strip(improved).replace(/^\s*\d{1,2}[.)]\s/gm, " ");  // "1. Problem" style numbering
  return [...new Set((body.match(NUM) ?? []).map(canon))].filter((n) => !known.has(n));
}

export interface RegenAnswer {
  improvedPitch: string;
  changes: { kind: "wording" | "structure" | "placeholder"; note: string }[];
  evidenceNeeded: string[];
  assumptions: string[];
}
const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const strs = (v: unknown, n = 15, max = 400): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);

/** Checks the AI's JSON for a rewrite. Malformed answers are refused, never repaired. */
export function parseRegenAnswer(raw: unknown): { ok: true; value: RegenAnswer } | { ok: false; reason: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "The answer was not a JSON object" };
  const o = raw as Record<string, unknown>;
  const improvedPitch = str(o.improved_pitch, 60000);
  if (improvedPitch.length < 50) return { ok: false, reason: "The answer has no usable improved pitch" };
  const changes = (Array.isArray(o.changes) ? o.changes : []).map((c) => {
    const x = c as Record<string, unknown>; const k = str(x?.kind, 20);
    return { kind: (k === "structure" || k === "placeholder" ? k : "wording") as "wording" | "structure" | "placeholder", note: str(x?.note, 400) };
  }).filter((c) => c.note).slice(0, 20);
  return { ok: true, value: { improvedPitch, changes, evidenceNeeded: strs(o.evidence_needed), assumptions: strs(o.assumptions) } };
}

// ---- before/after comparison of two scored evaluations (display helper; the numbers come from the saved evaluations) -------------------------
export interface BeforeAfter {
  overallDelta: number | null;
  improved: { id: string; name: string; delta: number }[]; declined: { id: string; name: string; delta: number }[]; unchanged: number;
  remainingWeaknesses: string[]; newGaps: string[];
}
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
/** What got better, what got worse, which weaknesses remain and which gaps are new. Wording-based (exact, case-insensitive), so it never claims more than the two saved evaluations say. */
export function beforeAfter(
  cmp: { overallDelta: number | null; criteria: { id: string; name: string; delta: number | null }[] },
  before: { weaknesses: string[]; missingInformation: string[] }, after: { weaknesses: string[]; missingInformation: string[] },
): BeforeAfter {
  const improved = cmp.criteria.filter((c) => c.delta != null && c.delta > 0).map((c) => ({ id: c.id, name: c.name, delta: c.delta as number }));
  const declined = cmp.criteria.filter((c) => c.delta != null && c.delta < 0).map((c) => ({ id: c.id, name: c.name, delta: c.delta as number }));
  const beforeW = new Set(before.weaknesses.map(norm)); const beforeG = new Set(before.missingInformation.map(norm));
  return {
    overallDelta: cmp.overallDelta, improved, declined, unchanged: cmp.criteria.filter((c) => c.delta === 0).length,
    remainingWeaknesses: after.weaknesses.filter((w) => beforeW.has(norm(w))),
    newGaps: after.missingInformation.filter((g) => !beforeG.has(norm(g))),
  };
}
