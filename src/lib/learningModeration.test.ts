import { describe, expect, it } from "vitest";
import { REPORT_CATEGORIES, actionLabel, isRestricted, moderationLabel, reportCategoryLabel, validateReport } from "./learningModeration";
import { actionsFor } from "@/components/learning/admin/adminUtils";

describe("report validation", () => {
  it("offers the six categories the database accepts", () => {
    expect(REPORT_CATEGORIES.map((c) => c.code)).toEqual(["inappropriate", "misleading", "spam", "copyright", "harmful", "other"]);
  });
  it("accepts a category on its own", () => { expect(validateReport("spam", "")).toBeNull(); });
  it("requires an explanation for 'other'", () => {
    expect(validateReport("other", "")).toMatch(/explain/i);
    expect(validateReport("other", "too short")).toMatch(/explain/i);
    expect(validateReport("other", "This quiz leaks the answers")).toBeNull();
  });
  it("rejects unknown categories and overlong text", () => {
    expect(validateReport("nonsense", "")).toBeTruthy();
    expect(validateReport("spam", "x".repeat(1001))).toMatch(/1000/);
  });
});

describe("labels", () => {
  it("names moderation states and actions in words", () => {
    expect(moderationLabel("changes_requested")).toBe("Changes requested");
    expect(moderationLabel("hidden")).toBe("Temporarily hidden");
    expect(isRestricted("none")).toBe(false);
    expect(isRestricted("rejected")).toBe(true);
    expect(actionLabel("dismiss_report")).toBe("Report dismissed");
    expect(reportCategoryLabel("copyright")).toMatch(/Copyright/);
  });
});

describe("which admin actions are offered", () => {
  const base = { is_featured: false, is_pinned: false };
  const names = (x: Parameters<typeof actionsFor>[0]) => actionsFor(x).map((a) => a.action);
  it("published content can get changes requested, be hidden or rejected", () => {
    expect(names({ ...base, status: "published", moderation_status: "none" })).toEqual(expect.arrayContaining(["request_changes", "hide", "reject"]));
  });
  it("changes requested offers closing the case, not another request", () => {
    const a = names({ ...base, status: "published", moderation_status: "changes_requested" });
    expect(a).toContain("resolve"); expect(a).not.toContain("request_changes");
  });
  it("hidden content can be restored or rejected, never featured", () => {
    const a = names({ ...base, status: "unpublished", moderation_status: "hidden" });
    expect(a).toEqual(["restore", "reject"]);
  });
  it("rejected content can only be restored", () => {
    expect(names({ ...base, status: "deleted", moderation_status: "rejected" })).toEqual(["restore"]);
  });
});
