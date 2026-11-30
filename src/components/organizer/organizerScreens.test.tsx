import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act } from "react";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import OrganizerHome from "@/pages/dashboard/organizer/OrganizerHome";
import ManageEvent from "@/pages/dashboard/organizer/ManageEvent";
import OrganizerSubmissions from "@/components/admin/OrganizerSubmissions";
import RegisterButton from "@/components/hackathons/RegisterButton";

const m = vi.hoisted(() => ({
  profile: null as unknown, events: [] as unknown[], remove: vi.fn(), review: vi.fn(), adminReview: vi.fn(), apps: [] as unknown[], sub: undefined as unknown, queue: { total: 0, rows: [] as unknown[] }, detail: undefined as unknown, orgs: { total: 0, rows: [] as unknown[] }, verify: vi.fn(), startReview: vi.fn(), deleteProfile: vi.fn(), deleteOrganizer: vi.fn(), organizer: undefined as unknown,
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "owner" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/organizer/OrganizerProfileForm", () => ({ default: () => <div data-testid="profile-form" /> }));
vi.mock("@/hooks/useOrganizer", () => ({
  bannerUrl: () => null, documentLink: vi.fn(),
  useOrganizerProfile: () => ({ profile: m.profile, isLoading: false, isError: false, deleteProfile: { mutate: m.deleteProfile } }),
  useMyHostedEvents: () => ({ events: m.events, isLoading: false, isError: false, refetch: vi.fn() }),
  useSubmissionActions: () => ({ remove: { mutate: m.remove } }),
  useSubmission: () => ({ data: m.sub, isLoading: false, isError: false }),
  useEventStats: () => ({ data: { by_status: { submitted: 1 }, results_published: false, daily: [], participants: 1, capacity: null, registration_open: true, views: 0, saves: 0, register_clicks: 0, solo: 1, teams: 0, shares: 0, registration_deadline: null }, isLoading: false, isError: false }),
  useEventApplications: () => ({ applications: m.apps, isLoading: false, isError: false, refetch: vi.fn(), review: { mutate: m.review, isPending: false } }),
  useEventTeams: () => ({ data: [], isLoading: false, isError: false }), useEventControls: () => ({ registration: { mutate: vi.fn() }, announce: { mutate: vi.fn() }, removeAnnouncement: { mutate: vi.fn() }, results: { mutate: vi.fn() } }),
  useAnnouncements: () => ({ data: [], isLoading: false, isError: false }), useResults: () => ({ data: [], isLoading: false, isError: false }), useEventManagers: () => ({ managers: [], isLoading: false, add: { mutate: vi.fn() }, remove: { mutate: vi.fn() } }),
  useAdminSubmissions: () => ({ data: m.queue, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }),
  useAdminOrganizers: () => ({ data: m.orgs, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() }),
  useAdminOrganizer: () => ({ data: m.organizer, isLoading: false, isError: false, refetch: vi.fn() }),
  useAdminSubmission: () => ({ data: m.detail, isLoading: false, isError: false, refetch: vi.fn() }),
  useAdminSubmissionActions: () => ({ review: { mutate: m.adminReview, isPending: false }, verifyOrganizer: { mutate: m.verify, isPending: false }, deleteOrganizer: { mutate: m.deleteOrganizer, isPending: false }, startReview: { mutate: m.startReview, isPending: false } }),
}));

const all = (id: string) => Array.from(document.querySelectorAll(`[data-testid="${id}"]`)) as HTMLElement[];
/** Radix tabs switch on mouse-down, not click. */
const tab = (name: RegExp) => { const t = screen.getByRole("tab", { name }); act(() => { t.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); }); };
const ev = (o = {}) => ({ id: "s1", title: "CodeStorm", status: "draft", role: "owner", review_note: null, updated_at: "2026-10-20T00:00:00Z", submitted_at: null, start_date: "2026-11-10T09:00:00Z", end_date: null, registration_deadline: null, mode: "online", banner_path: null, registration_mode: "platform", hackathon_id: null, live: false, views: 0, saves: 0, register_clicks: 0, applications: 0, pending: 0, ...o });
beforeEach(() => { m.profile = { org_name: "Tech Club", is_verified: false }; m.events = []; m.remove.mockReset(); m.review.mockReset(); m.adminReview.mockReset(); m.apps = []; m.queue = { total: 0, rows: [] }; m.detail = undefined; });
afterEach(cleanup);

describe("Organizer home", () => {
  it("shows the onboarding form to someone with no organizer profile", () => { m.profile = null; render(<MemoryRouter><OrganizerHome /></MemoryRouter>); expect(screen.getByTestId("organizer-onboarding")).toBeTruthy(); expect(screen.getByTestId("profile-form")).toBeTruthy(); expect(screen.queryByTestId("new-hackathon")).toBeNull(); });
  it("shows a friendly empty state with a way to start", () => { render(<MemoryRouter><OrganizerHome /></MemoryRouter>); expect(screen.getByText("No hackathons yet")).toBeTruthy(); expect(screen.getByRole("button", { name: "Create your first hackathon" })).toBeTruthy(); });
  it("lists events with status, admin note, and only the actions that status allows", () => {
    m.events = [ev(), ev({ id: "s2", title: "Pending Hack", status: "pending_review" }), ev({ id: "s3", title: "Live Hack", status: "approved", hackathon_id: "h3", live: true, applications: 4, pending: 2 }), ev({ id: "s4", title: "Rejected Hack", status: "rejected", review_note: "Dates are missing" })];
    render(<MemoryRouter><OrganizerHome /></MemoryRouter>);
    expect(all("hosted-event-card")).toHaveLength(4); expect(screen.getByText("Pending review")).toBeTruthy(); expect(screen.getByText(/4 registered \(2 to review\)/)).toBeTruthy(); expect(screen.getByText(/Dates are missing/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "View / withdraw" })).toBeTruthy();                                // under review: no editing
    const live = screen.getByText("Live Hack").closest("[data-testid=hosted-event-card]") as HTMLElement; expect(live.textContent).not.toContain("Delete"); expect(live.querySelector('a[href="/dashboard/organizer/s3"]')).toBeTruthy();
    const draft = screen.getByText("CodeStorm").closest("[data-testid=hosted-event-card]") as HTMLElement; expect(draft.textContent).toContain("Delete");
  });
  it("deletes a draft only after confirming", () => {
    m.events = [ev()]; render(<MemoryRouter><OrganizerHome /></MemoryRouter>); fireEvent.click(screen.getByRole("button", { name: "Delete" })); expect(m.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete" }).pop()!); expect(m.remove).toHaveBeenCalledWith("s1");
  });
});

describe("Manage event: applications", () => {
  const app = (o = {}) => ({ id: "a1", status: "submitted", created_at: "2026-10-20T10:00:00Z", reviewer_note: null, participants: 1, team_id: null, team_name: null, contact: null, answers: { college: "SRMCEM" }, applicant: { id: "p1", full_name: "Priya Sharma", username: "priya", headline: null, college: "SRMCEM", avatar_url: null }, members: [], ...o });
  const open = () => render(<MemoryRouter initialEntries={["/dashboard/organizer/s1"]}><Routes><Route path="/dashboard/organizer/:id" element={<ManageEvent />} /></Routes></MemoryRouter>);
  beforeEach(() => { m.sub = { id: "s1", status: "approved", review_note: null, published_hackathon_id: "h1", owner_id: "owner", draft: { title: "CodeStorm", custom_questions: [{ id: "college", label: "College", type: "text", required: true }] } }; });
  it("shortlists one application after a confirmation, with the note", () => {
    m.apps = [app(), app({ id: "a2", status: "accepted", applicant: { id: "p2", full_name: "Ravi", username: "ravi", headline: null, college: null, avatar_url: null } })];
    open(); tab(/Applications/); expect(all("application-row")).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: /Shortlist/ })[0]); fireEvent.change(screen.getByLabelText("Note to applicants"), { target: { value: "Nice idea" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Shortlist" }).pop()!); expect(m.review).toHaveBeenCalledWith({ ids: ["a1"], status: "shortlisted", note: "Nice idea" }, expect.anything());
  });
  it("bulk-rejects the selected applications", () => {
    m.apps = [app(), app({ id: "a2", applicant: { id: "p2", full_name: "Ravi", username: "ravi", headline: null, college: null, avatar_url: null } })];
    open(); tab(/Applications/); fireEvent.click(screen.getByLabelText("Select all shown")); expect(screen.getByText("2 selected")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("region", { name: "Bulk actions" })).getByRole("button", { name: "Reject" })); fireEvent.click(screen.getAllByRole("button", { name: "Reject" }).pop()!);
    expect(m.review).toHaveBeenCalledWith({ ids: ["a1", "a2"], status: "rejected", note: "" }, expect.anything());
  });
  it("shows the organizer's own questions with the participant's answers", () => { m.apps = [app()]; open(); tab(/Applications/); fireEvent.click(screen.getByLabelText("Show details")); expect(screen.getByText("College:")).toBeTruthy(); expect(screen.getAllByText("SRMCEM").length).toBeGreaterThan(0); });
  it("filters by search text", () => { m.apps = [app(), app({ id: "a2", applicant: { id: "p2", full_name: "Ravi", username: "ravi", headline: null, college: null, avatar_url: null } })]; open(); tab(/Applications/); fireEvent.change(screen.getByLabelText("Search applicants"), { target: { value: "ravi" } }); expect(all("application-row")).toHaveLength(1); });
  it("tells a not-yet-approved event's organizer that registrations come after approval", () => { m.sub = { ...(m.sub as object), status: "pending_review", published_hackathon_id: null }; open(); expect(screen.getByText(/not live yet/)).toBeTruthy(); expect(screen.queryByRole("tab", { name: /Applications/ })).toBeNull(); });
});

describe("Organizer deletes their own profile", () => {
  it("asks first, then deletes", () => {
    m.deleteProfile.mockReset(); m.events = []; render(<MemoryRouter><OrganizerHome /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Organizer profile" })); fireEvent.click(screen.getByTestId("delete-profile")); expect(m.deleteProfile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete profile" })); expect(m.deleteProfile).toHaveBeenCalledTimes(1);
  });
  it("is blocked, with the reason, while an event is live", () => {
    m.events = [ev({ status: "approved", hackathon_id: "h1", live: true })]; render(<MemoryRouter><OrganizerHome /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Organizer profile" })); expect((screen.getByTestId("delete-profile") as HTMLButtonElement).disabled).toBe(true); expect(screen.getByTestId("profile-live-warning")).toBeTruthy();
  });
});

