/* eslint-disable @typescript-eslint/no-explicit-any */
/** The mentor application page: every state, the multi-step form, and "nothing says submitted until the database answers". */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  auth: { user: { id: "u1" } as { id: string } | null, role: "student" as string | null, isProfileReady: true, refreshAuth: vi.fn(),
    profile: { full_name: "Sam Profile", headline: "Engineer", location: "Lucknow", avatar_url: null, bio: null, linkedin_url: null, skills: [] as string[] } },
  mentors: { myApplication: null as any, applicationLoading: false, applicationFailed: false, applyAsMentor: { mutateAsync: vi.fn(), isPending: false } },
  toast: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => h.auth }));
vi.mock("@/hooks/useMentors", () => ({ useMentors: () => h.mentors }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useMentorApplicationDocs", () => ({
  useApplicationUploads: () => ({ upload: vi.fn(), remove: vi.fn(), busy: false }),
  signedDocumentUrl: vi.fn(),
}));

import ApplyMentorPage from "./mentors/ApplyMentorPage";

const app = (o: any = {}) => ({
  id: "a1", user_id: "u1", status: "pending", created_at: "2026-10-22T08:00:00Z", reviewed_at: null, admin_feedback: null, years_experience: 9,
  full_name: "Sam Applicant", headline: "Staff engineer", organization: "Acme", bio: "I build distributed systems.", expertise_areas: ["System Design"],
  experience: [{ company: "Acme", role: "Staff Engineer" }], education: [{ institution: "IIT Kanpur" }], languages: ["English"], formats: ["online"], documents: [], links: [], ...o,
});
const page = () => render(<MemoryRouter initialEntries={["/dashboard/mentors/apply"]}><ApplyMentorPage /></MemoryRouter>);
const type = (label: RegExp | string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  window.localStorage.clear();
  h.auth.role = "student"; h.auth.isProfileReady = true; h.auth.user = { id: "u1" };
  Object.assign(h.mentors, { myApplication: null, applicationLoading: false, applicationFailed: false });
  h.mentors.applyAsMentor.mutateAsync.mockReset(); h.toast.mockReset(); h.auth.refreshAuth.mockReset();
});
afterEach(cleanup);

