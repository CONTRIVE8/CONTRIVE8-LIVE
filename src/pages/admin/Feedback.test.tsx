import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import FeedbackCenter from "./FeedbackCenter";
import FeedbackWorkspace from "./FeedbackWorkspace";
import type { FeedbackRow } from "@/lib/platformFeedback";

const api = { adminSummary: vi.fn(), adminListFeedback: vi.fn(), adminGetFeedback: vi.fn(), adminReply: vi.fn(), adminSetStatus: vi.fn(), adminAnalytics: vi.fn() };
vi.mock("@/lib/platformFeedbackApi", () => ({
  adminSummary: (...a: unknown[]) => api.adminSummary(...a), adminListFeedback: (...a: unknown[]) => api.adminListFeedback(...a), adminGetFeedback: (...a: unknown[]) => api.adminGetFeedback(...a),
  adminReply: (...a: unknown[]) => api.adminReply(...a), adminSetStatus: (...a: unknown[]) => api.adminSetStatus(...a), adminAnalytics: (...a: unknown[]) => api.adminAnalytics(...a),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "admin" } }) }));

const row = (o: Partial<FeedbackRow> = {}): FeedbackRow => ({
  id: "f1", audience: "student", rating: 5, category: "hackradar", feedback_type: "positive", title: "Love HackRadar", message: "It found three hackathons for me.",
  improvement_suggestion: "More filters", goal_context: null, feature_context: {}, status: "new", reply_count: 0, last_reply_at: null,
  created_at: "2026-10-19T10:00:00Z", updated_at: "2026-10-19T10:00:00Z",
  person: { id: "u-sara", name: "Sara Student", username: "sara", avatar_url: null }, role: "Student / Innovator", ...o,
});
const wrap = (ui: React.ReactElement, url = "/admin/feedback") =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter></QueryClientProvider>);

beforeEach(() => Object.values(api).forEach((m) => m.mockReset()));
afterEach(cleanup);

describe("Feedback Center landing", () => {
  it("shows two separate destinations with their own live counts", async () => {
    api.adminSummary.mockResolvedValue({ student: { total: 12, new: 5, avg_rating: 4.25 }, mentor: { total: 3, new: 1, avg_rating: 3 } });
    wrap(<FeedbackCenter />);
    const s = await waitFor(() => screen.getByRole("link", { name: /^Student\/Innovator Feedback. 12 submissions/ }));
    const m = screen.getByRole("link", { name: /^Mentor Feedback/ });
    expect(s.getAttribute("href")).toBe("/admin/feedback/students");
    expect(m.getAttribute("href")).toBe("/admin/feedback/mentors");
    expect(s.textContent).toContain("12");
    expect(s.textContent).toContain("4.3 ★");
    expect(m.textContent).toContain("3.0 ★");
    expect(s.textContent).toContain("Review feedback from students and innovators about CONTRIVE8's innovation-building experience.");
    expect(m.textContent).toContain("Review feedback from mentors about mentoring, guidance, learning, and mentor tools.");
  });
  it("shows zeros and 'No ratings' when there is no data", async () => {
    api.adminSummary.mockResolvedValue({ student: { total: 0, new: 0, avg_rating: null }, mentor: { total: 0, new: 0, avg_rating: null } });
    wrap(<FeedbackCenter />);
    const s = await waitFor(() => screen.getByRole("link", { name: /^Student\/Innovator Feedback. 0 submissions/ }));
    expect(s.textContent).toContain("No ratings");
  });
  it("reports a failed load with a retry", async () => {
    api.adminSummary.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ student: { total: 1, new: 1, avg_rating: 5 }, mentor: { total: 0, new: 0, avg_rating: null } });
    wrap(<FeedbackCenter />);
    await waitFor(() => screen.getByText("boom"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => screen.getByRole("link", { name: /^Student\/Innovator Feedback.*1 submissions/ }));
  });
});

