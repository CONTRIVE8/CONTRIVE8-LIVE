import type { DimensionId } from "./frameworks";
import { nonblank, weightedPilot, type PilotReview, type PilotRating } from "./pilot";
export const qualityWeights = { credibility: 0.25, relevance: 0.25, freshness: 0.15, verification: 0.2, directness: 0.15 };
export const evidenceKinds = [
  "Document",
  "Interview",
  "Survey",
  "Pilot agreement",
  "Usage",
  "Payment",
  "Feedback",
  "Market research",
  "Competitor",
  "Other",
];
export interface Observation {
  id: string;
  dimension: DimensionId;
  claim: string;
  origin: string;
  date: string;
  segment: string;
  kind: string;
  record: string;
  documentId?: string;
  provenance: "Self-reported" | "AI-inferred" | "Mentor-reviewed" | "Independently verified";
  stance: "supports" | "contradicts" | "unknown";
  reviewer?: string;
  quality?: Partial<Record<keyof typeof qualityWeights, number>>;
  weight?: number;
}
export interface Portfolio {
  items: Observation[];
  ratings?: PilotReview;
  agreement?: PilotRating;
  consistency?: PilotRating;
  readiness?: { decision: string; reviewer: string; evidenceId: string; rationale: string };
  experiments?: string;
  scope?: "matched" | "different" | "unknown";
  range?: [number, number];
}
export const normalizeOrigin = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const round = (v: number) => Math.round(v * 1e6) / 1e6;
export function validItem(i: Observation) {
  return (
    [i.id, i.claim, i.origin, i.date, i.segment, i.kind, i.record].every(nonblank) &&
    /^\d{4}-\d\d-\d\d$/.test(i.date) &&
    Number.isFinite(Date.parse(i.date)) &&
    new Date(i.date).toISOString().startsWith(i.date)
  );
}
export function reviewPortfolio(p: Portfolio, completeness: number | null, applicable: DimensionId[]) {
  const claims = new Map<string, Map<string, Observation>>();
  const conflicts = new Set<string>();
  const duplicates: string[] = [];
  const origins = new Set<string>();
  const documents = new Map<string,string>();
  const eligible = p.items.filter((i) => applicable.includes(i.dimension) && validItem(i) && i.provenance !== "AI-inferred");
  let invalid = eligible.length !== new Set(eligible.map((i) => i.id)).size;
  const trace: Record<string, number | null> = Object.create(null);
  for (const i of eligible) {
    const key = i.dimension + "/" + normalizeOrigin(i.claim);
    const stated = normalizeOrigin(i.origin);
    const origin = i.documentId ? documents.get(i.documentId) ?? stated : stated;
    if (i.documentId) documents.set(i.documentId, origin);
    origins.add(origin);
    const bySource = claims.get(key) ?? new Map<string, Observation>();
    const old = bySource.get(origin);
    trace[i.id] = nonblank(i.reviewer)
      ? weightedPilot(Object.entries(qualityWeights), (k) => i.quality?.[k as keyof typeof qualityWeights] ?? null)
      : null;
    if (old) {
      duplicates.push(i.id);
      if (
        old.stance !== i.stance ||
        old.weight !== i.weight ||
        Object.keys(qualityWeights).some(
          (k) => old.quality?.[k as keyof typeof qualityWeights] !== i.quality?.[k as keyof typeof qualityWeights],
        ) ||
        trace[old.id] !== trace[i.id]
      )
        conflicts.add(key);
    } else bySource.set(origin, i);
    claims.set(key, bySource);
  }
  let sum = 0,
    weights = 0;
  const breakdown: { claim: string; mean: number | null; weight: number | null }[] = [];
  for (const [claim, sources] of claims) {
    const entries = [...sources.values()];
    const w = entries[0].weight;
    if (entries.some((i) => i.stance === "supports") && entries.some((i) => i.stance === "contradicts")) conflicts.add(claim);
    const mean = entries.every((i) => trace[i.id] != null)
      ? round(entries.reduce((s, i) => s + trace[i.id]!, 0) / entries.length)
      : null;
    breakdown.push({ claim, mean, weight: w ?? null });
    if (mean == null || !w || !Number.isFinite(w) || w <= 0 || entries.some((i) => i.weight !== w)) invalid = true;
    else {
      sum += w * mean;
      weights += w;
    }
  }
  const quality = invalid || conflicts.size || !weights || !Number.isFinite(sum / weights) ? null : round(sum / weights);
  const backed = (r?: PilotRating | Portfolio["readiness"]) =>
    r && nonblank(r.reviewer) && nonblank(r.rationale) && eligible.some((i) => i.id === r.evidenceId);
  const score = (r?: PilotRating) =>
    r && backed(r) && Number.isFinite(r.score) && r.score >= 0 && r.score <= 100 ? r.score : null;
  const agreement = origins.size >= 2 ? score(p.agreement) : null,
    consistency = score(p.consistency);
  const confidence =
    completeness != null && quality != null && agreement != null && consistency != null
      ? round(0.3 * completeness + 0.45 * quality + 0.15 * agreement + 0.1 * consistency)
      : null;
  return {
    confidence,
    completeness,
    quality,
    agreement,
    consistency,
    trace,
    breakdown,
    duplicates,
    conflicts: [...conflicts],
    readiness: !invalid && backed(p.readiness) && nonblank(p.readiness?.decision) ? p.readiness?.decision : null,
  };
}
export function checkScope(
  scope: Portfolio["scope"],
  claim?: number | null,
  support?: number | null,
  conflicting = false,
  range?: [number, number],
) {
  if (scope === "different") return "Incomparable";
  if (conflicting) return "Conflicting evidence";
  if (scope !== "matched" || claim == null || support == null || ![claim, support].every((n) => Number.isFinite(n) && n >= 0))
    return "Unverified";
  if (claim === support) return "Supported";
  if (
    range &&
    range.every((n) => Number.isFinite(n) && n >= 0) &&
    range[0] <= claim &&
    claim <= range[1] &&
    range[0] <= support &&
    support <= range[1]
  )
    return "Plausible range";
  return "Review required";
}

