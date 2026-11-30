import { describe, it, expect } from "vitest";
import { validateAchievement, formatAchievementDate, TITLE_MAX, DESCRIPTION_MAX } from "./achievements";

const base = { title: "Won a hackathon", description: "", achieved_on: "", url: "" };
const TODAY = new Date("2026-10-05T12:00:00Z");

describe("validateAchievement", () => {
  it("accepts just a title, and stores the empty parts as null", () => {
    expect(validateAchievement(base, TODAY)).toEqual({ ok: true, value: { title: "Won a hackathon", description: null, achieved_on: null, url: null } });
  });
  it("accepts everything filled in, trimming and normalising", () => {
    const r = validateAchievement({ title: "  Won  ", description: " 1st of 400 ", achieved_on: "2026-03-15", url: "example.com/win" }, TODAY);
    expect(r).toEqual({ ok: true, value: { title: "Won", description: "1st of 400", achieved_on: "2026-03-15", url: "https://example.com/win" } });
  });
  it("requires a title", () => {
    for (const title of ["", "   "]) {
      const r = validateAchievement({ ...base, title }, TODAY);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.errors.title).toMatch(/title/);
    }
  });
  it("limits the title and description length", () => {
    expect(validateAchievement({ ...base, title: "x".repeat(TITLE_MAX) }, TODAY).ok).toBe(true);
    const t = validateAchievement({ ...base, title: "x".repeat(TITLE_MAX + 1) }, TODAY);
    expect(!t.ok && t.errors.title).toMatch(/120/);
    const d = validateAchievement({ ...base, description: "x".repeat(DESCRIPTION_MAX + 1) }, TODAY);
    expect(!d.ok && d.errors.description).toMatch(/500/);
  });
  it("refuses a date in the future, accepts today and the past", () => {
    const future = validateAchievement({ ...base, achieved_on: "2026-10-06" }, TODAY);
    expect(!future.ok && future.errors.achieved_on).toMatch(/future/);
    expect(validateAchievement({ ...base, achieved_on: "2026-10-05" }, TODAY).ok).toBe(true);
    expect(validateAchievement({ ...base, achieved_on: "1999-01-01" }, TODAY).ok).toBe(true);
  });
  it("refuses an impossible or badly formed date", () => {
    for (const d of ["2026-02-30", "2026-13-01", "15/03/2026", "yesterday", "2026-3-5"]) {
      const r = validateAchievement({ ...base, achieved_on: d }, TODAY);
      expect(!r.ok && r.errors.achieved_on, d).toMatch(/valid date/);
    }
  });
  it("only allows web links (never javascript:, data:, file:)", () => {
    for (const u of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "ftp://x.com", "vbscript:x"]) {
      const r = validateAchievement({ ...base, url: u }, TODAY);
      expect(!r.ok && r.errors.url, u).toMatch(/web link/);
    }
  });
  it("refuses a link longer than the database allows", () => {
    const r = validateAchievement({ ...base, url: "https://example.com/" + "a".repeat(300) }, TODAY);
    expect(!r.ok && r.errors.url).toMatch(/web link/);
  });
  it("reports every problem at once, not one at a time", () => {
    const r = validateAchievement({ title: "", description: "x".repeat(501), achieved_on: "nope", url: "javascript:1" }, TODAY);
    expect(!r.ok && Object.keys(r.errors).sort()).toEqual(["achieved_on", "description", "title", "url"]);
  });
});

describe("formatAchievementDate", () => {
  it("shows month and year", () => expect(formatAchievementDate("2026-03-15")).toBe("March 2026"));
  it("doesn't shift to the previous month near a boundary (no time-zone drift)", () => {
    expect(formatAchievementDate("2026-03-01")).toBe("March 2026");
    expect(formatAchievementDate("2026-12-31")).toBe("December 2026");
  });
  it("is empty for nothing or nonsense", () => {
    for (const v of [null, undefined, "", "garbage"]) expect(formatAchievementDate(v as string)).toBe("");
  });
});
