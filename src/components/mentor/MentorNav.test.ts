import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(__dirname, "..", "..", "..", p), "utf8");

describe("the mentor menu", () => {
  const src = read("src/components/dashboard/DashboardSidebar.tsx");
  const block = src.slice(src.indexOf("const mentorNavItems"), src.indexOf("const founderNavItems"));
  const titles = [...block.matchAll(/title: "([^"]+)"/g)].map((m) => m[1]);
  it("is exactly the fourteen agreed modules, in order (the twelve, My Stories & Experiences, and Contrivers AI)", () => {
    expect(titles).toEqual(["Dashboard", "Profile", "Home", "SeedShorts", "Search", "Messages", "Mentees Requests", "Sessions", "Feedback", "My Learning Content", "My Stories & Experiences", "Find Mentor", "Learnings", "Contrivers AI"]);
  });
  it("every module points at a route that exists", () => {
    const app = read("src/App.tsx");
    for (const url of [...block.matchAll(/url: "\/dashboard\/?([^"]*)"/g)].map((m) => m[1])) {
      if (!url) continue;
      const first = url.split("/").slice(0, 2).join("/");
      expect(app.includes(`path="${url}"`) || app.includes(`path="${first}`) || app.includes(`path="${url.split("/")[0]}"`), url).toBe(true);
    }
  });
  it("students see Find Mentor and Learnings, and the old Mentors & Guidance entry is gone", () => {
    expect(src).toContain('title: "Find Mentor", url: "/dashboard/mentors"');
    expect(src).toContain('title: "Learnings", url: "/dashboard/learning"');
    expect(src).not.toContain("Mentors & Guidance");
  });
  it("frozen modules stay out of the menu", () => {
    expect(src).not.toMatch(/title: "(Jobs|Startups)"/);
  });
});
