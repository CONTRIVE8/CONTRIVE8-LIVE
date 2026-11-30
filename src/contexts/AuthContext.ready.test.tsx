/** `isProfileReady`: the signal route guards use. `isLoading` is NOT enough: it goes false while the profile and role are still loading. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));
import { AuthProvider, useAuth } from "./AuthContext";

let auth: ReturnType<typeof useAuth>;
const Probe = () => { auth = useAuth(); return null; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
async function mount() { const el = document.createElement("div"); document.body.appendChild(el); await act(async () => { createRoot(el).render(<AuthProvider><Probe /></AuthProvider>); }); }
/** Hold one table's query (`.single()` or a plain await) open until released. */
function hold(table: string) {
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  const from = h.fake.supabase.from;
  h.fake.supabase.from = (t: string) => {
    const b = from(t) as unknown as { single: () => Promise<unknown>; then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise<unknown> };
    if (t === table) {
      const orig = b.single; b.single = () => gate.then(() => orig());
      // a query that is awaited directly (no .single()) is held too: the role lookup lists all of a person's roles
      const origThen = b.then; b.then = (res, rej) => gate.then(() => origThen((v) => v)).then(res, rej);
    }
    return b as never;
  };
  return release;
}
const signedIn = () => { h.fake = createFakeSupabase(h.db, { session: { user: { id: "me", email: "me@example.com" } } }); };

beforeEach(() => {
  document.body.innerHTML = "";
  h.db = { profiles: [{ id: "me", full_name: "Mia", username: "mia_m", is_banned: false }], profile_private: [{ id: "me", email: "me@example.com", phone: null }], user_roles: [{ user_id: "me", role: "student" }] };
});

describe("isProfileReady", () => {
  it("is true once the profile AND the role have loaded", async () => {
    signedIn(); await mount();
    await until(() => auth.isProfileReady && !!auth.profile);
    expect(auth.profile?.full_name).toBe("Mia"); expect(auth.role).toBe("student"); expect(auth.isProfileReady).toBe(true);
  });
  it("THE RACE: the session check is done (isLoading false) but the role is still loading, so the account is NOT ready yet", async () => {
    signedIn(); const release = hold("user_roles"); await mount();
    await until(() => auth.isLoading === false && !!auth.profile);
    expect(auth.isLoading).toBe(false);
    expect(auth.profile).toBeTruthy();        // the profile is here...
    expect(auth.role).toBeNull();             // ...the role is not...
    expect(auth.isProfileReady).toBe(false);  // ...so a guard must keep waiting
    release();
    await until(() => auth.isProfileReady);
    expect(auth.role).toBe("student");
  });
  it("the same when the PROFILE is the slow one", async () => {
    signedIn(); const release = hold("profiles"); await mount();
    await until(() => auth.isLoading === false);
    expect(auth.profile).toBeNull(); expect(auth.isProfileReady).toBe(false);
    release(); await until(() => auth.isProfileReady);
    expect(auth.profile?.full_name).toBe("Mia");
  });
  it("signed out: there is nothing to wait for, so it is ready (and there is no profile)", async () => {
    h.fake = createFakeSupabase(h.db); await mount();
    await until(() => auth.isLoading === false);
    expect(auth.user).toBeNull(); expect(auth.isProfileReady).toBe(true); expect(auth.profile).toBeNull();
  });
  it("a failed profile load still becomes ready (with no profile), so the guard can show a retry instead of spinning forever", async () => {
    signedIn(); h.fake.failNext["profiles:select"] = "database unavailable"; await mount();
    await until(() => auth.isProfileReady);
    expect(auth.profile).toBeNull(); expect(auth.user?.id).toBe("me");
  });
  it("a single failed role read is retried quietly, so a network blip is not mistaken for 'no permission'", async () => {
    signedIn(); h.fake.failNext["user_roles:select"] = "denied"; await mount();
    await until(() => auth.isProfileReady && !!auth.profile && auth.role !== null);
    expect(auth.role).toBe("student"); expect(auth.roleLoadFailed).toBe(false);
  });
  it("a role read that keeps failing becomes ready with the role empty AND roleLoadFailed set, so the guard offers a retry", async () => {
    signedIn();
    const from = h.fake.supabase.from;
    h.fake.supabase.from = (t: string) => (t === "user_roles"
      ? ({ select: () => ({ eq: () => ({ order: () => Promise.resolve({ data: null, error: { message: "down" } }) }) }) } as never)
      : from(t));
    await mount();
    await until(() => auth.isProfileReady && !!auth.profile);
    await until(() => auth.roleLoadFailed);
    expect(auth.role).toBeNull();
  });
  it("refreshAuth reloads both and stays ready", async () => {
    signedIn(); await mount(); await until(() => auth.isProfileReady && !!auth.profile);
    h.db.profiles[0].full_name = "Mia Renamed";
    await act(async () => { await auth.refreshAuth(); });
    expect(auth.profile?.full_name).toBe("Mia Renamed"); expect(auth.isProfileReady).toBe(true);
  });
});
