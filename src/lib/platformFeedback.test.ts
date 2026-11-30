import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_CATEGORIES, EMPTY_FILTERS, MENTOR_CATEGORIES, STUDENT_CATEGORIES, categoryLabel, cleanContext, giveFeedbackPath, hasActiveFilters, myFeedbackPath, newToken, validateFeedback,
} from "./platformFeedback";
import { notificationDestination } from "./notificationRules";

const sql = readFileSync(resolve(__dirname, "../../supabase/migrations/20260928100000_platform_feedback.sql"), "utf8");
const sqlList = (audience: "student" | "mentor") => {
  const m = sql.match(new RegExp(`WHEN '${audience}' THEN ARRAY\\[([^\\]]+)\\]`));
  return (m?.[1] ?? "").match(/'([a-z_]+)'/g)?.map((s) => s.replace(/'/g, "")) ?? [];
};

describe("category lists", () => {
  it("match the database lists exactly (same keys, same order)", () => {
    expect(STUDENT_CATEGORIES.map((c) => c.key)).toEqual(sqlList("student"));
    expect(MENTOR_CATEGORIES.map((c) => c.key)).toEqual(sqlList("mentor"));
  });
  it("have the required counts and no frozen student features", () => {
    expect(STUDENT_CATEGORIES).toHaveLength(19);
    expect(MENTOR_CATEGORIES).toHaveLength(16);
    const labels = STUDENT_CATEGORIES.map((c) => c.label.toLowerCase()).join("|");
    expect(labels).not.toMatch(/startup dashboard|jobs/);
  });
  it("marks mentor features that do not exist yet as suggestions", () => {
    expect(MENTOR_CATEGORIES.filter((c) => c.suggestion).map((c) => c.key).sort()).toEqual(["ai_mentoring", "mentor_analytics", "reviewing_ideas"]);
  });
  it("resolves labels per audience and falls back to the key", () => {
    expect(categoryLabel("mentorship_sessions", "mentor")).toBe("Mentorship Sessions and Scheduling");
    expect(categoryLabel("nope")).toBe("nope");
    expect(ALL_CATEGORIES.some((c) => c.key === "hackradar")).toBe(true);
  });
});

describe("validateFeedback", () => {
  const good = { audience: "student" as const, rating: 4, category: "overall", feedbackType: "general" as const, title: "Nice work", message: "This is a long enough message." };
  it("accepts a complete form", () => expect(validateFeedback(good)).toEqual({}));
  it("requires the five required fields only", () => {
    expect(Object.keys(validateFeedback({ audience: "student" })).sort()).toEqual(["category", "feedbackType", "message", "rating", "title"]);
  });
  it("rejects a category from the other audience", () => {
    expect(validateFeedback({ ...good, category: "mentor_analytics" }).category).toBeTruthy();
    expect(validateFeedback({ ...good, audience: "mentor", category: "hackradar" }).category).toBeTruthy();
  });
  it("checks lengths", () => {
    expect(validateFeedback({ ...good, title: "Hi" }).title).toBeTruthy();
    expect(validateFeedback({ ...good, title: "x".repeat(121) }).title).toBeTruthy();
    expect(validateFeedback({ ...good, message: "short" }).message).toBeTruthy();
    expect(validateFeedback({ ...good, message: "x".repeat(4001) }).message).toBeTruthy();
    expect(validateFeedback({ ...good, improvement: "x".repeat(2001) }).improvement).toBeTruthy();
  });
});

describe("cleanContext / helpers", () => {
  it("drops empty answers and trims", () => {
    expect(cleanContext({ ease: "", wanted_capability: "  recurring slots  " })).toEqual({ wanted_capability: "recurring slots" });
    expect(cleanContext(undefined)).toEqual({});
  });
  it("builds the My Feedback deep links for each dashboard", () => {
    expect(myFeedbackPath("student", "abc")).toBe("/dashboard/my-feedback?open=abc");
    expect(myFeedbackPath("mentor", "abc")).toBe("/dashboard/mentor/my-feedback?open=abc");
    expect(giveFeedbackPath("mentor")).toBe("/dashboard/mentor/give-feedback");
  });
  it("makes unique tokens", () => expect(newToken()).not.toBe(newToken()));
  it("knows when filters are active", () => {
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, status: "new" })).toBe(true);
  });
});

describe("notification deep links", () => {
  const ID = "11111111-2222-3333-4444-555555555555";
  const n = (t: string, id: string | null = ID) => ({ type: "feedback_reply", target_type: t, target_id: id, actor_id: null });
  it("send a student to the student My Feedback conversation", () => expect(notificationDestination(n("feedback_student"))).toEqual({ href: `/dashboard/my-feedback?open=${ID}` }));
  it("send a mentor to the mentor My Feedback conversation", () => expect(notificationDestination(n("feedback_mentor"))).toEqual({ href: `/dashboard/mentor/my-feedback?open=${ID}` }));
  it("fall back to the list when the id is not a uuid", () => expect(notificationDestination(n("feedback_mentor", "nope"))).toEqual({ href: "/dashboard/mentor/my-feedback" }));
});
