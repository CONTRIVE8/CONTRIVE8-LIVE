/**
 * Platform feedback (Student/Innovator and Mentor feedback about CONTRIVE8 itself).
 * The category keys below are the SAME lists as platform_feedback_categories() in the database migration, and a test compares them.
 * Nothing here is trusted by the server: it re-checks the audience, the category and every length.
 */
export type FeedbackAudience = "student" | "mentor";
export type FeedbackType = "general" | "bug" | "feature_request" | "usability" | "positive" | "other";
export type FeedbackStatus = "new" | "under_review" | "replied" | "resolved";

export interface CategoryDef { key: string; label: string; /** a feature that is not in the product yet: shown as a suggestion */ suggestion?: boolean }

export const STUDENT_CATEGORIES: CategoryDef[] = [
  { key: "overall", label: "Overall CONTRIVE8 Experience" },
  { key: "ai_cofounder", label: "CONTRIVER AI / AI Co-Founder" },
  { key: "ai_memory", label: "AI Memory and Context Awareness" },
  { key: "my_ideas", label: "My Ideas / Idea Workspace" },
  { key: "idea_validation", label: "Idea Validation" },
  { key: "market_research", label: "Market Research and Competitor Analysis" },
  { key: "strategy_roadmap", label: "Strategy Builder and Roadmap" },
  { key: "pitch_documents", label: "Pitch Deck and Document Generation" },
  { key: "learning", label: "Learning" },
  { key: "mentors", label: "Mentors and Guidance" },
  { key: "talents", label: "Talents and Collaboration" },
  { key: "hackradar", label: "HackRadar" },
  { key: "social_feed", label: "Social / Home Feed" },
  { key: "seedshorts", label: "SeedShorts" },
  { key: "messages", label: "Messages" },
  { key: "search_profiles", label: "Search and Profiles" },
  { key: "dashboard_ui", label: "Dashboard UI / Navigation" },
  { key: "performance", label: "Performance / Technical Issues" },
  { key: "other", label: "Other" },
];

// Sessions, availability, mentees, resources and the learning studio exist today. "Reviewing ideas", "AI-assisted mentoring" and
// "Mentor analytics" are not separate features yet, so they are offered as suggestions and labelled that way.
export const MENTOR_CATEGORIES: CategoryDef[] = [
  { key: "overall_mentor", label: "Overall Mentor Dashboard Experience" },
  { key: "student_discovery", label: "Student/Innovator Discovery" },
  { key: "mentor_profile", label: "Mentor Profile and Visibility" },
  { key: "mentorship_requests", label: "Mentorship Requests and Guidance" },
  { key: "mentorship_sessions", label: "Mentorship Sessions and Scheduling" },
  { key: "messages_comms", label: "Messages and Communication" },
  { key: "progress_tracking", label: "Student Progress Tracking" },
  { key: "reviewing_ideas", label: "Reviewing Ideas and Documents", suggestion: true },
  { key: "ai_mentoring", label: "AI-Assisted Mentoring", suggestion: true },
  { key: "learning_create", label: "Learning Content Creation" },
  { key: "learning_publish", label: "Learning Content Publishing" },
  { key: "learning_manage", label: "Learning Content Management" },
  { key: "mentor_analytics", label: "Mentor Analytics", suggestion: true },
  { key: "dashboard_ui", label: "Dashboard UI / Navigation" },
  { key: "performance", label: "Performance / Technical Issues" },
  { key: "other", label: "Other" },
];

export const categoriesFor = (a: FeedbackAudience): CategoryDef[] => (a === "mentor" ? MENTOR_CATEGORIES : STUDENT_CATEGORIES);
export const ALL_CATEGORIES: CategoryDef[] = [...STUDENT_CATEGORIES, ...MENTOR_CATEGORIES.filter((m) => !STUDENT_CATEGORIES.some((s) => s.key === m.key))];
export function categoryLabel(key: string, audience?: FeedbackAudience): string {
  const list = audience ? categoriesFor(audience) : ALL_CATEGORIES;
  return list.find((c) => c.key === key)?.label ?? key;
}

export const FEEDBACK_TYPES: { key: FeedbackType; label: string }[] = [
  { key: "general", label: "General Feedback" },
  { key: "bug", label: "Bug Report" },
  { key: "feature_request", label: "Feature Request" },
  { key: "usability", label: "Usability Issue" },
  { key: "positive", label: "Positive Feedback" },
  { key: "other", label: "Other" },
];
export const typeLabel = (k: string) => FEEDBACK_TYPES.find((t) => t.key === k)?.label ?? k;

export const STATUSES: { key: FeedbackStatus; label: string }[] = [
  { key: "new", label: "New" },
  { key: "under_review", label: "Under Review" },
  { key: "replied", label: "Replied" },
  { key: "resolved", label: "Resolved" },
];
export const statusLabel = (k: string) => STATUSES.find((s) => s.key === k)?.label ?? k;
export const STATUS_TONE: Record<string, string> = {
  new: "bg-primary/10 text-primary",
  under_review: "bg-warning/10 text-warning",
  replied: "bg-accent text-accent-foreground",
  resolved: "bg-success/10 text-success",
};

export const RATING_LABELS: Record<number, string> = { 1: "Very poor", 2: "Poor", 3: "Okay", 4: "Good", 5: "Excellent" };

export const LIMITS = { title: { min: 3, max: 120 }, message: { min: 10, max: 4000 }, improvement: 2000, goal: 1000, reply: 4000, capability: 1000 } as const;

