/** The invitation flow in the UI: dialog results, host controls in the People panel, and real-time invitation alerts. */
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

interface Handler { event: string; filter: string; cb: (p: { new: Record<string, unknown> }) => void }
const h = vi.hoisted(() => ({
  invite: vi.fn(), manage: vi.fn(), toast: vi.fn(), navigate: vi.fn(), dismiss: vi.fn(),
  answer: null as null | { ok?: unknown; fail?: Error },
  session: { my_role: "host", capacity: 4, capacity_used: 2, allow_invites: false, allow_invite_requests: true } as Record<string, unknown>,
  found: [{ id: "u1", name: "Una One", username: "una1", avatar_url: null }, { id: "u2", name: "Uma Two", username: "uma2", avatar_url: null }] as unknown[],
  handlers: [] as Handler[], topics: [] as string[], removed: [] as unknown[],
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me-1" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: (...a: unknown[]) => { h.toast(...a); return { dismiss: h.dismiss }; } }) }));
vi.mock("react-router-dom", async (orig) => ({ ...(await orig<typeof import("react-router-dom")>()), useNavigate: () => h.navigate }));
vi.mock("@/hooks/useMentorPlatform", () => ({
  MK: "mentor-platform",
  useSession: () => ({ data: h.session }),
  useInvitees: (_s: string, q: string) => ({ data: q.length >= 2 ? h.found : [], isLoading: false, isError: false, refetch: vi.fn() }),
  useInviteToSession: () => ({
    isPending: false,
    mutate: (a: unknown, o: { onSuccess?: (r: unknown) => void; onError?: (e: unknown) => void }) => { h.invite(a); if (h.answer?.fail) o.onError?.(h.answer.fail); else o.onSuccess?.(h.answer?.ok); },
  }),
  useManageSession: () => ({ mutate: (...a: unknown[]) => h.manage(...a) }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: (topic: string) => {
      h.topics.push(topic);
      const ch = { on: (_t: string, cfg: { event: string; filter: string }, cb: Handler["cb"]) => { h.handlers.push({ event: cfg.event, filter: cfg.filter, cb }); return ch; }, subscribe: () => ch };
      return ch;
    },
    removeChannel: (c: unknown) => { h.removed.push(c); },
  },
}));
import { InviteDialog } from "./InviteDialog";
import { MeetingSidePanel, type PanelProps } from "./meeting/MeetingSidePanel";
import { MeetingInviteAlerts } from "./MeetingInviteAlerts";

beforeEach(() => {
  vi.clearAllMocks(); h.handlers.length = 0; h.topics.length = 0; h.removed.length = 0; h.answer = null;
  h.session = { my_role: "host", capacity: 4, capacity_used: 2, allow_invites: false, allow_invite_requests: true };
});
afterEach(cleanup);

const answerWith = (results: [string, string][], used = 3) => ({ added: results.filter(([, r]) => r === "invited" || r === "requested").length, status: "invited", capacity: 4, used,
  results: results.map(([name, result], i) => ({ user_id: "u" + (i + 1), name, result })) });
const pickAndSend = async (label = /^Invite/) => {
  render(<MemoryRouter><InviteDialog sessionId="s1" onClose={vi.fn()} /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "un" } });
  await waitFor(() => screen.getByText("Una One"));
  fireEvent.click(screen.getAllByRole("checkbox")[0]);
  fireEvent.click(screen.getAllByRole("button").find((b) => label.test(b.textContent ?? ""))!);
};

describe("InviteDialog", () => {
  it("sends the chosen people and reports success only after the server's answer", async () => {
    h.answer = { ok: answerWith([["Una One", "invited"]]) };
    await pickAndSend();
    expect(h.invite).toHaveBeenCalledWith({ sessionId: "s1", userIds: ["u1"] });
    expect(screen.getByText("Invitation sent")).toBeTruthy();
    expect(screen.getByLabelText("Invitation results").textContent).toMatch(/Una One.*Invitation sent\./);
  });
  it("shows no success message while nothing has come back or when the server refuses", async () => {
    h.answer = { fail: new Error("You do not have permission to invite participants") };
    await pickAndSend();
    expect(screen.queryByText("Invitation sent")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/permission to invite/);
  });
  it("tells each person's story: already in, pending, capacity reached", async () => {
    h.answer = { ok: answerWith([["Una One", "already_in"], ["Uma Two", "already_pending"], ["Uri", "full"]]) };
    await pickAndSend();
    const t = screen.getByLabelText("Invitation results").textContent ?? "";
    expect(t).toMatch(/Already in this meeting/); expect(t).toMatch(/Invitation already pending/); expect(t).toMatch(/Session capacity reached/);
    expect(screen.queryByText("Invitation sent")).toBeNull();
  });
  it("an attendee who must ask first is told so, and the button says so", async () => {
    h.session = { my_role: "participant", capacity: 4, capacity_used: 2, allow_invites: false, allow_invite_requests: true };
    h.answer = { ok: { ...answerWith([["Una One", "requested"]]), status: "requested" } };
    render(<MemoryRouter><InviteDialog sessionId="s1" onClose={vi.fn()} /></MemoryRouter>);
    expect(document.body.textContent).toMatch(/mentor is asked to approve/);
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "un" } });
    await waitFor(() => screen.getByText("Una One"));
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    fireEvent.click(screen.getByRole("button", { name: /Ask to invite/ }));
    expect(screen.getByText("Request sent to the mentor")).toBeTruthy();
  });
  it("shows how many places are taken before inviting", () => {
    render(<MemoryRouter><InviteDialog sessionId="s1" onClose={vi.fn()} /></MemoryRouter>);
    expect(document.body.textContent).toMatch(/2 of 4 places taken/);
  });
  it("can invite several people in one operation", async () => {
    h.answer = { ok: answerWith([["Una One", "invited"], ["Uma Two", "invited"]], 4) };
    render(<MemoryRouter><InviteDialog sessionId="s1" onClose={vi.fn()} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Search people"), { target: { value: "un" } });
    await waitFor(() => screen.getByText("Una One"));
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    await waitFor(() => screen.getByText("Uma Two"));
    fireEvent.click(screen.getAllByRole("checkbox").find((c) => c.closest("label")?.textContent?.includes("Uma Two"))!);
    fireEvent.click(screen.getByRole("button", { name: /^Invite/ }));
    expect(h.invite).toHaveBeenCalledWith({ sessionId: "s1", userIds: ["u1", "u2"] });
    expect(screen.getByText("2 invitations sent")).toBeTruthy();
  });
});

