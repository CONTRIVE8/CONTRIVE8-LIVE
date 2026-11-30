/** A person can hold several roles. The most powerful one decides where they land: admin > mentor > the rest. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
import { AuthProvider, useAuth } from "./AuthContext";

let auth: ReturnType<typeof useAuth>;
const Probe = () => { auth = useAuth(); return null; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
async function mountWith(roles: { role: string; assigned_at: string }[]) {
  h.db = { profiles: [{ id: "me", full_name: "Mia", username: "mia_m", is_banned: false }], profile_private: [{ id: "me", email: "me@example.com", phone: null }], user_roles: roles.map((r) => ({ user_id: "me", ...r })) };
  h.fake = createFakeSupabase(h.db, { session: { user: { id: "me", email: "me@example.com" } } });
  const el = document.createElement("div"); document.body.appendChild(el);
  await act(async () => { createRoot(el).render(<AuthProvider><Probe /></AuthProvider>); });
  await until(() => auth.isProfileReady);
}
beforeEach(() => { document.body.innerHTML = ""; });

describe("role priority", () => {
  it("an approved mentor (student role first, mentor added later) lands as a mentor", async () => {
    await mountWith([{ role: "student", assigned_at: "2026-01-01" }, { role: "mentor", assigned_at: "2026-09-01" }]);
    expect(auth.role).toBe("mentor");
  });
  it("the order the roles were added in does not matter", async () => {
    await mountWith([{ role: "mentor", assigned_at: "2026-01-01" }, { role: "innovator", assigned_at: "2026-09-01" }]);
    expect(auth.role).toBe("mentor");
  });
  it("admin outranks mentor", async () => {
    await mountWith([{ role: "mentor", assigned_at: "2026-01-01" }, { role: "admin", assigned_at: "2026-09-01" }]);
    expect(auth.role).toBe("admin");
  });
  it("without a mentor or admin role, the oldest role is kept (as before)", async () => {
    await mountWith([{ role: "innovator", assigned_at: "2026-02-01" }, { role: "student", assigned_at: "2026-01-01" }]);
    expect(auth.role).toBe("student");
  });
});
