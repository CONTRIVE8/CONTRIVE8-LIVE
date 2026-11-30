/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin: the real queue, the full review page, the decisions, and the mentor access guard. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  queue: { data: undefined as any, isLoading: false, isError: false, error: null as any, refetch: vi.fn() },
  record: { data: undefined as any, isLoading: false, isError: false, error: null as any, refetch: vi.fn() },
  queueArgs: [] as any[],
  d: { approve: { mutate: vi.fn(), isPending: false }, reject: { mutate: vi.fn(), isPending: false }, suspend: { mutate: vi.fn(), isPending: false }, reinstate: { mutate: vi.fn(), isPending: false } },
  mentors: { myApplication: null as any, applicationLoading: false },
  auth: { role: "student" as string | null, isProfileReady: true },
}));
vi.mock("@/hooks/useAdminMentorApplications", () => ({
  QUEUE_PAGE: 20,
  useApplicationQueue: (...a: any[]) => { h.queueArgs.push(a); return h.queue; },
  useApplicationRecord: () => h.record,
  useApplicationDecisions: () => h.d,
}));
vi.mock("@/hooks/useMentorPlatform", () => ({ useReportedReviews: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }), useSetReviewHidden: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/components/mentor/MentorUi", () => ({ QueryState: ({ children }: any) => <div>{children}</div>, Stars: () => null }));
vi.mock("@/hooks/useMentorApplicationDocs", () => ({ signedDocumentUrl: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => h.auth }));
vi.mock("@/hooks/useMentors", () => ({ useMentors: () => h.mentors }));

import MentorApprovals from "./MentorApprovals";
import MentorApplicationReview from "./MentorApplicationReview";
import { RequireMentor } from "@/components/mentor/RequireMentor";

const item = (o: any = {}) => ({ id: "a1", user_id: "u1", status: "pending", created_at: "2026-10-22T08:00:00Z", reviewed_at: null, years_experience: 9, expertise_areas: ["System Design", "Leadership"],
  organization: "Acme Corp", job_title: "Staff Engineer", name: "Sam Applicant", headline: "Staff engineer", username: "sam", avatar_url: null, ...o });
const counts = { all: 3, pending: 2, approved: 1, rejected: 0, suspended: 0 };
const rec = (o: any = {}, a: any = {}) => ({
  application: { id: "a1", user_id: "u1", status: "pending", admin_feedback: null, created_at: "2026-10-22T08:00:00Z", reviewed_at: null, reviewed_by: null, years_experience: 9,
    full_name: "Sam Applicant", headline: "Staff engineer at Acme", organization: "Acme Corp", job_title: "Staff Engineer", linkedin_url: "https://linkedin.com/in/sam", bio: "I build distributed systems.",
    expertise_areas: ["System Design"], experience: [{ company: "Acme Corp", role: "Staff Engineer", start: "2021" }], education: [{ institution: "IIT Kanpur", degree: "B.Tech" }],
    languages: ["English"], formats: ["online"], motivation: "I want to help.", documents: [{ path: "u1/cv.pdf", name: "cv.pdf", kind: "resume", size: "1048576", type: "PDF" }], links: [], ...a },
  applicant: { id: "u1", full_name: "Sam Profile", username: "sam", avatar_url: null, headline: "Engineer", location: "Lucknow", skills: ["Go"], bio: null, is_banned: false, joined: "2026-01-01T00:00:00Z" },
  account: { email: "sam@x.io", created_at: "2026-01-01T00:00:00Z", last_sign_in_at: "2026-10-22T07:00:00Z", roles: ["student"] },
  mentor: null, private_notes: null,
  history: [{ id: "e1", action: "submitted", note: null, created_at: "2026-10-22T08:00:00Z", actor_id: "u1", actor_name: "Sam" }], other_applications: 0, ...o,
});
function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}</div>; }
const queue = (url = "/admin/approvals") => render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/admin/approvals" element={<MentorApprovals />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>);
const review = () => render(<MemoryRouter initialEntries={["/admin/approvals/a1"]}><Routes><Route path="/admin/approvals/:applicationId" element={<MentorApplicationReview />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>);
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  Object.assign(h.queue, { data: { total: 2, counts, items: [item(), item({ id: "a2", name: "Rae", organization: null, job_title: null, headline: null, expertise_areas: null })] }, isLoading: false, isError: false });
  Object.assign(h.record, { data: rec(), isLoading: false, isError: false, error: null });
  h.queueArgs.length = 0;
  Object.values(h.d).forEach((m) => m.mutate.mockReset());
  Object.assign(h.mentors, { myApplication: null, applicationLoading: false }); Object.assign(h.auth, { role: "student", isProfileReady: true });
});
afterEach(cleanup);

