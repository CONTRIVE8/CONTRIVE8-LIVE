import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS, PAGE_SIZE, aiRequestKey, applyLike, applyVote, deletionKept, deletionLines, emptyState, friendlyIdeaError, hasActiveFilters,
  healthHint, healthView, ideaProblems, ideaStatus, nextVote, normalizeAiIdea, normalizeAiIdeas, progressParts, reportProblem, searchArgs,
  shareDraftFromWorkspace, type DeletionSummary, type HubIdea, type ProgressBreakdown,
} from "./ideasHub";

const idea = (o: Partial<HubIdea> = {}): HubIdea => ({
  id: "i1", user_id: "a", title: "T", description: "D", domain: "EdTech", target_market: null, problem_statement: null, solution: null,
  is_ai_generated: false, is_published: true, admin_hidden: false, votes_count: 0, upvotes_count: 0, downvotes_count: 0, likes_count: 0, comments_count: 0,
  created_at: "", updated_at: "", author: null, my_vote: null, liked: false, saved: false, my_workspace_id: null, ...o,
});

describe("voting", () => {
  it("the same arrow again takes the vote back; the other arrow switches it", () => {
    expect(nextVote(null, "up")).toBe("up");
    expect(nextVote("up", "up")).toBeNull();
    expect(nextVote("up", "down")).toBe("down");
    expect(nextVote("down", "down")).toBeNull();
    expect(nextVote("down", "up")).toBe("up");
  });
  it("a downvote never raises the upvote count, and the net score is up minus down", () => {
    const a = applyVote(idea(), "down");
    expect(a).toMatchObject({ upvotes_count: 0, downvotes_count: 1, votes_count: -1, my_vote: "down" });
  });
  it("switching up -> down moves one vote across, it doesn't add one", () => {
    const up = applyVote(idea(), "up");
    expect(up).toMatchObject({ upvotes_count: 1, downvotes_count: 0, votes_count: 1 });
    const sw = applyVote(up, "down");
    expect(sw).toMatchObject({ upvotes_count: 0, downvotes_count: 1, votes_count: -1 });
  });
  it("removing a vote undoes exactly that vote and counts never go negative", () => {
    const up = applyVote(idea({ upvotes_count: 4, votes_count: 4 }), "up");
    expect(applyVote(up, null)).toMatchObject({ upvotes_count: 4, votes_count: 4, my_vote: null });
    expect(applyVote(idea({ my_vote: "up", upvotes_count: 0 }), null).upvotes_count).toBe(0);
  });
  it("likes are independent of votes", () => {
    const liked = applyLike(idea({ upvotes_count: 3, votes_count: 3 }), true);
    expect(liked).toMatchObject({ liked: true, likes_count: 1, upvotes_count: 3, votes_count: 3 });
    expect(applyLike(liked, true)).toBe(liked);                       // no double count
    expect(applyLike(liked, false).likes_count).toBe(0);
    expect(applyLike(idea(), false).likes_count).toBe(0);
  });
  it("status shows hidden before draft before public", () => {
    expect(ideaStatus({ is_published: true, admin_hidden: false })).toBe("public");
    expect(ideaStatus({ is_published: false, admin_hidden: false })).toBe("draft");
    expect(ideaStatus({ is_published: true, admin_hidden: true })).toBe("hidden");
  });
});

describe("search / filter / sort arguments", () => {
  it("defaults ask for the first page of trending, with no filters", () => {
    expect(searchArgs(DEFAULT_FILTERS, 0)).toEqual({ _query: null, _domain: null, _author: null, _mine: false, _sort: "trending", _limit: PAGE_SIZE, _offset: 0 });
  });
  it("passes the trimmed query, domain, author and sort to the database", () => {
    const f = { query: "  smart lockers ", domain: "EdTech", author: { id: "u9", name: "Ada" }, mine: false, sort: "top" as const };
    expect(searchArgs(f, 24)).toEqual({ _query: "smart lockers", _domain: "EdTech", _author: "u9", _mine: false, _sort: "top", _limit: PAGE_SIZE, _offset: 24 });
  });
  it("My Posted Ideas wins over an author filter", () => {
    const a = searchArgs({ ...DEFAULT_FILTERS, mine: true, author: { id: "u9", name: "x" } }, 0);
    expect(a._mine).toBe(true);
    expect(a._author).toBeNull();
  });
  it("a negative offset is clamped", () => expect(searchArgs(DEFAULT_FILTERS, -5)._offset).toBe(0));
  it("knows when a filter is active", () => {
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, query: " " })).toBe(false);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, query: "a" })).toBe(true);
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, sort: "newest" })).toBe(false);   // sorting is not a filter
    expect(hasActiveFilters({ ...DEFAULT_FILTERS, mine: true })).toBe(true);
  });
  it("explains WHY the list is empty", () => {
    expect(emptyState(DEFAULT_FILTERS).action).toBe("post");
    expect(emptyState({ ...DEFAULT_FILTERS, query: "zzz" })).toMatchObject({ title: "No ideas match", action: "clear" });
    expect(emptyState({ ...DEFAULT_FILTERS, mine: true })).toMatchObject({ title: "You haven't posted an idea yet", action: "post" });
    expect(emptyState({ ...DEFAULT_FILTERS, mine: true, query: "x" }).action).toBe("clear");
  });
});

