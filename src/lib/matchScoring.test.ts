import { describe, expect, it } from "vitest";
import { DEFAULT_MATCH_CONFIG, mentorEligibility, parseMatchConfig, rankIdeas, rankMentors, scoreIdea, scoreMentor, scoreOverlap, weightShares,
  type MatchConfig, type MemberProfile, type MentorCandidate } from "../../supabase/functions/_shared/matchScoring";

// The engine exactly as it was before this module existed (copied from the old edge function), used to prove nothing changed for default settings.
function legacyMentorScore(profile: { skills?: string[]; interests?: string[] }, m: { expertise?: string[]; years_experience?: number | null }, w: { skill?: number; domain?: number; experience?: number }) {
  const mt = (w.skill ?? 50) + (w.domain ?? 30) + (w.experience ?? 20) || 100;
  const skill = scoreOverlap(profile.skills ?? [], m.expertise ?? []);
  const domain = scoreOverlap(profile.interests ?? [], m.expertise ?? []);
  const exp = Math.min(100, ((m.years_experience ?? 0) / 15) * 100);
  return Math.round(skill * ((w.skill ?? 50) / mt) + domain * ((w.domain ?? 30) / mt) + exp * ((w.experience ?? 20) / mt));
}
const cfg = (m: Partial<MatchConfig["mentor"]> = {}, thr = 75): MatchConfig => ({ mentor: { ...DEFAULT_MATCH_CONFIG.mentor, ...m }, idea: { similarity_threshold: thr } });
const me: MemberProfile = { id: "me", skills: ["React", "Node"], interests: ["EdTech", "AI"] };
const mentor = (o: Partial<MentorCandidate> = {}): MentorCandidate => ({ id: "m1", user_id: "mu1", name: "Mia", expertise: ["react", "ai"], years_experience: 6, is_verified: true, availability: "available", has_slots: true, banned: false, ...o });

describe("parseMatchConfig", () => {
  it("returns the engine's long-standing defaults when nothing is saved", () => {
    expect(parseMatchConfig(null).mentor).toEqual({ skill: 50, domain: 30, experience: 20, availability: 0 });
    expect(parseMatchConfig({}).idea.similarity_threshold).toBe(75);
  });
  it("keeps saved values, ignores retired keys, and defaults a missing availability to 0", () => {
    const c = parseMatchConfig({ mentor: { skill: 10, domain: 10, experience: 80 }, investor: { industry: 1 }, idea: { similarity_threshold: 40 } });
    expect(c.mentor).toEqual({ skill: 10, domain: 10, experience: 80, availability: 0 });
    expect(c.idea.similarity_threshold).toBe(40);
  });
  it("falls back safely for negative, non-finite, out-of-range or all-zero values", () => {
    expect(parseMatchConfig({ mentor: { skill: -5, domain: NaN, experience: 500 } }).mentor).toEqual(DEFAULT_MATCH_CONFIG.mentor);
    expect(parseMatchConfig({ mentor: { skill: 0, domain: 0, experience: 0, availability: 0 } }).mentor).toEqual(DEFAULT_MATCH_CONFIG.mentor);
    expect(parseMatchConfig({ idea: { similarity_threshold: 150 } }).idea.similarity_threshold).toBe(75);
  });
});

describe("scoring is unchanged for the default settings", () => {
  it("matches the old engine for many profile/mentor combinations and weight sets", () => {
    const profiles = [{ skills: [], interests: [] }, { skills: ["React"], interests: [] }, { skills: ["React", "Go"], interests: ["AI", "Fintech"] }];
    const mentors = [{ expertise: [], years_experience: null }, { expertise: ["react"], years_experience: 0 }, { expertise: ["ai", "go", "react"], years_experience: 20 }];
    const weights = [{ skill: 50, domain: 30, experience: 20 }, { skill: 100, domain: 0, experience: 0 }, { skill: 0, domain: 0, experience: 100 }, { skill: 5, domain: 5, experience: 5 }];
    for (const p of profiles) for (const m of mentors) for (const w of weights) {
      const now = scoreMentor({ id: "x", ...p }, { id: "m", ...m, is_verified: true }, cfg(w)).score;
      expect(now).toBe(legacyMentorScore(p, m, w));
    }
  });
  it("idea scoring is overlap*25+30 capped at 100, as before", () => {
    const idea = { id: "i", title: "AI for EdTech", description: "learning tools" };
    expect(scoreIdea({ id: "x", interests: ["ai", "edtech"] }, idea, cfg()).score).toBe(80);
    expect(scoreIdea({ id: "x", interests: [] }, idea, cfg()).score).toBe(30);
    expect(scoreIdea({ id: "x", interests: ["a", "b", "c", "d", "e"] }, { id: "i", title: "a b c d e", description: "" }, cfg()).score).toBe(100);
  });
});

