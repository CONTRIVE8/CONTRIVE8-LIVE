// The matching maths in ONE place (no Deno / network imports, so vitest can test it and the edge function can run it).
// The production recompute and the admin preview both call these functions, so what an admin previews is what the engine would store.
//
// Scores are identical to the engine that existed before this module (same formulas, same neutral value of 30 when a list is empty); the only
// additions are the optional "availability" criterion (weight 0 unless an admin raises it) and explicit eligibility rules.

export const MENTOR_CRITERIA = ["skill", "domain", "experience", "availability"] as const;
export type MentorCriterion = (typeof MENTOR_CRITERIA)[number];
export type MentorWeights = Record<MentorCriterion, number>;
export type MatchConfig = { mentor: MentorWeights; idea: { similarity_threshold: number } };

/** What the engine used before anything was saved from the admin screen. */
export const DEFAULT_MATCH_CONFIG: MatchConfig = {
  mentor: { skill: 50, domain: 30, experience: 20, availability: 0 },
  idea: { similarity_threshold: 75 },
};

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100;

/** Reads whatever ai_settings.match_weights holds. A missing criterion keeps its default (as the old engine did); an invalid one falls back to the default
 * for that criterion rather than breaking the run. Retired keys (e.g. "investor") are ignored. */
export function parseMatchConfig(raw: unknown): MatchConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const m = (r.mentor && typeof r.mentor === "object" ? r.mentor : {}) as Record<string, unknown>;
  const mentor = { ...DEFAULT_MATCH_CONFIG.mentor };
  for (const k of MENTOR_CRITERIA) if (isWhole(m[k])) mentor[k] = m[k] as number;
  if (MENTOR_CRITERIA.reduce((a, k) => a + mentor[k], 0) <= 0) Object.assign(mentor, DEFAULT_MATCH_CONFIG.mentor);
  const thr = r.idea && typeof r.idea === "object" ? (r.idea as Record<string, unknown>).similarity_threshold : undefined;
  return { mentor, idea: { similarity_threshold: isWhole(thr) ? thr : DEFAULT_MATCH_CONFIG.idea.similarity_threshold } };
}

/** Share of the score each criterion carries (weights are divided by their total, so they do not need to add up to 100). */
export function weightShares(w: MentorWeights): MentorWeights {
  const total = MENTOR_CRITERIA.reduce((a, k) => a + w[k], 0) || 1;
  return Object.fromEntries(MENTOR_CRITERIA.map((k) => [k, w[k] / total])) as MentorWeights;
}

export function scoreOverlap(a: string[] | null | undefined, b: string[] | null | undefined): number {
  if (!a?.length || !b?.length) return 30;                      // unknown: the engine's long-standing neutral value
  const setB = new Set(b.map((x) => x.toLowerCase()));
  const hits = a.filter((x) => setB.has(x.toLowerCase())).length;
  return Math.min(100, Math.round((hits / Math.max(a.length, 1)) * 100) + 20);
}

export type MemberProfile = { id: string; skills?: string[] | null; interests?: string[] | null; is_banned?: boolean | null };
export type MentorCandidate = {
  id: string; user_id?: string | null; expertise?: string[] | null; years_experience?: number | null; is_verified?: boolean | null;
  availability?: string | null; has_slots?: boolean; banned?: boolean | null; name?: string | null;
};

/** Who may be recommended. A mentor must be approved (is_verified is flipped off on suspension and rejection), the account must not be suspended,
 * the mentor must not have switched themselves to unavailable, and nobody is matched with themselves. */
export function mentorEligibility(m: MentorCandidate, subjectId: string): { ok: boolean; reason?: "not_approved" | "banned" | "unavailable" | "self" } {
  if (!m.is_verified) return { ok: false, reason: "not_approved" };
  if (m.banned) return { ok: false, reason: "banned" };
  if (m.user_id && m.user_id === subjectId) return { ok: false, reason: "self" };
  if ((m.availability ?? "available") === "unavailable") return { ok: false, reason: "unavailable" };
  return { ok: true };
}

