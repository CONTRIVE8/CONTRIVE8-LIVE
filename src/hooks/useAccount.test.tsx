import { describe, it, expect, vi, beforeEach } from "vitest";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({
  user: { id: "me", email: "me@x.io", app_metadata: { providers: ["email"] } } as { id: string; email: string; app_metadata: { providers: string[] } },
  verify: vi.fn(), updateUser: vi.fn(), invoke: vi.fn(), signOut: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user, signOut: h.signOut }) }));
vi.mock("@/lib/verifyPassword", () => ({ verifyCurrentPassword: h.verify }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { updateUser: h.updateUser }, functions: { invoke: h.invoke } } }));

import { hasPasswordLogin, useAccountActions } from "./useAccount";

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { id: "me", email: "me@x.io", app_metadata: { providers: ["email"] } };
  h.verify.mockResolvedValue({ ok: true });
  h.updateUser.mockResolvedValue({ error: null });
  h.invoke.mockResolvedValue({ data: { ok: true }, error: null });
  h.signOut.mockResolvedValue(undefined);
});

describe("change password", () => {
  it("checks the CURRENT password first, then updates", async () => {
    const { result } = renderHook(() => useAccountActions());
    let r!: { ok: boolean; message: string };
    await act(async () => { r = await result.current.changePassword({ current: "old-pass1", next: "new-pass-12", confirm: "new-pass-12" }); });
    expect(h.verify).toHaveBeenCalledWith("me@x.io", "old-pass1");
    expect(h.updateUser).toHaveBeenCalledWith({ password: "new-pass-12" });
    expect(r.ok).toBe(true);
  });
  it("a wrong current password stops everything and says so (nothing is changed)", async () => {
    h.verify.mockResolvedValue({ ok: false, error: { message: "Invalid login credentials" } });
    const { result } = renderHook(() => useAccountActions());
    let r!: { ok: boolean; message: string };
    await act(async () => { r = await result.current.changePassword({ current: "wrong", next: "new-pass-12", confirm: "new-pass-12" }); });
    expect(r).toEqual({ ok: false, message: "Your current password is incorrect." });
    expect(h.updateUser).not.toHaveBeenCalled();
  });
  it("invalid input never reaches the server", async () => {
    const { result } = renderHook(() => useAccountActions());
    await act(async () => { await result.current.changePassword({ current: "a", next: "short", confirm: "short" }); });
    expect(h.verify).not.toHaveBeenCalled();
    expect(h.updateUser).not.toHaveBeenCalled();
  });
  it("a second tap while the first is running is ignored (no duplicate request)", async () => {
    let release!: () => void;
    h.verify.mockImplementation(() => new Promise((res) => { release = () => res({ ok: true }); }));
    const { result } = renderHook(() => useAccountActions());
    let first!: Promise<unknown>; let second!: { ok: boolean; message: string };
    await act(async () => {
      first = result.current.changePassword({ current: "old-pass1", next: "new-pass-12", confirm: "new-pass-12" });
      second = await result.current.changePassword({ current: "old-pass1", next: "new-pass-12", confirm: "new-pass-12" });
    });
    expect(second.ok).toBe(false);
    await act(async () => { release(); await first; });
    expect(h.updateUser).toHaveBeenCalledTimes(1);
  });
});
describe("change email", () => {
  it("verifies the password, then asks Supabase Auth to send the confirmation (the email is not changed until confirmed)", async () => {
    const { result } = renderHook(() => useAccountActions());
    let r!: { ok: boolean; message: string };
    await act(async () => { r = await result.current.changeEmail({ newEmail: "New@X.io", confirmEmail: "new@x.io", password: "secret-pw" }); });
    expect(h.verify).toHaveBeenCalledWith("me@x.io", "secret-pw");
    expect(h.updateUser).toHaveBeenCalledWith({ email: "new@x.io" }, expect.objectContaining({ emailRedirectTo: expect.stringContaining("/dashboard/settings") }));
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/confirm/i);
  });
  it("someone who signs in with Google has no password to check", async () => {
    h.user = { id: "me", email: "me@x.io", app_metadata: { providers: ["google"] } };
    const { result } = renderHook(() => useAccountActions());
    await act(async () => { await result.current.changeEmail({ newEmail: "new@x.io", confirmEmail: "new@x.io", password: "" }); });
    expect(h.verify).not.toHaveBeenCalled();
    expect(h.updateUser).toHaveBeenCalled();
    expect(hasPasswordLogin(h.user)).toBe(false);
  });
  it("an email already used elsewhere is explained", async () => {
    h.updateUser.mockResolvedValue({ error: { message: "A user with this email address has already been registered" } });
    const { result } = renderHook(() => useAccountActions());
    let r!: { ok: boolean; message: string };
    await act(async () => { r = await result.current.changeEmail({ newEmail: "taken@x.io", confirmEmail: "taken@x.io", password: "secret-pw" }); });
    expect(r).toEqual({ ok: false, message: "That email address is already used by another account." });
  });
});
describe("delete account", () => {
  it("needs the exact word DELETE before anything is sent", async () => {
    const { result } = renderHook(() => useAccountActions());
    await act(async () => { await result.current.deleteAccount("delete"); });
    expect(h.invoke).not.toHaveBeenCalled();
  });
  it("calls the secure Edge Function (never with a user id from the browser), then signs out", async () => {
    const { result } = renderHook(() => useAccountActions());
    let r!: { ok: boolean };
    await act(async () => { r = await result.current.deleteAccount("DELETE"); });
    expect(h.invoke).toHaveBeenCalledWith("delete-account", { body: { confirm: "DELETE" } });
    expect(h.signOut).toHaveBeenCalled();
    expect(r.ok).toBe(true);
  });
  it("if the server refuses, the person stays signed in and sees the reason", async () => {
    h.invoke.mockResolvedValue({ data: null, error: { message: "x", context: new Response(JSON.stringify({ error: "Administrator accounts can't be deleted from here." }), { status: 403 }) } });
    const { result } = renderHook(() => useAccountActions());
    let r!: { ok: boolean; message: string };
    await act(async () => { r = await result.current.deleteAccount("DELETE"); });
    expect(r).toEqual({ ok: false, message: "Administrator accounts can't be deleted from here." });
    expect(h.signOut).not.toHaveBeenCalled();
  });
});