describe("AI suggestions", () => {
  it("only usable ideas become previews; duplicates by title are dropped", () => {
    const out = normalizeAiIdeas({ ideas: [
      { title: "Campus Swap", tagline: "Trade textbooks safely", problem: "p", solution: "s", targetMarket: "students" },
      { title: "campus swap", description: "A duplicate by another case" },
      { title: "", description: "no title" }, { title: "No description" }, null, "text",
    ] }, "EdTech");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ title: "Campus Swap", description: "Trade textbooks safely", domain: "EdTech", target_market: "students", problem_statement: "p", solution: "s" });
  });
  it("garbage input gives an empty list, not a crash", () => {
    expect(normalizeAiIdeas(undefined, "x")).toEqual([]);
    expect(normalizeAiIdeas({ ideas: "nope" }, "x")).toEqual([]);
    expect(normalizeAiIdea(42, "x")).toBeNull();
  });
  it("identical requests share a key regardless of case and spacing", () => {
    expect(aiRequestKey("EdTech", " Student  engagement ", "")).toBe(aiRequestKey("edtech", "student engagement"));
    expect(aiRequestKey("EdTech", "a")).not.toBe(aiRequestKey("EdTech", "b"));
    expect(aiRequestKey("FinTech")).not.toBe(aiRequestKey("EdTech"));
  });
  it("checks an idea against the same limits as the database", () => {
    expect(ideaProblems({ title: "ab", description: "long enough text", domain: "EdTech" })).toHaveLength(1);
    expect(ideaProblems({ title: "Good", description: "short", domain: "EdTech" })).toHaveLength(1);
    expect(ideaProblems({ title: "Good", description: "long enough text", domain: " " })).toHaveLength(1);
    expect(ideaProblems({ title: "x".repeat(121), description: "y".repeat(4001), domain: "" })).toHaveLength(3);
    expect(ideaProblems({ title: "Good", description: "long enough text", domain: "EdTech" })).toEqual([]);
  });
});

describe("reporting", () => {
  it("needs a known reason; 'other' needs a few words", () => {
    expect(reportProblem("", "")).toBe("Choose a reason.");
    expect(reportProblem("nonsense", "")).toBe("Choose a reason.");
    expect(reportProblem("spam", "")).toBeNull();
    expect(reportProblem("other", "short")).toMatch(/at least 10/);
    expect(reportProblem("other", "this is clearly wrong")).toBeNull();
    expect(reportProblem("spam", "x".repeat(501))).toMatch(/500/);
  });
});

describe("error messages", () => {
  it("offline, missing migration, rate limit and permission errors read like sentences", () => {
    expect(friendlyIdeaError(new Error("Failed to fetch"))).toMatch(/offline/);
    expect(friendlyIdeaError({ code: "PGRST202", message: "x" })).toMatch(/database update/);
    expect(friendlyIdeaError(new Error("AI features are experiencing high demand"))).toMatch(/busy/);
    expect(friendlyIdeaError({ code: "54000", message: "You have used your AI idea requests for this hour." })).toBe("You have used your AI idea requests for this hour.");
    expect(friendlyIdeaError({ code: "42501", message: "permission denied for table ideas" })).toMatch(/permission/);
  });
  it("our own database messages pass through; raw driver text does not", () => {
    expect(friendlyIdeaError({ message: "You have already reported this idea" })).toBe("You have already reported this idea");
    expect(friendlyIdeaError({ message: 'duplicate key value violates unique constraint "x"' })).toBe("Something went wrong. Please try again.");
    expect(friendlyIdeaError(null)).toBe("Something went wrong. Please try again.");
  });
});

