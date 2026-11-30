/**
 * Rules for Ideas Hub + My Ideas that do not need a screen: how filters become a server query, how a vote moves, what an AI suggestion must look
 * like before it can be published, how workspace progress is explained, and what a deletion warns about. The database is the source of truth for
 * every number (see supabase/migrations/20261028100000_ideas_hub_my_ideas.sql); nothing here invents one.
 */

export type IdeaSort = "trending" | "newest" | "top";
export type VoteType = "up" | "down";

export const SORT_OPTIONS: { value: IdeaSort; label: string; hint: string }[] = [
  { value: "trending", label: "Trending", hint: "Recent ideas people are voting, liking and discussing" },
  { value: "newest", label: "Newest", hint: "Most recently posted first" },
  { value: "top", label: "Top", hint: "Highest net votes of all time" },
];

/** Domains offered when posting an idea (the filter bar uses the domains that really have ideas, see ideas_hub_facets). */
export const IDEA_DOMAINS = ["EdTech", "HealthTech", "GreenTech", "FinTech", "Civic Tech", "Social Impact", "PropTech", "AI/ML", "E-commerce", "General"] as const;

export const PAGE_SIZE = 12;

export interface HubAuthor { id: string; full_name: string | null; avatar_url: string | null }
export interface HubIdea {
  id: string; user_id: string; title: string; description: string; domain: string;
  target_market: string | null; problem_statement: string | null; solution: string | null;
  is_ai_generated: boolean; is_published: boolean; admin_hidden: boolean;
  votes_count: number; upvotes_count: number; downvotes_count: number; likes_count: number; comments_count: number;
  created_at: string; updated_at: string;
  author: HubAuthor | null; my_vote: VoteType | null; liked: boolean; saved: boolean; my_workspace_id: string | null;
}

export interface HubFilters { query: string; domain: string; author: { id: string; name: string } | null; mine: boolean; sort: IdeaSort }
export const DEFAULT_FILTERS: HubFilters = { query: "", domain: "all", author: null, mine: false, sort: "trending" };

export function hasActiveFilters(f: HubFilters): boolean {
  return f.query.trim() !== "" || f.domain !== "all" || f.author !== null || f.mine;
}

/** The exact arguments of the search_ideas function for a page of results. */
export function searchArgs(f: HubFilters, offset: number, limit = PAGE_SIZE) {
  return {
    _query: f.query.trim() || null,
    _domain: f.domain && f.domain !== "all" ? f.domain : null,
    _author: f.mine ? null : f.author?.id ?? null,
    _mine: f.mine,
    _sort: f.sort,
    _limit: limit,
    _offset: Math.max(0, offset),
  };
}

/** What to show when the list is empty - the message depends on WHY it is empty. */
export function emptyState(f: HubFilters): { title: string; body: string; action: "clear" | "post" } {
  if (f.mine && f.query.trim() === "" && f.domain === "all") {
    return { title: "You haven't posted an idea yet", body: "Post one, or share a workspace from My Ideas, and it will show up here.", action: "post" };
  }
  if (hasActiveFilters(f)) {
    return { title: "No ideas match", body: "Try fewer words, another domain, or clear the filters.", action: "clear" };
  }
  return { title: "No ideas yet", body: "Be the first to share an idea with the community.", action: "post" };
}

// ---- voting -------------------------------------------------------------------------------------------------------------------------

/** Clicking the arrow you already used takes your vote back; clicking the other arrow switches it. */
export function nextVote(current: VoteType | null, clicked: VoteType): VoteType | null {
  return current === clicked ? null : clicked;
}

/** The counts after a vote moves from `idea.my_vote` to `next` (used for the instant on-screen update; the server's answer replaces it). */
export function applyVote(idea: HubIdea, next: VoteType | null): HubIdea {
  const cur = idea.my_vote;
  let up = idea.upvotes_count, down = idea.downvotes_count;
  if (cur === "up") up -= 1;
  if (cur === "down") down -= 1;
  if (next === "up") up += 1;
  if (next === "down") down += 1;
  up = Math.max(0, up); down = Math.max(0, down);
  return { ...idea, my_vote: next, upvotes_count: up, downvotes_count: down, votes_count: up - down };
}

