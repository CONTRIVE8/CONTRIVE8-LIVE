import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import type { AvailabilityOverride, AvailabilityRule, MentorSession } from "@/lib/mentorPlatform";

const h = vi.hoisted(() => ({
  rules: [] as AvailabilityRule[], overrides: [] as AvailabilityOverride[], sessions: [] as unknown[],
  addOverride: vi.fn(), removeOverride: vi.fn(), saveRules: vi.fn(), saveSettings: vi.fn(),
}));
const q = <T,>(data: T) => ({ data, isLoading: false, isError: false, error: null, refetch: vi.fn() });
const settings = { availability: "available", timezone: "UTC", session_formats: ["video", "audio"], session_durations: [30, 60], booking_window_days: 30, min_notice_hours: 2, buffer_minutes: 10 };
vi.mock("@/hooks/useMentorPlatform", () => ({
  useMentorLiveSync: () => {},
  useAvailability: () => q({ settings, rules: h.rules }),
  useOverrides: () => q(h.overrides),
  useHostedSessions: (scope: string) => q(scope === "pending" ? h.sessions.filter((s) => (s as MentorSession).status === "requested") : h.sessions.filter((s) => (s as MentorSession).status !== "requested")),
  useAddOverride: () => ({ mutate: h.addOverride, isPending: false }),
  useRemoveOverride: () => ({ mutate: h.removeOverride, isPending: false }),
  useSaveAvailability: () => ({ mutate: h.saveRules, isPending: false }),
  useSaveMentorSettings: () => ({ mutate: h.saveSettings, isPending: false }),
  useAvailabilityStatus: () => ({ data: { availability: "available", updated_at: null }, isLoading: false, isError: false, refetch: () => {} }),
  useSetAvailabilityStatus: () => ({ mutate: () => {}, isPending: false }),
}));
import MentorCalendar from "./MentorCalendar";

const show = () => render(<MemoryRouter><MentorCalendar /></MemoryRouter>);
const today = () => { const d = new Date(); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
beforeEach(() => { h.rules = []; h.overrides = []; h.sessions = []; Object.values(h).forEach((v) => typeof v === "function" && "mockReset" in v && (v as { mockReset: () => void }).mockReset()); });
afterEach(cleanup);

describe("Availability & Calendar", () => {
  it("with no weekly hours it says students can't book yet (and why), instead of staying silent", () => {
    show();
    expect(screen.getByText("Students can't book you yet")).toBeTruthy();
    expect(screen.getByText(/No hours set, so nobody can book you/)).toBeTruthy();
  });
  it("with hours, the notice goes away and the week shows them", () => {
    h.rules = [{ weekday: new Date().getDay(), start: "09:00", end: "12:00" }];
    show();
    expect(screen.queryByText("Students can't book you yet")).toBeNull();
    expect(screen.getByTestId("week-calendar").textContent).toMatch(/09:00–12:00/);
  });
  it("pending and confirmed sessions both appear on the calendar, pending marked as pending", () => {
    const at = new Date(); at.setUTCHours(12, 0, 0, 0);
    const mk = (id: string, status: string, name: string) => ({ id, status, starts_at: at.toISOString(), ends_at: new Date(at.getTime() + 1800_000).toISOString(), title: "t", participants: [{ role: "participant", name }] });
    h.sessions = [mk("a", "confirmed", "Confirmed Carl"), mk("b", "requested", "Pending Pat")];
    show();
    const cal = screen.getByTestId("week-calendar").textContent ?? "";
    expect(cal).toMatch(/Confirmed Carl/);
    expect(cal).toMatch(/Pending Pat/);
    expect(cal).toMatch(/Pending/);
  });
  it("overlapping weekly hours are refused with a reason before saving", () => {
    h.rules = [{ weekday: 1, start: "09:00", end: "11:00" }, { weekday: 1, start: "10:00", end: "12:00" }];
    show();
    expect(screen.getByText(/time ranges can't overlap/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Save week/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("saving the week sends every day's hours in order", () => {
    h.rules = [{ weekday: 2, start: "14:00", end: "15:00" }, { weekday: 1, start: "09:00", end: "10:00" }];
    show();
    fireEvent.click(screen.getByRole("switch", { name: "Friday available" }));
    fireEvent.click(screen.getByRole("button", { name: /Save week/ }));
    expect(h.saveRules).toHaveBeenCalledWith([{ weekday: 1, start: "09:00", end: "10:00" }, { weekday: 2, start: "14:00", end: "15:00" }, { weekday: 5, start: "09:00", end: "17:00" }]);
  });
  it("blocking a whole day needs only a date", () => {
    show();
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: today() } });
    fireEvent.click(screen.getByRole("button", { name: "Block this time" }));
    expect(h.addOverride).toHaveBeenCalledTimes(1);
    expect(h.addOverride.mock.calls[0][0]).toMatchObject({ kind: "block", from: today(), to: null, start: null, end: null });
  });
  it("a block with only one time is refused, and an end before the start too", () => {
    show();
    fireEvent.change(screen.getByLabelText(/From \(optional\)/), { target: { value: "10:00" } });
    expect(screen.getByRole("alert").textContent).toMatch(/both a start and an end time/);
    expect((screen.getByRole("button", { name: "Block this time" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/To \(optional\)/), { target: { value: "09:00" } });
    expect(screen.getByRole("alert").textContent).toMatch(/end time must be after/);
  });
  it("a past date is refused", () => {
    show();
    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2020-01-01" } });
    expect(screen.getByRole("alert").textContent).toMatch(/already passed/);
  });
  it("existing exceptions are listed and can be removed", () => {
    h.overrides = [{ id: "o1", kind: "block", from_date: "2030-01-02", to_date: "2030-01-02", note: "Holiday", start: null, end: null }];
    show();
    expect(screen.getByText("Time off · 2030-01-02 (all day)")).toBeTruthy();
    expect(screen.getByText("Holiday")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Remove Time off/ }));
    expect(h.removeOverride).toHaveBeenCalledWith("o1");
  });
  it("settings cannot be saved with no length or format", () => {
    show();
    const box = (label: string) => Array.from(document.querySelectorAll("label")).find((l) => l.textContent?.trim() === label)!.querySelector("[role=checkbox]")!;
    fireEvent.click(box("30 min"));
    fireEvent.click(box("60 min"));
    expect(screen.getByText("Offer at least one length and one format.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save settings" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
