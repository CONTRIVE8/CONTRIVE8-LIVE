import { describe, expect, it } from "vitest";
import cases from "./profileValidation.cases.json";
import { addValidatedSkills, skillProgressLabel, squish, validSkills, validateFullName, validateHeadline, validateSkill } from "./profileValidation";
import { SKILL_SUGGESTIONS, suggestSkills } from "./skillSuggestions";

type Case = [string, boolean];
// The SAME cases are run through the database functions by supabase/tests/messaging/run_profile_tests.sh.
describe.each([
  ["full name", validateFullName, cases.name as Case[]],
  ["headline", validateHeadline, cases.headline as Case[]],
  ["skill", validateSkill, cases.skill as Case[]],
])("%s rules", (_label, fn, list) => {
  it.each(list)("%j -> %s", (input, ok) => { expect(fn(input).ok).toBe(ok); });
  it("every rejection explains itself", () => { for (const [i, ok] of list) if (!ok) expect(fn(i).error, JSON.stringify(i)).toBeTruthy(); });
});

describe("tidying", () => {
  it("trims and collapses spaces but never replaces what was typed", () => {
    expect(validateFullName("  Mary   Jane  ").value).toBe("Mary Jane");
    expect(validateSkill("  UI   Design ").value).toBe("UI Design");
    expect(squish(42)).toBe("");
  });
  it("names are not forced into English: non-Latin scripts keep their characters", () => { expect(validateFullName("李  雷").value).toBe("李 雷"); });
});

describe("adding skills", () => {
  it("adds one or several comma-separated skills", () => {
    expect(addValidatedSkills([], "React, Python ; Figma").skills).toEqual(["React", "Python", "Figma"]);
  });
  it("accepts a legitimate skill that is in no suggestion list", () => {
    expect(SKILL_SUGGESTIONS.map((s) => s.toLowerCase())).not.toContain("quantum error correction");
    expect(addValidatedSkills([], "Quantum Error Correction").ok).toBe(true);
  });
  it("refuses meaningless entries and names the offender; the list is unchanged", () => {
    const r = addValidatedSkills(["React"], "Python, free");
    expect(r.ok).toBe(false); expect(r.error).toMatch(/free/); expect(r.skills).toEqual(["React"]);
  });
  it("refuses duplicates whatever the capitalisation or spacing", () => {
    for (const d of ["react", "REACT", "  React  ", "r e"]) { if (d === "r e") continue; expect(addValidatedSkills(["React"], d).ok, d).toBe(false); }
    expect(addValidatedSkills([], "Rust, rust").ok).toBe(false);
  });
  it("stops at 30", () => {
    const full = Array.from({ length: 30 }, (_, i) => `Skill ${String.fromCharCode(97 + (i % 26))}${i > 25 ? "x" : ""}`);
    expect(addValidatedSkills(full, "One More Skill").error).toMatch(/up to 30/);
  });
  it("only valid, distinct skills count towards completion", () => {
    expect(validSkills(["React", "react", "free", "123", "Python", "", 5, null])).toEqual(["React", "Python"]);
    expect(validSkills("react")).toEqual([]);
  });
  it("progress label", () => { expect(skillProgressLabel(2)).toBe("2 of 3 skills added"); expect(skillProgressLabel(3)).toBe("3 skills added"); });
});

describe("suggestions", () => {
  it("match by prefix and by word, skip skills already chosen, and never exceed the limit", () => {
    expect(suggestSkills("pyth", [])[0]).toBe("Python");
    expect(suggestSkills("design", []).some((s) => s.includes("UI Design"))).toBe(true);
    expect(suggestSkills("pyth", ["Python"])).not.toContain("Python");
    expect(suggestSkills("a", []).length).toBeLessThanOrEqual(6);
    expect(suggestSkills("", [])).toEqual([]);
  });
  it("suggests for the LAST comma-separated part", () => { expect(suggestSkills("React, pyth", ["React"])[0]).toBe("Python"); });
  it("every suggestion is itself a valid skill", () => { for (const s of SKILL_SUGGESTIONS) expect(validateSkill(s).ok, s).toBe(true); });
});
