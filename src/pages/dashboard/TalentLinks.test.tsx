/**
 * Integration (Phase 4): a talent's name and photo open their real profile (not just the Talent page),
 * on the Talents cards (both tabs) and on the Talent profile page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView = vi.fn();

const h = vi.hoisted(() => ({
  talents: [] as unknown[], featured: [] as unknown[], navigateToMessage: vi.fn(),
}));
vi.mock("@/hooks/useTalents", () => ({
  useTalents: () => ({ talents: h.talents, featuredTalents: h.featured, myTalentProfile: null, isLoading: false, hasTalentProfile: false,
    upsertTalentProfile: { mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false }, deleteTalentProfile: { mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false } }),
  useTalent: (id: string) => ({ data: (h.talents as { id: string }[]).find(t => t.id === id) ?? null, isLoading: false }),
}));
vi.mock("@/hooks/useResume", () => ({ useResume: () => ({ status: "idle", error: null, clearError: vi.fn(), upload: vi.fn(), remove: vi.fn(), busy: false }), openResume: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, profile: { full_name: "Me" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/useNavigateToMessage", () => ({ useNavigateToMessage: () => ({ navigateToMessage: h.navigateToMessage }) }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: ({ targetUserId }: { targetUserId: string }) => <button>Connect:{targetUserId}</button> }));

import Talents from "./Talents";
import TalentProfile from "./TalentProfile";

const talent = (over: Record<string, unknown> = {}) => ({
  id: "t1", user_id: "u1", title: "Full-stack builder", bio: "I build", skills: ["React"], experience_years: 3, availability: "available",
  is_featured: false, preferred_work_type: [], portfolio_url: null, resume_uploaded_at: null, resume_name: null, resume_size: null,
  profile: { id: "u1", full_name: "Alice Kumar", username: "alice", avatar_url: null, headline: null, location: "Lucknow" }, ...over,
});
const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname}</p>; };
const where = () => screen.getByText(/^\/dashboard/).textContent;
const hrefOf = (name: string | RegExp) => (screen.getByRole("link", { name }) as HTMLAnchorElement).getAttribute("href");

function mountTalents() {
  render(<MemoryRouter initialEntries={["/dashboard/talents"]}><Routes>
    <Route path="/dashboard/talents" element={<><Talents /><Where /></>} />
    <Route path="*" element={<Where />} />
  </Routes></MemoryRouter>);
}
function mountTalentProfile(id = "t1") {
  render(<MemoryRouter initialEntries={[`/dashboard/talent/${id}`]}><Routes>
    <Route path="/dashboard/talent/:talentId" element={<><TalentProfile /><Where /></>} />
    <Route path="*" element={<Where />} />
  </Routes></MemoryRouter>);
}

beforeEach(() => { vi.clearAllMocks(); h.talents = [talent()]; h.featured = []; });
afterEach(cleanup);

describe("Talents cards", () => {
  it("the person's name opens their canonical @username profile", () => {
    mountTalents();
    expect(hrefOf("Alice Kumar")).toBe("/dashboard/profile/@alice");
  });
  it("so does their photo (named for screen readers)", () => {
    mountTalents();
    expect(hrefOf("Open Alice Kumar's profile")).toBe("/dashboard/profile/@alice");
  });
  it("a talent without a username still links (to the id address, which redirects to the canonical one)", () => {
    h.talents = [talent({ profile: { id: "u1", full_name: "Alice Kumar", username: null, avatar_url: null, headline: null, location: null } })];
    mountTalents();
    expect(hrefOf("Alice Kumar")).toBe("/dashboard/user/u1");
  });
  it("a talent whose profile couldn't be loaded still links, by id", () => {
    h.talents = [talent({ profile: null })];
    mountTalents();
    expect(hrefOf("Anonymous")).toBe("/dashboard/user/u1");
  });
  it("clicking the NAME goes to the profile, not to the Talent page", () => {
    mountTalents();
    fireEvent.click(screen.getByRole("link", { name: "Alice Kumar" }));
    expect(where()).toBe("/dashboard/profile/@alice");
  });
  it("clicking the PHOTO goes to the profile, not to the Talent page", () => {
    mountTalents();
    fireEvent.click(screen.getByRole("link", { name: "Open Alice Kumar's profile" }));
    expect(where()).toBe("/dashboard/profile/@alice");
  });
  it("clicking anywhere else on the card still opens the Talent page (unchanged)", () => {
    mountTalents();
    fireEvent.click(screen.getByText("Full-stack builder"));
    expect(where()).toBe("/dashboard/talent/t1");
  });
  it("the Featured tab's cards link to the profile too", async () => {
    h.talents = []; h.featured = [talent({ is_featured: true })];
    mountTalents();
    const tab = screen.getByRole("tab", { name: "Featured" });
    await act(async () => { tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });
    expect(hrefOf("Alice Kumar")).toBe("/dashboard/profile/@alice");
    expect(hrefOf("Open Alice Kumar's profile")).toBe("/dashboard/profile/@alice");
  });
});

describe("Talent profile page", () => {
  it("name, photo and @username all open the person's real profile", () => {
    mountTalentProfile();
    expect(hrefOf("Alice Kumar")).toBe("/dashboard/profile/@alice");
    expect(hrefOf("Open Alice Kumar's profile")).toBe("/dashboard/profile/@alice");
    expect(hrefOf("@alice")).toBe("/dashboard/profile/@alice");
  });
  it("there is a clear 'View profile' button", () => {
    mountTalentProfile();
    expect(hrefOf("View profile")).toBe("/dashboard/profile/@alice");
    fireEvent.click(screen.getByRole("link", { name: "View profile" }));
    expect(where()).toBe("/dashboard/profile/@alice");
  });
  it("without a username it still works, by id", () => {
    h.talents = [talent({ profile: { id: "u1", full_name: "Alice Kumar", username: null, avatar_url: null, headline: null, location: null } })];
    mountTalentProfile();
    expect(hrefOf("View profile")).toBe("/dashboard/user/u1");
    expect(screen.queryByRole("link", { name: /^@/ })).toBeNull();
  });
  it("the existing actions are untouched: Message, Connect, Back to Talents", () => {
    mountTalentProfile();
    expect(screen.getByRole("button", { name: "Message" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Connect:u1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Message" }));
    expect(h.navigateToMessage).toHaveBeenCalledWith("u1");
    fireEvent.click(screen.getByRole("button", { name: "Back to Talents" }));
    expect(where()).toBe("/dashboard/talents");
  });
  it("an unknown talent still shows 'Talent not found'", () => {
    mountTalentProfile("nope");
    expect(screen.getByText("Talent not found")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "View profile" })).toBeNull();
  });
});
