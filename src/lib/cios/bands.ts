// CIOS benchmark tables, transcribed from the CIOS specification (CIOS_FinaL.txt).
// They are data, not logic, and are versioned so a change to any band is visible in every saved result.
//
// Boundary rule used everywhere: each band includes its LOWER edge ("lo <= x < hi"). The spec's worked examples are
// illustrative and disagree with each other on exact edges (e.g. it scores Rs 100 Cr as 80 although the table row "100-500" says 90),
// so one consistent rule is applied and tested.
//
// Things the spec does NOT define are deliberately absent (see UNDEFINED_IN_SPEC): they are never guessed.

import { SPEC_GAPS } from "./gaps";

export const CIOS_BENCHMARK_VERSION = "cios-spec-v1";

export interface Band { lo: number; score: number; label: string }

/** Picks the band with the highest lower edge that is <= value. */
export function pickBand(bands: Band[], value: number): Band | null {
  if (!Number.isFinite(value)) return null;
  let found: Band | null = null;
  for (const b of bands) if (value >= b.lo && (!found || b.lo > found.lo)) found = b;
  return found;
}

const NEG = -Infinity;
const CR = 1; // market sizes are held in Rs crore

export const MARKET_SIZE_BANDS: Band[] = [
  { lo: NEG, score: 20, label: "Below Rs 1 Cr" },
  { lo: 1 * CR, score: 40, label: "Rs 1-5 Cr" },
  { lo: 5 * CR, score: 60, label: "Rs 5-20 Cr" },
  { lo: 20 * CR, score: 70, label: "Rs 20-50 Cr" },
  { lo: 50 * CR, score: 80, label: "Rs 50-100 Cr" },
  { lo: 100 * CR, score: 90, label: "Rs 100-500 Cr" },
  { lo: 500 * CR, score: 100, label: "Above Rs 500 Cr" },
];

export const CAGR_BANDS: Band[] = [
  { lo: NEG, score: 10, label: "< 0%" }, { lo: 0, score: 30, label: "0-5%" }, { lo: 5, score: 50, label: "5-10%" },
  { lo: 10, score: 70, label: "10-15%" }, { lo: 15, score: 80, label: "15-20%" }, { lo: 20, score: 90, label: "20-30%" }, { lo: 30, score: 100, label: "> 30%" },
];

export const INVESTMENT_GROWTH_BANDS: Band[] = [
  { lo: NEG, score: 10, label: "< 0%" }, { lo: 0, score: 30, label: "0-10%" }, { lo: 10, score: 50, label: "10-25%" },
  { lo: 25, score: 70, label: "25-50%" }, { lo: 50, score: 80, label: "50-100%" }, { lo: 100, score: 90, label: "100-200%" }, { lo: 200, score: 100, label: "> 200%" },
];

/** Relevant competitor counts: some competition proves a market, too much suggests saturation. */
export function competitorBandScore(n: number): { score: number; label: string } | null {
  if (!Number.isInteger(n) || n < 0) return null;
  if (n === 0) return { score: 25, label: "0 competitors" };
  if (n <= 3) return { score: 60, label: "1-3 competitors" };
  if (n <= 10) return { score: 85, label: "4-10 competitors" };
  if (n <= 25) return { score: 65, label: "11-25 competitors" };
  return { score: 45, label: "more than 25 competitors" };
}

/** Annual revenue in rupees. */
export const REVENUE_BANDS: Band[] = [
  { lo: NEG, score: 10, label: "Rs 0" }, // only exactly 0 is "none"; handled in revenueScore
  { lo: 0, score: 30, label: "Under Rs 1L" },
  { lo: 1e5, score: 50, label: "Rs 1L-10L" },
  { lo: 1e6, score: 70, label: "Rs 10L-50L" },
  { lo: 5e6, score: 85, label: "Rs 50L-1Cr" },
  { lo: 1e7, score: 100, label: "Rs 1Cr or more" },
];
export function revenueScore(annualRupees: number): { score: number; label: string } | null {
  if (!Number.isFinite(annualRupees) || annualRupees < 0) return null;
  if (annualRupees === 0) return { score: 10, label: "Rs 0" };
  const b = pickBand(REVENUE_BANDS.filter((x) => x.lo >= 0), annualRupees);
  return b ? { score: b.score, label: b.label } : null;
}

export const GROWTH_BANDS: Band[] = [
  { lo: NEG, score: 10, label: "Negative" }, { lo: 0, score: 30, label: "0-10%" }, { lo: 10, score: 50, label: "10-25%" },
  { lo: 25, score: 70, label: "25-50%" }, { lo: 50, score: 85, label: "50-100%" }, { lo: 100, score: 100, label: "> 100%" },
];

