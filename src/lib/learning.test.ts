import { describe, it, expect } from "vitest";
import { formatClock, formatDuration, readingMinutes, compactCount, ctaLabel, splitTags, validateMediaFile, publishProblems, learningUrl, MAX_MEDIA_BYTES } from "@/lib/learning";

describe("learning helpers", () => {
  it("formats clock and duration", () => {
    expect(formatClock(4 * 60 + 7)).toBe("4:07");
    expect(formatClock(3600 + 5 * 60 + 9)).toBe("1:05:09");
    expect(formatClock(-4)).toBe("0:00");
    expect(formatDuration(45)).toBe("45 min");
    expect(formatDuration(90)).toBe("1 h 30 min");
    expect(formatDuration(120)).toBe("2 h");
    expect(formatDuration(null)).toBe("");
  });
  it("estimates reading time at 200 wpm, minimum one minute", () => {
    expect(readingMinutes("")).toBe(1);
    expect(readingMinutes(Array(401).fill("word").join(" "))).toBe(3);
  });
  it("compacts counts", () => {
    expect(compactCount(999)).toBe("999");
    expect(compactCount(1500)).toBe("1.5K");
    expect(compactCount(2_000_000)).toBe("2M");
    expect(compactCount(undefined)).toBe("0");
  });
  it("chooses the right call to action", () => {
    expect(ctaLabel("video", "in_progress", 40, 1472)).toBe("Continue from 24:32");
    expect(ctaLabel("video", null, 0, 0)).toBe("Start");
    expect(ctaLabel("quiz", "completed", 100, 0)).toBe("Review & retry");
    expect(ctaLabel("course", "in_progress", 30, 0)).toBe("Continue");
    expect(ctaLabel("link", null, 0, 0)).toBe("Open resource");
  });
  it("splits tags, de-duplicating", () => {
    expect(splitTags("React, react ,  Node\nReact")).toEqual(["React", "react", "Node"]);
  });
  it("validates media files", () => {
    expect(validateMediaFile("video", { size: 1000, type: "video/mp4" })).toBeNull();
    expect(validateMediaFile("video", { size: 1000, type: "application/pdf" })).toMatch(/isn't supported/);
    expect(validateMediaFile("pdf", { size: MAX_MEDIA_BYTES + 1, type: "application/pdf" })).toMatch(/50 MB/);
    expect(validateMediaFile("article", { size: 1, type: "text/plain" })).toMatch(/doesn't take a file/);
  });
  it("lists what is missing before publish", () => {
    expect(publishProblems({ type: "video", title: "ab" })).toEqual(["Add a title", "Upload the file"]);
    expect(publishProblems({ type: "quiz", title: "Quiz one", questionCount: 0 })).toEqual(["Add at least one question with its correct answer"]);
    expect(publishProblems({ type: "course", title: "Course", childCount: 2 })).toEqual([]);
    expect(publishProblems({ type: "project", title: "Project", body: "short" })).toEqual(["Describe the task"]);
    expect(publishProblems({ type: "project", title: "Project", data: { objective: "Learn" } })).toEqual([]);
  });
  it("builds share links to the public route", () => {
    expect(learningUrl("abc")).toMatch(/\/learning\/abc$/);
  });
});

import { certificateHtml } from "@/lib/learning";
describe("certificateHtml", () => {
  it("escapes everything it prints", () => {
    const html = certificateHtml({ title: "<script>alert(1)</script>", code: "ABC", issued_at: "2026-01-01T00:00:00Z", score_percent: 88 }, `Eve "<b>"`);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Score: 88%");
    expect(html).toContain("ABC");
  });
});
