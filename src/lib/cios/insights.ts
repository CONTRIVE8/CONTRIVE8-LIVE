// Plain-language findings derived ONLY from the deterministic result: nothing here scores anything or calls a model.
// Every line carries the finding it came from (`basis`), so a recommendation can always be traced to a number or a missing input.
// Wording never promises a score will rise; changing an answer does not change the facts behind it.
import { GAP_BY_ID } from "./gaps";
import type { CiosResult, DimensionId } from "./engine";

export interface Insight { id: string; kind: "strength" | "risk" | "action"; dimension?: DimensionId; text: string; basis: string }
const LABEL: Record<DimensionId, string> = { problem: "Problem", market: "Market", feasibility: "Feasibility", differentiation: "Differentiation", traction: "Traction", team: "Team" };
const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
const DIMS = Object.keys(LABEL) as DimensionId[];

export function executiveSummary(r: CiosResult): { headline: string; strengths: Insight[]; risks: Insight[]; nextActions: Insight[] } {
  const scored = DIMS.filter((d) => r.dimensions[d] != null).sort((a, b) => (r.dimensions[b] as number) - (r.dimensions[a] as number));
  const strengths: Insight[] = scored.filter((d) => (r.dimensions[d] as number) >= 70).slice(0, 2).map((d) => ({ id: `strength-${d}`, kind: "strength", dimension: d, text: `${LABEL[d]} scores ${fmt(r.dimensions[d] as number)}/100.`, basis: `${d} dimension score` }));
  const risks: Insight[] = [];
  for (const d of [...scored].reverse().filter((x) => (r.dimensions[x] as number) < 50).slice(0, 2)) risks.push({ id: `risk-low-${d}`, kind: "risk", dimension: d, text: `${LABEL[d]} is the weak spot at ${fmt(r.dimensions[d] as number)}/100.`, basis: `${d} dimension score` });
  for (const d of DIMS) {
    const dr = r.dimensionDetails[d];
    if (dr.status === "UNSUPPORTED") risks.push({ id: `risk-unsupported-${d}`, kind: "risk", dimension: d, text: `${LABEL[d]} cannot be scored yet: ${dr.gaps.length ? dr.gaps.map((g) => GAP_BY_ID[g]?.needs ?? g).join("; ") : "part of its method is not defined"}.`, basis: dr.gaps.join(", ") || "dimension status" });
    if (dr.status === "FAILED") risks.push({ id: `risk-failed-${d}`, kind: "risk", dimension: d, text: `${LABEL[d]} was not scored because an input is invalid.`, basis: dr.invalid[0] ?? "invalid input" });
  }
  if (r.reality.penalty > 0) risks.push({ id: "risk-reality", kind: "risk", text: `A claim is larger than the evidence supports (penalty ${r.reality.penalty}).`, basis: r.reality.checks.filter((c) => (c.penalty ?? 0) > 0).map((c) => c.label).join(", ") });
  if (r.confidence.score != null && r.confidence.score < 60) risks.push({ id: "risk-confidence", kind: "risk", text: `Confidence is ${fmt(r.confidence.score)}/100, so the score is held down.`, basis: "confidence score" });
  const headline = r.final != null ? `Final score ${fmt(r.final)}/100 (framework ${fmt(r.framework.score as number)}, confidence ${fmt(r.confidence.score as number)}).`
    : `No final score yet: ${r.blockers.length} thing${r.blockers.length === 1 ? "" : "s"} still needed. ${scored.length} of 6 dimensions could be scored.`;
  return { headline, strengths, risks: risks.slice(0, 6), nextActions: improvementPlan(r).slice(0, 3) };
}

export function improvementPlan(r: CiosResult): Insight[] {
  const out: Insight[] = [];
  for (const d of DIMS) {
    const dr = r.dimensionDetails[d];
    if (dr.status === "FAILED") out.push({ id: `fix-${d}`, kind: "action", dimension: d, text: `Correct the invalid ${LABEL[d]} input: ${dr.invalid.slice(0, 2).join("; ")}.`, basis: `${LABEL[d]} status FAILED` });
    else if (dr.status === "INCOMPLETE" || dr.status === "PARTIAL") out.push({ id: `provide-${d}`, kind: "action", dimension: d, text: `Provide for ${LABEL[d]}: ${dr.missing.slice(0, 3).join("; ")}${dr.missing.length > 3 ? `; and ${dr.missing.length - 3} more` : ""}.`, basis: `${LABEL[d]} status ${dr.status}` });
    else if (dr.status === "COMPLETE" && dr.score != null && dr.score < 60) {
      const low = dr.components.filter((c) => c.value != null).sort((a, b) => (a.value as number) - (b.value as number))[0];
      if (low) out.push({ id: `improve-${d}`, kind: "action", dimension: d, text: `${LABEL[d]}'s lowest part is ${low.label} (${fmt(low.value as number)}/100). Only a real change behind that number (not a different answer) would move it.`, basis: `${low.label}${low.band ? ` · ${low.band}` : ""}` });
    }
  }
  for (const c of r.reality.checks) if ((c.penalty ?? 0) > 0) out.push({ id: `reality-${c.label}`, kind: "action", text: `Your "${c.label}" claim is ${c.ratio != null ? `${c.ratio.toFixed(1)}x` : "unsupported by"} the evidence-supported figure. Support it with evidence, or state the supported figure.`, basis: `Reality Check · ${c.band}` });
  const det = r.confidence.detail;
  if (det.completeness.missingFields.length) out.push({ id: "complete-fields", kind: "action", text: `Answer ${det.completeness.missingFields.length} unanswered required question${det.completeness.missingFields.length === 1 ? "" : "s"} to raise completeness.`, basis: `Completeness ${r.confidence.completeness ?? "n/a"}%` });
  const claims = det.evidence.items.filter((e) => e.verification === "claimed").map((e) => e.field);
  if (claims.length) out.push({ id: "evidence-sources", kind: "action", text: `${claims.length} figure${claims.length === 1 ? " is" : "s are"} a founder claim. A source such as a government dataset, research paper or established database scores higher: ${claims.slice(0, 3).join(", ")}${claims.length > 3 ? "…" : ""}.`, basis: `Evidence quality ${r.confidence.evidenceQuality ?? "n/a"}` });
  if (r.confidence.consistency == null) out.push({ id: "consistency", kind: "action", text: "Consistency needs at least 3 independent analyses, which the product cannot run yet. The final score stays unavailable until it can.", basis: "GAP-07" });
  return out.slice(0, 10);
}
