import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const SLOT = new Date(Date.now() + 3 * 86400_000).toISOString();
const h = vi.hoisted(() => ({
  mutate: vi.fn(), pending: false, message: vi.fn(),
  lastBook: null as null | Record<string, unknown>,
}));
vi.mock("@/hooks/useMentorPlatform", () => ({
  MK: "mentor-platform",
  useBookSession: () => ({ mutate: (a: Record<string, unknown>, o: { onSuccess?: () => void; onError?: (e: unknown) => void }) => { h.lastBook = a; h.mutate(a, o); }, isPending: h.pending }),
  useCreateRequest: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/useNavigateToMessage", () => ({ useNavigateToMessage: () => ({ navigateToMessage: h.message }) }));
// the calendar itself is covered by SlotPicker.test; here it is a stub that can pick a time or report none
vi.mock("@/components/mentor/SlotPicker", () => ({
  SlotPicker: ({ onChange, onMessageMentor, value }: { onChange: (v: string | null) => void; onMessageMentor?: () => void; value: string | null }) => (
    <div><button type="button" onClick={() => onChange(SLOT)}>pick-time</button><span data-testid="chosen">{value ?? "none"}</span>{onMessageMentor && <button type="button" onClick={onMessageMentor}>Message mentor</button>}</div>
  ),
}));
import { BookDialog } from "./ContactDialogs";

const mentor = { id: "m1", name: "Mia Mentor", user_id: "u-mia", session_durations: [30, 60], session_formats: ["video", "audio"] as ("video" | "audio")[] };
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BookDialog mentor={mentor} onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
beforeEach(() => { vi.clearAllMocks(); h.pending = false; h.lastBook = null; });
afterEach(cleanup);

describe("BookDialog", () => {
  it("the continue button is never silent: with no time chosen it says what to do", () => {
    show();
    const b = screen.getByRole("button", { name: "Choose a time to continue" }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
  });
  it("topic and message are optional: choosing a time is enough", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    const b = screen.getByRole("button", { name: "Review request" }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
  });
  it("a one or two letter topic is refused with a reason, blank is fine", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.change(screen.getByLabelText(/Topic/), { target: { value: "ab" } });
    expect(screen.getByRole("alert").textContent).toMatch(/at least 3 characters/);
    expect((screen.getByRole("button", { name: "Review request" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Topic/), { target: { value: "" } });
    expect((screen.getByRole("button", { name: "Review request" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("the review step shows date/time, zone, length, format and says it is Pending", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /Audio only/ }));
    fireEvent.click(screen.getByRole("button", { name: "60 min" }));
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/Review your request/);
    expect(text).toMatch(/60 minutes/);
    expect(text).toMatch(/Audio only/);
    expect(text).toMatch(/Mentoring session/);
    expect(text).toMatch(/Pending/);
    expect(text).toMatch(/Time zone/);
  });
  it("changing the length clears a chosen time (it may not exist at the new length)", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    expect(screen.getByTestId("chosen").textContent).toBe(SLOT);
    fireEvent.click(screen.getByRole("button", { name: "60 min" }));
    expect(screen.getByTestId("chosen").textContent).toBe("none");
  });
  it("sending asks the server with the chosen slot, default topic, format and the optional message", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /Audio only/ }));
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.change(screen.getByLabelText(/Message to the mentor/), { target: { value: "Please look at my deck" } });
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(h.mutate).toHaveBeenCalledTimes(1);
    expect(h.lastBook).toEqual({ mentorId: "m1", startsAt: SLOT, duration: 30, title: "Mentoring session", agenda: "Please look at my deck", format: "audio" });
  });
  it("success shows a Pending confirmation, not a confirmed booking", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    act(() => { h.mutate.mock.calls[0][1].onSuccess?.(); });
    return screen.findByText("Request sent").then(() => {
      expect(document.body.textContent).toMatch(/pending/);
      expect(document.body.textContent).not.toMatch(/Session confirmed/);
      expect(screen.getByRole("link", { name: "View My Sessions" }).getAttribute("href")).toBe("/dashboard/mentors/sessions");
    });
  });
  it("a conflict sends the person back to pick again, with the reason, and clears the stale time", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    act(() => { h.mutate.mock.calls[0][1].onError?.({ message: "That time was just taken. Pick another slot." }); });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/just taken or is no longer available/);
    expect(screen.getByTestId("chosen").textContent).toBe("none");
    expect(screen.getByRole("button", { name: "Choose a time to continue" })).toBeTruthy();
  });
  it("another kind of failure is shown as is and the person can retry from the review step", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    act(() => { h.mutate.mock.calls[0][1].onError?.({ message: "You have 10 bookings waiting for an answer. Please wait for replies first." }); });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/10 bookings waiting/);
    expect((screen.getByRole("button", { name: "Send request" }) as HTMLButtonElement).disabled).toBe(false);
  });
  it("Message mentor reuses the existing direct message flow", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Message mentor" }));
    expect(h.message).toHaveBeenCalledWith("u-mia");
  });
  it("while sending, the button is disabled so a double click cannot send twice", () => {
    h.pending = true;
    show();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" }));
    fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    expect((screen.getByRole("button", { name: /Send request/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("starts on the mentor's default length, marks it, and sends it", () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BookDialog mentor={{ ...mentor, session_durations: [15, 30, 45, 60], default_duration: 45 }} onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole("button", { name: "45 min" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "15 min" }).getAttribute("aria-pressed")).toBe("false");
    expect(document.body.textContent).toMatch(/Default/);
    fireEvent.click(screen.getByRole("button", { name: "pick-time" })); fireEvent.click(screen.getByRole("button", { name: "Review request" })); fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(h.lastBook?.duration).toBe(45);
  });
  it("only shows the lengths the mentor offers", () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BookDialog mentor={{ ...mentor, session_durations: [30, 60] }} onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
    expect(screen.queryByRole("button", { name: "15 min" })).toBeNull(); expect(screen.queryByRole("button", { name: "45 min" })).toBeNull();
    expect(screen.getByRole("button", { name: "30 min" })).toBeTruthy(); expect(screen.getByRole("button", { name: "60 min" })).toBeTruthy();
  });
  it("a mentor with one length: it is selected for the student with no choice to make", () => {
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><BookDialog mentor={{ ...mentor, session_durations: [15] }} onClose={vi.fn()} /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByTestId("single-duration").textContent).toMatch(/15-minute/); expect(screen.queryByRole("button", { name: "15 min" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pick-time" })); fireEvent.click(screen.getByRole("button", { name: "Review request" })); fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(h.lastBook?.duration).toBe(15);
  });
  it("the review shows the start and the expected end for the chosen length", () => {
    show(); fireEvent.click(screen.getByRole("button", { name: "60 min" })); fireEvent.click(screen.getByRole("button", { name: "pick-time" })); fireEvent.click(screen.getByRole("button", { name: "Review request" }));
    const text = document.body.textContent ?? ""; expect(text).toMatch(/Expected end/); expect(text).toMatch(/Starts/);
    const row = (k: string) => Array.from(document.querySelectorAll("dt")).find((d) => d.textContent === k)?.nextElementSibling?.textContent;
    const start = new Date(SLOT).getTime();
    const fmt = (t: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(t));
    expect(row("Starts")).toBe(fmt(start)); expect(row("Expected end")).toBe(fmt(start + 60 * 60000));
  });
});