// ---- mentor-only structured questions -----------------------------------------------------------------------------
export const EASE_OPTIONS = [
  { key: "very_easy", label: "Very easy" }, { key: "easy", label: "Easy" }, { key: "neutral", label: "Neutral" },
  { key: "hard", label: "Difficult" }, { key: "very_hard", label: "Very difficult" },
] as const;
export const SUFFICIENT_OPTIONS = [{ key: "yes", label: "Yes" }, { key: "mostly", label: "Mostly" }, { key: "no", label: "No" }] as const;

export interface MentorContext { ease?: string; needs_most?: string; tools_sufficient?: string; wanted_capability?: string }

export interface PersonRef { id: string; name: string; username: string | null; avatar_url: string | null }
export interface FeedbackRow {
  id: string; audience: FeedbackAudience; rating: number; category: string; feedback_type: FeedbackType; title: string; message: string;
  improvement_suggestion: string | null; goal_context: string | null; feature_context: MentorContext; status: FeedbackStatus;
  reply_count: number; last_reply_at: string | null; created_at: string; updated_at: string;
  /** admin lists only */ person?: PersonRef; role?: string;
  /** my feedback only */ unread_reply?: boolean;
}
export interface FeedbackReply { id: string; body: string; created_at: string; admin: { id?: string; name: string; username?: string | null; avatar_url?: string | null } }
export interface FeedbackThread { feedback: FeedbackRow; replies: FeedbackReply[] }

export interface SubmitInput {
  audience: FeedbackAudience; rating: number; category: string; feedbackType: FeedbackType; title: string; message: string;
  improvement?: string; goal?: string; context?: MentorContext; token: string;
}

/** What is still missing before the form can be sent (the same rules the database enforces). */
export function validateFeedback(i: Partial<Pick<SubmitInput, "audience" | "rating" | "category" | "feedbackType" | "title" | "message" | "improvement" | "goal" | "context">>): Record<string, string> {
  const e: Record<string, string> = {};
  if (!i.rating || i.rating < 1 || i.rating > 5) e.rating = "Please choose a rating from 1 to 5.";
  if (!i.category || !categoriesFor(i.audience ?? "student").some((c) => c.key === i.category)) e.category = "Please choose what your feedback is about.";
  if (!i.feedbackType || !FEEDBACK_TYPES.some((t) => t.key === i.feedbackType)) e.feedbackType = "Please choose a feedback type.";
  const t = (i.title ?? "").trim(), m = (i.message ?? "").trim();
  if (t.length < LIMITS.title.min) e.title = `Give your feedback a short title (at least ${LIMITS.title.min} characters).`;
  else if (t.length > LIMITS.title.max) e.title = `The title can be up to ${LIMITS.title.max} characters.`;
  if (m.length < LIMITS.message.min) e.message = `Please describe your experience (at least ${LIMITS.message.min} characters).`;
  else if (m.length > LIMITS.message.max) e.message = `Please keep it under ${LIMITS.message.max} characters.`;
  if ((i.improvement ?? "").length > LIMITS.improvement) e.improvement = `Please keep this under ${LIMITS.improvement} characters.`;
  if ((i.goal ?? "").length > LIMITS.goal) e.goal = `Please keep this under ${LIMITS.goal} characters.`;
  return e;
}

/** Only keys with a value are sent, so a mentor who skips the optional questions sends nothing for them. */
export function cleanContext(c: MentorContext | undefined): MentorContext {
  const out: MentorContext = {};
  if (c?.ease) out.ease = c.ease;
  if (c?.needs_most) out.needs_most = c.needs_most;
  if (c?.tools_sufficient) out.tools_sufficient = c.tools_sufficient;
  const w = c?.wanted_capability?.trim();
  if (w) out.wanted_capability = w.slice(0, LIMITS.capability);
  return out;
}

/** Where the matching My Feedback conversation lives (notification deep link, dashboard cards). */
export function myFeedbackPath(audience: FeedbackAudience, id?: string): string {
  const base = audience === "mentor" ? "/dashboard/mentor/my-feedback" : "/dashboard/my-feedback";
  return id ? `${base}?open=${id}` : base;
}
export const giveFeedbackPath = (audience: FeedbackAudience) => (audience === "mentor" ? "/dashboard/mentor/give-feedback" : "/dashboard/feedback");

export interface WorkspaceFilters { search: string; rating: string; category: string; type: string; status: string; from: string; to: string; sort: "newest" | "oldest" | "rating_desc" | "rating_asc" | "status" }
export const EMPTY_FILTERS: WorkspaceFilters = { search: "", rating: "all", category: "all", type: "all", status: "all", from: "", to: "", sort: "newest" };
export const SORTS: { key: WorkspaceFilters["sort"]; label: string }[] = [
  { key: "newest", label: "Newest first" }, { key: "oldest", label: "Oldest first" }, { key: "rating_desc", label: "Highest rating" },
  { key: "rating_asc", label: "Lowest rating" }, { key: "status", label: "Status" },
];
export const hasActiveFilters = (f: WorkspaceFilters) => f.search.trim() !== "" || f.rating !== "all" || f.category !== "all" || f.type !== "all" || f.status !== "all" || f.from !== "" || f.to !== "";

export const newToken = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => { const r = (Math.random() * 16) | 0; return (c === "x" ? r : (r & 0x3) | 0x8).toString(16); });

export interface AnalyticsData {
  days: number; total: number; avg_rating: number | null;
  rating_distribution: { rating: number; count: number }[];
  categories: { category: string; count: number }[];
  types: { type: string; count: number }[];
  statuses: { status: string; count: number }[];
  trend: { day: string; count: number; avg_rating: number | null }[];
}
export interface AudienceSummary { total: number; new: number; avg_rating: number | null }
export interface FeedbackSummary { student: AudienceSummary; mentor: AudienceSummary }

export const initialsOf = (name: string | null | undefined) => (name || "?").split(/\s+/).filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";
export const whenFull = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