export const COMMITMENT_BANDS: Band[] = [
  { lo: 0, score: 10, label: "None" }, { lo: 1, score: 30, label: "1" }, { lo: 2, score: 50, label: "2-3" },
  { lo: 4, score: 70, label: "4-5" }, { lo: 6, score: 85, label: "6-10" }, { lo: 11, score: 100, label: "> 10" },
];

export const COMMITMENT_TYPES = [
  { id: "contract", label: "Signed customer contract" }, { id: "loi", label: "Letter of intent" }, { id: "po", label: "Purchase order" },
  { id: "advance", label: "Advance payment / booking" }, { id: "pilot", label: "Pilot agreement" },
  { id: "partnership", label: "Partnership agreement" }, { id: "preorder", label: "Confirmed pre-orders" },
] as const;

// Customer benchmark, SEED STAGE only (the spec gives no table for other stages).
export const CUSTOMER_THRESHOLDS = [10, 50, 100, 500, 1000, 5000, 10000, 50000] as const;
export const CUSTOMER_TABLE_SEED: Record<string, (number | null)[]> = {
  "B2C": [20, 30, 40, 55, 70, 85, 95, 100],
  "B2B SaaS": [30, 45, 60, 80, 90, 100, null, null],
  "Enterprise B2B": [40, 60, 75, 95, 100, null, null, null],
  "Marketplace": [20, 30, 45, 60, 75, 90, 100, null],
  "D2C": [20, 30, 40, 55, 70, 85, 95, 100],
  "FinTech": [20, 30, 45, 60, 75, 90, 100, null],
  "EdTech": [20, 30, 45, 60, 75, 90, 100, null],
  "HealthTech": [20, 35, 50, 65, 80, 95, 100, null],
};
export const CIOS_BUSINESS_MODELS = Object.keys(CUSTOMER_TABLE_SEED);

/** Score for the largest listed customer count that has been reached. null when below the first column or the model has no table. */
export function customerScoreSeed(model: string, customers: number): { score: number; label: string } | null {
  const row = CUSTOMER_TABLE_SEED[model];
  if (!row || !Number.isFinite(customers) || customers < 0) return null;
  let out: { score: number; label: string } | null = null;
  CUSTOMER_THRESHOLDS.forEach((t, i) => { const v = row[i]; if (customers >= t && v != null) out = { score: v, label: `${t}+ customers (${model}, seed)` }; });
  return out;
}

export const COMPETITOR_RATINGS = [
  { id: "much_worse", label: "Much worse", score: 20 }, { id: "worse", label: "Worse", score: 40 }, { id: "same", label: "About the same", score: 50 },
  { id: "better", label: "Better", score: 70 }, { id: "much_better", label: "Much better", score: 90 }, { id: "clearly_superior", label: "Clearly superior", score: 100 },
] as const;

export const DEFENSIBILITY_FACTORS = [
  { id: "tech", label: "Proprietary technology" }, { id: "data", label: "Proprietary data" }, { id: "network", label: "Network effects" },
  { id: "switching", label: "Switching costs" }, { id: "ip", label: "IP / brand / partnerships" },
] as const;

export const UNIQUE_ADVANTAGE_LEVELS = [
  { id: "none", label: "No clear advantage", score: 20 }, { id: "weak", label: "Weak advantage", score: 40 }, { id: "moderate", label: "Moderate advantage", score: 60 },
  { id: "strong", label: "Strong advantage", score: 80 }, { id: "very_strong", label: "Very strong / difficult to copy", score: 100 },
] as const;

export const TEAM_LEVELS = {
  experience: [["none", "No relevant experience", 20], ["limited", "Limited", 40], ["some", "Some relevant experience", 60], ["strong", "Strong relevant experience", 80], ["extensive", "Extensive / direct experience", 100]],
  technical: [["none", "No technical capability", 20], ["basic", "Basic", 40], ["moderate", "Moderate", 60], ["strong", "Strong", 80], ["expert", "Expert / highly capable", 100]],
  track: [["none", "No significant achievement", 20], ["minor", "Minor achievements", 40], ["some", "Some meaningful achievements", 60], ["strong", "Strong achievements", 80], ["multiple", "Multiple major achievements", 100]],
  completeness: [["major_gaps", "Major roles missing", 20], ["gaps", "Several gaps", 40], ["some", "Some important roles covered", 60], ["most", "Most key roles covered", 80], ["all", "All critical roles covered", 100]],
} as const satisfies Record<string, readonly (readonly [string, string, number])[]>;

export const EVIDENCE_SOURCES = [
  { id: "government", label: "Government / regulatory", score: 100 }, { id: "peer_reviewed", label: "Peer-reviewed research", score: 90 },
  { id: "database", label: "Established database", score: 80 }, { id: "media", label: "Reputable media", score: 70 },
  { id: "founder_claim", label: "Founder claim", score: 50 }, { id: "unverified_web", label: "Unverified website", score: 30 }, { id: "none", label: "No evidence", score: 0 },
] as const;

