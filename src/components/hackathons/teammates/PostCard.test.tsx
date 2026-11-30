import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { PostCard } from "./PostCard";
import type { PostItem } from "@/hooks/useTeammateBoard";

const act = { apply: { mutateAsync: vi.fn(), isPending: false }, respond: { mutateAsync: vi.fn(), isPending: false }, invite: { mutateAsync: vi.fn(), isPending: false } };
const navigateToMessage = vi.fn();
vi.mock("@/hooks/useTeammateBoard", () => ({ useTeammateActions: () => act }));
vi.mock("@/hooks/useNavigateToMessage", () => ({ useNavigateToMessage: () => ({ navigateToMessage }) }));

const P = (o: Partial<PostItem> = {}): PostItem => ({
  id: "p1", hackathon_id: "h1", hackathon_title: "HackNU", headline: "Need a designer", message: "Let's build", skills: ["React", "Figma"], roles: ["Designer"], role_preference: null, availability: "Weekends",
  spots_needed: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), team_id: null, is_owner: false,
  author: { id: "a1", full_name: "Asha", username: "asha", avatar_url: null, headline: "Builder" }, links: null, links_locked: null,
  match: { percent: 50, required: 2, level: "partial", matched: ["React"], missing: ["Figma"] }, team: null,
  actions: { apply_block: null, responded: false, can_message: true, invite_team: null }, ...o,
});
const show = (p: PostItem, signedIn = true) => render(<MemoryRouter><PostCard post={p} signedIn={signedIn} /></MemoryRouter>);
beforeEach(() => { navigateToMessage.mockReset(); });
afterEach(cleanup);

describe("PostCard", () => {
  it("shows the server's match %, the missing skills and the hackathon", () => {
    show(P());
    expect(screen.getByTestId("match-label").textContent).toBe("50% skill match");
    expect(screen.getByText(/Not on your profile yet: Figma/)).toBeTruthy(); expect(screen.getByText("HackNU")).toBeTruthy();
  });
  it("never invents a percentage when the person has no skills or is signed out", () => {
    show(P({ match: { percent: null, required: 2, level: "add_skills", matched: [], missing: [] } })); expect(screen.getByTestId("match-label").textContent).toMatch(/Add skills/); cleanup();
    show(P({ match: { percent: null, required: 2, level: "sign_in", matched: [], missing: [] } }), false); expect(screen.getByTestId("match-label").textContent).toMatch(/Sign in/);
  });
  it("shows links only when the server returned them, and a sign-in hint when they are locked", () => {
    show(P({ links: { github: "https://github.com/asha", portfolio: "javascript:alert(1)" } }));
    expect(screen.getByRole("link", { name: /GitHub/ }).getAttribute("href")).toBe("https://github.com/asha"); expect(screen.queryByRole("link", { name: /Portfolio/ })).toBeNull(); cleanup();
    show(P({ links_locked: "sign_in" }), false); expect(screen.getByText(/Sign in to see links/)).toBeTruthy(); expect(screen.queryByRole("link", { name: /GitHub/ })).toBeNull();
  });
  it("a team post offers Apply, and the application goes to the team", async () => {
    act.apply.mutateAsync.mockResolvedValue(undefined);
    show(P({ team_id: "t1", team: { id: "t1", name: "Rockets", is_open: true, max_size: 4, members: 2, looking_for: [] } }));
    fireEvent.click(screen.getByRole("button", { name: /Apply to team/ }));
    fireEvent.change(screen.getByLabelText(/Message/), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send application" }));
    expect(act.apply.mutateAsync).toHaveBeenCalledWith({ team: "t1", message: "hi", role: "" });
  });
  it("a blocked team post explains why instead of offering Apply", () => {
    show(P({ team_id: "t1", team: { id: "t1", name: "Rockets", is_open: true, max_size: 4, members: 4, looking_for: [] }, actions: { apply_block: "team_full", responded: false, can_message: true, invite_team: null } }));
    expect(screen.queryByRole("button", { name: /Apply to team/ })).toBeNull(); expect(screen.getByTestId("apply-block").textContent).toMatch(/full/);
  });
  it("an individual post offers 'I'm interested' and 'Invite to my team' when the viewer owns a team with room, and Message opens a chat", () => {
    show(P({ actions: { apply_block: null, responded: false, can_message: true, invite_team: { id: "t9", name: "Mine" } } }));
    expect(screen.getByRole("button", { name: /I'm interested/ })).toBeTruthy(); expect(screen.getByRole("button", { name: /Invite to Mine/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Message/ })); expect(navigateToMessage).toHaveBeenCalledWith("a1");
  });
  it("hides Message when the author's privacy blocks it, and shows 'Response sent' after responding", () => {
    show(P({ actions: { apply_block: null, responded: true, can_message: false, invite_team: null } }));
    expect(screen.queryByRole("button", { name: /Message/ })).toBeNull(); expect(screen.getByText("Response sent")).toBeTruthy(); expect(screen.queryByRole("button", { name: /I'm interested/ })).toBeNull();
  });
  it("your own post has no respond actions; a signed-out visitor is sent to sign in", () => {
    show(P({ is_owner: true })); expect(screen.getByText(/Your post/)).toBeTruthy(); expect(screen.queryByRole("button", { name: /interested/ })).toBeNull(); cleanup();
    show(P(), false); expect(screen.getByRole("link", { name: "Sign in to respond" })).toBeTruthy();
  });
  it("opens the whole post in a detail view: full message, all skills and roles, availability, and the actions", () => {
    const long = "Line one\n" + "x".repeat(300);
    show(P({ message: long, skills: ["React", "Figma", "Node"], roles: ["Designer", "Backend"], role_preference: "Full stack", availability: "Weekends", links: { github: "https://github.com/asha", portfolio: null } }));
    fireEvent.click(screen.getByRole("button", { name: "View details" }));
    const d = screen.getByTestId("post-detail");
    expect(d.textContent).toContain(long.split("\n")[0]); expect(d.textContent).toContain("x".repeat(300));
    for (const t of ["Node", "Backend", "Full stack", "Weekends", "Asha", "GitHub"]) expect(d.textContent).toContain(t);
    expect(d.querySelector("button")).toBeTruthy();
  });
  it("clicking the headline also opens the post", () => {
    show(P()); fireEvent.click(screen.getByRole("button", { name: "Open post: Need a designer" })); expect(screen.getByTestId("post-detail")).toBeTruthy();
  });
});
