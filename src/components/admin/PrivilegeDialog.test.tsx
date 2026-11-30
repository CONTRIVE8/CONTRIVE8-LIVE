/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin privilege dialog: typed name + reason + password are required before anything is sent; server refusals are shown. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ priv: vi.fn(), signIn: vi.fn(), toast: vi.fn(), user: { id: "admin-1", email: "a@x.com" } as any }));
vi.mock("@/lib/adminApi", async (orig) => ({ ...(await orig<any>()), adminPrivilege: (...a: any[]) => h.priv(...a) }));
// the password is re-checked on a throw-away client (so the admin's MFA-verified session is not replaced)
vi.mock("@/lib/verifyPassword", () => ({ verifyCurrentPassword: async (email: string, password: string) => { const r = await h.signIn({ email, password }); return r?.error ? { ok: false, error: r.error } : { ok: true }; } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));

import { PrivilegeDialog } from "./PrivilegeDialog";

const mount = (action: any = "grant", onClose = vi.fn()) => {
  render(<QueryClientProvider client={new QueryClient()}><PrivilegeDialog action={action} target={{ id: "u9", name: "Sam Rao" }} onClose={onClose} /></QueryClientProvider>);
  return onClose;
};
const fill = (name: string, reason: string, pw: string) => {
  fireEvent.change(screen.getByLabelText(/Type/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: reason } });
  fireEvent.change(screen.getByLabelText(/Your password/), { target: { value: pw } });
};
const button = () => screen.getByRole("button", { name: /Grant admin access/ }) as HTMLButtonElement;

beforeEach(() => { h.priv.mockReset(); h.signIn.mockReset(); h.toast.mockReset(); h.user = { id: "admin-1", email: "a@x.com" }; });
afterEach(cleanup);

describe("PrivilegeDialog", () => {
  it("stays disabled until the name, a 5+ character reason and the password are all given", () => {
    mount();
    expect(button().disabled).toBe(true);
    fill("Sam", "because", "pw"); expect(button().disabled).toBe(true);        // wrong name
    fill("sam  rao", "no", "pw"); expect(button().disabled).toBe(true);        // short reason
    fill("sam  rao", "trusted lead", ""); expect(button().disabled).toBe(true); // no password (field still empty)
    fill("sam  rao", "trusted lead", "secret"); expect(button().disabled).toBe(false);
  });
  it("re-authenticates, then makes one protected call and closes with a success toast", async () => {
    h.signIn.mockResolvedValue({ error: null }); h.priv.mockResolvedValue({ ok: true });
    const close = mount();
    fill("Sam Rao", "trusted lead", "secret");
    fireEvent.click(button());
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(h.signIn).toHaveBeenCalledWith({ email: "a@x.com", password: "secret" });
    expect(h.priv).toHaveBeenCalledWith("grant", "u9", "u9", "trusted lead");
    expect(h.toast.mock.calls[0][0].title).toBe("Admin access granted");
  });
  it("a wrong password stops before the server call and changes nothing", async () => {
    h.signIn.mockResolvedValue({ error: { message: "bad" } });
    const close = mount();
    fill("Sam Rao", "trusted lead", "nope"); fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/password is not right/));
    expect(h.priv).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  });
  it("shows the server's refusal (e.g. last-admin protection) and stays open", async () => {
    h.signIn.mockResolvedValue({ error: null }); h.priv.mockResolvedValue({ ok: false, error: "step_up_required" });
    const close = mount();
    fill("Sam Rao", "trusted lead", "secret"); fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/enter your password again/));
    expect(close).not.toHaveBeenCalled(); expect(h.toast).not.toHaveBeenCalled();
  });
  it("a network failure is reported and nothing is claimed as done", async () => {
    h.signIn.mockResolvedValue({ error: null }); h.priv.mockRejectedValue(new Error("Network down"));
    const close = mount();
    fill("Sam Rao", "trusted lead", "secret"); fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Network down"));
    expect(close).not.toHaveBeenCalled();
  });
  it("a password-less (OAuth) admin is told to sign in again instead of being asked for a password", () => {
    h.user = { id: "admin-1", email: null };
    mount();
    expect(screen.queryByLabelText(/Your password/)).toBeNull();
    expect(screen.getByText(/sign in again/i)).toBeTruthy();
  });
});
