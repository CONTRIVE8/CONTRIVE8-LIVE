import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const h = vi.hoisted(() => ({
  user: { id: "fixture-user" } as { id: string } | null,
  role: "admin", pending: vi.fn(), realtime: vi.fn(), levels: vi.fn(), start: vi.fn(), log: vi.fn(), policy: vi.fn(),
  profile: { is_onboarded: true, full_name: "Test", username: "test_user" }
}));
vi.mock("@/contexts/AuthContext", () => ({useAuth: () => ({
  user: h.user, role: h.role, profile: h.profile, isLoading: false, isProfileReady: true,
  roleLoadFailed: false, refreshAuth: vi.fn(), signOut: vi.fn()
})}));
vi.mock("@/hooks/useProfileCompletion", () => ({useProfileCompletion: () => ({checking: false, complete: true})}));
vi.mock("@/hooks/useRealtime", () => ({useRealtime: (value: boolean) => h.realtime(value)}));
vi.mock("@/hooks/useAdmin", () => ({usePendingCounts: () => {h.pending(); return {data: undefined, error: null};}}));
vi.mock("@/hooks/use-toast", () => ({useToast: () => ({toast: vi.fn()})}));
vi.mock("@/integrations/supabase/client", () => ({supabase: {
  from: (table: string) => ({
    select: (columns: string) => ({
      eq: (column: string, key: string) => ({
        maybeSingle: () => h.policy(table, columns, column, key)
      })
    })
  })
}}));
vi.mock("@/lib/adminMfa", async (original) => ({
  ...(await original<typeof import("@/lib/adminMfa")>()),
  readMfaLevels: () => h.levels(), startTotpEnrollment: () => h.start(),
  logSecurityEvent: (...args: unknown[]) => h.log(...args)
}));

import { AdminLayout } from "./AdminLayout";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";

function visit() {
  return render(<MemoryRouter initialEntries={["/admin/ai-control"]}><Routes>
    <Route element={<ProtectedRoute requiredRole="admin"/>}>
      <Route path="/admin" element={<AdminLayout/>}>
        <Route path="ai-control" element={<p>Control plane page</p>}/>
      </Route>
    </Route>
    <Route path="/unauthorized" element={<p>Access refused</p>}/>
    <Route path="/auth" element={<p>Sign-in required</p>}/>
  </Routes></MemoryRouter>);
}