describe("Mentor Approvals queue", () => {
  it("lists real applications with name, designation, organization, expertise, years, date and status, and a review action", () => {
    queue();
    expect(screen.getByText("Sam Applicant")).toBeTruthy();
    expect(screen.getByText("Staff Engineer at Acme Corp")).toBeTruthy();
    expect(screen.getByText(/9 years · System Design, Leadership/)).toBeTruthy();
    expect(screen.getAllByText(/Submitted 22 Oct 2026/)).toHaveLength(2);
    expect(screen.getAllByText("Pending review").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("link", { name: "Review application" })[0].getAttribute("href")).toBe("/admin/approvals/a1");
    expect(screen.getByText("Designation not provided")).toBeTruthy();     // a missing field is labelled, not hidden
    expect(screen.getByText(/2 pending applications/)).toBeTruthy();
  });
  it("starts on Pending, switches status in the database query, and searches after a pause in typing", async () => {
    queue();
    expect(h.queueArgs.at(-1)).toEqual(["pending", "", 0]);
    act(() => { screen.getByRole("tab", { name: /Approved/ }).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });   // Radix tabs switch on mousedown
    expect(h.queueArgs.at(-1)).toEqual(["approved", "", 0]);
    fireEvent.change(screen.getByLabelText("Search applications"), { target: { value: "zeta" } });
    await waitFor(() => expect(h.queueArgs.at(-1)).toEqual(["approved", "zeta", 0]));
  });
  it("shows empty, error and loading states honestly", () => {
    h.queue.data = { total: 0, counts: { ...counts, all: 0, pending: 0 }, items: [] }; queue();
    expect(screen.getByText("No applications yet")).toBeTruthy();
    cleanup(); h.queue.data = { total: 0, counts, items: [] }; queue();
    expect(screen.getByText("No applications match these filters")).toBeTruthy();
    cleanup(); Object.assign(h.queue, { isError: true, error: new Error("Only admins can read the mentor application queue") }); queue();
    expect(screen.getByText(/could not be loaded/)).toBeTruthy(); expect(screen.getByText(/Only admins/)).toBeTruthy();
    cleanup(); Object.assign(h.queue, { isError: false, isLoading: true, data: undefined }); queue();
    expect(screen.getByLabelText("Loading")).toBeTruthy();
  });
  it("an older notification link (?open=id) lands on that application's review page", () => {
    queue("/admin/approvals?open=a9");
    expect(screen.getByTestId("where").textContent).toBe("/admin/approvals/a9");
  });
});