export function applyLike(idea: HubIdea, liked: boolean): HubIdea {
  if (idea.liked === liked) return idea;
  return { ...idea, liked, likes_count: Math.max(0, idea.likes_count + (liked ? 1 : -1)) };
}

export function ideaStatus(idea: Pick<HubIdea, "is_published" | "admin_hidden">): "public" | "draft" | "hidden" {
  if (idea.admin_hidden) return "hidden";
  return idea.is_published ? "public" : "draft";
}

// ---- errors -------------------------------------------------------------------------------------------------------------------------

const errMessage = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message) || "";

/** Turns a database / network / AI error into a sentence a person can act on. */
export function friendlyIdeaError(e: unknown, fallback = "Something went wrong. Please try again."): string {
  const m = errMessage(e);
  const code = (e as { code?: string } | null)?.code;
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "You seem to be offline. Check your connection and try again.";
  if (/function .* does not exist|PGRST202|42883/.test(m) || code === "PGRST202" || code === "42883") {
    return "Ideas Hub needs a database update that hasn't been applied yet. Ask an admin to run the latest migration.";
  }
  if (/429|quota|high demand|rate limit/i.test(m) || code === "54000") return m && code === "54000" ? m : "AI is busy right now. Please try again in a few minutes.";
  if (/402|credits/i.test(m)) return "AI credits have run out. Please try again later.";
  if (code === "23505") return m || "That already exists.";
  if (code === "42501") return m || "You don't have permission to do that.";
  // our own RAISE EXCEPTION messages are already written for people
  if (m && m.length < 160 && !/^(new row|duplicate key|invalid input|permission denied|JWT)/i.test(m)) return m;
  if (/permission denied|row-level security|JWT/i.test(m)) return "You don't have permission to do that. Try signing in again.";
  return fallback;
}

// ---- AI suggestions (previews - never published by themselves) -------------------------------------------------------------------------

export interface AiIdea {
  key: string; title: string; description: string; domain: string;
  target_market: string; problem_statement: string; solution: string;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Reads one idea out of the AI function's answer. Returns null when it is not usable (no title or nothing to describe). */
export function normalizeAiIdea(raw: unknown, domain: string, index = 0): AiIdea | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = str(r.title);
  const description = str(r.description) || str(r.tagline) || str(r.solution);
  if (title.length < 3 || description.length < 10) return null;
  return {
    key: `${index}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}`,
    title: title.slice(0, 120),
    description: description.slice(0, 4000),
    domain: str(r.domain) || domain || "General",
    target_market: str(r.targetMarket) || str(r.target_market),
    problem_statement: str(r.problem) || str(r.problem_statement),
    solution: str(r.solution),
  };
}

export function normalizeAiIdeas(raw: unknown, domain: string): AiIdea[] {
  const list = Array.isArray((raw as { ideas?: unknown })?.ideas) ? ((raw as { ideas: unknown[] }).ideas) : [];
  const seen = new Set<string>();
  const out: AiIdea[] = [];
  list.forEach((x, i) => {
    const idea = normalizeAiIdea(x, domain, i);
    if (idea && !seen.has(idea.title.toLowerCase())) { seen.add(idea.title.toLowerCase()); out.push(idea); }
  });
  return out;
}

/** Same request -> same key, so an identical second click is served from the first answer instead of spending AI credits again. */
export function aiRequestKey(domain: string, problem?: string, budget?: string): string {
  return [domain, problem ?? "", budget ?? ""].map((s) => s.trim().toLowerCase().replace(/\s+/g, " ")).join("|");
}
export const AI_COOLDOWN_MS = 8000;       // minimum gap between two REAL AI requests from this screen
export const AI_CACHE_MS = 15 * 60 * 1000; // how long an answer is reused for an identical request

