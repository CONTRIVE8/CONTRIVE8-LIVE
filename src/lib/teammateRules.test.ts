import { describe, expect, it } from "vitest";
import { applyBlockText, closedReasonText, findTeammatesHref, LIMITS, matchLabel, needsTeammates, postProblem, splitList } from "./teammateRules";

describe("splitList", () => {
  it("trims, splits on commas, semicolons and new lines, drops empties and de-duplicates case-insensitively", () => {
    expect(splitList(" React, node ;Figma\n react ,, ")).toEqual(["React", "node", "Figma"]);
    expect(splitList("")).toEqual([]);
  });
});
describe("postProblem", () => {
  const ok = { hackathonId: "h", headline: "Need a designer", message: "", skills: [], roles: [] };
  it("accepts a valid post", () => expect(postProblem(ok)).toBeNull());
  it("flags a missing hackathon, a short headline and over-limit lists", () => {
    expect(postProblem({ ...ok, hackathonId: "" })).toMatch(/hackathon/i);
    expect(postProblem({ ...ok, headline: "hi" })).toMatch(/headline/i);
    expect(postProblem({ ...ok, headline: "x".repeat(LIMITS.headline + 1) })).toMatch(/at most/);
    expect(postProblem({ ...ok, skills: Array(LIMITS.skills + 1).fill("a") })).toMatch(/skills/);
    expect(postProblem({ ...ok, hasTeam: true, spots: 0 })).toMatch(/spots/i);
  });
});
describe("labels", () => {
  it("never invents a percentage when there is nothing to compute", () => {
    expect(matchLabel({ percent: null, level: "sign_in", required: 2 })).toMatch(/Sign in/);
    expect(matchLabel({ percent: null, level: "add_skills", required: 2 })).toMatch(/Add skills/);
    expect(matchLabel({ percent: null, level: "no_requirements", required: 0 })).toMatch(/No specific/);
    expect(matchLabel({ percent: 67, level: "partial", required: 3 })).toBe("67% skill match");
  });
  it("explains each apply block and closed reason", () => {
    expect(applyBlockText("team_full")).toMatch(/full/);
    expect(applyBlockText(null)).toBeNull();
    expect(closedReasonText("expired")).toMatch(/60 days/);
    expect(closedReasonText(null)).toBeNull();
    expect(closedReasonText("some_new_reason")).toBe("some new reason");
  });
  it("offers the shortcut only when a team is needed and builds an encoded link", () => {
    expect(needsTeammates("no_team")).toBe(true); expect(needsTeammates("team_too_small")).toBe(true);
    expect(needsTeammates("ready")).toBe(false); expect(needsTeammates("not_owner")).toBe(false); expect(needsTeammates(null)).toBe(false);
    expect(findTeammatesHref("a b")).toBe("/dashboard/hackathons?tab=teams&hackathon=a%20b");
  });
});
