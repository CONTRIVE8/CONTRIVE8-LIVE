/**
 * THE PROFILE COMPLETION GATE, at the routing level. Each test is one of the situations from the brief.
 * The auth context is faked (the guard only reads it); the real guard, real completion rules and real router run.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act, useState } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import "@/test/renderHook";

const OWN = "https://abc.supabase.co/storage/v1/object/public/avatars/u1/avatar-1.png";
const GOOGLE = "https://lh3.googleusercontent.com/a/ACg8ocJ=s96-c";
const COMPLETE = { is_onboarded: true, full_name: "Ada Lovelace", username: "ada_l", headline: "Data Science Student", skills: ["React", "Python", "SQL"], avatar_url: OWN };

const h = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, probe: "ok" as "ok" | "broken" | "pending", at: "", toast: vi.fn(), refreshAuth: vi.fn(), signOut: vi.fn(), tick: (() => undefined) as () => void,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ ...h.auth, refreshAuth: h.refreshAuth, signOut: h.signOut }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/lib/imageProbe", () => ({ probeImage: () => (h.probe === "pending" ? new Promise(() => undefined) : Promise.resolve(h.probe)) }));

import { ProtectedRoute, destinationAfterCompletion } from "./ProtectedRoute";

const Where = ({ label }: { label: string }) => { const l = useLocation(); h.at = `${l.pathname}${l.search}${l.hash}`; const from = (l.state as { from?: { pathname: string; search: string } } | null)?.from; return <p data-testid="page">{label}{from ? ` from=${from.pathname}${from.search}` : ""}</p>; };
let root: Root;
const page = () => document.body.querySelector('[data-testid="page"]')?.textContent ?? document.body.textContent?.replace(/\s+/g, " ").trim() ?? "";
const sleep = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

function App({ start, state }: { start: string; state?: unknown }) {
  const [, setN] = useState(0); h.tick = () => setN((n) => n + 1);
  return (
    <MemoryRouter initialEntries={[state ? { pathname: start, state } : start]}>
      <Routes>
        <Route path="/auth" element={<Where label="AUTH" />} />
        <Route element={<ProtectedRoute />}>
          <Route path="/onboarding" element={<Where label="ONBOARDING" />} />
          <Route path="/complete-profile" element={<Where label="COMPLETE-PROFILE" />} />
          <Route path="/dashboard/mentor" element={<Where label="MENTOR-DASHBOARD" />} />
          <Route path="/dashboard/*" element={<Where label="APP" />} />
        </Route>
        <Route element={<ProtectedRoute requiredRole="admin" />}><Route path="/admin" element={<Where label="ADMIN" />} /></Route>
      </Routes>
    </MemoryRouter>
  );
}
async function visit(start: string, over: Record<string, unknown> = {}, opts: { state?: unknown; role?: string | null; ready?: boolean; loading?: boolean; noUser?: boolean; noProfile?: boolean } = {}) {
  h.auth = { user: opts.noUser ? null : { id: "u1" }, role: opts.role === undefined ? "student" : opts.role, isLoading: !!opts.loading, isProfileReady: opts.ready ?? true, profile: opts.noProfile ? null : { ...COMPLETE, ...over } };
  document.body.innerHTML = ""; const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
  await act(async () => { root.render(<App start={start} state={opts.state} />); }); await sleep();
  return page();
}
const update = async (over: Record<string, unknown>) => { h.auth = { ...h.auth, profile: { ...(h.auth.profile as object), ...over } }; await act(async () => { h.tick(); }); await sleep(); return page(); };

beforeEach(() => { h.probe = "ok"; h.toast.mockReset(); h.refreshAuth.mockReset(); h.signOut.mockReset(); window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(() => { act(() => root?.unmount()); });

const NEW_USER = { full_name: "Ada Lovelace", username: "ada_l", headline: null, skills: [], avatar_url: null };

describe("1. a brand-new user with an incomplete profile", () => {
  it("is sent to Complete Your Profile, remembering where they were going", async () => expect(await visit("/dashboard", NEW_USER)).toBe("COMPLETE-PROFILE from=/dashboard"));
  it("whatever they type in the address bar, they land on the completion screen", async () => {
    for (const p of ["/dashboard", "/dashboard/feed", "/dashboard/ideas", "/dashboard/talents", "/dashboard/messages", "/dashboard/shorts", "/dashboard/profile", "/dashboard/profile/@someone", "/dashboard/settings", "/dashboard/hackradar", "/dashboard/network", "/dashboard/ai/mentor", "/dashboard/notifications"]) {
      expect(await visit(p, NEW_USER), p).toBe(`COMPLETE-PROFILE from=${p}`);
    }
  });
  it("a role dashboard is gated too", async () => expect(await visit("/dashboard/mentor", NEW_USER, { role: "mentor" })).toBe("COMPLETE-PROFILE from=/dashboard/mentor"));
  it("the query string and anchor of the intended page are kept", async () => expect(await visit("/dashboard/search?q=react&tab=people", NEW_USER)).toBe("COMPLETE-PROFILE from=/dashboard/search?q=react&tab=people"));
});

describe("2-6. which profiles are complete", () => {
  it("2. partially complete (name, username, headline, but no photo or skills): gated", async () => expect(await visit("/dashboard/feed", { avatar_url: null, skills: [] })).toBe("COMPLETE-PROFILE from=/dashboard/feed"));
  it("3. fully complete: straight into the app, no detour", async () => expect(await visit("/dashboard/feed")).toBe("APP"));
  it("4. two skills: gated", async () => expect(await visit("/dashboard/feed", { skills: ["React", "Python"] })).toBe("COMPLETE-PROFILE from=/dashboard/feed"));
  it("5. exactly three skills: in", async () => expect(await visit("/dashboard/feed", { skills: ["React", "Python", "Data Science"] })).toBe("APP"));
  it("5. more than three skills: in", async () => expect(await visit("/dashboard/feed", { skills: ["React", "Python", "Figma", "Docker", "SQL"] })).toBe("APP"));
  it("5. three skills that are really two (duplicates): gated", async () => expect(await visit("/dashboard/feed", { skills: ["React", "react", "Python"] })).toBe("COMPLETE-PROFILE from=/dashboard/feed"));
  it("6. no photo: gated", async () => expect(await visit("/dashboard/feed", { avatar_url: null })).toBe("COMPLETE-PROFILE from=/dashboard/feed"));
  it("6. a placeholder or generated avatar is not a photo: gated", async () => {
    for (const u of ["/placeholder.svg", "https://ui-avatars.com/api/?name=Ada", "https://api.dicebear.com/7.x/initials/svg?seed=a", "https://x.example.com/default-avatar.png", ""]) expect(await visit("/dashboard/feed", { avatar_url: u }), u).toBe("COMPLETE-PROFILE from=/dashboard/feed");
  });
  it("each of the five missing on its own gates (and nothing optional can stand in for it)", async () => {
    const optional = { bio: "bio", education: "B.Tech", location: "Lucknow", website: "https://x.io", interests: ["AI"], github_url: "https://github.com/x" };
    for (const missing of [{ full_name: "" }, { username: null }, { headline: "  " }, { avatar_url: null }, { skills: ["React", "Python"] }]) expect(await visit("/dashboard", { ...optional, ...missing }), JSON.stringify(missing)).toMatch(/^COMPLETE-PROFILE/);
  });
  it("optional fields are NOT required: a complete profile with none of them gets in", async () => expect(await visit("/dashboard/feed", { bio: null, education: null, location: null, website: null, interests: [], github_url: null })).toBe("APP"));
  it("an invalid stored username (not the existing format) gates", async () => expect(await visit("/dashboard/feed", { username: "Not Valid!" })).toBe("COMPLETE-PROFILE from=/dashboard/feed"));
});

describe("photo that no longer loads", () => {
  it("a provider picture whose link is dead: gated", async () => { h.probe = "broken"; expect(await visit("/dashboard/feed", { avatar_url: GOOGLE })).toBe("COMPLETE-PROFILE from=/dashboard/feed"); });
  it("a provider picture that loads: in", async () => expect(await visit("/dashboard/feed", { avatar_url: GOOGLE })).toBe("APP"));
  it("while a provider picture is still being checked, nothing is shown (neither the app nor a wrong redirect)", async () => { h.probe = "pending"; const t = await visit("/dashboard/feed", { avatar_url: GOOGLE }); expect(t).toContain("Loading"); expect(t).not.toContain("APP"); });
  it("our own upload is trusted at once, and checked quietly afterwards: if it turns out dead, they are gated", async () => {
    h.probe = "broken"; expect(await visit("/dashboard/feed", { avatar_url: OWN })).toBe("COMPLETE-PROFILE from=/dashboard/feed");
  });
});

describe("7. waiting for the account (no decision on half-loaded data)", () => {
  it("while the session is loading: a spinner, no redirect", async () => expect(await visit("/dashboard", NEW_USER, { loading: true })).toContain("Loading"));
  it("signed in but the profile and role are still loading: a spinner, NOT the app and NOT a redirect", async () => { const t = await visit("/dashboard", NEW_USER, { ready: false }); expect(t).toContain("Loading"); expect(t).not.toContain("APP"); expect(t).not.toContain("COMPLETE"); });
  it("a complete profile is also held until the account is ready (no flash of the app before the decision)", async () => expect(await visit("/dashboard", {}, { ready: false })).toContain("Loading"));
  it("then, once ready, the decision is made", async () => { await visit("/dashboard", NEW_USER, { ready: false }); h.auth = { ...h.auth, isProfileReady: true }; await act(async () => { h.tick(); }); await sleep(); expect(page()).toBe("COMPLETE-PROFILE from=/dashboard"); });
  it("signed out: to the login page (and the app is never shown)", async () => expect(await visit("/dashboard", {}, { noUser: true })).toBe("AUTH from=/dashboard"));
  it("signed in but the profile could not be loaded: an error with Try again and Sign out, never the app", async () => {
    const t = await visit("/dashboard", {}, { noProfile: true });
    expect(t).toContain("We couldn't load your account"); expect(t).not.toContain("APP");
    const btn = (name: string) => Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === name)!;
    await act(async () => { btn("Try again").click(); }); expect(h.refreshAuth).toHaveBeenCalledTimes(1);
    await act(async () => { btn("Sign out").click(); }); expect(h.signOut).toHaveBeenCalledTimes(1);
  });
});

describe("8. finishing the last required item unlocks the app, with no re-login", () => {
  it("the completion screen steps aside and the user lands where they were going", async () => {
    await visit("/dashboard/ideas", { skills: ["React", "Python"] });
    expect(page()).toBe("COMPLETE-PROFILE from=/dashboard/ideas");
    // (the router's own state carries `from`; a real flow navigates, here we start on the screen with that state)
    await visit("/complete-profile", { skills: ["React", "Python"] }, { state: { from: { pathname: "/dashboard/ideas", search: "?x=1", hash: "" } } });
    expect(page()).toBe("COMPLETE-PROFILE from=/dashboard/ideas?x=1");
    expect(await update({ skills: ["React", "Python", "SQL"] })).toBe("APP"); // the third skill is saved
    expect(h.at).toBe("/dashboard/ideas?x=1");                                 // ...and they are exactly where they were headed
  });
  it("it shows a one-line confirmation", async () => {
    await visit("/complete-profile", { skills: ["React"] }, { state: { from: { pathname: "/dashboard/feed", search: "", hash: "" } } });
    await update({ skills: ["React", "Python", "Figma"] });
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Your profile is complete" }));
  });
  it("an anchor and a query string of the intended page survive the round trip", async () => {
    await visit("/complete-profile", { avatar_url: null }, { state: { from: { pathname: "/dashboard/post/42", search: "?c=7", hash: "#reply" } } });
    await update({ avatar_url: OWN });
    expect(document.body.textContent).toBe("APP");
    expect(h.at).toBe("/dashboard/post/42?c=7#reply");
  });
  it("no re-login is needed: the very same session is simply let through", async () => {
    await visit("/complete-profile", { headline: null }); expect(page()).toBe("COMPLETE-PROFILE");
    expect(await update({ headline: "Full Stack Developer" })).toBe("APP");
  });
  it("with nowhere in particular to go, they land on their normal dashboard", async () => {
    await visit("/complete-profile", { headline: null });
    expect(await update({ headline: "Full Stack Developer" })).toBe("APP");
    expect(h.at).toBe("/dashboard");
  });
  it("a mentor lands on the mentor dashboard", async () => {
    await visit("/complete-profile", { headline: null }, { role: "mentor" });
    expect(await update({ headline: "Mentor" })).toBe("MENTOR-DASHBOARD");
    expect(h.at).toBe("/dashboard/mentor");
  });
});

describe("9. refreshing during the flow", () => {
  it("a refresh drops the router's memory of where they were going: incomplete users simply stay on the screen", async () => expect(await visit("/complete-profile", NEW_USER)).toBe("COMPLETE-PROFILE"));
  it("...and if they finished before refreshing, they go to their dashboard (no loop, no stuck screen)", async () => expect(await visit("/complete-profile", {})).toBe("APP"));
  it("the gate does not ping-pong: an incomplete user on the screen is rendered once, stably", async () => { await visit("/complete-profile", NEW_USER); await sleep(50); expect(page()).toBe("COMPLETE-PROFILE"); });
});

describe("10. logging out and back in", () => {
  it("a completed profile is simply let in on the next visit", async () => expect(await visit("/dashboard/feed")).toBe("APP"));
  it("nothing is remembered on the device: an incomplete profile is gated again even if storage says otherwise", async () => {
    window.localStorage.setItem("profileComplete", "true"); window.localStorage.setItem("contriver:profile-complete", "1"); window.sessionStorage.setItem("profile_complete", "true");
    window.localStorage.setItem("contriver:profile-strength-open:u1", "1");
    expect(await visit("/dashboard/feed", NEW_USER)).toBe("COMPLETE-PROFILE from=/dashboard/feed");
  });
  it("and storage cannot gate a completed profile either", async () => { window.localStorage.setItem("profileComplete", "false"); expect(await visit("/dashboard/feed")).toBe("APP"); });
});

describe("existing users and special roles", () => {
  it("someone who has not chosen a role yet goes to onboarding first (the existing step, unchanged)", async () => expect(await visit("/dashboard", { ...NEW_USER, is_onboarded: false })).toBe("ONBOARDING"));
  it("the onboarding page itself is never gated (so nobody is stuck between the two screens)", async () => expect(await visit("/onboarding", NEW_USER)).toBe("ONBOARDING"));
  it("after choosing a role, the next stop is the completion screen", async () => expect(await visit("/dashboard", NEW_USER, { role: "innovator" })).toBe("COMPLETE-PROFILE from=/dashboard"));
  it("an incomplete profile with no role row yet is still gated (not let through)", async () => expect(await visit("/dashboard", NEW_USER, { role: null })).toBe("COMPLETE-PROFILE from=/dashboard"));
  it("admins are exempt: an incomplete admin can use the admin area", async () => expect(await visit("/admin", NEW_USER, { role: "admin" })).toBe("ADMIN"));
  it("...and are still sent from /dashboard to /admin", async () => expect(await visit("/dashboard", NEW_USER, { role: "admin" })).toBe("ADMIN"));
  it("...and never see the completion screen", async () => expect(await visit("/complete-profile", NEW_USER, { role: "admin" })).toBe("ADMIN"));
  it("an un-onboarded visitor typing /complete-profile is sent to onboarding first", async () => expect(await visit("/complete-profile", { ...NEW_USER, is_onboarded: false })).toBe("ONBOARDING"));
});

describe("destinationAfterCompletion", () => {
  it("returns the page they were headed to, with its query and anchor", () => expect(destinationAfterCompletion({ pathname: "/dashboard/post/9", search: "?a=1", hash: "#b" }, "student")).toBe("/dashboard/post/9?a=1#b"));
  it("falls back to the role's dashboard when there is nothing usable", () => {
    expect(destinationAfterCompletion(undefined, "student")).toBe("/dashboard");
    expect(destinationAfterCompletion(undefined, "mentor")).toBe("/dashboard/mentor");
    expect(destinationAfterCompletion({}, null)).toBe("/dashboard");
  });
  it("never sends anyone back to a page that would loop or to somewhere odd", () => {
    for (const bad of ["/complete-profile", "/onboarding", "/auth", "//evil.example.com", "evil.example.com", "javascript:alert(1)", ""]) expect(destinationAfterCompletion({ pathname: bad }, "student"), bad).toBe("/dashboard");
  });
});
