import { describe, it, expect } from "vitest";
import { MIN_SKILLS, NEXT_STEPS_SHOWN, WEIGHTS, computeStrength, levelFor, type StrengthInput } from "./profileStrength";

const empty: StrengthInput = { achievements: 0, connections: 0 };
const full: StrengthInput = { avatar_url: "https://x/a.png", headline: "Builder", bio: "I build", education: "B.Tech", location: "Lucknow", skills: ["a", "b", "c"], website: "https://x.com", achievements: 1, connections: 1 };

describe("weights", () => {
  it("add up to exactly 100 (the score is a plain percentage)", () => expect(Object.values(WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100));
});

describe("score", () => {
  it("an empty profile scores 0", () => expect(computeStrength(empty).score).toBe(0));
  it("a complete profile scores 100 and is complete", () => {
    const s = computeStrength(full);
    expect(s.score).toBe(100);
    expect(s.complete).toBe(true);
    expect(s.next).toEqual([]);
  });
  it("each part adds exactly its weight", () => {
    const parts: [string, Partial<StrengthInput>, number][] = [
      ["photo", { avatar_url: "u" }, 15], ["headline", { headline: "h" }, 15], ["bio", { bio: "b" }, 15], ["skills", { skills: ["a", "b", "c"] }, 15],
      ["education", { education: "e" }, 10], ["achievement", { achievements: 1 }, 10], ["link", { github_url: "g" }, 10], ["location", { location: "l" }, 5], ["connection", { connections: 1 }, 5],
    ];
    for (const [name, patch, pts] of parts) expect(computeStrength({ ...empty, ...patch }).score, name).toBe(pts);
  });
  it("blank or whitespace-only text does not count", () => {
    expect(computeStrength({ ...empty, headline: "   ", bio: "\n\t", location: "", avatar_url: " " }).score).toBe(0);
  });
  it(`skills only count from ${MIN_SKILLS} (and ignore blanks and non-text)`, () => {
    expect(computeStrength({ ...empty, skills: ["a", "b"] }).score).toBe(0);
    expect(computeStrength({ ...empty, skills: ["a", "b", "c"] }).score).toBe(15);
    expect(computeStrength({ ...empty, skills: ["a", "", "  ", 5, null] }).score).toBe(0);
    expect(computeStrength({ ...empty, skills: null }).score).toBe(0);
    expect(computeStrength({ ...empty, skills: "react" }).score).toBe(0);
  });
  it("education is satisfied by education, college OR branch", () => {
    for (const k of ["education", "college", "branch"] as const) expect(computeStrength({ ...empty, [k]: "x" }).score, k).toBe(10);
  });
  it("any one link counts, and several do not count twice", () => {
    for (const k of ["website", "portfolio_url", "github_url", "linkedin_url", "twitter_url"] as const) expect(computeStrength({ ...empty, [k]: "https://x" }).score, k).toBe(10);
    expect(computeStrength({ ...empty, website: "a", github_url: "b", linkedin_url: "c" }).score).toBe(10);
  });
  it("more than one achievement or connection does not add more", () => {
    expect(computeStrength({ ...empty, achievements: 9, connections: 500 }).score).toBe(15);
  });
  it("one missing small item keeps the profile just below 100", () => {
    const s = computeStrength({ ...full, location: "" });
    expect(s.score).toBe(95);
    expect(s.complete).toBe(false);
  });
});

describe("levels", () => {
  it("move at 40, 70 and 90", () => {
    expect([0, 39].map(levelFor)).toEqual(["Getting started", "Getting started"]);
    expect([40, 69].map(levelFor)).toEqual(["Intermediate", "Intermediate"]);
    expect([70, 89].map(levelFor)).toEqual(["Strong", "Strong"]);
    expect([90, 100].map(levelFor)).toEqual(["All-star", "All-star"]);
  });
});

describe("next steps", () => {
  it(`show at most ${NEXT_STEPS_SHOWN}, biggest win first`, () => {
    const n = computeStrength(empty).next;
    expect(n).toHaveLength(NEXT_STEPS_SHOWN);
    expect(n.map((i) => i.weight)).toEqual([...n.map((i) => i.weight)].sort((a, b) => b - a));
    expect(n.map((i) => i.key)).toEqual(["photo", "headline", "bio"]);
  });
  it("only list what is still missing, and move on as things get done", () => {
    const n = computeStrength({ ...empty, avatar_url: "u", headline: "h", bio: "b" }).next;
    expect(n.map((i) => i.key)).toEqual(["skills", "education", "achievements"]);
  });
  it("each step says what to do and where it leads", () => {
    const all = computeStrength(empty).items;
    expect(Object.fromEntries(all.map((i) => [i.key, i.action]))).toEqual({
      photo: "photo", headline: "edit", bio: "edit", skills: "about", education: "edit", achievements: "about", links: "edit", location: "edit", connections: "people",
    });
    for (const i of all) expect(i.label.length).toBeGreaterThan(5);
  });
  it("a nearly complete profile lists just the one missing step", () => {
    expect(computeStrength({ ...full, connections: 0 }).next.map((i) => i.key)).toEqual(["connections"]);
  });
});

describe("each step knows the exact place to take you", () => {
  it("edit steps name the field to focus; About-tab steps name the section", () => {
    const targets = Object.fromEntries(computeStrength(empty).items.map((i) => [i.key, i.target ?? null]));
    expect(targets).toEqual({
      photo: null, headline: "ep-headline", bio: "ep-bio", skills: "profile-skills", education: "ep-education",
      achievements: "profile-achievements", links: "ep-website", location: "ep-location", connections: null,
    });
  });
  it("(these ids exist in the edit dialog and the About sections)", async () => {
    const { readFileSync } = await import("node:fs");
    const dialog = readFileSync("src/components/profile/ProfileDialogs.tsx", "utf8");
    for (const id of ["ep-headline", "ep-bio", "ep-education", "ep-location"]) expect(dialog, id).toContain(`id="${id}"`);
    expect(dialog).toContain("id={`ep-${k}`}"); // ep-website is one of those link inputs
    expect(readFileSync("src/components/profile/SkillsSection.tsx", "utf8")).toContain('id="profile-skills"');
    expect(readFileSync("src/components/profile/AchievementsSection.tsx", "utf8")).toContain('id="profile-achievements"');
  });
});