describe("a weight change changes real rankings", () => {
  const veteran = mentor({ id: "vet", name: "Vee", expertise: ["cooking"], years_experience: 30 });       // no skill overlap, very experienced
  const match = mentor({ id: "fit", name: "Fay", expertise: ["react", "node"], years_experience: 1 });    // strong skill overlap, junior
  it("skill-heavy weights rank the skill match first", () => {
    expect(rankMentors(me, [veteran, match], cfg({ skill: 90, domain: 5, experience: 5 })).ranked[0].id).toBe("fit");
  });
  it("experience-heavy weights rank the veteran first", () => {
    expect(rankMentors(me, [veteran, match], cfg({ skill: 5, domain: 5, experience: 90 })).ranked[0].id).toBe("vet");
  });
  it("the availability criterion reorders only when it has weight", () => {
    const busy = mentor({ id: "busy", name: "Ben", has_slots: false }), open = mentor({ id: "open", name: "Olu", has_slots: true });
    const off = rankMentors(me, [busy, open], cfg()).ranked.map((r) => r.score);
    expect(off[0]).toBe(off[1]);                                               // weight 0: identical scores
    expect(rankMentors(me, [busy, open], cfg({ availability: 50 })).ranked[0].id).toBe("open");
  });
  it("contributions add up to the score and shares follow the weights", () => {
    const s = scoreMentor(me, match, cfg({ skill: 60, domain: 20, experience: 20 }));
    const sum = s.contribution.skill + s.contribution.domain + s.contribution.experience + s.contribution.availability;
    expect(Math.round(sum)).toBe(s.score);
    expect(weightShares(cfg({ skill: 1, domain: 1, experience: 2 }).mentor).experience).toBeCloseTo(0.5);
  });
  it("identical inputs always give identical rankings (and ties break by name then id)", () => {
    const a = mentor({ id: "b", name: "Zed" }), b = mentor({ id: "a", name: "Zed" }), c = mentor({ id: "c", name: "Amy" });
    const r1 = rankMentors(me, [a, b, c], cfg()).ranked.map((x) => x.id), r2 = rankMentors(me, [c, b, a], cfg()).ranked.map((x) => x.id);
    expect(r1).toEqual(r2); expect(r1).toEqual(["c", "a", "b"]);
  });
});

describe("eligibility", () => {
  it("excludes unapproved, suspended-account, unavailable and self; and says how many of each", () => {
    const list = [mentor({ id: "ok" }), mentor({ id: "pending", is_verified: false }), mentor({ id: "ban", banned: true }), mentor({ id: "off", availability: "unavailable" }), mentor({ id: "self", user_id: "me" })];
    const r = rankMentors(me, list, cfg());
    expect(r.ranked.map((x) => x.id)).toEqual(["ok"]);
    expect(r.excluded).toEqual({ not_approved: 1, banned: 1, unavailable: 1, self: 1 });
    expect(mentorEligibility(mentor({ is_verified: null }), "me").reason).toBe("not_approved");
  });
  it("never lists the same candidate twice", () => {
    expect(rankMentors(me, [mentor(), mentor()], cfg()).ranked).toHaveLength(1);
    expect(rankIdeas(me, [{ id: "i", title: "AI" }, { id: "i", title: "AI" }], cfg())).toHaveLength(1);
  });
});

describe("missing profile information", () => {
  it("does not crash, uses the neutral value, and reports exactly what is missing", () => {
    const s = scoreMentor({ id: "x", skills: null, interests: undefined }, mentor({ expertise: null, years_experience: null }), cfg());
    expect(Number.isFinite(s.score)).toBe(true);
    expect(s.missing).toHaveLength(4);
    expect(scoreMentor(me, mentor(), cfg()).missing).toEqual([]);
  });
  it("an idea is stored only when it reaches the threshold", () => {
    const idea = { id: "i", title: "AI tools", description: "" };           // one matching interest -> 55
    expect(scoreIdea(me, idea, cfg({}, 55))).toMatchObject({ score: 55, overlap: 1, stored: true });
    expect(scoreIdea(me, idea, cfg({}, 56)).stored).toBe(false);
    expect(rankIdeas(me, [idea], cfg({}, 80)).filter((x) => x.stored)).toHaveLength(0);
  });
  it("a member with no interests is told why no idea can match, and gets the neutral 30", () => {
    const r = scoreIdea({ id: "x", interests: [] }, { id: "i", title: "AI", description: "" }, cfg({}, 0));
    expect(r.score).toBe(30); expect(r.missing).toHaveLength(1);
  });
});
