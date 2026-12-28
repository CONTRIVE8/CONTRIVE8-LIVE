import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import type { SlotsAnswer } from "@/lib/mentorPlatform";

const h = vi.hoisted(() => ({ answer: null as unknown, loading: false, error: false }));
vi.mock("@/hooks/useMentorPlatform", () => ({
  useAvailableSlots: () => ({ data: h.error || h.loading ? undefined : h.answer, isLoading: h.loading, isError: h.error, refetch: vi.fn() }),
}));
import { SlotPicker } from "./SlotPicker";

/** a UTC instant on the given day offset from today at 10:00 UTC */
const slotIn = (days: number, hh = 10) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + days); d.setUTCHours(hh, 0, 0, 0); return d.toISOString(); };
const base = (o: Partial<SlotsAnswer>): SlotsAnswer => ({ timezone: "UTC", bookable: true, slots: [], reason: null, has_hours: true, booking_window_days: 60, ...o });

beforeEach(() => {
  // Keep both slot dates in the visible month, including on month-end CI runs.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 10, 12));
  h.loading = false;
  h.error = false;
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("SlotPicker", () => {
  it("a mentor with no hours: explains why and offers a message, no dead calendar", () => {
    h.answer = base({ bookable: true, has_hours: false, reason: "no_hours" });
    const msg = vi.fn();
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={() => {}} onMessageMentor={msg} />);
    expect(screen.getByText("No available times yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Message mentor/ }));
    expect(msg).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("grid")).toBeNull();
  });
  it("an unavailable mentor and your own profile each get their own explanation", () => {
    h.answer = base({ bookable: false, reason: "unavailable" });
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={() => {}} />);
    expect(screen.getByText("Currently unavailable")).toBeTruthy();
    cleanup();
    h.answer = base({ bookable: false, reason: "own" });
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={() => {}} onMessageMentor={() => {}} />);
    expect(screen.getByText("This is your own profile")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Message mentor/ })).toBeNull();
  });
  it("only dates with a free time can be chosen; choosing one lists its times; a time can be selected", () => {
    h.answer = base({ slots: [slotIn(2, 10), slotIn(2, 11), slotIn(5, 9)] });
    const onChange = vi.fn();
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={onChange} />);
    const grid = screen.getByRole("grid");
    const enabled = Array.from(grid.querySelectorAll("button")).filter((b) => !(b as HTMLButtonElement).disabled);
    expect(enabled).toHaveLength(2);
    // the first date with times is opened for you, so its times are already listed
    const times = screen.getByRole("group", { name: "Available times" }).querySelectorAll("button");
    expect(times.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(times[0]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(typeof onChange.mock.calls[0][0]).toBe("string");
  });
  it("shows the next year's slots only after moving to January", () => {
    vi.setSystemTime(new Date(2026, 11, 28, 12));
    const december = new Date(2026, 11, 30, 10).toISOString();
    const january = new Date(2027, 0, 2, 10).toISOString();
    h.answer = base({ slots: [december, january] });
    const onChange = vi.fn();
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={onChange} />);
    const available = () => screen.getByRole("grid").querySelectorAll("button:enabled");
    expect(available()).toHaveLength(1);
    expect(available()[0].textContent).toBe("30");
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(available()).toHaveLength(1);
    expect(available()[0].textContent).toBe("2");
    fireEvent.click(available()[0]);
    fireEvent.click(screen.getByRole("group", { name: "Available times" }).querySelectorAll("button")[0]);
    expect(onChange).toHaveBeenCalledWith(january);
  });
  it("the selected time is highlighted (aria-pressed)", () => {
    const s = slotIn(2, 10);
    h.answer = base({ slots: [s, slotIn(2, 11)] });
    render(<SlotPicker mentorId="m" duration={30} value={s} onChange={() => {}} />);
    const pressed = Array.from(screen.getByRole("group", { name: "Available times" }).querySelectorAll("button")).filter((b) => b.getAttribute("aria-pressed") === "true");
    expect(pressed).toHaveLength(1);
  });
  it("hours exist but nothing is free: says so and still offers a message", () => {
    h.answer = base({ slots: [], reason: "none_in_range" });
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={() => {}} onMessageMentor={() => {}} />);
    expect(screen.getByText(/Every time in these dates is taken/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Message mentor/ })).toBeTruthy();
  });
  it("a selection the server no longer offers is dropped (someone else took it)", () => {
    h.answer = base({ slots: [slotIn(2, 10)] });
    const onChange = vi.fn();
    render(<SlotPicker mentorId="m" duration={30} value={slotIn(3, 12)} onChange={onChange} />);
    expect(onChange).toHaveBeenCalledWith(null);
  });
  it("shows the mentor's time zone when it differs from yours", () => {
    h.answer = base({ timezone: "Pacific/Kiritimati", slots: [slotIn(2)] });
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={() => {}} />);
    expect(screen.getByText(/The mentor works in Pacific\/Kiritimati/)).toBeTruthy();
  });
  it("a load failure can be retried", () => {
    h.error = true;
    render(<SlotPicker mentorId="m" duration={30} value={null} onChange={() => {}} />);
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn't load times/);
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });
});