describe("Admin queue", () => {
  const row = { id: "s1", title: "CodeStorm", status: "pending_review", submitted_at: "2026-10-20T10:00:00Z", updated_at: "2026-10-20T10:00:00Z", start_date: null, mode: "online", registration_mode: "platform", hackathon_id: null, owner: { id: "o", full_name: "Org", username: "org" }, organizer: { name: "Tech Club", type: "club", verified: true } };
  it("shows the empty state, then the pending items with the organizer's verification", () => {
    const { unmount } = render(<MemoryRouter><OrganizerSubmissions /></MemoryRouter>); expect(screen.getByText("Nothing is waiting for review")).toBeTruthy(); unmount();
    m.queue = { total: 1, rows: [row] }; render(<MemoryRouter><OrganizerSubmissions /></MemoryRouter>); expect(screen.getByText("CodeStorm")).toBeTruthy(); expect(screen.getByText("Verified organizer")).toBeTruthy(); expect(screen.getByRole("button", { name: "Review" })).toBeTruthy();
  });
  const detail = (o = {}) => ({ submission: { id: "s1", owner_id: "o", title: "CodeStorm", status: "pending_review", description: "d".repeat(60), mode: "online", themes: ["AI"], registration_mode: "platform", start_date: "2026-11-10T09:00:00Z", end_date: "2026-11-12T09:00:00Z", registration_deadline: "2026-11-05T09:00:00Z", prizes: [], faqs: [], schedule: [], problem_statements: [], custom_questions: [], eligibility: [], team_size_min: 1, team_size_max: 4, allows_solo: true, ...o }, problems: [], owner: { full_name: "Org", username: "org", created_at: "2026-01-01T00:00:00Z" }, organizer: { org_name: "Tech Club", org_type: "club", is_verified: false }, other_events: 0, managers: [], history: [] });
  const detailAt = (status: string, extra = {}, sub = {}) => ({ ...detail({ status, ...sub }), problems: [], organizer_problems: [], flags: [], ...extra });
  const open = () => render(<MemoryRouter initialEntries={["/?review=s1"]}><OrganizerSubmissions /></MemoryRouter>);
  it("rejecting needs a written reason before it can be sent", () => {
    m.detail = detailAt("under_review"); open();
    fireEvent.click(screen.getByRole("button", { name: "Reject" })); const confirm = screen.getAllByRole("button", { name: "Reject" }).pop() as HTMLButtonElement; expect(confirm.disabled).toBe(true);
    fireEvent.change(document.querySelector("#admin-reason") as HTMLTextAreaElement, { target: { value: "Duplicate of another event" } }); expect(confirm.disabled).toBe(false); fireEvent.click(confirm);
    expect(m.adminReview).toHaveBeenCalledWith({ id: "s1", decision: "reject", note: "Duplicate of another event", sections: [], internalNote: "" }, expect.anything());
  });
  it("a waiting event must be picked up first; decisions come after", () => {
    m.detail = detailAt("pending_review"); open();
    expect(screen.getByTestId("start-review")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Reject" })).toBeNull(); fireEvent.click(screen.getByTestId("start-review")); expect(m.startReview).toHaveBeenCalledWith("s1");
  });
  it("approves a ready event, and blocks approval when the event or the organizer profile has problems", () => {
    m.detail = detailAt("under_review"); const a = open();
    fireEvent.click(screen.getByRole("button", { name: "Approve & publish" })); fireEvent.click(screen.getAllByRole("button", { name: "Approve & publish" }).pop()!); expect(m.adminReview).toHaveBeenCalledWith({ id: "s1", decision: "approve", note: undefined, sections: [], internalNote: "", verifyOrganizer: true }, expect.anything()); a.unmount();
    m.detail = detailAt("under_review", { problems: ["Describe the hackathon (at least 50 characters)"] }); const b = open();
    expect((screen.getByRole("button", { name: "Approve & publish" }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByRole("alert").textContent).toMatch(/Not ready to publish/); b.unmount();
    m.detail = detailAt("under_review", { organizer_problems: ["Enter the name of the contact person"] }); open();
    expect((screen.getByRole("button", { name: "Approve & publish" }) as HTMLButtonElement).disabled).toBe(true); expect(screen.getByRole("alert").textContent).toContain("contact person");
  });
  it("approval offers to verify the organizer together with the event, and respects an unticked box", () => {
    m.detail = detailAt("under_review"); open(); fireEvent.click(screen.getByRole("button", { name: "Approve & publish" }));
    const box = screen.getByTestId("verify-with-event").querySelector("input") as HTMLInputElement; expect(box.checked).toBe(true); fireEvent.click(box);
    fireEvent.click(screen.getAllByRole("button", { name: "Approve & publish" }).pop()!);
    expect(m.adminReview).toHaveBeenCalledWith(expect.objectContaining({ decision: "approve", verifyOrganizer: false }), expect.anything());
  });
  it("no verify option for an organizer who is already verified", () => {
    m.detail = detailAt("under_review", { organizer: { org_name: "Tech Club", org_type: "club", is_verified: true } }); open(); fireEvent.click(screen.getByRole("button", { name: "Approve & publish" }));
    expect(screen.queryByTestId("verify-with-event")).toBeNull();
  });
  it("request changes sends the chosen sections and an internal note", () => {
    m.detail = detailAt("under_review"); open();
    fireEvent.click(screen.getByRole("button", { name: "Request changes" })); fireEvent.click(screen.getByRole("button", { name: "Dates" })); fireEvent.click(screen.getByRole("button", { name: "Prizes & benefits" }));
    fireEvent.change(document.querySelector("#internal-note") as HTMLTextAreaElement, { target: { value: "looks new" } }); fireEvent.change(document.querySelector("#admin-reason") as HTMLTextAreaElement, { target: { value: "Fix the dates and prizes" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Request changes" }).pop()!);
    expect(m.adminReview).toHaveBeenCalledWith({ id: "s1", decision: "request_changes", note: "Fix the dates and prizes", sections: ["dates", "prizes"], internalNote: "looks new" }, expect.anything());
  });
  it("suspends only a live approved event, and restores a suspended one", () => {
    m.detail = detailAt("approved", {}, { published_hackathon_id: "h1" }); const a = open(); expect(screen.getByRole("button", { name: "Suspend" })).toBeTruthy(); expect(screen.queryByRole("button", { name: "Approve & publish" })).toBeNull(); a.unmount();
    m.detail = detailAt("unpublished", {}, { published_hackathon_id: "h1" }); open(); fireEvent.click(screen.getByTestId("restore")); fireEvent.click(screen.getAllByRole("button", { name: "Restore" }).pop()!);
    expect(m.adminReview).toHaveBeenCalledWith({ id: "s1", decision: "restore", note: undefined, sections: [], internalNote: "" }, expect.anything());
  });
  it("shows reviewer flags, the organizer's private document button, and internal notes in the admin history", () => {
    m.detail = detailAt("under_review", { flags: [{ code: "free_email", text: "An organization is using a free email provider" }], reviewer: { id: "a", full_name: "Hana" },
      organizer: { org_name: "Tech Club", org_type: "company", is_verified: false, supporting_doc_path: "o/organizer/x.pdf", supporting_doc_name: "reg.pdf", social_links: [], previous_events: "Hack 2025" },
      history: [{ id: 1, action: "changes_requested", actor: "Hana", actor_role: "admin", created_at: "2026-10-20T10:00:00Z", message: "Fix dates", internal_note: "watch this one", sections: ["dates"], version: 1 }] }); open();
    expect(screen.getByTestId("review-flags").textContent).toContain("free email"); expect(screen.getByTestId("org-doc").textContent).toContain("reg.pdf"); expect(screen.getByTestId("reviewer").textContent).toContain("Hana");
    expect(screen.getByTestId("admin-history").textContent).toContain("watch this one"); expect(screen.getByTestId("admin-history").textContent).toContain("Dates");
  });
  it("the queue has search and sort controls and a reviewer on picked-up rows", () => {
    m.queue = { total: 1, rows: [{ ...row, status: "under_review", reviewer: { id: "a", full_name: "Hana" } }] }; render(<MemoryRouter><OrganizerSubmissions /></MemoryRouter>);
    expect(screen.getByLabelText("Search submissions")).toBeTruthy(); expect(screen.getByLabelText("Sort submissions")).toBeTruthy(); expect(screen.getByText(/reviewer Hana/)).toBeTruthy(); expect(screen.getByText("Under review")).toBeTruthy();
  });
});

describe("RegisterButton for hosted events", () => {
  it("sends people to the event page, where the form is, instead of an outside link", () => {
    render(<MemoryRouter><RegisterButton hackathon={{ id: "h1", hosted_on_platform: true }} /></MemoryRouter>); const a = screen.getByTestId("register-hosted"); expect(a.getAttribute("href")).toBe("/dashboard/hackathon/h1"); expect(a.textContent).toContain("View");
  });
  it("still opens the organizer's own link for an externally registered hosted event", () => {
    render(<MemoryRouter><RegisterButton hackathon={{ id: "h1", hosted_on_platform: true, registration_url: "https://devfolio.co/x" }} /></MemoryRouter>); expect(screen.getByTestId("register-link").getAttribute("href")).toBe("https://devfolio.co/x");
  });
});

describe("Admin: organizers", () => {
  const row = { user_id: "o1", org_name: "Tech Club", org_type: "club", description: "We run events", website: "https://t.example", contact_email: "c@e.com", contact_phone: "+91 90000 00000", city: "Lucknow", is_verified: false, created_at: "2026-10-20T10:00:00Z", owner: { full_name: "Org", username: "org", college: "SRMCEM" }, events: 2, approved_events: 0 };
  const detailOf = (o = {}, events: unknown[] = []) => ({ organizer: { user_id: "o1", org_name: "Tech Club", org_type: "club", description: "We run events", contact_name: "Orla", contact_email: "c@e.com", contact_phone: "+91 90000 00000", city: "Lucknow", website: "https://t.example", social_links: ["https://x.com/t"], previous_events: "Hack 2025", supporting_doc_path: "o1/organizer/a.pdf", supporting_doc_name: "reg.pdf", is_verified: false, created_at: "2026-10-20T10:00:00Z", ...o }, problems: [], owner: { id: "o1", full_name: "Org", username: "org", college: "SRMCEM", created_at: "2026-01-01T00:00:00Z" }, events });
  it("lists organizers without asking anyone to verify them", async () => {
    const { OrganizerProfiles } = await import("@/components/admin/OrganizerSubmissions");
    m.orgs = { total: 1, rows: [row] }; render(<MemoryRouter><OrganizerProfiles /></MemoryRouter>);
    expect(all("organizer-row")).toHaveLength(1); expect(screen.getByText(/\+91 90000 00000/)).toBeTruthy();
    expect(screen.queryByText("Not verified")).toBeNull(); expect(screen.queryByText("Waiting for verification")).toBeNull(); expect(screen.queryByRole("button", { name: "Verify organizer" })).toBeNull();
  });
  it("clicking an organizer opens their details, events and the private document", async () => {
    const { OrganizerProfiles } = await import("@/components/admin/OrganizerSubmissions");
    m.orgs = { total: 1, rows: [row] }; m.organizer = detailOf({}, [{ id: "s1", title: "CodeStorm", status: "approved", start_date: null, hackathon_id: "h1", live: false }]);
    render(<MemoryRouter initialEntries={["/?tab=organizers&organizer=o1"]}><OrganizerProfiles /></MemoryRouter>);
    const d = screen.getByTestId("organizer-detail").textContent!; expect(d).toContain("Orla"); expect(d).toContain("Hack 2025"); expect(d).toContain("CodeStorm"); expect(screen.getByTestId("org-doc").textContent).toContain("reg.pdf");
  });
  it("deletes an organizer only after a written reason", async () => {
    const { OrganizerProfiles } = await import("@/components/admin/OrganizerSubmissions");
    m.organizer = detailOf(); render(<MemoryRouter initialEntries={["/?tab=organizers&organizer=o1"]}><OrganizerProfiles /></MemoryRouter>);
    fireEvent.click(screen.getByTestId("delete-organizer")); const confirm = screen.getAllByRole("button", { name: "Delete organizer" }).pop() as HTMLButtonElement; expect(confirm.disabled).toBe(true);
    fireEvent.change(document.querySelector("#admin-reason") as HTMLTextAreaElement, { target: { value: "Fake organization" } }); fireEvent.click(confirm);
    expect(m.deleteOrganizer).toHaveBeenCalledWith({ user: "o1", reason: "Fake organization" }, expect.anything());
  });
  it("will not offer deletion while one of their events is live", async () => {
    const { OrganizerProfiles } = await import("@/components/admin/OrganizerSubmissions");
    m.organizer = detailOf({}, [{ id: "s1", title: "Live one", status: "approved", start_date: null, hackathon_id: "h1", live: true }]); render(<MemoryRouter initialEntries={["/?tab=organizers&organizer=o1"]}><OrganizerProfiles /></MemoryRouter>);
    expect((screen.getByTestId("delete-organizer") as HTMLButtonElement).disabled).toBe(true); expect(screen.getByTestId("live-warning").textContent).toContain("Suspend");
  });
});
