import { describe, it, expect } from "vitest";
import { bumpTime, describeRepostError, featuredThoughts, NO_REPOSTS, repostHeadline, type RepostInfo, type RepostPerson } from "./repostRules";

const P = (id: string, name: string, caption: string | null = null): RepostPerson => ({ id, full_name: name, username: name.toLowerCase(), avatar_url: null, caption, created_at: "2026-10-01T00:00:00Z" });
const info = (count: number, recent: RepostPerson[], byMe = false): RepostInfo => ({ count, byMe, lastAt: "2026-10-02T00:00:00Z", recent });

describe("repostHeadline", () => {
  it("is null when nobody reposted: no '0 people reposted'", () => {
    expect(repostHeadline(NO_REPOSTS, "me")).toBeNull();
    expect(repostHeadline(info(0, []), "me")).toBeNull();
  });
  it.each([
    [info(1, [P("a", "Aditya")]), "Aditya reposted"],
    [info(2, [P("a", "Aditya"), P("k", "Kishu")]), "Aditya and Kishu reposted"],
    [info(3, [P("a", "Aditya"), P("k", "Kishu"), P("z", "Zed")]), "Aditya and 2 others reposted"],
    [info(7, [P("a", "Aditya"), P("k", "Kishu"), P("z", "Zed")]), "Aditya and 6 others reposted"],
    [info(2, [P("a", "Aditya")]), "Aditya and 1 other reposted"],
  ])("others reposted: %# -> %s", (i, text) => expect(repostHeadline(i, "me")).toBe(text));
  it.each([
    [info(1, [P("me", "Me")], true), "You reposted"],
    [info(2, [P("me", "Me"), P("k", "Kishu")], true), "You and Kishu reposted"],
    [info(6, [P("me", "Me"), P("k", "Kishu")], true), "You and 5 others reposted"],
  ])("you reposted: %# -> %s", (i, text) => expect(repostHeadline(i, "me")).toBe(text));
  it("falls back to @username, then a count, when names are missing", () => {
    expect(repostHeadline(info(1, [{ ...P("a", "x"), full_name: null, username: "ada" }]), "me")).toBe("@ada reposted");
    expect(repostHeadline(info(4, []), "me")).toBe("4 reposts");
  });
});

describe("featuredThoughts", () => {
  it("shows the newest reposter's thoughts, skipping blank ones", () => {
    expect(featuredThoughts(info(2, [P("a", "A", "  "), P("b", "B", "Great read")]))?.id).toBe("b");
    expect(featuredThoughts(info(1, [P("a", "A", null)]))).toBeNull();
  });
});

describe("bumpTime", () => {
  it("a repost brings an old post back up; a post never sorts before its own date", () => {
    expect(bumpTime("2026-09-01T00:00:00Z", info(1, [])) ).toBe(new Date("2026-10-02T00:00:00Z").getTime());
    expect(bumpTime("2026-10-05T00:00:00Z", info(1, []))).toBe(new Date("2026-10-05T00:00:00Z").getTime());
    expect(bumpTime("2026-10-05T00:00:00Z", undefined)).toBe(new Date("2026-10-05T00:00:00Z").getTime());
  });
});

describe("describeRepostError", () => {
  it("is friendly and never says only 'Please try again'", () => {
    expect(describeRepostError('duplicate key value violates unique constraint "reposts_user_post_unique"')).toMatch(/already reposted/);
    expect(describeRepostError('new row violates row-level security policy for table "reposts"')).toMatch(/Only public posts/);
    expect(describeRepostError("TypeError: Failed to fetch")).toMatch(/connection/);
    expect(describeRepostError(undefined)).toMatch(/Couldn't repost/);
  });
});
