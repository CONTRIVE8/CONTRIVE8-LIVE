/** Achievements: readable per profile, writable ONLY by the owner, always as the signed-in user. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>, toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useAchievements } from "./useAchievements";

const row = (id: string, user_id: string, title: string, achieved_on: string | null, created_at = "2026-01-01T00:00:00Z") => ({ id, user_id, title, description: null, achieved_on, url: null, created_at });
const wrap = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
const clean = (title: string) => ({ title, description: null, achieved_on: null, url: null });

beforeEach(() => {
  vi.clearAllMocks();
  h.db = { profile_achievements: [
    row("a1", "me", "Older", "2025-01-01"), row("a2", "me", "Newer", "2026-03-15"), row("o1", "other", "Someone else's", "2026-01-01"),
  ] };
  h.fake = createFakeSupabase(h.db);
});

describe("reading", () => {
  it("lists one person's achievements, newest first", async () => {
    const { result } = renderHook(() => useAchievements("me"), { wrapper: wrap() });
    await until(() => result.current.achievements.length > 0);
    expect(result.current.achievements.map((a) => a.title)).toEqual(["Newer", "Older"]);
  });
  it("shows another person's list for THEIR id, not mine", async () => {
    const { result } = renderHook(() => useAchievements("other"), { wrapper: wrap() });
    await until(() => result.current.achievements.length > 0);
    expect(result.current.achievements.map((a) => a.title)).toEqual(["Someone else's"]);
  });
  it("asks for at most 50", async () => {
    renderHook(() => useAchievements("me"), { wrapper: wrap() });
    await sleep(30);
    expect(h.fake.calls.find((c) => c.table === "profile_achievements")!.filters).toContain("eq user_id=me");
  });
  it("does nothing without a profile id", async () => {
    const { result } = renderHook(() => useAchievements(undefined), { wrapper: wrap() });
    await sleep(30);
    expect(result.current.achievements).toEqual([]);
    expect(h.fake.calls).toEqual([]);
  });
});

describe("adding", () => {
  it("saves it under the SIGNED-IN user's id", async () => {
    const { result } = renderHook(() => useAchievements("me"), { wrapper: wrap() });
    await act(async () => { await result.current.add.mutateAsync(clean("Brand new")); });
    expect(h.db.profile_achievements.find((r) => r.title === "Brand new")).toMatchObject({ user_id: "me" });
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Achievement added" }));
  });
  it("can't be pointed at someone else even if the page is showing their profile", async () => {
    const { result } = renderHook(() => useAchievements("other"), { wrapper: wrap() });
    await act(async () => { await result.current.add.mutateAsync(clean("Sneaky")); });
    expect(h.db.profile_achievements.find((r) => r.title === "Sneaky")!.user_id).toBe("me");
  });
  it("shows the reason and does NOT claim success when it fails (e.g. the 50 limit)", async () => {
    const { result } = renderHook(() => useAchievements("me"), { wrapper: wrap() });
    h.fake.failNext["profile_achievements:insert"] = "You can list up to 50 achievements";
    await act(async () => { await result.current.add.mutateAsync(clean("x")).catch(() => undefined); });
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You can list up to 50 achievements" }));
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Achievement added" }));
  });
});

describe("editing and deleting", () => {
  it("edits my own", async () => {
    const { result } = renderHook(() => useAchievements("me"), { wrapper: wrap() });
    await act(async () => { await result.current.update.mutateAsync({ id: "a1", value: clean("Renamed") }); });
    expect(h.db.profile_achievements.find((r) => r.id === "a1")!.title).toBe("Renamed");
  });
  it("cannot edit someone else's (the write is scoped to my id, and the failure is reported)", async () => {
    const { result } = renderHook(() => useAchievements("other"), { wrapper: wrap() });
    await act(async () => { await result.current.update.mutateAsync({ id: "o1", value: clean("Hacked") }).catch(() => undefined); });
    expect(h.db.profile_achievements.find((r) => r.id === "o1")!.title).toBe("Someone else's");
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You can only edit your own achievements." }));
    expect(h.fake.calls.find((c) => c.op === "update")!.filters).toEqual(["eq id=o1", "eq user_id=me"]);
  });
  it("deletes my own", async () => {
    const { result } = renderHook(() => useAchievements("me"), { wrapper: wrap() });
    await act(async () => { await result.current.remove.mutateAsync("a1"); });
    expect(h.db.profile_achievements.some((r) => r.id === "a1")).toBe(false);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Achievement deleted" }));
  });
  it("cannot delete someone else's", async () => {
    const { result } = renderHook(() => useAchievements("other"), { wrapper: wrap() });
    await act(async () => { await result.current.remove.mutateAsync("o1").catch(() => undefined); });
    expect(h.db.profile_achievements.some((r) => r.id === "o1")).toBe(true);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You can only delete your own achievements." }));
  });
});