beforeEach(() => {
  vi.stubEnv("VITE_SUPABASE_URL", "https://pvtjbwhwehujmywfgtjj.supabase.co");
  vi.stubEnv("VITE_DEV_PASSWORD_ONLY_ADMIN", "");
  h.user = {id:"fixture-user"}; h.role = "admin";
  for (const f of [h.pending,h.realtime,h.levels,h.start,h.log,h.policy]) f.mockReset();
  h.policy.mockResolvedValue({data: null, error: null});
  vi.stubGlobal("ResizeObserver",class {observe(){} unobserve(){} disconnect(){}});
  vi.stubGlobal("matchMedia",vi.fn().mockImplementation((query: string) => ({
    matches:false,media:query,addEventListener:vi.fn(),removeEventListener:vi.fn(),
    addListener:vi.fn(),removeListener:vi.fn(),dispatchEvent:vi.fn()
  })));
  if (!document.elementFromPoint) document.elementFromPoint=()=>null;
});
afterEach(async () => {
  cleanup();
  // input-otp queues focus callbacks at 0, 10 and 50 ms. Keep jsdom alive
  // until those callbacks finish, before restoring globals for the next test.
  await new Promise<void>((resolve) => setTimeout(resolve, 60));
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("DEV admin route and actual layout MFA gate",()=>{
  it("redirects a signed-out user before requesting admin data",()=>{
    h.user=null;
    visit();
    expect(screen.getByText("Sign-in required")).toBeTruthy();
    expect(h.policy).not.toHaveBeenCalled();expect(h.levels).not.toHaveBeenCalled();expect(h.pending).not.toHaveBeenCalled();
  });
  it("denies a student before mounting the admin navigation or MFA enrollment",()=>{
    h.role="student";
    visit();
    expect(screen.getByText("Access refused")).toBeTruthy();
    expect(h.policy).not.toHaveBeenCalled();expect(h.levels).not.toHaveBeenCalled();expect(h.pending).not.toHaveBeenCalled();
  });
  it("keeps first-time admin shell and queries unmounted at AAL1",async()=>{
    h.levels.mockResolvedValue({currentLevel:"aal1",nextLevel:"aal1",verifiedTotp:0});
    h.start.mockResolvedValue({factorId:"fake-factor",qrSvg:"<svg/>",secret:"FAKE_TEST_VALUE"});
    visit();
    await waitFor(()=>expect(screen.getByText("Set up two-step verification")).toBeTruthy());
    expect(screen.queryByText("Control plane page")).toBeNull();
    expect(h.pending).not.toHaveBeenCalled();expect(h.realtime).not.toHaveBeenCalled();
  });
  it("opens the actual admin navigation and page only for AAL2",async()=>{
    h.levels.mockResolvedValue({currentLevel:"aal2",nextLevel:"aal2",verifiedTotp:1});
    visit();
    await waitFor(()=>expect(screen.getByText("Control plane page")).toBeTruthy());
    expect(screen.getByRole("link",{name:"AI Control"}).getAttribute("href")).toBe("/admin/ai-control");
    expect(h.pending).toHaveBeenCalled();expect(h.realtime).toHaveBeenCalledWith(true);
  });
  it("opens the admin shell without MFA only when DEV returns explicit false",async()=>{
    h.policy.mockResolvedValue({data:{value:false},error:null});
    visit();
    await waitFor(()=>expect(screen.getByText("Control plane page")).toBeTruthy());
    expect(h.policy).toHaveBeenCalledWith("security_settings","value","key","admin_mfa_enforced");
    expect(h.levels).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(h.pending).toHaveBeenCalled();
  });
  it("password-only DEV preview never calls enrollment or the settings query",async()=>{
    vi.stubEnv("VITE_DEV_PASSWORD_ONLY_ADMIN", "true");
    h.policy.mockRejectedValue(new Error("policy unavailable"));
    visit();
    await waitFor(()=>expect(screen.getByText("Control plane page")).toBeTruthy());
    expect(screen.queryByText("Set up two-step verification")).toBeNull();
    expect(h.policy).not.toHaveBeenCalled();
    expect(h.levels).not.toHaveBeenCalled();
    expect(h.start).not.toHaveBeenCalled();
    expect(h.pending).toHaveBeenCalled();
  });
  it("password-only DEV preview still redirects an anonymous user",()=>{
    vi.stubEnv("VITE_DEV_PASSWORD_ONLY_ADMIN", "true");
    h.user=null;visit();
    expect(screen.getByText("Sign-in required")).toBeTruthy();
    expect(h.pending).not.toHaveBeenCalled();
  });
  it("password-only DEV preview still denies a student",()=>{
    vi.stubEnv("VITE_DEV_PASSWORD_ONLY_ADMIN", "true");
    h.role="student";visit();
    expect(screen.getByText("Access refused")).toBeTruthy();
    expect(h.pending).not.toHaveBeenCalled();
  });
  it("requires MFA if DEV policy read fails even with a false value",async()=>{
    h.policy.mockResolvedValue({data:{value:false},error:new Error("test permission error")});
    h.levels.mockResolvedValue({currentLevel:"aal1",nextLevel:"aal1",verifiedTotp:0});
    h.start.mockResolvedValue({factorId:"fake-factor",qrSvg:"<svg/>",secret:"FAKE_TEST_VALUE"});
    visit();
    await waitFor(()=>expect(screen.getByText("Set up two-step verification")).toBeTruthy());
    expect(h.pending).not.toHaveBeenCalled();
  });
  it("non-DEV layout does not query the DEV policy",async()=>{
    vi.stubEnv("VITE_SUPABASE_URL", "https://other-project.supabase.co");
    visit();
    await waitFor(()=>expect(screen.getByText("Control plane page")).toBeTruthy());
    expect(h.policy).not.toHaveBeenCalled();
    expect(h.levels).not.toHaveBeenCalled();
  });
  it("fails closed if MFA state cannot be read",async()=>{
    h.levels.mockRejectedValue(new Error("test network failure"));
    visit();
    await waitFor(()=>expect(screen.getByText(/could not check your two-step verification/)).toBeTruthy());
    expect(h.pending).not.toHaveBeenCalled();expect(screen.queryByText("Control plane page")).toBeNull();
  });
});
