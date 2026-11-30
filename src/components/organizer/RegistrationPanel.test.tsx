import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import RegistrationPanel from "./RegistrationPanel";

const register = { mutate: vi.fn(), isPending: false }; const withdraw = { mutate: vi.fn(), isPending: false };
let details: unknown; let application: unknown; let count = 0; let teams: unknown[] = [];
let auth: { user: { id: string } | null; role: string | null } = { user: { id: "u1" }, role: "student" };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useOrganizer", () => ({
  useHostedDetails: () => ({ data: details, isLoading: false }),
  useMyApplication: () => ({ application, isLoading: false, register, withdraw }),
  useParticipantCount: () => ({ data: count }),
}));
vi.mock("@/hooks/useHackTeams", () => ({ useHackathonTeams: () => ({ data: { data: { teams } } }) }));

const future = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
const H = (o = {}) => ({ id: "h1", end_date: future(10), status: "upcoming", registration_deadline: future(3), max_participants: 10, is_student_only: false, team_size_min: 1, team_size_max: 4, allows_solo: true, ...o });
const D = (o = {}) => ({ registration_mode: "platform", registration_open: true, custom_questions: [{ id: "college", label: "College", type: "text", required: true }, { id: "track", label: "Track", type: "choice", required: false, options: ["AI", "Web"] }], ...o });
const show = (h = H(), org = false) => render(<MemoryRouter><RegistrationPanel hackathon={h} isOrganizer={org} /></MemoryRouter>);

beforeEach(() => {
  // Radix radio inputs measure themselves
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  details = D(); application = null; count = 0; teams = []; auth = { user: { id: "u1" }, role: "student" }; register.mutate.mockReset(); withdraw.mutate.mockReset(); });
afterEach(cleanup);

describe("RegistrationPanel", () => {
  it("renders nothing for an event that registers on another site", () => { details = D({ registration_mode: "external" }); show(); expect(screen.queryByTestId("registration-panel")).toBeNull(); });
  it("asks a signed-out visitor to sign in instead of showing the form", () => { auth = { user: null, role: null }; show(); expect(screen.getByRole("link", { name: "Sign in to register" })).toBeTruthy(); expect(screen.queryByRole("button", { name: "Register now" })).toBeNull(); });
  it("blocks submit until the required custom question is answered, then registers solo with the answers", () => {
    show(); fireEvent.click(screen.getByRole("button", { name: "Register now" }));
    expect(screen.getByRole("alert").textContent).toMatch(/College/); expect(register.mutate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/College/), { target: { value: "SRMCEM" } }); fireEvent.click(screen.getByRole("button", { name: "Register now" }));
    expect(register.mutate).toHaveBeenCalledWith({ teamId: null, answers: { college: "SRMCEM" }, contact: "" });
  });
  it("sends a team registration only for a team the person owns with a valid size", () => {
    teams = [{ id: "t1", name: "Rockets", owner_id: "u1", members: [{ user_id: "u1" }, { user_id: "u2" }] }];
    show(); fireEvent.click(screen.getByLabelText("With my team")); expect(screen.getByTestId("team-check").textContent).toMatch(/Rockets/);
    fireEvent.change(screen.getByLabelText(/College/), { target: { value: "X" } }); fireEvent.click(screen.getByRole("button", { name: "Register my team" }));
    expect(register.mutate).toHaveBeenCalledWith({ teamId: "t1", answers: { college: "X" }, contact: "" });
  });
  it("does not register a team that is too small, and says why", () => {
    teams = [{ id: "t1", name: "Solo", owner_id: "u1", members: [{ user_id: "u1" }] }]; show(H({ team_size_min: 2 })); fireEvent.change(screen.getByLabelText(/College/), { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "Register my team" })); expect(screen.getByRole("alert").textContent).toMatch(/needs 2 to 4|1 member/); expect(register.mutate).not.toHaveBeenCalled();
  });
  it.each([
    ["closed registration", D({ registration_open: false }), H(), "Registration is closed"],
    ["past deadline", D(), H({ registration_deadline: future(-1) }), "deadline has passed"],
    ["a finished event", D(), H({ end_date: future(-1) }), "has ended"],
  ])("explains %s and hides the form", (_n, d, h, text) => { details = d; show(h as ReturnType<typeof H>); expect(screen.getByRole("status").textContent).toContain(text); expect(screen.queryByRole("button", { name: "Register now" })).toBeNull(); });
  it("shows full when capacity is reached", () => { count = 10; show(); expect(screen.getByRole("status").textContent).toMatch(/full/); });
  it("keeps non-students out of a students-only event", () => { auth = { user: { id: "u1" }, role: "innovator" }; show(H({ is_student_only: true })); expect(screen.getByRole("status").textContent).toMatch(/students only/); });
  it("tells an organizer they cannot register for their own event", () => { show(H(), true); expect(screen.getByRole("status").textContent).toMatch(/organize this hackathon/); });
  it("tracks an existing registration, shows the organizer's note, and can withdraw", () => {
    application = { id: "a1", status: "shortlisted", team_name: null, reviewer_note: "Great project", created_at: "2026-10-20T10:00:00Z", participants: 1, team_id: null, answers: {} };
    show(); const box = screen.getByTestId("my-registration"); expect(box.textContent).toMatch(/Shortlisted/); expect(box.textContent).toMatch(/Great project/); expect(screen.queryByRole("button", { name: "Register now" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw registration" })); fireEvent.click(screen.getByRole("button", { name: "Withdraw" })); expect(withdraw.mutate).toHaveBeenCalledWith("a1");
  });
  it("offers 'Find Teammates for This Hackathon' when a team is required and the person has none", () => {
    details = D(); show(H({ allows_solo: false, team_size_min: 2 }));
    const link = screen.getByRole("link", { name: "Find Teammates for This Hackathon" });
    expect(link.getAttribute("href")).toBe("/dashboard/hackathons?tab=teams&hackathon=h1");
  });
  it("offers the shortcut when the owned team is below the minimum, and not when it is big enough", () => {
    teams = [{ id: "t1", name: "Rockets", owner_id: "u1", members: [{ user_id: "u1" }] }];
    show(H({ allows_solo: false, team_size_min: 2 })); expect(screen.getByRole("link", { name: "Find Teammates for This Hackathon" })).toBeTruthy(); cleanup();
    teams = [{ id: "t1", name: "Rockets", owner_id: "u1", members: [{ user_id: "u1" }, { user_id: "u2" }] }];
    show(H({ allows_solo: false, team_size_min: 2 })); expect(screen.queryByRole("link", { name: "Find Teammates for This Hackathon" })).toBeNull();
  });
  it("explains that only the owner can register when the person is just a member", () => {
    teams = [{ id: "t1", name: "Rockets", owner_id: "u9", members: [{ user_id: "u9" }, { user_id: "u1" }] }];
    show(H({ allows_solo: false, team_size_min: 2 })); expect(screen.getByTestId("not-owner").textContent).toMatch(/only its owner/);
    expect(screen.queryByRole("link", { name: "Find Teammates for This Hackathon" })).toBeNull();
  });
});