describe("Feedback workspace", () => {
  it("asks the database for its own audience only, and shows the clickable identity", async () => {
    api.adminListFeedback.mockResolvedValue({ total: 1, limit: 20, offset: 0, rows: [row()] });
    wrap(<FeedbackWorkspace audience="student" />, "/admin/feedback/students");
    await waitFor(() => screen.getByText("Love HackRadar"));
    expect(api.adminListFeedback.mock.calls[0][0]).toBe("student");
    const links = screen.getAllByRole("link");
    const profile = links.find((l) => l.getAttribute("href") === "/dashboard/profile/@sara");
    expect(profile).toBeTruthy();
    expect(screen.getByText("@sara")).toBeTruthy();
    expect(screen.getByText("Student / Innovator")).toBeTruthy();
  });
  it("uses the mentor audience for the mentor workspace and shows the verified role", async () => {
    api.adminListFeedback.mockResolvedValue({ total: 1, limit: 20, offset: 0, rows: [row({ audience: "mentor", category: "mentorship_sessions", person: { id: "u-maya", name: "Maya Mentor", username: "maya", avatar_url: null }, role: "Mentor" })] });
    wrap(<FeedbackWorkspace audience="mentor" />, "/admin/feedback/mentors");
    await waitFor(() => screen.getByText("Maya Mentor"));
    expect(api.adminListFeedback.mock.calls[0][0]).toBe("mentor");
    expect(screen.getByText("Mentor")).toBeTruthy();
  });
  it("shows an empty state, and a different one when filters hide everything", async () => {
    api.adminListFeedback.mockResolvedValue({ total: 0, limit: 20, offset: 0, rows: [] });
    wrap(<FeedbackWorkspace audience="mentor" />, "/admin/feedback/mentors");
    await waitFor(() => screen.getByText("No mentor feedback yet"));
    fireEvent.change(screen.getByLabelText("Search by name, username or title"), { target: { value: "zzz" } });
    await waitFor(() => screen.getByText("No feedback matches these filters"), { timeout: 3000 });
    expect(api.adminListFeedback.mock.calls.at(-1)?.[1]).toMatchObject({ search: "zzz" });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => screen.getByText("No mentor feedback yet"));
  });
  it("opens the detail panel, blocks empty replies, sends a reply once, and keeps the token on failure", async () => {
    api.adminListFeedback.mockResolvedValue({ total: 1, limit: 20, offset: 0, rows: [row()] });
    api.adminGetFeedback.mockResolvedValue({ feedback: row(), replies: [] });
    api.adminReply.mockRejectedValueOnce(new Error("Temporary problem")).mockResolvedValue({ id: "r1", duplicate: false, status: "replied" });
    wrap(<FeedbackWorkspace audience="student" />, "/admin/feedback/students?open=f1");
    const box = await waitFor(() => screen.getByLabelText("Reply to Feedback")) as HTMLTextAreaElement;
    const sendBtn = screen.getByRole("button", { name: "Send Reply" }) as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);                               // empty replies are prevented
    fireEvent.change(box, { target: { value: "   " } });
    expect(sendBtn.disabled).toBe(true);
    fireEvent.change(box, { target: { value: "Thanks Sara!" } });
    fireEvent.click(sendBtn);
    await waitFor(() => screen.getByText(/Temporary problem/));
    expect(box.value).toBe("Thanks Sara!");                            // text kept after a failure
    fireEvent.click(screen.getByRole("button", { name: "Send Reply" }));
    await waitFor(() => expect(api.adminReply).toHaveBeenCalledTimes(2));
    expect(api.adminReply.mock.calls[0][2]).toBe(api.adminReply.mock.calls[1][2]);   // same retry token: the server cannot notify twice
    expect(api.adminReply.mock.calls[1].slice(0, 2)).toEqual(["f1", "Thanks Sara!"]);
    await waitFor(() => expect((screen.getByLabelText(/Reply to Feedback|Send a follow-up reply/) as HTMLTextAreaElement).value).toBe(""));
  });
  it("shows the reply history in order with the admin identity", async () => {
    api.adminListFeedback.mockResolvedValue({ total: 1, limit: 20, offset: 0, rows: [row({ status: "replied", reply_count: 2 })] });
    api.adminGetFeedback.mockResolvedValue({ feedback: row({ status: "replied", reply_count: 2 }), replies: [
      { id: "r1", body: "First reply", created_at: "2026-10-19T12:00:00Z", admin: { id: "a", name: "Dev Admin", username: "dev" } },
      { id: "r2", body: "Second reply", created_at: "2026-10-20T12:00:00Z", admin: { id: "a", name: "Dev Admin", username: "dev" } },
    ] });
    wrap(<FeedbackWorkspace audience="student" />, "/admin/feedback/students?open=f1");
    await waitFor(() => screen.getByText("Second reply"));
    const text = document.body.textContent ?? "";
    expect(text.indexOf("First reply")).toBeLessThan(text.indexOf("Second reply"));
    expect(screen.getByLabelText("Send a follow-up reply")).toBeTruthy();
    expect(screen.getByText("Conversation (2 replies)")).toBeTruthy();
  });
  it("renders analytics from real numbers and degrades gracefully with no data", async () => {
    api.adminListFeedback.mockResolvedValue({ total: 0, limit: 20, offset: 0, rows: [] });
    api.adminAnalytics.mockResolvedValue({ days: 90, total: 0, avg_rating: null, rating_distribution: [], categories: [], types: [], statuses: [], trend: [] });
    wrap(<FeedbackWorkspace audience="student" />, "/admin/feedback/students");
    await waitFor(() => screen.getByRole("tab", { name: "Analytics" }));
    const tab = screen.getByRole("tab", { name: "Analytics" });
    act(() => { tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); tab.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await waitFor(() => screen.getByText("No data to analyse yet"));
    expect(api.adminAnalytics).toHaveBeenCalledWith("student", 90);
    expect(screen.getByText("No ratings")).toBeTruthy();
  });
});