describe("workspace progress explanation", () => {
  const b: ProgressBreakdown = {
    details: { earned: 8, max: 25, filled: 5, total: 16 }, validation: { earned: 14, max: 20, score: 70 },
    tasks: { earned: 8, max: 25, done: 1, total: 3, open: 2, overdue: 0 },
    roadmap: { earned: 10, max: 30, milestones: [{ id: "idea", label: "Idea defined", done: true }, { id: "audience", label: "Audience", done: true }, { id: "validated", label: "v", done: false }] },
    health_parts: { momentum: 40, tasks: 30, validation: 21, days_since_activity: 2.4 }, stage_reason: "Validated",
  };
  it("turns the database breakdown into four parts that add up", () => {
    const parts = progressParts(b);
    expect(parts.map((p) => p.key)).toEqual(["details", "validation", "tasks", "roadmap"]);
    expect(parts.reduce((n, p) => n + p.earned, 0)).toBe(40);
    expect(parts.reduce((n, p) => n + p.max, 0)).toBe(100);
    expect(parts[1].hint).toMatch(/70\/100/);
    expect(parts[3].hint).toBe("2 of 3 milestones reached");
  });
  it("an empty workspace explains itself instead of showing invented numbers", () => {
    expect(progressParts(null)).toEqual([]);
    const empty = progressParts({ details: { earned: 0, max: 25, filled: 0, total: 16 }, tasks: { earned: 0, max: 25, done: 0, total: 0, open: 0, overdue: 0 }, validation: { earned: 0, max: 20, score: null } });
    expect(empty.find((p) => p.key === "tasks")!.hint).toMatch(/No tasks yet/);
    expect(empty.find((p) => p.key === "validation")!.hint).toMatch(/Not validated/);
  });
  it("health is blank, never 0, when there is nothing to judge", () => {
    expect(healthView(null)).toMatchObject({ value: "-", tone: "none" });
    expect(healthView(undefined).value).toBe("-");
    expect(healthView(0)).toMatchObject({ value: "0", tone: "bad" });       // a real zero is shown as a real zero
    expect(healthView(60).tone).toBe("warn");
    expect(healthView(90).tone).toBe("good");
  });
  it("describes the signals behind health", () => {
    expect(healthHint(b)).toBe("last activity 2 days ago · no overdue tasks · validation 21/30");
    expect(healthHint(null)).toMatch(/appears once/);
  });
});

describe("sharing a workspace to the Hub", () => {
  it("starts from the name, one-liner, domain and the public-style Details only", () => {
    const d = shareDraftFromWorkspace({ idea_name: " Smart Lockers ", one_liner: "Lockers that open with your phone", domain: "" },
      { problem_solution: { problem: "Queues", solution: "App" }, target_audience: { primary_users: "Students" },
        business_model: { revenue_model: "SECRET" }, competitors: { usp: "SECRET" } });
    expect(d).toEqual({ title: "Smart Lockers", description: "Lockers that open with your phone", domain: "General", target_market: "Students", problem_statement: "Queues", solution: "App" });
    expect(JSON.stringify(d)).not.toContain("SECRET");
  });
  it("falls back to problem + solution when there is no one-liner", () => {
    expect(shareDraftFromWorkspace({ idea_name: "X", one_liner: null, domain: "FinTech" }, { problem_solution: { problem: "P.", solution: "S." } }).description).toBe("P. S.");
    expect(shareDraftFromWorkspace({ idea_name: "X", one_liner: null, domain: "FinTech" }, undefined).description).toBe("");
  });
});

describe("deleting a workspace", () => {
  const s: DeletionSummary = { name: "W", tasks: 3, documents: 1, notes: 2, pitch_decks: 0, pitch_shares: 0, feedback: 1, validations: 1, ai_chats_kept: 2, published_idea: { id: "i", title: "My idea", is_published: true }, storage_prefix: "u/w" };
  it("lists only what exists, with correct plurals", () => {
    expect(deletionLines(s)).toEqual(["3 tasks", "1 uploaded document", "2 notes", "1 AI validation", "1 feedback comment"]);
    expect(deletionLines({ ...s, tasks: 0, documents: 0, notes: 0, validations: 0, feedback: 0 })).toEqual([]);
    expect(deletionLines(null)).toEqual([]);
  });
  it("says what stays, so nobody thinks the public idea vanishes", () => {
    const kept = deletionKept(s);
    expect(kept[0]).toContain('"My idea" stays on Ideas Hub');
    expect(kept[1]).toBe("2 AI chats will be kept (no longer linked to this workspace).");
    expect(deletionKept({ ...s, published_idea: null, ai_chats_kept: 0 })).toEqual([]);
  });
});

describe("friendlyIdeaError — Ideas Hub generator switch", () => {
  it("passes the admin-switch 'temporarily unavailable' message through unchanged", () => {
    const msg = "The AI ideas generator is temporarily unavailable. Please try again later.";
    expect(friendlyIdeaError(new Error(msg))).toBe(msg);
    expect(friendlyIdeaError({ code: "55000", message: msg })).toBe(msg);
  });
});
