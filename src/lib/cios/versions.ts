// Every completed CIOS evaluation records these so an old result can be explained and reproduced after a rule changes.
// Change a number below only together with a new version string, a test and a note in docs/CIOS_IMPLEMENTATION_DECISIONS.md.
export const CIOS_FORMULA_VERSION = "cios-formula-v2";
export const CIOS_EVIDENCE_POLICY_VERSION = "evidence-v1";
export const CIOS_COMPLETENESS_POLICY_VERSION = "completeness-v1";
export const CIOS_CONSISTENCY_POLICY_VERSION = "consistency-v1";
export const CIOS_REALITY_POLICY_VERSION = "reality-v1";

export interface CiosVersions {
  formula: string; benchmark: string; framework: string | null;
  evidencePolicy: string; completenessPolicy: string; consistencyPolicy: string; realityPolicy: string;
  /** ids of approved decisions (see docs/CIOS_IMPLEMENTATION_DECISIONS.md) that were active for this run */
  decisions: string[];
}
