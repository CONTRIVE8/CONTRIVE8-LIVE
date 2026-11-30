/** Your own email and phone: read from the protected table, saved there, and never written to the public profile. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { AuthProvider, useAuth } from "./AuthContext";

let root: Root;
let auth: ReturnType<typeof useAuth>;
const Probe = () => { auth = useAuth(); return null; };
const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
async function mount() {
  const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
  await act(async () => { root.render(<AuthProvider><Probe /></AuthProvider>); });
  await until(() => !!auth?.profile);
}
const writes = (table: string, op: string) => h.fake.calls.filter((c) => c.table === table && c.op === op);
// The phone is saved by the set_my_phone() database function. (It used to be an upsert, which the real database refuses with
// "permission denied" because an upsert also writes the id column - that made EVERY Edit Profile save fail. A fake that accepts
// any upsert could never catch that, so the contract is now: no direct writes to profile_private at all.)
const phoneCalls = () => (h.fake.supabase.rpc as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => c[0] === "set_my_phone");

beforeEach(() => {
  document.body.innerHTML = "";
  h.db = {
    profiles: [{ id: "me", full_name: "Mia", username: "mia_m", is_banned: false }, { id: "other", full_name: "Other", username: "other_o", is_banned: false }],
    profile_private: [{ id: "me", email: "mia@example.com", phone: "+91 11111" }, { id: "other", email: "other@example.com", phone: "+91 99999" }],
    user_roles: [{ user_id: "me", role: "student" }],
  };
  h.fake = createFakeSupabase(h.db, { session: { user: { id: "me", email: "mia-signin@example.com" } } });
  h.fake.rpcs.set_my_phone = (args) => { const row = h.db.profile_private.find((r) => r.id === "me"); if (row) row.phone = String((args as { _phone: string })._phone).trim() || null; return null; };
});

describe("loading your own contact details", () => {
  it("your email and phone come from the protected contact table", async () => {
    await mount();
    expect(auth.profile?.email).toBe("mia@example.com");
    expect(auth.profile?.phone).toBe("+91 11111");
  });
  it("it asks for ONLY your row", async () => {
    await mount();
    const read = h.fake.calls.find((c) => c.table === "profile_private" && c.op === "select")!;
    expect(read.filters).toEqual(["eq id=me"]);
    expect(read.cols).toBe("email, phone");
  });
  it("it never asks the public profile table for contact fields", async () => {
    await mount();
    for (const c of h.fake.calls.filter((x) => x.table === "profiles")) expect(c.cols ?? "*").not.toMatch(/email|phone/);
  });
  it("someone else's contact details never end up in your profile", async () => {
    await mount();
    expect(JSON.stringify(auth.profile)).not.toMatch(/other@example|99999/);
  });
  it("with no contact record yet, the email falls back to the sign-in account's own and phone is empty", async () => {
    h.db.profile_private.length = 0;
    await mount();
    expect(auth.profile?.email).toBe("mia-signin@example.com");
    expect(auth.profile?.phone).toBeNull();
  });
  it("the public profile fields still load normally", async () => {
    await mount();
    expect(auth.profile?.full_name).toBe("Mia");
    expect(auth.profile?.username).toBe("mia_m");
  });
});

describe("saving your phone number", () => {
  it("is written to the protected table, for YOUR id", async () => {
    await mount();
    const res = await act(async () => auth.updateProfile({ phone: "+91 55555" }));
    void res;
    expect(h.db.profile_private.find((r) => r.id === "me")!.phone).toBe("+91 55555");
    expect(phoneCalls()).toEqual([["set_my_phone", { _phone: "+91 55555" }]]);
    expect(writes("profile_private", "upsert")).toEqual([]);
  });
  it("is NEVER written to the public profile table", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ phone: "+91 55555" }); });
    expect(writes("profiles", "update")).toEqual([]);
  });
  it("someone else's contact row is untouched", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ phone: "+91 55555" }); });
    expect(h.db.profile_private.find((r) => r.id === "other")!.phone).toBe("+91 99999");
  });
  it("the screen shows the new number straight away", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ phone: "+91 55555" }); });
    expect(auth.profile?.phone).toBe("+91 55555");
  });
  it("a number can be cleared", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ phone: null }); });
    expect(h.db.profile_private.find((r) => r.id === "me")!.phone).toBeNull();
    expect(auth.profile?.phone).toBeNull();
  });
  it("edits to other fields go to the public profile, WITHOUT any contact fields", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ full_name: "Mia K", phone: "+91 7" } as never); });
    expect(writes("profiles", "update")[0].payload).toEqual({ full_name: "Mia K" });
    expect(phoneCalls()).toEqual([["set_my_phone", { _phone: "+91 7" }]]);
  });
  it("changing only your name doesn't touch the contact table at all", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ full_name: "Mia K" }); });
    expect(phoneCalls()).toEqual([]);
    expect(writes("profiles", "update")[0].filters).toEqual(["eq id=me"]);
  });
  it("if saving the phone fails, you get the error and the screen keeps the old number", async () => {
    await mount();
    h.fake.rpcs.set_my_phone = () => { throw new Error("permission denied"); };
    let result: { error: Error | null } = { error: null };
    await act(async () => { result = await auth.updateProfile({ phone: "+91 55555" }); });
    expect(result.error?.message).toBe("permission denied");
    expect(auth.profile?.phone).toBe("+91 11111");
  });
  it("if the profile save fails, the phone is not written either (no half-saved edit)", async () => {
    await mount();
    h.fake.failNext["profiles:update"] = "boom";
    let result: { error: Error | null } = { error: null };
    await act(async () => { result = await auth.updateProfile({ full_name: "X", phone: "+91 55555" } as never); });
    expect(result.error?.message).toBe("boom");
    expect(phoneCalls()).toEqual([]);
    expect(h.db.profile_private.find((r) => r.id === "me")!.phone).toBe("+91 11111");
  });
});

describe("the email can't be changed from here", () => {
  it("passing an email writes NOTHING anywhere", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ email: "hacker@evil.com" } as never); });
    expect(writes("profiles", "update")).toEqual([]);
    expect(phoneCalls()).toEqual([]);
    expect(h.db.profile_private.find((r) => r.id === "me")!.email).toBe("mia@example.com");
    expect(auth.profile?.email).toBe("mia@example.com");
  });
  it("an email passed alongside real changes is dropped, the rest still saves", async () => {
    await mount();
    await act(async () => { await auth.updateProfile({ email: "hacker@evil.com", full_name: "Mia K" } as never); });
    expect(writes("profiles", "update")[0].payload).toEqual({ full_name: "Mia K" });
    expect(h.db.profile_private.find((r) => r.id === "me")!.email).toBe("mia@example.com");
  });
});
