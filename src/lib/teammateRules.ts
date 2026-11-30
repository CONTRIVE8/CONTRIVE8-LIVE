/**
 * Pure rules for HackRadar "Find Teammates" (no network, no React), so they are unit-tested.
 * The database is the source of truth for every limit and for the match %; these helpers only turn its answers into words.
 */

export const LIMITS = { headline: 120, message: 1000, skills: 15, roles: 6, availability: 120, rolePreference: 80 } as const;

/** "React, node ; Figma" -> ["React","node","Figma"] (trimmed, empties dropped, case-insensitive de-dupe keeping first spelling). */
export function splitList(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,;\n]/)) {
    const v = raw.trim().replace(/\s+/g, " ");
    if (!v) continue;
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k); out.push(v);
  }
  return out;
}

/** Client-side hints only (the database re-checks everything). Returns the first problem or null. */
export function postProblem(f: { hackathonId: string; headline: string; message: string; skills: string[]; roles: string[]; spots?: number | null; hasTeam?: boolean }): string | null {
  if (!f.hackathonId) return "Choose a hackathon.";
  const h = f.headline.trim();
  if (h.length < 5) return "Give your post a headline of at least 5 characters.";
  if (h.length > LIMITS.headline) return `The headline can be at most ${LIMITS.headline} characters.`;
  if (f.message.length > LIMITS.message) return `The message can be at most ${LIMITS.message} characters.`;
  if (f.skills.length > LIMITS.skills) return `List at most ${LIMITS.skills} skills.`;
  if (f.roles.length > LIMITS.roles) return `List at most ${LIMITS.roles} roles.`;
  if (f.hasTeam && f.spots != null && (!Number.isInteger(f.spots) || f.spots < 1)) return "Spots needed must be a whole number of at least 1.";
  return null;
}

export type MatchLevel = "no_requirements" | "sign_in" | "add_skills" | "strong" | "partial" | "few";
export function matchLabel(m: { percent: number | null; level: MatchLevel; required: number }): string {
  switch (m.level) {
    case "no_requirements": return "No specific skills required";
    case "sign_in": return "Sign in to see your match";
    case "add_skills": return "Add skills to your profile to see your match";
    case "strong": return `${m.percent}% skill match`;
    case "partial": return `${m.percent}% skill match`;
    default: return `${m.percent ?? 0}% skill match`;
  }
}
export const matchTone = (level: MatchLevel) => level === "strong" ? "text-success" : level === "partial" ? "text-warning" : "text-muted-foreground";

export type ApplyBlock = "sign_in" | "own" | "team_gone" | "team_closed" | "team_full" | "already_on_team" | "already_applied" | "invited" | null;
const BLOCKS: Record<Exclude<ApplyBlock, null>, string> = {
  sign_in: "Sign in to apply", own: "This is your post", team_gone: "This team no longer exists", team_closed: "This team is closed to new members",
  team_full: "This team is full", already_on_team: "You are already on a team for this hackathon", already_applied: "You already applied", invited: "This team invited you: check your invitations",
};
export const applyBlockText = (b: ApplyBlock) => (b ? BLOCKS[b] : null);

const CLOSED: Record<string, string> = {
  manual: "Closed by you", expired: "Expired after 60 days", hackathon_ended: "The hackathon ended", registration_closed: "Registration closed",
  team_full: "Your team is full", team_closed: "Your team is closed", team_deleted: "Your team was deleted", team_missing: "The team no longer exists", joined_team: "You joined a team",
};
export const closedReasonText = (r: string | null | undefined) => (r ? CLOSED[r] ?? r.replace(/_/g, " ") : null);

export const KINDS = [["any", "All posts"], ["team", "Teams recruiting"], ["individual", "Individuals looking"]] as const;
export const SORTS = [["newest", "Newest"], ["match", "Best match"], ["updated", "Recently updated"], ["oldest", "Oldest"]] as const;
export const LINK_VISIBILITY = [["public", "Anyone"], ["signed_in", "Signed-in members"], ["private", "Only me"]] as const;
export const PAGE_SIZE = 12;

export type ReadinessCode = "sign_in" | "no_team" | "solo_ok" | "team_too_small" | "team_too_big" | "not_owner" | "ready";
/** Should the registration screen offer the "Find Teammates" shortcut? */
export const needsTeammates = (code: ReadinessCode | null | undefined) => code === "no_team" || code === "team_too_small";

/** Where the "Find Teammates for This Hackathon" shortcut goes. */
export const findTeammatesHref = (hackathonId: string) => `/dashboard/hackathons?tab=teams&hackathon=${encodeURIComponent(hackathonId)}`;

/** Readable skills "N of M". */
export const matchedCount = (m: { matched: string[]; required: number }) => `${m.matched.length} of ${m.required}`;

/** Where "My posts" lives (its own page, with a Back button). */
export const myPostsHref = () => "/dashboard/teammate-posts";
