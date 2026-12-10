/**
 * INTEGRATION GUARD (Phase 4): there is ONE unified profile page, and everything that points at a person points at it
 * through ONE helper (profilePath -> the canonical /dashboard/profile/@username address). These tests read the source,
 * so a new link written the old way - or a query that stops fetching the username the link needs - fails here,
 * naming the file and line.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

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
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
const code = (p: string) => strip(readFileSync(p, "utf8").replace(/\r\n/g, "\n"));
const count = (p: string, needle: string | RegExp) => (code(p).match(typeof needle === "string" ? new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g") : new RegExp(needle, "g")) ?? []).length;

describe("every link to a person goes through profilePath", () => {
  it("scans a meaningful amount of source", () => expect(SOURCE.length).toBeGreaterThan(150));

  it("no screen builds an old-style /dashboard/user/<id> address by hand (only the helper's own fallback may)", () => {
    const offenders: string[] = [];
    for (const p of SOURCE) code(p).split("\n").forEach((line, i) => { if (/\/dashboard\/user\//.test(line) && p !== "src/lib/profileRules.ts") offenders.push(`${p}:${i + 1}: ${line.trim().slice(0, 100)}`); });
    expect(offenders).toEqual([]);
  });

  it("nothing builds the canonical address by hand either (it must come from the helper)", () => {
    const offenders: string[] = [];
    for (const p of SOURCE) code(p).split("\n").forEach((line, i) => { if (/\/dashboard\/profile\/@/.test(line) && !["src/lib/profileRules.ts", "src/pages/dashboard/UsernameRedirect.tsx"].includes(p)) offenders.push(`${p}:${i + 1}: ${line.trim().slice(0, 100)}`); });
    expect(offenders).toEqual([]);
  });

  // the places that used to link the old way, and how many person-links each must now make through the helper
  const MIN_USES: Record<string, number> = {
    "src/components/social/PostCard.tsx": 2, "src/components/social/ShortPlayer.tsx": 1, "src/components/social/CommentSection.tsx": 2,
    "src/components/social/LikersDialog.tsx": 1, "src/components/messages/ReactionDetailsDialog.tsx": 1, "src/components/messages/group/GroupMembersView.tsx": 3,
    "src/pages/dashboard/Messages.tsx": 4, "src/pages/dashboard/Notifications.tsx": 1, "src/lib/notificationRules.ts": 1, "src/hooks/useSearch.ts": 1,
    "src/pages/dashboard/TalentProfile.tsx": 1, "src/components/profile/PersonLink.tsx": 1,
  };
  for (const [file, min] of Object.entries(MIN_USES)) {
    it(`${file} links through profilePath (at least ${min}x)`, () => expect(count(file, "profilePath(")).toBeGreaterThanOrEqual(min));
  }

  it("Talents cards and the Talent profile page use PersonLink for the person's photo and name", () => {
    expect(count("src/pages/dashboard/Talents.tsx", /<PersonLink\b/)).toBe(4);       // photo + name, on both card variants
    expect(count("src/pages/dashboard/TalentProfile.tsx", /<PersonLink\b/)).toBe(3); // photo, name, @username
  });
});

describe("the data behind those links carries the username (so the canonical address is possible)", () => {
  const SELECTS: [string, RegExp, string][] = [
    ["src/hooks/usePosts.ts", /author:profiles!posts_user_id_fkey\([^)]*\busername\b/, "post authors"],
    ["src/hooks/useShorts.ts", /creator:profiles!shorts_creator_id_fkey\([^)]*\busername\b/, "short creators"],
    ["src/hooks/useComments.ts", /author:profiles!comments_user_id_fkey\([^)]*\busername\b/, "comment authors"],
    ["src/hooks/useMessages.ts", /sender:profiles!messages_sender_id_fkey\([^)]*\busername\b/, "message senders"],
    ["src/hooks/useNotifications.ts", /actor:profiles!notifications_actor_id_fkey\([^)]*\busername\b/, "notification actors"],
    ["src/hooks/useGroup.ts", /select\("id, full_name, username, avatar_url/, "group members"],
    ["src/hooks/useSearch.ts", /select\("id, full_name, username,/, "people search results"],
    ["src/hooks/useTalents.ts", /profile:profiles\(id, full_name, username,/, "talents"],
  ];
  for (const [file, rx, what] of SELECTS) it(`${what}: ${file} fetches the username`, () => expect(readFileSync(file, "utf8")).toMatch(rx));
});

describe("one profile page, reachable from every address", () => {
  const app = code("src/App.tsx");
  it("profile, profile/:handle and user/:userId all open the same ProfilePage", () => {
    expect(app).toMatch(/path="profile" element=\{<ProfilePage \/>\}/);
    expect(app).toMatch(/path="profile\/:handle" element=\{<ProfilePage \/>\}/);
    expect(app).toMatch(/path="user\/:userId" element=\{<ProfilePage byId \/>\}/);
  });
  it("@mention links resolve through the username redirect", () => {
    expect(app).toMatch(/path="u\/:username"/);
  });
  it("there is no second, older profile page left in the app", () => {
    const files = walk("src/pages").filter((f) => /(UserProfile|PublicProfile|ViewProfile)\.tsx$/.test(f));
    expect(files).toEqual([]);
  });
});

describe("helper", () => {
  it("treats Windows and POSIX paths the same", () => expect(toPosix("src\\lib\\x.ts")).toBe("src/lib/x.ts"));
});
