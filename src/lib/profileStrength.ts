import { cleanSkills } from "@/lib/skills";

/**
 * "Profile strength": a PRIVATE completeness checklist shown only to the owner. It is computed from the owner's own
 * profile data on their own device; it is never stored, never shown to visitors, and never compares people.
 */
export type StrengthKey = "photo" | "headline" | "bio" | "education" | "location" | "skills" | "achievements" | "links" | "connections";
export type StrengthAction = "photo" | "edit" | "about" | "people";

export interface StrengthInput {
  avatar_url?: string | null; headline?: string | null; bio?: string | null; education?: string | null; college?: string | null; branch?: string | null;
  location?: string | null; skills?: unknown; website?: string | null; portfolio_url?: string | null; github_url?: string | null; linkedin_url?: string | null; twitter_url?: string | null;
  achievements: number; connections: number;
}
export interface StrengthItem { key: StrengthKey; label: string; weight: number; done: boolean; action: StrengthAction; /** the field to focus (an element id) when the step opens the edit dialog or the About tab */ target?: string }
export type StrengthLevel = "Getting started" | "Intermediate" | "Strong" | "All-star";
export interface Strength { score: number; level: StrengthLevel; items: StrengthItem[]; next: StrengthItem[]; complete: boolean }

export const MIN_SKILLS = 3;
export const NEXT_STEPS_SHOWN = 3;

/** Weights add up to exactly 100, so the score is a plain percentage. */
export const WEIGHTS: Record<StrengthKey, number> = { photo: 15, headline: 15, bio: 15, education: 10, location: 5, skills: 15, achievements: 10, links: 10, connections: 5 };

const has = (v: unknown) => typeof v === "string" && v.trim().length > 0;

export function levelFor(score: number): StrengthLevel {
  if (score >= 90) return "All-star";
  if (score >= 70) return "Strong";
  if (score >= 40) return "Intermediate";
  return "Getting started";
}

export function computeStrength(p: StrengthInput): Strength {
  const defs: Omit<StrengthItem, "weight">[] = [
    { key: "photo", label: "Add a profile photo", done: has(p.avatar_url), action: "photo" },
    { key: "headline", label: "Add a headline", done: has(p.headline), action: "edit", target: "ep-headline" },
    { key: "bio", label: "Write a short bio", done: has(p.bio), action: "edit", target: "ep-bio" },
    { key: "skills", label: `Add at least ${MIN_SKILLS} skills`, done: cleanSkills(p.skills).length >= MIN_SKILLS, action: "about", target: "profile-skills" },
    { key: "education", label: "Add your education", done: has(p.education) || has(p.college) || has(p.branch), action: "edit", target: "ep-education" },
    { key: "achievements", label: "Add an achievement", done: p.achievements >= 1, action: "about", target: "profile-achievements" },
    { key: "links", label: "Add a link (website, GitHub or LinkedIn)", done: [p.website, p.portfolio_url, p.github_url, p.linkedin_url, p.twitter_url].some(has), action: "edit", target: "ep-website" },
    { key: "location", label: "Add your location", done: has(p.location), action: "edit", target: "ep-location" },
    { key: "connections", label: "Make your first connection", done: p.connections >= 1, action: "people" },
  ];
  const items: StrengthItem[] = defs.map((d) => ({ ...d, weight: WEIGHTS[d.key] }));
  const score = items.reduce((sum, i) => sum + (i.done ? i.weight : 0), 0);
  // biggest win first; ties keep the order above
  const next = items.filter((i) => !i.done).sort((a, b) => b.weight - a.weight).slice(0, NEXT_STEPS_SHOWN);
  return { score, level: levelFor(score), items, next, complete: score >= 100 };
}
