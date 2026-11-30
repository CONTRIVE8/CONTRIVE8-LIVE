import { describe, it, expect } from "vitest";
import {
  safeExternalUrl, platformName, registerTarget, isAggregated, themeFilterValues, themeMatches, teamStatus, nextCronRun,
  deadlineState,
} from "./hackradarRules";

describe("the Register button", () => {
  it("opens exactly the stored registration URL and names the platform from it", () => {
    const t = registerTarget({ registration_url: "https://devfolio.co/hackathons/abc", external_url: "https://devfolio.co/hackathons/abc", source_slug: "devfolio" });
    expect(t).toEqual({ href: "https://devfolio.co/hackathons/abc", platform: "Devfolio", label: "Register on Devfolio", short: "Register" });
  });
  it("names Unstop, Devpost and HackerEarth from their own links", () => {
    expect(registerTarget({ registration_url: "https://unstop.com/hackathons/x" })?.label).toBe("Register on Unstop");
    expect(registerTarget({ registration_url: "https://www.devpost.com/software" })?.label).toBe("Register on Devpost");
    expect(registerTarget({ registration_url: "https://www.hackerearth.com/challenges/hackathon/y/" })?.label).toBe("Register on HackerEarth");
    expect(registerTarget({ registration_url: "https://sub.devfolio.co/x" })?.platform).toBe("Devfolio");
  });
  it("prefers the registration URL, and only falls back to the listing's own page", () => {
    expect(registerTarget({ registration_url: "https://a.example/reg", external_url: "https://devpost.com/y" })?.href).toBe("https://a.example/reg");
    expect(registerTarget({ registration_url: null, external_url: "https://devpost.com/y" })?.href).toBe("https://devpost.com/y");
  });
  it("an organizer's own site is shown by its host, not mislabelled", () => {
    expect(registerTarget({ registration_url: "https://www.hacknu.org/apply" })?.label).toBe("Register on hacknu.org");
    expect(registerTarget({ registration_url: "https://hacknu.org/apply", external_url: "https://devfolio.co/p", source_slug: "devfolio" })?.platform).toBe("hacknu.org");
  });
  it("never invents or opens a link that is missing or unsafe", () => {
    expect(registerTarget({ registration_url: null, external_url: null })).toBeNull();
    expect(registerTarget({ registration_url: "", external_url: "" })).toBeNull();
    expect(registerTarget({ registration_url: "javascript:alert(1)", external_url: null })).toBeNull();
    expect(registerTarget({ registration_url: "data:text/html,hi", external_url: "ftp://x" })).toBeNull();
    expect(registerTarget({ registration_url: "not a url", external_url: undefined })).toBeNull();
    expect(safeExternalUrl("  https://ok.example/a  ")).toBe("https://ok.example/a");
    expect(platformName("mailto:a@b.c")).toBeNull();
  });
  it("tells aggregated listings from member-created ones", () => {
    expect(isAggregated("devfolio")).toBe(true);
    expect(isAggregated("user")).toBe(false);
    expect(isAggregated("manual")).toBe(false);
    expect(isAggregated(null)).toBe(false);
  });
});

describe("theme filters", () => {
  it("a chip matches both the friendly name and the older stored keys", () => {
    expect(themeFilterValues(["AI"])).toEqual(expect.arrayContaining(["AI", "ai"]));
    expect(themeFilterValues(["Blockchain"])).toEqual(expect.arrayContaining(["Blockchain", "web3"]));
    expect(themeFilterValues(["Something New"])).toEqual(["Something New"]);
    expect(themeFilterValues(["AI", "AI"]).filter((x) => x === "AI")).toHaveLength(1);
  });
  it("matches stored themes case-insensitively for For-you ranking", () => {
    expect(themeMatches(["web3", "Gaming"], "Blockchain")).toBe(true);
    expect(themeMatches(["fintech"], "FinTech")).toBe(true);
    expect(themeMatches(["fintech"], "AI")).toBe(false);
    expect(themeMatches(null, "AI")).toBe(false);
  });
});

describe("teams", () => {
  it("status", () => {
    expect(teamStatus({ is_open: true, max_size: 4 }, 2)).toBe("looking");
    expect(teamStatus({ is_open: true, max_size: 4 }, 4)).toBe("full");
    expect(teamStatus({ is_open: false, max_size: 4 }, 1)).toBe("closed");
    expect(teamStatus({ is_open: false, max_size: 4 }, 4)).toBe("closed");
    expect(teamStatus({ is_open: null, max_size: null }, 3)).toBe("looking");
  });
});

describe("schedule + deadlines + sharing", () => {
  it("next run of '0 */6 * * *'", () => {
    expect(nextCronRun("0 */6 * * *", new Date("2026-10-07T10:20:00Z"))?.toISOString()).toBe("2026-10-07T12:00:00.000Z");
    expect(nextCronRun("0 */6 * * *", new Date("2026-10-07T18:00:00Z"))?.toISOString()).toBe("2026-10-08T00:00:00.000Z");
    expect(nextCronRun("*/5 * * * *")).toBeNull();
    expect(nextCronRun(null)).toBeNull();
  });
  it("deadline state", () => {
    const now = new Date("2026-10-07T00:00:00Z");
    expect(deadlineState(null, now)).toBe("unknown");
    expect(deadlineState("2026-10-06T00:00:00Z", now)).toBe("closed");
    expect(deadlineState("2026-10-08T00:00:00Z", now)).toBe("closing-soon");
    expect(deadlineState("2026-11-08T00:00:00Z", now)).toBe("open");
    expect(deadlineState("garbage", now)).toBe("unknown");
  });
});
