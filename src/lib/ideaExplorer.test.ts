import { describe, it, expect } from "vitest";
import { analysisPreview, deriveTitle, isCompleteAnalysis, toDirections, toSections, withFocus } from "./ideaExplorer";

describe("idea explorer rules", () => {
  it("only a result with real content counts as a successful exploration", () => {
    expect(isCompleteAnalysis(null)).toBe(false);
    expect(isCompleteAnalysis({})).toBe(false);
    expect(isCompleteAnalysis({ problem_space: [] })).toBe(false);
    expect(isCompleteAnalysis({ error: "Rate limit exceeded" })).toBe(false);
    expect(isCompleteAnalysis({ problem_space: ["Housing is costly"] })).toBe(true);
  });
  it("legacy / malformed stored data renders as empty sections instead of crashing", () => {
    expect(toSections(null).every((s) => s.items.length === 0)).toBe(true);
    expect(toSections({ problem_space: "nope", target_audiences: [1, "ok", ""] }).find((s) => s.key === "target_audiences")!.items).toEqual(["ok"]);
    expect(toDirections({ directions: [{ title: "A", description: "B" }, 5, null, {}] })).toEqual([{ title: "A", description: "B" }]);
    expect(toDirections(undefined)).toEqual([]);
  });
  it("derives a short title from the user's own words", () => {
    expect(deriveTitle("An app for housing. It helps students.")).toBe("An app for housing.");
    expect(deriveTitle("x".repeat(200)).length).toBeLessThanOrEqual(80);
    expect(deriveTitle("  ")).toBe("Untitled idea");
  });
  it("previews the first non-empty section", () => {
    expect(analysisPreview({ problem_space: [], target_audiences: ["Students"] })).toBe("Target Audience Options: Students");
    expect(analysisPreview({})).toBe("");
  });
  it("a focus is added to the request but the stored input stays as typed", () => {
    expect(withFocus("idea", null)).toBe("idea");
    expect(withFocus("idea", "Why unsolved?")).toContain("Why unsolved?");
  });
});
