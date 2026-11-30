import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { emptyDraft } from "@/lib/organizerRules";
import SubmissionForm from "./SubmissionForm";

const m = vi.hoisted(() => ({ profile: { org_name: "Tech Club" } as unknown, sub: undefined as unknown, saveDraft: vi.fn(), submit: vi.fn(), withdraw: vi.fn(), toast: vi.fn(), history: [] as unknown[] }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: m.toast }) }));
vi.mock("@/hooks/useOrganizer", () => ({
  bannerUrl: () => null,
  useOrganizerProfile: () => ({ profile: m.profile, isLoading: false }),
  useSubmission: () => ({ data: m.sub, isLoading: false, isError: false }),
  useSubmissionHistory: () => ({ data: m.history }),
  useSubmissionActions: () => ({ saveDraft: { mutateAsync: m.saveDraft, isPending: false }, submit: { mutate: m.submit, isPending: false }, withdraw: { mutate: m.withdraw, isPending: false }, remove: { mutate: vi.fn() }, uploadBanner: vi.fn(), uploadDocument: vi.fn() }),
}));

const iso = (d: number) => { const x = new Date(Date.now() + d * 864e5); const p = (n: number) => String(n).padStart(2, "0"); return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`; };
const ready = () => ({ ...emptyDraft(), title: "CodeStorm 2026", category: "AI / ML", judging_criteria: "Innovation, impact and execution quality.", online_instructions: "Join on Discord after registering.", description: "d".repeat(80), start_date: iso(20), end_date: iso(22), registration_deadline: iso(10), themes: ["AI"], tagline: "Build for campus life", banner_path: "u/b.png", eligibility: ["Students"], rules: "All code must be written during the event.", contact_email: "club@example.com", prizes: [{ title: "Winner" }] });
const at = (path: string) => render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/dashboard/organizer/new" element={<SubmissionForm />} /><Route path="/dashboard/organizer/:id/edit" element={<SubmissionForm />} /><Route path="/dashboard/organizer" element={<div>Home</div>} /></Routes></MemoryRouter>);
beforeEach(() => { m.profile = { org_name: "Tech Club" }; m.sub = undefined; m.saveDraft.mockReset().mockResolvedValue("s1"); m.submit.mockReset(); m.withdraw.mockReset(); m.toast.mockReset(); });
afterEach(cleanup);

describe("Submission form", () => {
  it("asks for an organizer profile first", () => { m.profile = null; at("/dashboard/organizer/new"); expect(screen.getByText(/Create your organizer profile/)).toBeTruthy(); });
  it("cannot save a nameless draft, and a submit with gaps lists what to fix without sending anything", () => {
    at("/dashboard/organizer/new"); expect((screen.getByRole("button", { name: "Save draft" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" })); expect(screen.getByRole("alert").textContent).toMatch(/title/); expect(m.saveDraft).not.toHaveBeenCalled(); expect(m.submit).not.toHaveBeenCalled();
  });
  it("saves, then submits a complete event for review", async () => {
    m.sub = { id: "s1", status: "draft", review_note: null, review_sections: [], version: 0, published_hackathon_id: null, owner_id: "u", draft: ready() };
    at("/dashboard/organizer/s1/edit"); fireEvent.click(screen.getByRole("button", { name: "Submit for review" })); await Promise.resolve(); await Promise.resolve();
    expect(m.saveDraft).toHaveBeenCalledWith({ id: "s1", draft: expect.objectContaining({ title: "CodeStorm 2026" }) }); expect(m.submit).toHaveBeenCalledWith("s1", expect.anything());
  });
  it("shows the admin's message when changes were requested, and keeps the form editable", () => {
    m.sub = { id: "s1", status: "changes_requested", review_note: "Add the venue", review_sections: ["format"], version: 1, published_hackathon_id: null, owner_id: "u", draft: ready() };
    at("/dashboard/organizer/s1/edit"); expect(screen.getByRole("alert").textContent).toContain("Add the venue"); expect((screen.getByRole("button", { name: "Submit for review" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("locks editing while the event is under review and offers to withdraw", () => {
    m.sub = { id: "s1", status: "pending_review", review_note: null, review_sections: [], version: 0, published_hackathon_id: null, owner_id: "u", draft: ready() };
    at("/dashboard/organizer/s1/edit"); expect(screen.queryByRole("button", { name: "Submit for review" })).toBeNull(); expect(document.querySelector("fieldset")?.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw submission" })); expect(m.withdraw).toHaveBeenCalledWith("s1");
  });
  it("marks unsaved changes and opens a preview of what participants will see", () => {
    at("/dashboard/organizer/new"); expect(screen.getByText("Not saved yet")).toBeTruthy(); fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "My Hack" } }); expect(screen.getByText("Unsaved changes")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Preview" })); expect(screen.getByTestId("event-preview").textContent).toContain("My Hack"); expect(screen.getByTestId("event-preview").textContent).toContain("Tech Club");
  });
});
