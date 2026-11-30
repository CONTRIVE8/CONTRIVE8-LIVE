// Reality Check (CIOS Final): Ratio = Claimed / EvidenceSupported, then a penalty band. The penalty is stored as a POSITIVE magnitude and
// subtracted once in the final formula (the spec shows -3/-7/-15 but says not to subtract a negative number).
//   ratio <= 1.2 -> 0;  <= 1.5 -> 3;  <= 3.0 -> 7;  > 3.0 -> 15;  supported = 0 and claimed > 0 -> 15 (major exaggeration).
// Missing evidence is NOT exaggeration: if no supported value was established the claim is "insufficient_evidence" and carries no penalty.
import { CIOS_REALITY_POLICY_VERSION } from "./versions";

export type RealityStatus = "no_penalty" | "penalty" | "insufficient_evidence" | "invalid";
export interface RealityClaimInput { label: string; claimed: number | null | undefined; evidenceSupported: number | null | undefined; evidenceRef?: string }
export interface RealityCheck {
  label: string; claimed: number | null; evidenceSupported: number | null; ratio: number | null; penalty: number | null;
  status: RealityStatus; band: string; evidenceRef?: string; policyVersion: string; note?: string;
}

const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export function realityPenalty(claimed: number, supported: number): number | null {
  if (!fin(claimed) || !fin(supported) || claimed < 0 || supported < 0) return null;
  if (supported === 0) return claimed > 0 ? 15 : 0;
  const ratio = claimed / supported;
  if (ratio <= 1.2) return 0;
  if (ratio <= 1.5) return 3;
  if (ratio <= 3.0) return 7;
  return 15;
}
export function realityBand(penalty: number): string {
  return penalty === 0 ? "ratio up to 1.2" : penalty === 3 ? "ratio above 1.2 up to 1.5" : penalty === 7 ? "ratio above 1.5 up to 3.0" : "ratio above 3.0";
}

export function assessClaim(c: RealityClaimInput): RealityCheck {
  const base = { label: c.label, evidenceRef: c.evidenceRef, policyVersion: CIOS_REALITY_POLICY_VERSION };
  const claimed = fin(c.claimed) ? c.claimed : null; const supported = fin(c.evidenceSupported) ? c.evidenceSupported : null;
  if (c.claimed != null && claimed == null) return { ...base, claimed: null, evidenceSupported: supported, ratio: null, penalty: null, status: "invalid", band: "invalid claim", note: "The claimed value is not a number" };
  if (c.evidenceSupported != null && supported == null) return { ...base, claimed, evidenceSupported: null, ratio: null, penalty: null, status: "invalid", band: "invalid evidence", note: "The evidence-supported value is not a number" };
  if (claimed == null || supported == null) return { ...base, claimed, evidenceSupported: supported, ratio: null, penalty: null, status: "insufficient_evidence", band: "not assessed", note: "No evidence-supported value was established, so no penalty is applied" };
  const p = realityPenalty(claimed, supported);
  if (p == null) return { ...base, claimed, evidenceSupported: supported, ratio: null, penalty: null, status: "invalid", band: "negative value", note: "Claims and evidence-supported values cannot be negative" };
  const ratio = supported > 0 ? claimed / supported : null;
  const band = supported === 0 && claimed > 0 ? "no evidence supports a positive claim" : realityBand(p);
  return { ...base, claimed, evidenceSupported: supported, ratio, penalty: p, status: p > 0 ? "penalty" : "no_penalty", band };
}

/** reality-v1: several penalties combine as the largest single one (the spec is silent; see GAP-09). */
export function combinePenalties(checks: RealityCheck[]): number {
  const p = checks.map((c) => c.penalty).filter((x): x is number => x != null && x > 0);
  return p.length ? Math.max(...p) : 0;
}
export const REALITY_COMBINE_RULE = "The largest single penalty is applied (the spec does not say how several combine)";
