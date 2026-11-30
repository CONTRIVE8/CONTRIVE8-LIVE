import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import { FeedbackForm } from "./FeedbackForm";

const submitFeedback = vi.fn();
const getMyFeedback = vi.fn();
vi.mock("@/lib/platformFeedbackApi", () => ({ submitFeedback: (...a: unknown[]) => submitFeedback(...a), getMyFeedback: (...a: unknown[]) => getMyFeedback(...a) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));

const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
const radio = (name: RegExp | string) => screen.getByRole("radio", { name });
const type = (label: RegExp | string, v: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: v } });
const fill = () => {
  fireEvent.click(radio("4: Good"));
  fireEvent.click(radio("Idea Validation"));
  fireEvent.click(radio("Bug Report"));
  type("Feedback title", "Score missing");
  type("Describe your experience", "The CIOS score did not show up after I answered.");
};
const send = () => fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));

beforeEach(() => { getMyFeedback.mockReset().mockResolvedValue([]); submitFeedback.mockReset(); sessionStorage.clear(); });
afterEach(() => { cleanup(); sessionStorage.clear(); });

describe("student feedback form", () => {
  it("shows the student title, 1-5 rating labels and student categories only", () => {
    wrap(<FeedbackForm audience="student" />);
    expect(screen.getByText("Help Us Improve CONTRIVE8")).toBeTruthy();
    expect(screen.getByText("Your feedback helps us build a better innovation and startup-building experience.")).toBeTruthy();
    for (const n of ["1: Very poor", "2: Poor", "3: Okay", "4: Good", "5: Excellent"]) expect(radio(n)).toBeTruthy();
    expect(radio("HackRadar")).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /Mentor Analytics/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /Jobs|Startup Dashboard/ })).toBeNull();
    expect(screen.getByLabelText(/What were you trying to accomplish/)).toBeTruthy();
    expect(screen.queryByText("A few quick questions about mentoring")).toBeNull();
  });
  it("shows what is missing and sends nothing when the form is empty", () => {
    wrap(<FeedbackForm audience="student" />);
    send();
    expect(screen.getByText("Please choose a rating from 1 to 5.")).toBeTruthy();
    expect(screen.getByText("Please choose what your feedback is about.")).toBeTruthy();
    expect(screen.getByText("Please choose a feedback type.")).toBeTruthy();
    expect(submitFeedback).not.toHaveBeenCalled();
  });
  it("sends the form with the audience and a retry token, then shows a confirmation and clears", async () => {
    submitFeedback.mockResolvedValue({ id: "fb1", duplicate: false, status: "new" });
    wrap(<FeedbackForm audience="student" />);
    fill(); send();
    await waitFor(() => screen.getByText("Thank you. Your feedback is in."));
    const arg = submitFeedback.mock.calls[0][0];
    expect(arg).toMatchObject({ audience: "student", rating: 4, category: "idea_validation", feedbackType: "bug", title: "Score missing" });
    expect(typeof arg.token).toBe("string");
    expect(screen.getByRole("link", { name: "View my feedback" }).getAttribute("href")).toBe("/dashboard/my-feedback?open=fb1");
    fireEvent.click(screen.getByRole("button", { name: "Send more feedback" }));
    expect((screen.getByLabelText("Feedback title") as HTMLInputElement).value).toBe("");
  });
  it("keeps everything typed and shows the reason when the save fails", async () => {
    submitFeedback.mockRejectedValueOnce(new Error("You have sent several messages today."));
    wrap(<FeedbackForm audience="student" />);
    fill(); send();
    await waitFor(() => screen.getByText(/You have sent several messages today/));
    expect((screen.getByLabelText("Feedback title") as HTMLInputElement).value).toBe("Score missing");
    expect((screen.getByLabelText("Describe your experience") as HTMLTextAreaElement).value).toContain("CIOS score");
    expect(screen.queryByText("Thank you. Your feedback is in.")).toBeNull();
  });
  it("cannot be submitted twice while a request is running", async () => {
    let done: (v: unknown) => void = () => {};
    submitFeedback.mockReturnValue(new Promise((r) => { done = r; }));
    wrap(<FeedbackForm audience="student" />);
    fill(); send();
    await act(async () => {});
    const busy = screen.getByRole("button", { name: "Sending…" }) as HTMLButtonElement;
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    act(() => { (document.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });  // Enter key
    await act(async () => {});
    expect(submitFeedback).toHaveBeenCalledTimes(1);
    await act(async () => { done({ id: "x", duplicate: false, status: "new" }); });
    await waitFor(() => screen.getByText("Thank you. Your feedback is in."));
  });
  it("reuses the same token when the person retries after a failure", async () => {
    submitFeedback.mockRejectedValueOnce(new Error("Network down")).mockResolvedValue({ id: "fb2", duplicate: false, status: "new" });
    wrap(<FeedbackForm audience="student" />);
    fill(); send();
    await waitFor(() => screen.getByText(/Network down/));
    send();
    await waitFor(() => screen.getByText("Thank you. Your feedback is in."));
    expect(submitFeedback.mock.calls[1][0].token).toBe(submitFeedback.mock.calls[0][0].token);
  });
});

