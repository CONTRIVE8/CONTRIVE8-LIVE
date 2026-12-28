/**
 * Why removing the header's "Admin Dashboard" menu item loses nothing: admins are never shown the user dashboard
 * (and so never see its header). Anything under /dashboard sends them to /admin.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({ role: "admin" as string | null, roleLoadFailed: false }));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1" }, role: h.role, roleLoadFailed: h.roleLoadFailed, isLoading: false, isProfileReady: true, refreshAuth: () => Promise.resolve(), signOut: () => Promise.resolve(),
    // a complete profile, so the completion gate (tested in ProtectedRoute.gate.test.tsx) is not what is being exercised here
    profile: { is_onboarded: true, full_name: "Ada Lovelace", username: "ada_l", headline: "Data Science Student", skills: ["React", "Python", "SQL"], avatar_url: "https://abc.supabase.co/storage/v1/object/public/avatars/u1/avatar-1.png" },
  }),
}));
vi.mock("@/lib/imageProbe", () => ({ probeImage: () => Promise.resolve("ok") }));

import { ProtectedRoute } from "./ProtectedRoute";

function visit(path: string) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  act(() => root.render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard/*" element={<div>USER DASHBOARD</div>} />
        </Route>
        <Route element={<ProtectedRoute requiredRole="admin" />}><Route path="/admin" element={<div>ADMIN AREA</div>} /></Route>
        <Route path="/unauthorized" element={<div>ACCESS DENIED</div>} />
      </Routes>
    </MemoryRouter>,
  ));
  const text = el.textContent;
  act(() => root.unmount());
  el.remove();
  return text;
}

beforeEach(() => { document.body.innerHTML = ""; h.role = "admin"; h.roleLoadFailed = false; });

describe("admins and the user dashboard", () => {
  it("an admin opening any /dashboard page is sent to /admin", () => {
    for (const path of ["/dashboard", "/dashboard/profile", "/dashboard/settings", "/dashboard/messages"]) {
      document.body.innerHTML = "";
      expect(visit(path), path).toBe("ADMIN AREA");
    }
  });
  it("a normal user opening the same page stays on it", () => {
    h.role = "student";
    expect(visit("/dashboard/profile")).toBe("USER DASHBOARD");
  });
});

describe("the admin guard", () => {
  it("a normal user opening /admin is refused", () => { h.role = "student"; expect(visit("/admin")).toBe("ACCESS DENIED"); });
  it("an admin opens /admin", () => { expect(visit("/admin")).toBe("ADMIN AREA"); });
  it("when the role could not be READ the guard offers a retry instead of Access Denied", () => {
    h.role = null; h.roleLoadFailed = true;
    const text = visit("/admin");
    expect(text).toContain("couldn't load your account"); expect(text).not.toContain("ACCESS DENIED");
  });
});
