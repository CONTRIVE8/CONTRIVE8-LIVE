/** The admin-only contact lookup. (Who actually gets rows back is decided by the database - see the DB suite.) */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]> }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { fetchAdminContacts } from "./adminContacts";

beforeEach(() => {
  h.db = { profile_private: [{ id: "a", email: "a@x.com", phone: "+1" }, { id: "b", email: "b@x.com", phone: null }] };
  h.fake = createFakeSupabase(h.db);
});

describe("fetchAdminContacts", () => {
  it("returns each person's email and phone, by id", async () => {
    const m = await fetchAdminContacts(["a", "b"]);
    expect(m.get("a")).toEqual({ email: "a@x.com", phone: "+1" });
    expect(m.get("b")).toEqual({ email: "b@x.com", phone: null });
  });
  it("reads ONLY the protected contact table", async () => {
    await fetchAdminContacts(["a"]);
    expect(h.fake.calls.map((c) => c.table)).toEqual(["profile_private"]);
  });
  it("an id with no row is simply absent (nothing invented)", async () => {
    const m = await fetchAdminContacts(["a", "ghost"]);
    expect(m.has("ghost")).toBe(false);
  });
  it("asks for nothing when given nothing", async () => {
    expect((await fetchAdminContacts([])).size).toBe(0);
    expect((await fetchAdminContacts(["", ""])).size).toBe(0);
    expect(h.fake.calls).toEqual([]);
  });
  it("de-duplicates ids", async () => {
    await fetchAdminContacts(["a", "a", "a"]);
    expect(h.fake.calls.length).toBe(1);
  });
  it("splits a large list into several short requests (never one enormous URL)", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `id${i}`);
    await fetchAdminContacts(ids);
    expect(h.fake.calls.length).toBe(3);
  });
  it("a database error is raised, not swallowed into an empty result", async () => {
    h.fake.failNext["profile_private:select"] = "permission denied";
    await expect(fetchAdminContacts(["a"])).rejects.toThrow("permission denied");
  });
  it("never writes to the console (contact details are not logged)", async () => {
    const spies = (["log", "info", "debug", "warn", "error"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => undefined));
    await fetchAdminContacts(["a", "b"]);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
  });
});
