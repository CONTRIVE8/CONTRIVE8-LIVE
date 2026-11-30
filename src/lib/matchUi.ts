// Pure helpers for the Match Engine screen: validation (the database validates again) and comparing two settings.
import { MENTOR_CRITERIA, type MatchConfig, type MentorCriterion } from "@/lib/adminApi";

export const CRITERIA_INFO: Record<MentorCriterion, { label: string; help: string }> = {
  skill: { label: "Skills", help: "How much of the member's listed skills the mentor's expertise covers." },
  domain: { label: "Interests / domain", help: "How much of the member's interests the mentor's expertise covers." },
  experience: { label: "Mentor experience", help: "The mentor's years of experience, full marks at 15 years." },
  availability: { label: "Availability", help: "Whether the mentor has open booking slots. Off (0) by default, so existing results do not change until you raise it." },
};

export type DraftError = Partial<Record<MentorCriterion | "threshold" | "total", string>>;

export function validateDraft(c: MatchConfig): DraftError {
  const e: DraftError = {};
  for (const k of MENTOR_CRITERIA) {
    const v = c.mentor[k];
    if (typeof v !== "number" || !Number.isFinite(v) || !Number.isInteger(v) || v < 0 || v > 100) e[k] = "Use a whole number from 0 to 100";
  }
  if (!Object.keys(e).length && MENTOR_CRITERIA.reduce((a, k) => a + c.mentor[k], 0) <= 0) e.total = "At least one criterion needs a weight above 0";
  const t = c.idea.similarity_threshold;
  if (typeof t !== "number" || !Number.isFinite(t) || t < 0 || t > 100) e.threshold = "Use a number from 0 to 100";
  return e;
}

export const sameConfig = (a: MatchConfig, b: MatchConfig) =>
  MENTOR_CRITERIA.every((k) => a.mentor[k] === b.mentor[k]) && a.idea.similarity_threshold === b.idea.similarity_threshold;

/** Share of the final score each criterion carries (weights are divided by their total). */
export function shares(c: MatchConfig): Record<MentorCriterion, number> {
  const total = MENTOR_CRITERIA.reduce((a, k) => a + c.mentor[k], 0) || 1;
  return Object.fromEntries(MENTOR_CRITERIA.map((k) => [k, Math.round((c.mentor[k] / total) * 100)])) as Record<MentorCriterion, number>;
}

export function diffConfig(from: MatchConfig, to: MatchConfig): Array<{ label: string; from: number; to: number }> {
  const out: Array<{ label: string; from: number; to: number }> = [];
  for (const k of MENTOR_CRITERIA) if (from.mentor[k] !== to.mentor[k]) out.push({ label: CRITERIA_INFO[k].label, from: from.mentor[k], to: to.mentor[k] });
  if (from.idea.similarity_threshold !== to.idea.similarity_threshold) out.push({ label: "Idea similarity threshold", from: from.idea.similarity_threshold, to: to.idea.similarity_threshold });
  return out;
}

export const EXCLUDED_LABELS: Record<string, string> = { not_approved: "not approved as a mentor", banned: "account suspended", self: "is the member themselves", unavailable: "switched to unavailable" };