describe("mentor feedback form", () => {
  it("has the mentor title, mentor categories, suggestion tags and the four mentoring questions", () => {
    wrap(<FeedbackForm audience="mentor" />);
    expect(screen.getByText("Help Us Improve the Mentor Experience")).toBeTruthy();
    expect(screen.getByText("Tell us how CONTRIVE8 can make mentoring, guidance, and learning more effective.")).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Mentorship Sessions and Scheduling/ })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: /HackRadar/ })).toBeNull();
    expect(screen.getByRole("radio", { name: /Mentor Analytics\s*Suggestion/ })).toBeTruthy();
    expect(screen.getByText("How easy is it to guide students/innovators using CONTRIVE8?")).toBeTruthy();
    expect(screen.getByText("Which part of your mentoring workflow needs the most improvement?")).toBeTruthy();
    expect(screen.getByText("Are the available tools sufficient to manage your mentoring activities?")).toBeTruthy();
    expect(screen.getByText("What additional tool or capability would make you a more effective mentor?")).toBeTruthy();
    expect(screen.queryByLabelText(/What were you trying to accomplish/)).toBeNull();
  });
  it("does not force the mentoring questions and sends the structured answers that were given", async () => {
    submitFeedback.mockResolvedValue({ id: "m1", duplicate: false, status: "new" });
    wrap(<FeedbackForm audience="mentor" />);
    fireEvent.click(radio("5: Excellent"));
    fireEvent.click(radio(/Mentorship Sessions and Scheduling/));
    fireEvent.click(radio("Feature Request"));
    fireEvent.click(radio("Difficult"));
    type("Feedback title", "Recurring slots");
    type("Describe your experience as a mentor", "Booking the same slot every week takes too many taps.");
    send();
    await waitFor(() => screen.getByText("Thank you. Your feedback is in."));
    expect(submitFeedback.mock.calls[0][0]).toMatchObject({ audience: "mentor", context: { ease: "hard" } });
    expect(screen.getByRole("link", { name: "View my feedback" }).getAttribute("href")).toBe("/dashboard/mentor/my-feedback?open=m1");
  });
});

describe("connected to My Feedback", () => {
  it("has a My Feedback button that goes to the right page for each dashboard", () => {
    wrap(<FeedbackForm audience="student" />);
    expect(screen.getByRole("link", { name: /My Feedback/ }).getAttribute("href")).toBe("/dashboard/my-feedback");
    cleanup();
    wrap(<FeedbackForm audience="mentor" />);
    expect(screen.getByRole("link", { name: /My Feedback/ }).getAttribute("href")).toBe("/dashboard/mentor/my-feedback");
  });
  it("an unsent form is still there after a visit to My Feedback and back (unmount + remount)", () => {
    const first = wrap(<FeedbackForm audience="student" />);
    fill();
    first.unmount();
    wrap(<FeedbackForm audience="student" />);
    expect((screen.getByLabelText("Feedback title") as HTMLInputElement).value).toBe("Score missing");
    expect(radio("4: Good").getAttribute("aria-checked")).toBe("true");
    expect(radio("Bug Report").getAttribute("aria-checked")).toBe("true");
  });
  it("the student draft never leaks into the mentor form, and a sent form leaves no draft behind", async () => {
    const first = wrap(<FeedbackForm audience="student" />);
    fill();
    first.unmount();
    wrap(<FeedbackForm audience="mentor" />);
    expect((screen.getByLabelText("Feedback title") as HTMLInputElement).value).toBe("");
    cleanup();
    submitFeedback.mockResolvedValue({ id: "f1" });
    wrap(<FeedbackForm audience="student" />);
    send();
    await waitFor(() => screen.getByText(/Your feedback is in/));
    expect(sessionStorage.getItem("contrive8:feedback-draft:student")).toBeNull();
  });
});

describe("unread replies on the My Feedback button", () => {
  it("shows how many admin replies are waiting, because My Feedback is no longer in the sidebar", async () => {
    getMyFeedback.mockResolvedValue([{ id: "a", unread_reply: true }, { id: "b", unread_reply: false }, { id: "c", unread_reply: true }]);
    wrap(<FeedbackForm audience="student" />);
    await waitFor(() => screen.getByLabelText("2 unread replies"));
  });
});
