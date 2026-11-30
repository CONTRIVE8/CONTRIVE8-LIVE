import { describe, expect, it } from "vitest";
import { excerpt, readingMinutes, safeSearchTerm, storyPath, storyTypeLabel, validateStory, STORY_TYPES } from "./stories";

describe("story validation", () => {
  const body = "x".repeat(60);
  it("accepts a normal story", () => expect(validateStory({ title: "Scaling a team", content: body })).toBeNull());
  it("asks for a real title and enough text", () => {
    expect(validateStory({ title: "Hi", content: body })).toMatch(/title/i);
    expect(validateStory({ title: "A good title", content: "short" })).toMatch(/at least/);
  });
  it("refuses oversized input", () => {
    expect(validateStory({ title: "t".repeat(141), content: body })).toMatch(/title/i);
    expect(validateStory({ title: "A good title", content: "x".repeat(8001) })).toMatch(/under/);
  });
  it("counts trimmed text, so spaces don't pass", () => expect(validateStory({ title: "     ", content: body })).not.toBeNull());
});

describe("story presentation", () => {
  it("knows the five story types, matching the database", () => expect(STORY_TYPES.map((t) => t.value)).toEqual(["success", "failure", "insight", "learning", "advice"]));
  it("labels types and falls back for unknown ones", () => { expect(storyTypeLabel("advice")).toBe("Advice"); expect(storyTypeLabel("zzz")).toBe("Story"); });
  it("shortens on a word boundary", () => { const e = excerpt("word ".repeat(100), 30); expect(e.endsWith("…")).toBe(true); expect(e.length).toBeLessThanOrEqual(31); expect(excerpt("short text")).toBe("short text"); });
  it("estimates reading time, never below one minute", () => { expect(readingMinutes("hello")).toBe(1); expect(readingMinutes("w ".repeat(660))).toBe(3); });
  it("links to the detail page", () => expect(storyPath("abc")).toBe("/dashboard/mentors/stories/abc"));
});

describe("the search box can't change the query", () => {
  it("removes characters that mean something to the filter", () => {
    expect(safeSearchTerm("a,b)%_(c*\\d")).toBe("a b c d");
    expect(safeSearchTerm("  growth   hacking ")).toBe("growth hacking");
    expect(safeSearchTerm("x".repeat(200)).length).toBe(80);
  });
});
