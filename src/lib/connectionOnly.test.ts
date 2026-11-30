/**
 * CONTRIVE8 is CONNECTIONS-ONLY (request -> accepted). There is no Follow, Unfollow, Followers or Following.
 * These tests read the SOURCE, so if a Follow button, hook, query, label or route ever comes back - or is
 * still hiding in a file that was not seen during the cleanup - the failure names the exact file and line.
 *
 * SeedShorts "Subscribe" was removed too: CONTRIVE8 is a connection network, not a subscription one.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { RETIRED_TYPES, isBellType } from "@/lib/notificationRules";

export const toPosix = (p: string) => p.replace(/\\/g, "/");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(toPosix(p));
  }
  return out;
}
const isTest = (p: string) => /\.test\.(ts|tsx)$/.test(p) || p.includes("/test/");
const SOURCE = walk("src").filter((p) => !isTest(p) && !p.endsWith("integrations/supabase/types.ts"));
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const code = (p: string) => stripComments(readFileSync(p, "utf8").replace(/\r\n/g, "\n"));

/** every offending line in the source, as "file:line: text" */
function offenders(re: RegExp): string[] {
  const out: string[] = [];
  for (const p of SOURCE) code(p).split("\n").forEach((line, i) => { if (re.test(line)) out.push(`${p}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  return out;
}

describe("the app has no Follow model", () => {
  it("scans a meaningful amount of source (so these tests can't pass by scanning nothing)", () => {
    expect(SOURCE.length).toBeGreaterThan(150);
  });

  it("the retired Follow files are gone", () => {
    for (const f of ["src/hooks/useFollow.ts", "src/components/social/FollowButton.tsx", "src/components/social/UserCard.tsx"]) expect(existsSync(f), f).toBe(false);
  });

  it("no code reads or writes the retired follows table", () => {
    expect(offenders(/\.from\(\s*["'`]follows["'`]\s*\)/)).toEqual([]);
    expect(offenders(/\b(follower_id|following_id|follows_(follower|following)_id_fkey)\b/)).toEqual([]);
  });

  it("no Follow component or hook is used or defined", () => {
    expect(offenders(/\b(FollowButton|UnfollowButton|useFollow|useFollowers|useFollowing|useUnfollow)\b/)).toEqual([]);
  });

  it("no screen shows Follow / Unfollow / Followers / Following as a label", () => {
    // visible text between tags, or a string literal that IS the label
    expect(offenders(/>\s*(Follow|Unfollow|Following|Followers?)\s*</)).toEqual([]);
    expect(offenders(/["'`]\s*(Follow|Unfollow|Following|Followers?)\s*["'`]/)).toEqual([]);
  });

  it("no wording that describes someone following you", () => {
    expect(offenders(/\b(started following|is following you|followed you|follows you|following you)\b/i)).toEqual([]);
  });

  it("no followers / following routes or links", () => {
    expect(offenders(/["'`/](followers|following)["'`/?]/i)).toEqual([]);
  });
});

describe("notifications from the old model", () => {
  it("'follow' is a retired type: never shown in the bell or counted", () => {
    expect([...RETIRED_TYPES]).toContain("follow");
    expect(isBellType("follow")).toBe(false);
  });
  it("the notifications page has no follow icon or colour any more", () => {
    expect(code("src/pages/dashboard/Notifications.tsx")).not.toMatch(/\bfollow\b\s*:/);
  });
});

describe("what stays (so the cleanup isn't over-eager)", () => {
  it("SeedShorts has no Subscribe: creators are reached through Connect, with no second relationship system", () => {
    expect(existsSync("src/hooks/useSubscribe.ts")).toBe(false);
    expect(existsSync("src/components/social/SubscribeButton.tsx")).toBe(false);
    expect(offenders(/\b(SubscribeButton|useSubscribe)\b/)).toEqual([]);
    expect(offenders(/\.from\(\s*["'`]subscriptions["'`]\s*\)/)).toEqual([]);
    expect(code("src/components/social/ShortPlayer.tsx")).toContain("ConnectButton");
  });
  it("people are still related through connections", () => {
    expect(existsSync("src/components/connections/ConnectButton.tsx")).toBe(true);
    expect(code("src/pages/dashboard/Talents.tsx")).toContain("ConnectButton");
  });
});

describe("helper", () => {
  it("treats Windows and POSIX paths the same", () => expect(toPosix("src\\hooks\\useX.ts")).toBe("src/hooks/useX.ts"));
});
