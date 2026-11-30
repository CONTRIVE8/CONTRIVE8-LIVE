/**
 * Guards for the production-hardening batch. These read the SOURCE, so a later change that quietly brings back
 * HackRadar, a salary field, a wildcard Talent query or a browser-made notification fails here.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { NOTIFICATION_GROUPS, DEFAULT_NOTIFICATION_PREFS } from "./settingsRules";

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const read = (f: string) => strip(readFileSync(f, "utf8"));
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}
const SRC = walk("src");

describe("HackRadar is active (restored, unchanged)", () => {
  it("is in the user sidebar and the admin sidebar", () => {
    expect(read("src/components/dashboard/DashboardSidebar.tsx")).toMatch(/HackRadar/);
    const admin = read("src/components/admin/AdminSidebar.tsx");
    expect(admin).toMatch(/HackRadar Ingestion/);
    expect(admin).toMatch(/Hackathons/);
  });
  it("has its dashboard card, stat and quick tip", () => {
    expect(read("src/pages/dashboard/UserDashboard.tsx")).toMatch(/useHackathons/);
    expect(read("src/pages/dashboard/UserDashboard.tsx")).toMatch(/Hackathons Joined/);
    expect(read("src/components/dashboard/QuickTips.tsx")).toMatch(/hackathon/i);
  });
  it("is searchable", () => {
    expect(read("src/hooks/useSearch.ts")).toMatch(/hackathon/i);
    expect(read("src/pages/dashboard/Search.tsx")).toMatch(/hackathon/i);
  });
  it("has its notification switch, on by default", () => {
    expect(NOTIFICATION_GROUPS.flatMap((g) => g.items.map((i) => i.key as string))).toContain("hackradar");
    expect(DEFAULT_NOTIFICATION_PREFS.hackradar).toBe(true);
  });
  it("its original routes are mounted to the real pages (no redirects)", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    expect(app).toMatch(/import Hackathons\b/);
    expect(app).toMatch(/import HackathonDetail\b/);
    expect(app).toMatch(/import HackathonManagement\b/);
    expect(app).toMatch(/import HackRadarIngestion\b/);
    for (const r of ['path="hackathons" element={<Hackathons />}', 'path="hackradar" element={<Hackathons />}', 'path="hackradar/:hackathonId" element={<HackathonDetail />}', 'path="hackathon/:hackathonId" element={<HackathonDetail />}', 'path="hackathons" element={<HackathonManagement />}', 'path="hackradar-ingestion" element={<HackRadarIngestion />}'])
      expect(app.includes(`<Route ${r}`), r).toBe(true);
  });
  it("the ingest function has no pause switch", () => {
    expect(readFileSync("supabase/functions/hackradar-ingest/index.ts", "utf8")).not.toMatch(/HACKRADAR_ENABLED/);
  });
  it("the restore migration never drops a table or deletes data", () => {
    const sql = readFileSync("supabase/migrations/20260922130000_restore_hackradar_access.sql", "utf8").replace(/--[^\n]*/g, "");
    expect(sql).not.toMatch(/drop\s+table|truncate|delete\s+from|disable\s+row/i);
  });
});

describe("Talent: no salary, no wildcard, no direct writes", () => {
  const talentFiles = ["src/hooks/useTalents.ts", "src/pages/dashboard/Talents.tsx", "src/pages/dashboard/TalentProfile.tsx", "src/pages/admin/TalentManagement.tsx", "src/hooks/useProfileTalent.ts", "src/components/profile/TalentSection.tsx", "src/components/talent/ResumeField.tsx", "src/components/talent/ResumeButton.tsx"];
  it("no Talent screen, hook or type mentions salary", () => {
    for (const f of talentFiles) expect(read(f), f).not.toMatch(/salary/i);
  });
  it("nothing outside the generated types and old demo data mentions expected_salary", () => {
    const offenders = SRC.filter((f) => !/integrations/.test(f)).filter((f) => /expected_salary/.test(read(f)));
    expect(offenders).toEqual([]);
  });
  it("no query on the talents table uses select('*') or the legacy resume_url", () => {
    for (const f of SRC) {
      const t = read(f);
      if (!/from\(\s*["'`]talents["'`]\s*\)/.test(t)) continue;
      expect(t, f).not.toMatch(/from\(\s*["'`]talents["'`]\s*\)\s*\.select\(\s*["'`]\*/);
      expect(t, f).not.toMatch(/resume_url/);
    }
  });
  it("the browser never INSERTs/UPSERTs/UPDATEs talents directly (the database function is the only writer)", () => {
    for (const f of SRC) expect(read(f), f).not.toMatch(/from\(\s*["'`]talents["'`]\s*\)\s*\.(insert|upsert|update)\b/);
  });
  it("the form has no fake resume URL box", () => {
    expect(read("src/pages/dashboard/Talents.tsx")).not.toMatch(/resume_url|Resume URL|placeholder="https?:\/\/[^"]*resume/i);
  });
  it("resumes are only ever opened through a signed link, never getPublicUrl", () => {
    for (const f of SRC) expect(read(f), f).not.toMatch(/getPublicUrl\([^)]*resume|talent-resumes[\s\S]{0,80}getPublicUrl/);
  });
});

describe("notifications come from the database", () => {
  it("the browser no longer creates 'like' notifications", () => {
    expect(read("src/hooks/useLikes.ts")).not.toMatch(/from\(\s*["'`]notifications["'`]\s*\)\s*\.insert/);
  });
});

describe("shared links point at public routes", () => {
  it("post and short links are /post/:id and /short/:id", async () => {
    const { postUrl, shortUrl } = await import("./appUrl");
    expect(postUrl("abc")).toMatch(/\/post\/abc$/);
    expect(postUrl("abc")).not.toMatch(/dashboard/);
    expect(shortUrl("abc")).toMatch(/\/short\/abc$/);
    expect(shortUrl("abc")).not.toMatch(/dashboard/);
  });
});