const panel = (o: Partial<PanelProps> = {}): PanelProps => ({
  tab: "people", onTab: vi.fn(), onClose: vi.fn(), unread: 0,
  people: [{ id: "m", name: "Mia", isLocal: true, micOn: true, camOn: true, role: "host" }],
  isHost: true, waiting: [], onAdmit: vi.fn(), onDecline: vi.fn(), onMute: vi.fn(), onRemove: vi.fn(), onInvite: vi.fn(), canShareSetting: false, participantsCanShare: false, onToggleShare: vi.fn(),
  chat: { rows: [], loading: false, error: false, onRetry: vi.fn(), onSend: vi.fn(async () => undefined) },
  details: { title: "T", agenda: null, startsAt: "2026-11-02T10:00:00Z", endsAt: "2026-11-02T10:30:00Z", minutes: 30, format: "video", status: "live", timezone: "UTC", mentorName: "Mia", others: [], startedAt: null, endedAt: null }, ...o,
});

describe("People panel: invitations and capacity", () => {
  it("the host sees who asked for whom, and Approve / Decline / Withdraw really act", () => {
    const p = panel({ pending: [{ id: "x", name: "Olly", status: "requested", by: "Aditya" }, { id: "y", name: "Yan", status: "invited", by: "Mia" }], onApprove: vi.fn(), onReject: vi.fn(), onWithdraw: vi.fn() });
    render(<MeetingSidePanel {...p} />);
    expect(screen.getByLabelText("Pending invitations").textContent).toMatch(/Invited by:.*Aditya.*Invite requested for:.*Olly/);
    fireEvent.click(screen.getByRole("button", { name: "Approve Olly" })); expect(p.onApprove).toHaveBeenCalledWith("x");
    fireEvent.click(screen.getByRole("button", { name: "Decline Olly" })); expect(p.onReject).toHaveBeenCalledWith("x");
    fireEvent.click(screen.getByRole("button", { name: "Withdraw invitation for Yan" })); expect(p.onWithdraw).toHaveBeenCalledWith("y");
  });
  it("each request is a compact card: who asked (with picture), who for (name and @username), when, and a count badge", () => {
    const now = new Date(Date.now() - 3 * 60000).toISOString();
    render(<MeetingSidePanel {...panel({ pending: [{ id: "x", name: "Rahul Sharma", username: "rahul", status: "requested", by: "Aditya", byAvatar: "https://img/a.png", requestedAt: now }, { id: "y", name: "Yan", status: "invited", by: "Mia" }] })} />);
    const box = screen.getByLabelText("Pending invitations");
    expect(box.textContent).toMatch(/Rahul Sharma \(@rahul\)/); expect(box.textContent).toMatch(/Requested 3 min ago/);
    expect(box.querySelector('img[src="https://img/a.png"]')).toBeTruthy();
    expect(screen.getByLabelText("2 pending")).toBeTruthy();
  });
  it("while a decision is being processed its buttons are disabled (no double submit)", () => {
    render(<MeetingSidePanel {...panel({ pendingBusyId: "x", pending: [{ id: "x", name: "Olly", status: "requested", by: "A" }, { id: "z", name: "Zed", status: "requested", by: "A" }], onApprove: vi.fn(), onReject: vi.fn() })} />);
    expect((screen.getByRole("button", { name: "Approve Olly" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Decline Olly" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Approve Zed" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("on another tab, the host still sees how many requests are waiting", () => {
    render(<MeetingSidePanel {...panel({ tab: "chat", pending: [{ id: "x", name: "Olly", status: "requested", by: "A" }, { id: "y", name: "Yan", status: "invited", by: "Mia" }] })} />);
    expect(screen.getByLabelText("1 invitation requests waiting for you")).toBeTruthy();
  });
  it("attendees never see host controls", () => {
    render(<MeetingSidePanel {...panel({ isHost: false, pending: [{ id: "x", name: "Olly", status: "requested", by: "A" }] })} />);
    expect(screen.queryByLabelText("Pending invitations")).toBeNull(); expect(screen.queryByLabelText("Invitation settings")).toBeNull();
  });
  it("the host changes the attendee limit within 1-12 and never below the people counted", () => {
    const onCapacity = vi.fn();
    render(<MeetingSidePanel {...panel({ inviteSettings: { capacity: 3, used: 3, policy: "approval", saving: false, onCapacity, onPolicy: vi.fn() } })} />);
    expect((screen.getByRole("button", { name: "Fewer attendees" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "More attendees" })); expect(onCapacity).toHaveBeenCalledWith(4);
    expect(screen.getByLabelText("Invitation settings").textContent).toMatch(/3 of 3 places taken/);
  });
  it("the limit stops at 12", () => {
    render(<MeetingSidePanel {...panel({ inviteSettings: { capacity: 12, used: 2, policy: "open", saving: false, onCapacity: vi.fn(), onPolicy: vi.fn() } })} />);
    expect((screen.getByRole("button", { name: "More attendees" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("the host picks who may invite", () => {
    const onPolicy = vi.fn();
    render(<MeetingSidePanel {...panel({ inviteSettings: { capacity: 4, used: 1, policy: "approval", saving: false, onCapacity: vi.fn(), onPolicy } })} />);
    fireEvent.change(screen.getByLabelText("Who may invite guests"), { target: { value: "host_only" } });
    expect(onPolicy).toHaveBeenCalledWith("host_only");
  });
  it("Add member is disabled when the mentor has switched guest invitations off", () => {
    render(<MeetingSidePanel {...panel({ isHost: false, canInvite: false })} />);
    expect((screen.getByRole("button", { name: /Add member/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

const note = (id: string, kind: string, over: Record<string, unknown> = {}) => ({
  id, type: "mentor_session", title: "You are invited to a mentoring session", message: "Aditya invited you to \"Pitch review\" with Mia on Mon 02 Nov, 10:00 (UTC).", target_id: "sess-1",
  data: { kind, session_id: "sess-1", title: "Pitch review", inviter: { id: "a", name: "Aditya", avatar_url: "https://img/a.png" }, subject: { id: "x", name: "Olly" } }, ...over,
});
const mountAlerts = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><MeetingInviteAlerts /></MemoryRouter></QueryClientProvider>);
const insert = (row: Record<string, unknown>) => act(() => { h.handlers.find((x) => x.event === "INSERT")!.cb({ new: row }); });

describe("MeetingInviteAlerts", () => {
  it("listens once, to this person's own rows, and removes the channel on unmount", () => {
    const v = mountAlerts();
    expect(h.topics).toEqual(["meeting-invite-alerts-me-1"]); expect(h.handlers[0].filter).toBe("user_id=eq.me-1");
    v.unmount(); expect(h.removed.length).toBe(1);
  });
  it("an invitation toast shows the inviter's photo and message and lets you accept or decline right there", () => {
    mountAlerts(); insert(note("n1", "invitation"));
    expect(h.toast).toHaveBeenCalledTimes(1);
    const t = h.toast.mock.calls[0][0];
    render(t.description);
    expect(document.querySelector('img[src="https://img/a.png"]')).toBeTruthy();
    expect(document.body.textContent).toMatch(/Aditya invited you to "Pitch review"/);
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(h.manage).toHaveBeenCalledWith({ sessionId: "sess-1", userId: "me-1", action: "accept" });
  });
  it("Decline answers the invitation", () => {
    mountAlerts(); insert(note("n1", "invitation")); render(h.toast.mock.calls[0][0].description);
    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(h.manage).toHaveBeenCalledWith({ sessionId: "sess-1", userId: "me-1", action: "decline" });
  });
  it("the mentor's approval request shows Approve and Reject for the person asked about", () => {
    mountAlerts(); insert(note("n2", "invite_request", { title: "Approve a guest?", message: "Aditya wants to invite Olly to \"Pitch review\"." })); render(h.toast.mock.calls[0][0].description);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(h.manage).toHaveBeenCalledWith({ sessionId: "sess-1", userId: "x", action: "approve" });
  });
  it("View opens the meeting's session page", () => {
    mountAlerts(); insert(note("n1", "invitation"));
    h.toast.mock.calls[0][0].action.props.onClick();
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/session/sess-1");
  });
  it("a repeated event never toasts twice, and unrelated notifications are ignored", () => {
    mountAlerts(); insert(note("n1", "invitation")); insert(note("n1", "invitation"));
    insert({ id: "n9", type: "mentor_session_request_received", title: "x", data: { kind: "invitation" } }); insert({ id: "n8", type: "like", title: "x" });
    expect(h.toast).toHaveBeenCalledTimes(1);
  });
});
