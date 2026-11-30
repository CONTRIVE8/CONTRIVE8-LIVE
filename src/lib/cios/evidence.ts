// Evidence quality (CIOS Final): each evidence item gets the score of its source category and the quality is the plain average.
// A category chosen by a founder is a CLAIM about the source. The system only records "verified" when a reference and a collection
// date are present; otherwise the item is "claimed" (founder) or "unverified" (any other category). Scores never change because of that label.
import { EVIDENCE_SOURCES } from "./bands";
import { CIOS_EVIDENCE_POLICY_VERSION } from "./versions";

export type EvidenceSourceId = (typeof EVIDENCE_SOURCES)[number]["id"];
export type EvidenceVerification = "claimed" | "unverified" | "verified" | "unavailable";

export interface EvidenceInput {
  /** the input or claim this supports, e.g. "potentialCustomers" */
  field: string;
  source: EvidenceSourceId | string;
  id?: string; sourceName?: string; sourceRef?: string; rawValue?: number | string | null; normalizedValue?: number | null;
  collectedAt?: string; period?: string; geography?: string; verification?: EvidenceVerification;
}
export interface ScoredEvidence {
  id: string; field: string; source: EvidenceSourceId; sourceLabel: string; sourceScore: number; verification: EvidenceVerification;
  sourceName?: string; sourceRef?: string; rawValue?: number | string | null; normalizedValue?: number | null;
  collectedAt?: string; period?: string; geography?: string; policyVersion: string;
}
export interface EvidenceQualityResult {
  score: number | null; items: ScoredEvidence[]; invalid: string[]; warnings: string[]; reason: string | null;
}

const bySource = new Map<string, (typeof EVIDENCE_SOURCES)[number]>(EVIDENCE_SOURCES.map((s) => [s.id, s]));
export const isEvidenceSource = (s: unknown): s is EvidenceSourceId => typeof s === "string" && bySource.has(s);

/** "verified" needs a reference and a date; anything else is downgraded and a warning is recorded. */
export function resolveVerification(e: EvidenceInput, source: EvidenceSourceId): { verification: EvidenceVerification; warning?: string } {
  if (e.verification === "unavailable") return { verification: "unavailable" };
  if (e.verification === "verified") {
    if (source !== "founder_claim" && source !== "none" && e.sourceRef?.trim() && e.collectedAt?.trim()) return { verification: "verified" };
    return { verification: source === "founder_claim" ? "claimed" : "unverified", warning: `${e.field}: marked verified without a source reference and collection date, so it is not treated as verified` };
  }
  return { verification: source === "founder_claim" ? "claimed" : "unverified" };
}

export function evidenceQuality(input: EvidenceInput[] | undefined): EvidenceQualityResult {
  const list = input ?? [];
  if (!list.length) return { score: null, items: [], invalid: [], warnings: [], reason: "No evidence items recorded" };
  const items: ScoredEvidence[] = []; const invalid: string[] = []; const warnings: string[] = [];
  list.forEach((e, i) => {
    if (!e || typeof e.field !== "string" || !e.field.trim()) { invalid.push(`Evidence item ${i + 1} does not say what it supports`); return; }
    if (!isEvidenceSource(e.source)) { invalid.push(`Evidence for ${e.field} has an unrecognised source category "${String(e.source)}"`); return; }
    const s = bySource.get(e.source)!;
    const v = resolveVerification(e, e.source);
    if (v.warning) warnings.push(v.warning);
    items.push({
      id: e.id ?? `ev-${i + 1}`, field: e.field, source: e.source, sourceLabel: s.label, sourceScore: s.score, verification: v.verification,
      sourceName: e.sourceName, sourceRef: e.sourceRef, rawValue: e.rawValue, normalizedValue: e.normalizedValue,
      collectedAt: e.collectedAt, period: e.period, geography: e.geography, policyVersion: CIOS_EVIDENCE_POLICY_VERSION,
    });
  });
  // An unreadable item is reported, never silently counted as 0 or dropped from the average.
  if (invalid.length) return { score: null, items, invalid, warnings, reason: "Some evidence items are invalid" };
  return { score: items.reduce((s, x) => s + x.sourceScore, 0) / items.length, items, invalid, warnings, reason: null };
}
