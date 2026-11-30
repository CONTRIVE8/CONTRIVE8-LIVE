import { describe, it, expect } from "vitest";
import { MAX_SKILLS, MAX_SKILL_LENGTH, addSkills, cleanSkills, normalizeSkill, parseSkillInput, removeSkill, renameSkill } from "./skills";

const ok = (r: ReturnType<typeof addSkills>) => { if (!r.ok) throw new Error(r.error); return r.skills; };
const err = (r: ReturnType<typeof addSkills>) => { if (r.ok) throw new Error("expected an error"); return r.error; };

describe("parsing", () => {
  it("tidies whitespace", () => expect(normalizeSkill("  Machine   Learning ")).toBe("Machine Learning"));
  it("accepts a pasted list separated by commas, semicolons or new lines", () => {
    expect(parseSkillInput("python, React ; AI/ML\nSupabase")).toEqual(["python", "React", "AI/ML", "Supabase"]);
  });
  it("ignores empty pieces", () => expect(parseSkillInput(" , ;; ,")).toEqual([]));
  it("cleanSkills copes with whatever the database returns", () => {
    expect(cleanSkills(null)).toEqual([]);
    expect(cleanSkills(undefined)).toEqual([]);
    expect(cleanSkills("python")).toEqual([]);
    expect(cleanSkills([" a ", 5, null, "", "b"])).toEqual(["a", "b"]);
  });
});

describe("adding", () => {
  it("adds a skill, keeping the order and the person's own capitalisation", () => {
    expect(ok(addSkills(["Python"], "React"))).toEqual(["Python", "React"]);
    expect(ok(addSkills([], "AI/ML"))).toEqual(["AI/ML"]);
  });
  it("adds several at once from a pasted list", () => expect(ok(addSkills(["Figma"], "React, Python"))).toEqual(["Figma", "React", "Python"]));
  it("refuses an empty entry", () => expect(err(addSkills([], "   "))).toMatch(/Type a skill/));
  it("refuses a duplicate regardless of capitalisation", () => {
    expect(err(addSkills(["Python"], "python"))).toMatch(/already/);
    expect(err(addSkills(["Python"], "PYTHON"))).toMatch(/already/);
  });
  it("a paste that repeats something already listed is refused and says which", () => expect(err(addSkills(["Python"], "python, Go"))).toMatch(/“python” is already/));
  it("a paste that repeats itself is refused", () => expect(err(addSkills([], "Rust, rust"))).toMatch(/already/));
  it("refuses a skill that is too long", () => {
    expect(err(addSkills([], "Photography ".repeat(4)))).toMatch(/40 characters/);
    expect(ok(addSkills([], "Photography and Videography Editing Pro".slice(0, MAX_SKILL_LENGTH)))).toHaveLength(1);
  });
  it(`allows up to ${MAX_SKILLS} skills and no more`, () => {
    const full = Array.from({ length: MAX_SKILLS }, (_, i) => `Skill ${"abcdefghijklmnopqrstuvwxyzABCDEFGH"[i]}`);
    expect(err(addSkills(full, "Extra Skill"))).toMatch(/up to 30/);
    expect(ok(addSkills(full.slice(1), "Extra Skill"))).toHaveLength(MAX_SKILLS);
  });
  it("a paste that would go over the limit adds NOTHING (all or nothing)", () => {
    const nearly = Array.from({ length: MAX_SKILLS - 1 }, (_, i) => `Skill ${"abcdefghijklmnopqrstuvwxyzABCDEFGH"[i]}`);
    expect(err(addSkills(nearly, "Extra One, Extra Two"))).toMatch(/up to 30/);
  });
  it("never changes the list it was given", () => {
    const list = ["Figma"]; addSkills(list, "React"); expect(list).toEqual(["Figma"]);
  });
});

describe("renaming", () => {
  const list = ["Python", "React", "AI"];
  it("renames one skill in place", () => expect(ok(renameSkill(list, 1, "Next.js"))).toEqual(["Python", "Next.js", "AI"]));
  it("tidies the new text", () => expect(ok(renameSkill(list, 0, "  Py  thon "))).toEqual(["Py thon", "React", "AI"]));
  it("an unchanged name is fine", () => expect(ok(renameSkill(list, 0, "Python"))).toEqual(list));
  it("can change just the capitalisation", () => expect(ok(renameSkill(list, 0, "python"))).toEqual(["python", "React", "AI"]));
  it("refuses an empty name (remove it instead)", () => expect(err(renameSkill(list, 0, "  "))).toMatch(/can't be empty/));
  it("refuses to duplicate ANOTHER skill", () => expect(err(renameSkill(list, 0, "react"))).toMatch(/already/));
  it("refuses a name that is too long", () => expect(err(renameSkill(list, 0, "Photography ".repeat(4)))).toMatch(/40 characters/));
  it("refuses a position that doesn't exist", () => {
    expect(err(renameSkill(list, 9, "x"))).toMatch(/no longer exists/);
    expect(err(renameSkill(list, -1, "x"))).toMatch(/no longer exists/);
  });
});

describe("removing", () => {
  it("removes exactly one", () => expect(removeSkill(["a", "b", "c"], 1)).toEqual(["a", "c"]));
  it("removing a position that isn't there changes nothing", () => expect(removeSkill(["a"], 5)).toEqual(["a"]));
  it("never changes the list it was given", () => { const l = ["a", "b"]; removeSkill(l, 0); expect(l).toEqual(["a", "b"]); });
});