// Keep founder material and authenticated reviews on opposite sides of the persistence boundary.
export function founderPortfolio(p?: Portfolio): Portfolio {
  return {
    items: (p?.items ?? [])
      .filter(validItem)
      .map((i) => ({
        id: i.id,
        dimension: i.dimension,
        claim: i.claim,
        origin: i.origin,
        date: i.date,
        segment: i.segment,
        kind: i.kind,
        record: i.record,
        documentId: i.documentId,
        provenance: i.provenance === "AI-inferred" ? "AI-inferred" : "Self-reported",
        stance: i.stance,
      })),
    scope: p?.scope,
    experiments: p?.experiments,
    range: p?.range,
  };
}
export interface ReviewRecord {
  reviewer_id: string;
  created_at: string;
  payload: Portfolio;
}
export function mergeReview(p: Portfolio | undefined, review: ReviewRecord) {
  const base = founderPortfolio(p);
  const r = review.payload;
  const reviewer = review.reviewer_id;
  const items = base.items.map((i) => {
    const rating = r.items.find((x) => x.id === i.id);
    return { ...i, reviewer, weight: rating?.weight, quality: rating?.quality };
  });
  const dimensions: Record<string, DimensionId> = {
    timeSensitivity: "problem",
    escalation: "problem",
    domain: "team",
    delivery: "team",
    availability: "team",
    outcome: "differentiation",
    switching: "differentiation",
    stageTraction: "traction",
    discovery: "market",
    commitmentQuality: "market",
  };
  const backed = (v?: PilotRating, term?: string) =>
    v && items.some((i) => i.id === v.evidenceId && i.provenance !== "AI-inferred" && (!term || dimensions[term] === i.dimension))
      ? { ...v, reviewer }
      : undefined;
  const ratings = Object.fromEntries(Object.entries(r.ratings ?? {}).map(([k, v]) => [k, backed(v, k)]));
  return {
    ...base,
    items,
    ratings,
    agreement: backed(r.agreement),
    consistency: backed(r.consistency),
    readiness: r.readiness ? { ...r.readiness, reviewer } : undefined,
  };
}
