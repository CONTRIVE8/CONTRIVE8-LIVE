import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import { MyFeedbackPanel } from "./MyFeedbackPanel";
import type { FeedbackRow } from "@/lib/platformFeedback";

const getMyFeedback = vi.fn();
const getMyThread = vi.fn();
vi.mock("@/lib/platformFeedbackApi", () => ({ getMyFeedback: (...a: unknown[]) => getMyFeedback(...a), getMyThread: (...a: unknown[]) => getMyThread(...a) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));

const row = (o: Partial<FeedbackRow>): FeedbackRow => ({
  id: "f1", audience: "student", rating: 4, category: "ai_cofounder", feedback_type: "feature_request", title: "Remember my goals", message: "It forgets what I said.",
  improvement_suggestion: null, goal_context: null, feature_context: {}, status: "replied", reply_count: 2, last_reply_at: "2026-10-20T10:00:00Z",
  created_at: "2026-10-19T10:00:00Z", updated_at: "2026-10-20T10:00:00Z", unread_reply: true, ...o,
});
const wrap = (url: string, audience: "student" | "mentor" = "student") =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><MyFeedbackPanel audience={audience} /></MemoryRouter></QueryClientProvider>);

beforeEach(() => { getMyFeedback.mockReset(); getMyThread.mockReset(); });
afterEach(cleanup);

describe("My Feedback", () => {
  it("asks only for the caller's own audience and lists title, category, rating, status, reply state and the unread dot", async () => {
    getMyFeedback.mockResolvedValue([row({}), row({ id: "f2", title: "Slow feed", status: "new", reply_count: 0, unread_reply: false })]);
    wrap("/dashboard/my-feedback");
    await waitFor(() => screen.getByText("Remember my goals"));
    expect(getMyFeedback).toHaveBeenCalledWith("student");
    expect(screen.getByText("Slow feed")).toBeTruthy();
    expect(screen.getByText("2 replies")).toBeTruthy();
    expect(screen.getByText("No reply yet")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Unread reply" })).toBeTruthy();
    expect(screen.getAllByText("CONTRIVER AI / AI Co-Founder")).toHaveLength(2);
    expect(screen.getByText("Replied")).toBeTruthy();
  });
  it("uses the mentor audience on the mentor dashboard", async () => {
    getMyFeedback.mockResolvedValue([]);
    wrap("/dashboard/mentor/my-feedback", "mentor");
    await waitFor(() => screen.getByText("You haven't sent any feedback yet"));
    expect(getMyFeedback).toHaveBeenCalledWith("mentor");
    for (const l of screen.getAllByRole("link", { name: "Give feedback" })) expect(l.getAttribute("href")).toBe("/dashboard/mentor/give-feedback");
  });
  it("opens a deep-linked conversation: the original, then every admin reply in order, read-only", async () => {
    getMyFeedback.mockResolvedValue([row({})]);
    getMyThread.mockResolvedValue({
      feedback: row({}),
      replies: [
        { id: "r1", body: "First answer from the team.", created_at: "2026-10-19T12:00:00Z", admin: { id: "a1", name: "Dev Admin", username: "dev" } },
        { id: "r2", body: "Follow-up: shipped.", created_at: "2026-10-20T09:00:00Z", admin: { id: "a1", name: "Dev Admin", username: "dev" } },
      ],
    });
    wrap("/dashboard/my-feedback?open=f1");
    await waitFor(() => screen.getByText("First answer from the team."));
    expect(getMyThread).toHaveBeenCalledWith("f1");
    const text = document.body.textContent ?? "";
    expect(text.indexOf("It forgets what I said.")).toBeLessThan(text.indexOf("First answer from the team."));
    expect(text.indexOf("First answer from the team.")).toBeLessThan(text.indexOf("Follow-up: shipped."));
    expect(screen.getAllByText("CONTRIVE8 Admin")).toHaveLength(2);
    expect(document.querySelector("textarea")).toBeNull();            // read-only: no reply box for the submitter
  });
  it("says so when a link points at feedback that is not theirs", async () => {
    getMyFeedback.mockResolvedValue([row({})]);
    wrap("/dashboard/my-feedback?open=someone-elses");
    await waitFor(() => screen.getByText("That feedback wasn't found in your account."));
    expect(getMyThread).not.toHaveBeenCalled();
  });
  it("shows a retry when loading fails", async () => {
    getMyFeedback.mockRejectedValueOnce(new Error("Network down")).mockResolvedValue([row({})]);
    wrap("/dashboard/my-feedback");
    await waitFor(() => screen.getByText("Network down"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => screen.getByText("Remember my goals"));
  });
});

describe("My Feedback navigation", () => {
  it("has a Back button to Give Feedback (student and mentor)", async () => {
    getMyFeedback.mockResolvedValue([]);
    wrap("/dashboard/my-feedback");
    expect(screen.getByRole("link", { name: "Back to Give Feedback" }).getAttribute("href")).toBe("/dashboard/feedback");
    cleanup();
    getMyFeedback.mockResolvedValue([]);
    wrap("/dashboard/mentor/my-feedback", "mentor");
    expect(screen.getByRole("link", { name: "Back to Give Feedback" }).getAttribute("href")).toBe("/dashboard/mentor/give-feedback");
  });
});