describe("Application review page", () => {
  it("shows every submitted field, labels the empty ones, and the account, profile and history around it", () => {
    review();
    expect(screen.getAllByText("Sam Applicant").length).toBeGreaterThan(0);
    expect(screen.getByText("Staff Engineer at Acme Corp")).toBeTruthy();
    expect(screen.getByText("IIT Kanpur")).toBeTruthy();
    expect(screen.getByText("cv.pdf")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();               // documents open through a signed link
    expect(screen.getAllByText("Not provided").length).toBeGreaterThan(3);
    expect(screen.getByText(/sam@x.io/)).toBeTruthy();
    expect(screen.getByText("Review history")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Applicant profile" }).getAttribute("href")).toBe("/dashboard/profile/sam");
    expect(screen.getByRole("link", { name: /Mentor Approvals/ }).getAttribute("href")).toBe("/admin/approvals");
  });
  it("approve asks first, then makes the decision once", () => {
    review();
    click("Approve");
    expect(screen.getByText("Approve Sam Applicant as a mentor?")).toBeTruthy();
    expect(h.d.approve.mutate).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Note to the applicant/), { target: { value: "Welcome" } });
    click("Approve application");
    expect(h.d.approve.mutate).toHaveBeenCalledTimes(1);
    expect(h.d.approve.mutate.mock.calls[0][0]).toMatchObject({ id: "a1", feedback: "Welcome" });
  });
  it("reject cannot be sent without a reason; the private notes travel separately", () => {
    review();
    click("Reject");
    const send = screen.getByRole("button", { name: "Reject application" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason for the applicant/), { target: { value: "   " } });
    expect((screen.getByRole("button", { name: "Reject application" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason for the applicant/), { target: { value: "Please add past work" } });
    fireEvent.change(screen.getByLabelText(/Private notes/), { target: { value: "thin profile" } });
    click("Reject application");
    expect(h.d.reject.mutate.mock.calls[0][0]).toMatchObject({ id: "a1", feedback: "Please add past work", notes: "thin profile" });
  });
  it("a decided application offers no approve / reject; an approved one can be suspended, a suspended one reinstated", () => {
    h.record.data = rec({}, { status: "approved", admin_feedback: null }); review();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull(); expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.getByText(/stays? live|live in Find Mentor/)).toBeTruthy();
    click("Suspend mentor");
    expect(screen.getByText("Suspend Sam Applicant?")).toBeTruthy();
    cleanup(); h.record.data = rec({}, { status: "suspended", admin_feedback: "Complaint" }); review();
    expect(screen.getByText(/Suspended: Complaint/)).toBeTruthy();
    click("Reinstate mentor");
    expect(h.d.reinstate.mutate).not.toHaveBeenCalled();           // the dialog asks first
    click("Reinstate mentor");
    expect(h.d.reinstate.mutate.mock.calls[0][0]).toMatchObject({ id: "a1" });
  });
  it("suspending needs a reason", () => {
    h.record.data = rec({}, { status: "approved" }); review();
    click("Suspend mentor");
    const buttons = screen.getAllByRole("button", { name: "Suspend mentor" });
    expect((buttons[buttons.length - 1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Reason shown to the mentor/), { target: { value: "Complaint" } });
    const after = screen.getAllByRole("button", { name: "Suspend mentor" });
    fireEvent.click(after[after.length - 1]);
    expect(h.d.suspend.mutate.mock.calls[0][0]).toMatchObject({ id: "a1", reason: "Complaint" });
  });
  it("shows not-found and permission errors instead of an empty page", () => {
    Object.assign(h.record, { data: undefined, isError: true, error: new Error("Application not found") }); review();
    expect(screen.getByText("This application was not found")).toBeTruthy();
    cleanup(); Object.assign(h.record, { error: new Error("Only admins can read a mentor application") }); review();
    expect(screen.getByText("The application could not be opened")).toBeTruthy();
  });
});

describe("mentor access guard", () => {
  const guarded = () => render(<MemoryRouter initialEntries={["/dashboard/mentor"]}><Routes><Route element={<RequireMentor />}><Route path="/dashboard/mentor" element={<div>MENTOR AREA</div>} /></Route><Route path="*" element={<Where />} /></Routes></MemoryRouter>);
  it("waits for the account and application before deciding (no bounce while the role is still loading)", () => {
    h.auth.isProfileReady = false; guarded();
    expect(screen.getByRole("status").textContent).toMatch(/Checking your access/); expect(screen.queryByText("MENTOR AREA")).toBeNull();
    cleanup(); h.auth.isProfileReady = true; h.mentors.applicationLoading = true; guarded();
    expect(screen.getByRole("status")).toBeTruthy(); expect(screen.queryByText("MENTOR AREA")).toBeNull();
  });
  it("lets a mentor or an admin in", () => {
    h.auth.role = "mentor"; guarded(); expect(screen.getByText("MENTOR AREA")).toBeTruthy();
    cleanup(); h.auth.role = "admin"; guarded(); expect(screen.getByText("MENTOR AREA")).toBeTruthy();
  });
  it("sends a pending, rejected or suspended applicant to their application status, never into the mentor area", () => {
    for (const status of ["pending", "rejected", "suspended"]) {
      cleanup(); h.mentors.myApplication = { status }; guarded();
      expect(screen.getByTestId("where").textContent).toBe("/dashboard/mentors/apply"); expect(screen.queryByText("MENTOR AREA")).toBeNull();
    }
  });
  it("shows an ordinary student a clear 'approved mentors only' page", () => {
    guarded();
    expect(screen.getByText("This area is for approved mentors")).toBeTruthy(); expect(screen.queryByText("MENTOR AREA")).toBeNull();
  });
});
