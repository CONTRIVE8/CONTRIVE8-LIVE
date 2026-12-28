// Approved decisions that fill a gap in the CIOS specification are supplied as DATA through this config. With nothing approved
// (the default) every gap stays open and the engine reports it instead of guessing. Approving one means: add the data here (or pass it in),
// list its decision id, bump the benchmark version, add tests, and record it in docs/CIOS_IMPLEMENTATION_DECISIONS.md.
import type { Band } from "./bands";
import type { FrameworkDefinition } from "./frameworks";

export interface CustomerTable { thresholds: number[]; rows: Record<string, (number | null)[]>; belowFirst?: number }
export interface CiosConfig {
  pilot?: boolean;
  /** Supplied by the review layer, never by founder answers or AI extraction. */
  reviewRecord?: import("./pilotEvidence").ReviewRecord;
  pilotReview?: import("./pilot").PilotReview;
  /** GAP-02: bands that turn annual loss (Rs), annual hours lost, and productivity loss (Rs) into 0-100 scores */
  impactBands?: { financial?: Band[]; time?: Band[]; productivity?: Band[] };
  /** GAP-01: node ids and weights (adding to 1) that make up the Problem dimension, e.g. [["pain", 0.6], ["frequency", 0.4]] */
  problemParts?: [string, number][];
  /** GAP-06: novelty score and confidence-point penalty used when fewer than 3 competitors were analysed */
  noveltyFallback?: { score: number; confidencePenalty: number };
  /** GAP-05: extra customer tables by stage id (the Seed table is built in) */
  customerTables?: Record<string, CustomerTable>;
  /** GAP-08: extra approved frameworks */
  frameworks?: FrameworkDefinition[];
  approvedDecisionIds: string[];
}
export const DEFAULT_CIOS_CONFIG: CiosConfig = { approvedDecisionIds: [] };