/** What is wrong with an idea (typed, edited or AI-written) before it is published. Same limits as the database. */
export function ideaProblems(i: { title: string; description: string; domain: string }): string[] {
  const out: string[] = [];
  const t = i.title.trim().length, d = i.description.trim().length;
  if (t < 3 || t > 120) out.push("The title must be 3 to 120 characters.");
  if (d < 10 || d > 4000) out.push("The description must be 10 to 4000 characters.");
  if (i.domain.trim().length < 2) out.push("Choose a domain.");
  return out;
}

// ---- reporting ---------------------------------------------------------------------------------------------------------------------

export const REPORT_REASONS = [
  { value: "spam", label: "Spam or advertising" },
  { value: "inappropriate", label: "Inappropriate or offensive" },
  { value: "misleading", label: "Misleading or false" },
  { value: "plagiarism", label: "Copied from someone else" },
  { value: "harassment", label: "Harassment or hate" },
  { value: "other", label: "Something else" },
] as const;

export function reportProblem(reason: string, details: string): string | null {
  if (!REPORT_REASONS.some((r) => r.value === reason)) return "Choose a reason.";
  if (details.length > 500) return "Keep the details under 500 characters.";
  if (reason === "other" && details.trim().length < 10) return "Please tell us a little more (at least 10 characters).";
  return null;
}

// ---- workspace progress (explaining the database's numbers) -------------------------------------------------------------------------

export interface ProgressBreakdown {
  details?: { earned: number; max: number; filled: number; total: number };
  validation?: { earned: number; max: number; score: number | null };
  tasks?: { earned: number; max: number; done: number; total: number; open: number; overdue: number };
  roadmap?: { earned: number; max: number; milestones: { id: string; label: string; done: boolean }[] };
  health_parts?: { momentum: number | null; tasks: number | null; validation: number | null; days_since_activity: number | null };
  stage_reason?: string;
}

export interface ProgressPart { key: string; label: string; earned: number; max: number; hint: string }

/** The four parts of the progress score, each with a plain sentence about where the points come from. */
export function progressParts(b: ProgressBreakdown | null | undefined): ProgressPart[] {
  if (!b || !b.details) return [];
  const t = b.tasks, v = b.validation, d = b.details, r = b.roadmap;
  return [
    { key: "details", label: "Details", earned: d.earned, max: d.max, hint: `${d.filled} of ${d.total} fields filled in on the Details tabs` },
    { key: "validation", label: "Validation", earned: v?.earned ?? 0, max: v?.max ?? 20, hint: v?.score == null ? "Not validated yet - run the AI validation" : `Latest validation score ${v.score}/100` },
    { key: "tasks", label: "Tasks", earned: t?.earned ?? 0, max: t?.max ?? 25,
      hint: !t || t.total === 0 ? "No tasks yet - plan at least three" : `${t.done} of ${t.total} tasks done${t.total < 3 ? " (counted against 3)" : ""}` },
    { key: "roadmap", label: "Roadmap", earned: r?.earned ?? 0, max: r?.max ?? 30, hint: `${(r?.milestones ?? []).filter((m) => m.done).length} of ${(r?.milestones ?? []).length || 6} milestones reached` },
  ];
}

/** Health is only a number when there is something to judge; otherwise it says so. */
export function healthView(score: number | null | undefined): { label: string; tone: "good" | "warn" | "bad" | "none"; value: string } {
  if (score == null) return { label: "Not enough activity yet", tone: "none", value: "-" };
  if (score >= 75) return { label: "On track", tone: "good", value: String(score) };
  if (score >= 50) return { label: "Needs attention", tone: "warn", value: String(score) };
  return { label: "At risk", tone: "bad", value: String(score) };
}