describe("states", () => {
  it("waits while the account or the application is still loading: no blank form, no guess", () => {
    h.mentors.applicationLoading = true;
    page();
    expect(screen.getByRole("status").textContent).toMatch(/Loading your application/);
    expect(screen.queryByText("Become a Mentor")).toBeNull();
    cleanup(); h.mentors.applicationLoading = false; h.auth.isProfileReady = false; page();
    expect(screen.getByRole("status").textContent).toMatch(/Loading your application/);
  });
  it("offers a retry when the application cannot be loaded, instead of showing an empty form", () => {
    h.mentors.applicationFailed = true; page();
    expect(screen.getByText(/could not load your application/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
  it("a pending application shows its status and everything submitted, and no second form", () => {
    h.mentors.myApplication = app(); page();
    expect(screen.getByText("Pending review", { selector: "div" })).toBeTruthy();
    expect(screen.getByText("Your application is being reviewed")).toBeTruthy();
    expect(screen.getByText("What you submitted")).toBeTruthy();
    expect(screen.getAllByText("Staff Engineer at Acme")[0]).toBeTruthy();
    expect(screen.getAllByText("Not provided").length).toBeGreaterThan(0);   // optional fields that were left empty are labelled, never silently omitted
    expect(screen.queryByRole("button", { name: "Submit application" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open mentor dashboard" })).toBeNull();   // no mentor dashboard before approval
  });
  it("an approved mentor gets the mentor dashboard", () => {
    h.auth.role = "mentor"; h.mentors.myApplication = app({ status: "approved" }); page();
    expect(screen.getByRole("link", { name: "Open mentor dashboard" }).getAttribute("href")).toBe("/dashboard/mentor");
  });
  it("a declined application shows the reason and the form again, with the earlier answers", () => {
    h.mentors.myApplication = app({ status: "rejected", admin_feedback: "Please add links to your past work", reviewed_at: "2026-10-23T08:00:00Z" }); page();
    expect(screen.getByText(/Reason: Please add links to your past work/)).toBeTruthy();
    expect((screen.getByLabelText(/Full name/) as HTMLInputElement).value).toBe("Sam Applicant");
    expect(screen.getByText(/Basic information/, { selector: "li" })).toBeTruthy();
  });
  it("a suspended mentor sees why, and no apply form and no mentor tools", () => {
    h.mentors.myApplication = app({ status: "suspended", admin_feedback: "Complaint under review" }); page();
    expect(screen.getByText("Your mentor access is suspended")).toBeTruthy();
    expect(screen.getByText(/Complaint under review/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit application" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open mentor dashboard" })).toBeNull();
  });
  it("an approval that has not reached the session yet refreshes the role instead of asking again", () => {
    h.mentors.myApplication = app({ status: "approved" }); page();
    expect(h.auth.refreshAuth).toHaveBeenCalled();
  });
});

describe("the multi-step form", () => {
  it("prefills from the profile and blocks each step until its fields are right", () => {
    page();
    expect((screen.getByLabelText(/Full name/) as HTMLInputElement).value).toBe("Sam Profile");
    expect((screen.getByLabelText(/Professional headline/) as HTMLInputElement).value).toBe("Engineer");
    click("Continue");                                        // LinkedIn is still empty
    expect(screen.getByText("Add your LinkedIn profile link.")).toBeTruthy();
    expect(screen.getByText(/Basic information/, { selector: "li" }).getAttribute("aria-current")).toBe("step");   // still on step 1
  });

  it("walks all five steps, asks to confirm, and only then sends ONE complete application", async () => {
    h.mentors.applyAsMentor.mutateAsync.mockResolvedValue({ id: "a1", status: "pending", created: true });
    page();
    // 1 basic
    type(/LinkedIn profile/, "https://linkedin.com/in/sam"); click("Continue");
    // 2 background
    type(/Years of experience/, "9"); type(/Professional summary/, "I have built distributed systems for nine years.");
    click("System Design");
    type("Experience 1 company", "Acme"); type("Experience 1 role", "Staff Engineer");
    type("Education 1 institution", "IIT Kanpur");
    click("Continue");
    // 3 mentorship
    click("Online"); type(/Why do you want to mentor/, "I want to help students avoid early mistakes."); click("Continue");
    // 4 evidence (all optional)
    click("Continue");
    // 5 review: everything is shown back, optional gaps are labelled
    expect(screen.getByText(/Check everything below/)).toBeTruthy();
    expect(screen.getAllByText("Not provided").length).toBeGreaterThan(0);
    // submitting without the declaration is refused on the spot
    click("Submit application");
    expect(screen.getByText("Please confirm the declaration to submit.")).toBeTruthy();
    expect(screen.queryByText("Submit your mentor application?")).toBeNull();
    // with the declaration, a confirmation comes first and nothing is sent yet
    fireEvent.click(screen.getByRole("checkbox"));
    click("Submit application");
    expect(screen.getByText("Submit your mentor application?")).toBeTruthy();
    expect(h.mentors.applyAsMentor.mutateAsync).not.toHaveBeenCalled();
    click("Yes, submit");
    await waitFor(() => expect(h.mentors.applyAsMentor.mutateAsync).toHaveBeenCalledTimes(1));
    const sent = h.mentors.applyAsMentor.mutateAsync.mock.calls[0][0];
    expect(sent).toMatchObject({ full_name: "Sam Profile", headline: "Engineer", linkedin_url: "https://linkedin.com/in/sam", years_experience: 9, expertise_areas: ["System Design"], formats: ["online"], languages: ["English"], declaration: true });
    expect(sent.experience).toEqual([{ company: "Acme", role: "Staff Engineer", start: "", end: "", description: "" }]);
    expect(sent).not.toHaveProperty("status"); expect(sent).not.toHaveProperty("user_id");
    await waitFor(() => expect(window.localStorage.getItem("contrive8:mentor-apply-draft:u1")).toBeNull());   // the draft is dropped only after the database confirmed
  });

  it("keeps the draft and shows the reason when the database refuses, so nothing is lost and nothing claims success", async () => {
    h.mentors.applyAsMentor.mutateAsync.mockRejectedValue(new Error("Your session expired. Please sign in again and your draft will still be here."));
    window.localStorage.setItem("contrive8:mentor-apply-draft:u1", JSON.stringify({ step: 4, draft: {
      full_name: "Sam", headline: "Engineer", linkedin_url: "https://linkedin.com/in/sam", years_experience: "9", bio: "I have built distributed systems for nine years.",
      expertise_areas: ["Leadership"], experience: [{ company: "Acme", role: "SE", start: "", end: "", description: "" }], education: [{ institution: "IITK", degree: "", field: "", year: "" }],
      formats: ["online"], languages: ["English"], motivation: "I want to help students avoid early mistakes." } }));
    page();
    fireEvent.click(screen.getByRole("checkbox")); click("Submit application"); click("Yes, submit");
    await waitFor(() => expect(screen.getByText(/session expired/)).toBeTruthy());
    expect(window.localStorage.getItem("contrive8:mentor-apply-draft:u1")).not.toBeNull();
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Application submitted" }));
  });

  it("a draft is restored on the step where the person stopped, and the declaration is never pre-ticked", () => {
    window.localStorage.setItem("contrive8:mentor-apply-draft:u1", JSON.stringify({ step: 4, draft: { full_name: "Sam", declaration: true } }));
    page();
    expect(screen.getByText(/Check everything below/)).toBeTruthy();
    expect(screen.getByRole("checkbox").getAttribute("data-state")).toBe("unchecked");
  });
});
