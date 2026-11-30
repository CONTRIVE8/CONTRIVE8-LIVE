/** The Talent profile shown on a profile: only safe columns, one row, hidden when there isn't one. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { readFileSync } from "node:fs";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { TALENT_PUBLIC_COLUMNS, useProfileTalent } from "./useProfileTalent";

const wrap = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }

beforeEach(() => {
  h.db = { talents: [
    { id: "t1", user_id: "me", title: "Full-stack builder", skills: ["React", "Supabase"], experience_years: 3, availability: "available", bio: "I build", updated_at: "2026-02-01", expected_salary_min: 90000, expected_salary_max: 150000, resume_url: "https://private/resume.pdf", portfolio_url: "https://p" },
    { id: "t0", user_id: "me", title: "Older entry", skills: [], experience_years: 1, availability: "open", bio: null, updated_at: "2025-02-01" },
  ] };
  h.fake = createFakeSupabase(h.db);
});

describe("useProfileTalent", () => {
  it("returns the person's most recently updated Talent profile", async () => {
    const { result } = renderHook(() => useProfileTalent("me"), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data).toMatchObject({ id: "t1", title: "Full-stack builder", skills: ["React", "Supabase"], experience_years: 3, availability: "available" });
  });
  it("NEVER returns salary expectations, a resume path or portfolio links (only WHETHER a resume exists)", async () => {
    const { result } = renderHook(() => useProfileTalent("me"), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    const text = JSON.stringify(result.current.data);
    expect(text).not.toMatch(/salary|resume_url|90000|150000|private|portfolio/i);
    expect(Object.keys(result.current.data!).sort()).toEqual(["availability", "bio", "experience_years", "id", "resume_name", "resume_uploaded_at", "skills", "title"]);
  });
  it("asks the database for ONLY those columns", async () => {
    renderHook(() => useProfileTalent("me"), { wrapper: wrap() });
    await sleep(30);
    expect(h.fake.calls.find((c) => c.table === "talents")!.cols).toBe(TALENT_PUBLIC_COLUMNS);
  });
  it("is null when the person has no Talent profile (or it isn't visible to the viewer)", async () => {
    const { result } = renderHook(() => useProfileTalent("nobody"), { wrapper: wrap() });
    await until(() => result.current.data !== undefined);
    expect(result.current.data).toBeNull();
  });
  it("does nothing without a user id", async () => {
    const { result } = renderHook(() => useProfileTalent(undefined), { wrapper: wrap() });
    await sleep(30);
    expect(result.current.data).toBeUndefined();
    expect(h.fake.calls).toEqual([]);
  });
});

describe("guard: the public column list can't quietly grow private fields", () => {
  it("contains no salary, resume or portfolio column and no wildcard", () => {
    expect(TALENT_PUBLIC_COLUMNS).not.toMatch(/salary|resume_url|portfolio|\*/);
  });
  it("no profile component or hook pulls those fields from the talents table", () => {
    for (const f of ["src/hooks/useProfileTalent.ts", "src/components/profile/TalentSection.tsx"]) {
      let src = ""; try { src = readFileSync(f, "utf8"); } catch { continue; } // the component may not exist yet while building
      expect(src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ""), f).not.toMatch(/expected_salary|resume_url|select\(\s*["'`]\*/);
    }
  });
});