export function healthHint(b: ProgressBreakdown | null | undefined): string {
  const h = b?.health_parts;
  if (!h) return "Health appears once you add tasks, details or a validation.";
  const bits: string[] = [];
  if (h.days_since_activity != null) bits.push(h.days_since_activity < 1 ? "active today" : `last activity ${Math.floor(h.days_since_activity)} day${Math.floor(h.days_since_activity) === 1 ? "" : "s"} ago`);
  if (h.tasks != null) bits.push(h.tasks >= 30 ? "no overdue tasks" : "some tasks are overdue");
  if (h.validation != null) bits.push(`validation ${h.validation}/30`);
  return bits.join(" · ");
}

export const STAGE_ORDER = ["idea", "validation", "mvp", "pitch", "launch"] as const;
export const STAGE_META: Record<string, { label: string; color: string }> = {
  idea: { label: "Idea", color: "bg-primary/10 text-primary border-primary/20" },
  validation: { label: "Validation", color: "bg-warning/10 text-warning border-warning/20" },
  mvp: { label: "MVP", color: "bg-primary/10 text-primary border-primary/20" },
  pitch: { label: "Pitch", color: "bg-clay/10 text-clay border-clay/20" },
  launch: { label: "Launch", color: "bg-success/10 text-success border-success/20" },
};

// ---- sharing a workspace to the Hub -----------------------------------------------------------------------------------------------

export interface ShareDraft { title: string; description: string; domain: string; target_market: string; problem_statement: string; solution: string }

const field = (d: Record<string, Record<string, unknown>> | undefined, section: string, key: string) => {
  const v = d?.[section]?.[key];
  return typeof v === "string" ? v.trim() : "";
};

/** What the preview starts with: ONLY the workspace's name, one-liner, domain and the public-style Details fields. Notes, documents, tasks etc. are never read. */
export function shareDraftFromWorkspace(ws: { idea_name: string; one_liner: string | null; domain: string }, details: Record<string, Record<string, unknown>> | undefined): ShareDraft {
  const problem = field(details, "problem_solution", "problem");
  const solution = field(details, "problem_solution", "solution");
  return {
    title: ws.idea_name.trim(),
    description: (ws.one_liner ?? "").trim() || [problem, solution].filter(Boolean).join(" ").slice(0, 400),
    domain: ws.domain?.trim() || "General",
    target_market: field(details, "target_audience", "primary_users"),
    problem_statement: problem,
    solution,
  };
}

// ---- deleting a workspace --------------------------------------------------------------------------------------------------------------

export interface DeletionSummary {
  name: string; tasks: number; documents: number; notes: number; pitch_decks: number; pitch_shares: number; feedback: number; validations: number;
  ai_chats_kept: number; published_idea: { id: string; title: string; is_published: boolean } | null; storage_prefix: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The list of what will be permanently deleted (only the things that exist). */
export function deletionLines(s: DeletionSummary | null | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  if (s.tasks) out.push(plural(s.tasks, "task"));
  if (s.documents) out.push(plural(s.documents, "uploaded document"));
  if (s.notes) out.push(plural(s.notes, "note"));
  if (s.validations) out.push(plural(s.validations, "AI validation"));
  if (s.pitch_decks) out.push(plural(s.pitch_decks, "pitch deck"));
  if (s.pitch_shares) out.push(plural(s.pitch_shares, "pitch shared with an investor", "pitches shared with investors"));
  if (s.feedback) out.push(plural(s.feedback, "feedback comment"));
  return out;
}

/** What stays - said just as clearly, so nobody deletes thinking the public idea or an AI chat will vanish. */
export function deletionKept(s: DeletionSummary | null | undefined): string[] {
  if (!s) return [];
  const out: string[] = [];
  if (s.published_idea) out.push(`Your idea "${s.published_idea.title}" stays on Ideas Hub${s.published_idea.is_published ? "" : " (unpublished)"} - delete or unpublish it there separately.`);
  if (s.ai_chats_kept) out.push(`${plural(s.ai_chats_kept, "AI chat")} will be kept (no longer linked to this workspace).`);
  return out;
}
