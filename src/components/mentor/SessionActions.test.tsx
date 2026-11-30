import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import type { MentorSession } from "@/lib/mentorPlatform";

const h = vi.hoisted(() => ({ decide: vi.fn(), respond: vi.fn(), propose: vi.fn(), manage: vi.fn() }));
const idle = { isPending: false };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "viewer" } }) }));
vi.mock("@/hooks/useMentorPlatform", () => ({
  useDecideSession: () => ({ ...idle, mutate: h.decide }),
  useManageSession: () => ({ ...idle, mutate: h.manage }),
  useCancelSession: () => ({ ...idle, mutate: vi.fn() }),
  useRescheduleSession: () => ({ ...idle, mutate: vi.fn() }),
  useSubmitReview: () => ({ ...idle, mutate: vi.fn() }),
  useProposeTime: () => ({ ...idle, mutate: h.propose }),
  useRespondProposal: () => ({ ...idle, mutate: h.respond }),
  useAvailableSlots: () => ({ data: undefined, isLoading: true, isError: false, refetch: vi.fn() }),
}));
import { SessionActions } from "./SessionActions";

const session = (o: Partial<MentorSession> = {}): MentorSession => ({
  id: "s1", title: "Pitch review", agenda: null, starts_at: new Date(Date.now() + 2 * 86400_000).toISOString(), ends_at: new Date(Date.now() + 2 * 86400_000 + 1800_000).toISOString(),
  duration_minutes: 30, timezone: "UTC", format: "video", status: "requested", capacity: 1, decision_note: null, cancel_reason: null, started_at: null, ended_at: null, created_by: "student",
  mentor: { id: "mu", name: "Mia", mentor_id: "m1" }, participants: [], participant_count: 2, my_role: "host", my_invite: null, can_join: false, my_review: null, can_review: false, feedback_given: false, ...o,
});
const show = (s: MentorSession, mentor: boolean) => render(<MemoryRouter><SessionActions s={s} viewerIsMentor={mentor} /></MemoryRouter>);
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe("session actions for a pending request", () => {
  it("the mentor can Accept, Reject or Propose another time", () => {
    show(session(), true);
    expect(screen.getByRole("button", { name: /Accept$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reject" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Propose another time" })).toBeTruthy();
  });
  it("Accept sends a confirm decision", () => {
    show(session(), true);
    fireEvent.click(screen.getByRole("button", { name: /Accept$/ }));
    expect(h.decide).toHaveBeenCalledWith({ id: "s1", action: "confirm" });
  });
  it("Reject asks for an optional reason and sends it", () => {
    show(session(), true);
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "That hour was taken" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject request" }));
    expect(h.decide.mock.calls[0][0]).toEqual({ id: "s1", action: "decline", note: "That hour was taken" });
  });
  it("Accept is disabled when it overlaps a confirmed session, and says why on hover", () => {
    show(session({ conflicts_with_confirmed: true }), true);
    const b = screen.getByRole("button", { name: /Accept$/ }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.title).toMatch(/overlaps a session you already confirmed/);
  });
  it("the mentee does not get the mentor's buttons", () => {
    show(session({ my_role: "participant" }), false);
    expect(screen.queryByRole("button", { name: /Accept$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Propose another time" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reschedule" })).toBeTruthy();
  });
});

describe("answering an invitation to a meeting (the reported 'You can only answer your own invitation' bug)", () => {
  const invited = () => session({ my_role: null, my_invite: "invited", status: "confirmed" });
  it("Accept invite sends the signed-in person's own id (never an empty one)", () => {
    show(invited(), false); fireEvent.click(screen.getByRole("button", { name: "Accept invite" }));
    expect(h.manage).toHaveBeenCalledWith({ sessionId: "s1", userId: "viewer", action: "accept" });
  });
  it("Decline sends the signed-in person's own id", () => {
    show(invited(), false); fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(h.manage).toHaveBeenCalledWith({ sessionId: "s1", userId: "viewer", action: "decline" });
  });
});

describe("proposals", () => {
  const proposed = (o: Partial<MentorSession> = {}) => session({ my_role: "participant", proposal: { starts_at: new Date(Date.now() + 3 * 86400_000).toISOString(), ends_at: new Date(Date.now() + 3 * 86400_000 + 1800_000).toISOString(), by: "mu", note: "Call clash", at: new Date().toISOString() }, can_answer_proposal: true, ...o });
  it("the mentee can accept the new time", () => {
    show(proposed(), false);
    fireEvent.click(screen.getByRole("button", { name: "Accept new time" }));
    expect(h.respond).toHaveBeenCalledWith({ id: "s1", accept: true });
  });
  it("the mentee can decline it, with a note", () => {
    show(proposed(), false);
    fireEvent.click(screen.getByRole("button", { name: "Decline new time" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Can't do it" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Decline new time" }).pop()!);
    expect(h.respond.mock.calls[0][0]).toEqual({ id: "s1", accept: false, note: "Can't do it" });
  });
  it("the mentor cannot answer their own proposal and cannot stack a second one", () => {
    show(proposed({ my_role: "host", can_answer_proposal: false }), true);
    expect(screen.queryByRole("button", { name: "Accept new time" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Propose another time" })).toBeNull();
  });
  it("Propose another time needs a future time before it can be sent", () => {
    show(session(), true);
    fireEvent.click(screen.getByRole("button", { name: "Propose another time" }));
    const send = screen.getByRole("button", { name: "Send suggestion" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/New date and time/), { target: { value: "2000-01-01T10:00" } });
    expect(screen.getByRole("alert").textContent).toMatch(/future/);
    expect((screen.getByRole("button", { name: "Send suggestion" }) as HTMLButtonElement).disabled).toBe(true);
    const d = new Date(Date.now() + 5 * 86400_000); const p = (n: number) => String(n).padStart(2, "0");
    fireEvent.change(screen.getByLabelText(/New date and time/), { target: { value: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T10:00` } });
    fireEvent.click(screen.getByRole("button", { name: "Send suggestion" }));
    expect(h.propose).toHaveBeenCalledTimes(1);
    expect(h.propose.mock.calls[0][0].id).toBe("s1");
    expect(typeof h.propose.mock.calls[0][0].startsAt).toBe("string");
  });
  it("a confirmed session can get a proposal too (it stays reserved until answered)", () => {
    show(session({ status: "confirmed" }), true);
    expect(screen.getByRole("button", { name: "Propose another time" })).toBeTruthy();
  });
});

describe("joining", () => {
  it("Join appears only when the room is open", () => {
    show(session({ status: "confirmed", can_join: true }), true);
    expect(screen.getByRole("link", { name: /Join/ }).getAttribute("href")).toBe("/dashboard/session/s1");
    cleanup();
    show(session({ status: "confirmed", can_join: false }), true);
    expect(screen.queryByRole("link", { name: /Join/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Details" })).toBeTruthy();
  });
  it("on the session page itself there is no second Join (the big Join the meeting button is the way in)", () => {
    render(<MemoryRouter><SessionActions s={session({ status: "confirmed", can_join: true })} viewerIsMentor={false} hideJoin /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: /Join/ })).toBeNull();
  });
});