export type MentorScore = {
  id: string; name: string | null; score: number;
  parts: MentorWeights;                    // 0-100 for each criterion
  contribution: MentorWeights;             // points each criterion added to the final score (they sum to ~score)
  missing: string[];                       // profile facts that were unknown and so scored with the neutral value
};

export function scoreMentor(profile: MemberProfile, m: MentorCandidate, cfg: MatchConfig): MentorScore {
  const shares = weightShares(cfg.mentor);
  const parts: MentorWeights = {
    skill: scoreOverlap(profile.skills, m.expertise),
    domain: scoreOverlap(profile.interests, m.expertise),
    experience: Math.min(100, ((m.years_experience ?? 0) / 15) * 100),
    availability: m.has_slots ? 100 : 0,
  };
  const contribution = Object.fromEntries(MENTOR_CRITERIA.map((k) => [k, parts[k] * shares[k]])) as MentorWeights;
  const score = Math.round(MENTOR_CRITERIA.reduce((a, k) => a + contribution[k], 0));
  const missing: string[] = [];
  if (!profile.skills?.length) missing.push("This member has no skills listed, so skill matching uses a neutral value");
  if (!profile.interests?.length) missing.push("This member has no interests listed, so domain matching uses a neutral value");
  if (!m.expertise?.length) missing.push("This mentor lists no expertise");
  if (m.years_experience == null) missing.push("This mentor has not entered years of experience");
  return { id: m.id, name: m.name ?? null, score, parts, contribution, missing };
}

/** Same order every time: score, then name, then id (never the order the database happened to return). */
export function rankMentors(profile: MemberProfile, mentors: MentorCandidate[], cfg: MatchConfig): { ranked: MentorScore[]; excluded: Record<string, number> } {
  const excluded: Record<string, number> = {};
  const seen = new Set<string>();
  const ranked: MentorScore[] = [];
  for (const m of mentors) {
    if (seen.has(m.id)) continue;                              // never show a candidate twice
    seen.add(m.id);
    const e = mentorEligibility(m, profile.id);
    if (!e.ok) { excluded[e.reason!] = (excluded[e.reason!] ?? 0) + 1; continue; }
    ranked.push(scoreMentor(profile, m, cfg));
  }
  ranked.sort((a, b) => b.score - a.score || (a.name ?? "").localeCompare(b.name ?? "") || a.id.localeCompare(b.id));
  return { ranked, excluded };
}

export type IdeaCandidate = { id: string; title?: string | null; description?: string | null };
export type IdeaScore = { id: string; title: string | null; score: number; overlap: number; stored: boolean; missing: string[] };

export function scoreIdea(profile: MemberProfile, idea: IdeaCandidate, cfg: MatchConfig): IdeaScore {
  const text = `${idea.title ?? ""} ${idea.description ?? ""}`.toLowerCase();
  const overlap = (profile.interests ?? []).filter((i) => i && text.includes(i.toLowerCase())).length;
  const score = Math.min(100, overlap * 25 + 30);
  return { id: idea.id, title: idea.title ?? null, score, overlap, stored: score >= cfg.idea.similarity_threshold,
    missing: profile.interests?.length ? [] : ["This member has no interests listed, so no idea can match on interests"] };
}

export function rankIdeas(profile: MemberProfile, ideas: IdeaCandidate[], cfg: MatchConfig): IdeaScore[] {
  const seen = new Set<string>();
  const out: IdeaScore[] = [];
  for (const i of ideas) { if (seen.has(i.id)) continue; seen.add(i.id); out.push(scoreIdea(profile, i, cfg)); }
  return out.sort((a, b) => b.score - a.score || (a.title ?? "").localeCompare(b.title ?? "") || a.id.localeCompare(b.id));
}
