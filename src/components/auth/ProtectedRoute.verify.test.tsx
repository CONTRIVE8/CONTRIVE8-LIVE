/** Unverified e-mail accounts cannot reach anything behind the sign-in; verified and provider (Google) accounts can. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({ auth: {} as Record<string, unknown>, resend: vi.fn(), signOut: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ ...h.auth, refreshAuth: vi.fn(), signOut: h.signOut }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { resend: (...a: unknown[]) => h.resend(...a) } } }));
vi.mock("@/lib/imageProbe", () => ({ probeImage: () => Promise.resolve("ok") }));
import { ProtectedRoute } from "./ProtectedRoute";

const PROFILE = { is_onboarded: true, full_name: "Ada Lovelace", username: "ada_l", headline: "Data Science Student", skills: ["React", "Python", "SQL"], avatar_url: "https://abc.supabase.co/storage/v1/object/public/avatars/u1/a.png" };
let root: Root;
const text = () => document.body.textContent?.replace(/\s+/g, " ").trim() ?? "";
const sleep = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function visit(user: Record<string, unknown>) {
  h.auth = { user, role: "student", isLoading: false, isProfileReady: true, profile: PROFILE };
  document.body.innerHTML = ""; const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
  await act(async () => { root.render(<MemoryRouter initialEntries={["/dashboard/feed"]}><Routes><Route element={<ProtectedRoute />}><Route path="/dashboard/*" element={<p>SECRET APP</p>} /></Route></Routes></MemoryRouter>); });
  await sleep();
}
beforeEach(() => { h.resend.mockReset(); h.signOut.mockReset(); });
afterEach(() => { act(() => root?.unmount()); });

describe("email verification gate", () => {
  it("blocks an unverified e-mail account and offers to resend", async () => {
    await visit({ id: "u1", email: "a@x.com", email_confirmed_at: null });
    expect(text()).toContain("Verify your email");
    expect(text()).toContain("a@x.com");
    expect(text()).not.toContain("SECRET APP");
  });
  it("lets a verified account in", async () => {
    await visit({ id: "u1", email: "a@x.com", email_confirmed_at: "2026-11-01T00:00:00Z" });
    expect(text()).toContain("SECRET APP");
  });
  it("resends once, then waits (60 s cooldown) and shows the outcome", async () => {
    h.resend.mockResolvedValue({ error: null });
    await visit({ id: "u1", email: "a@x.com", email_confirmed_at: null });
    const btn = [...document.querySelectorAll("button")].find((b) => /Send the email again/.test(b.textContent ?? ""))!;
    await act(async () => { btn.click(); }); await sleep();
    expect(h.resend).toHaveBeenCalledTimes(1);
    expect(h.resend.mock.calls[0][0]).toMatchObject({ type: "signup", email: "a@x.com" });
    expect(text()).toContain("Verification email sent");
    expect(text()).toMatch(/Send again in \d+s/);
    const again = [...document.querySelectorAll("button")].find((b) => /Send again in/.test(b.textContent ?? ""))!;
    await act(async () => { again.click(); }); await sleep();
    expect(h.resend).toHaveBeenCalledTimes(1);          // blocked by the cooldown
  });
  it("shows a friendly message when the server rate-limits the resend", async () => {
    h.resend.mockResolvedValue({ error: { message: "email rate limit exceeded", code: "over_email_send_rate_limit", status: 429 } });
    await visit({ id: "u1", email: "a@x.com", email_confirmed_at: null });
    const btn = [...document.querySelectorAll("button")].find((b) => /Send the email again/.test(b.textContent ?? ""))!;
    await act(async () => { btn.click(); }); await sleep();
    expect(text()).toContain("Too many emails requested");
  });
});