export const REALITY_PENALTY_BANDS = "ratio <= 1.2: 0; <= 1.5: 3; <= 3.0: 7; above 3.0: 15 (zero evidence with a positive claim: 15)";

/** Parts of CIOS the spec names but gives no formula or benchmark for (full detail with ids: gaps.ts). Results that depend on them are reported as not computable. */
export const UNDEFINED_IN_SPEC: readonly string[] = SPEC_GAPS.map((g) => g.title);

// ---------------------------------------------------------------------------------------------------------------------------------
// Benchmark registry: one typed definition per benchmark, so tests and screens can list every range, unit and boundary rule.
// ---------------------------------------------------------------------------------------------------------------------------------
export interface BenchmarkDefinition {
  id: string; dimension: "problem" | "market" | "feasibility" | "differentiation" | "traction" | "team";
  subScore: string; inputType: "number" | "integer" | "level"; unit: string; version: string;
  appliesTo?: { stage?: string; businessModel?: string };
  bands: Band[];
  boundary: "lower-inclusive";
  /** what happens to a value under the lowest listed edge */
  belowRange: "lowest-band" | "undefined";
  note?: string;
}
const def = (d: Omit<BenchmarkDefinition, "version" | "boundary">): BenchmarkDefinition => ({ ...d, version: CIOS_BENCHMARK_VERSION, boundary: "lower-inclusive" });

const competitorBands: Band[] = [
  { lo: 0, score: 25, label: "0 competitors" }, { lo: 1, score: 60, label: "1-3 competitors" }, { lo: 4, score: 85, label: "4-10 competitors" },
  { lo: 11, score: 65, label: "11-25 competitors" }, { lo: 26, score: 45, label: "more than 25 competitors" },
];
const customerBandsFor = (model: string): Band[] =>
  CUSTOMER_THRESHOLDS.flatMap((t, i) => { const v = CUSTOMER_TABLE_SEED[model][i]; return v == null ? [] : [{ lo: t, score: v, label: `${t}+ customers` }]; });

export const BENCHMARKS: readonly BenchmarkDefinition[] = [
  def({ id: "market.size", dimension: "market", subScore: "TAM / SAM / SOM score", inputType: "number", unit: "Rs crore", bands: MARKET_SIZE_BANDS, belowRange: "lowest-band" }),
  def({ id: "market.cagr", dimension: "market", subScore: "CAGR score", inputType: "number", unit: "% per year", bands: CAGR_BANDS, belowRange: "lowest-band" }),
  def({ id: "market.investment_growth", dimension: "market", subScore: "Investment Growth score", inputType: "number", unit: "% change", bands: INVESTMENT_GROWTH_BANDS, belowRange: "lowest-band" }),
  def({ id: "market.validation", dimension: "market", subScore: "Market Validation", inputType: "integer", unit: "relevant competitors", bands: competitorBands, belowRange: "undefined", note: "Saturation lowers the score above 10 competitors" }),
  def({ id: "traction.revenue", dimension: "traction", subScore: "Revenue score", inputType: "number", unit: "Rs per year", bands: REVENUE_BANDS.filter((b) => b.lo >= 0), belowRange: "undefined", note: "Exactly Rs 0 scores 10" }),
  def({ id: "traction.growth", dimension: "traction", subScore: "Growth score", inputType: "number", unit: "% growth", bands: GROWTH_BANDS, belowRange: "lowest-band" }),
  def({ id: "traction.commitments", dimension: "traction", subScore: "Commitments score", inputType: "integer", unit: "verified commitments", bands: COMMITMENT_BANDS, belowRange: "undefined" }),
  ...CIOS_BUSINESS_MODELS.map((m) => def({ id: `traction.customers.seed.${m}`, dimension: "traction", subScore: "Customers score", inputType: "integer", unit: "customers", appliesTo: { stage: "seed", businessModel: m }, bands: customerBandsFor(m), belowRange: "undefined", note: "The spec gives no score for fewer than 10 customers (GAP-05)" })),
];
export const benchmarkById = (id: string): BenchmarkDefinition | undefined => BENCHMARKS.find((b) => b.id === id);

/** Generic customer score for any stage table: the score of the largest listed count that has been reached. */
export function customerScoreFromTable(t: { thresholds: number[]; rows: Record<string, (number | null)[]>; belowFirst?: number }, model: string, customers: number): { score: number; label: string } | null {
  const row = t.rows[model];
  if (!row || !Number.isFinite(customers) || customers < 0) return null;
  let out: { score: number; label: string } | null = t.belowFirst != null && customers < t.thresholds[0] ? { score: t.belowFirst, label: `fewer than ${t.thresholds[0]} customers (${model})` } : null;
  t.thresholds.forEach((th, i) => { const v = row[i]; if (customers >= th && v != null) out = { score: v, label: `${th}+ customers (${model})` }; });
  return out;
}
