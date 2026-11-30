import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import { WeeklyScheduleEditor } from "@/components/mentor/WeeklyScheduleEditor";

const monday = [{ weekday: 1, start: "06:00", end: "23:00" }];
const setup = (initial = monday) => {
  const onSave = vi.fn();
  render(<WeeklyScheduleEditor initial={initial} saving={false} onSave={onSave} timeZone="Asia/Calcutta" />);
  return onSave;
};

afterEach(cleanup);

describe("WeeklyScheduleEditor", () => {
  it("shows all seven days, only the saved one switched on", () => {
    setup();
    expect(screen.getAllByRole("switch")).toHaveLength(7);
    expect(screen.getByRole("switch", { name: "Monday available" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "Tuesday available" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/nothing to reset each day/i)).toBeTruthy();
  });
  it("saves nothing until something changes", () => {
    setup();
    expect((screen.getByRole("button", { name: /Save week/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("copies Monday to the whole week and saves seven days", () => {
    const onSave = setup();
    fireEvent.click(screen.getByRole("button", { name: "Copy Monday hours to every other day" }));
    expect(screen.getAllByRole("switch").every((s) => s.getAttribute("aria-checked") === "true")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Save week/ }));
    const sent = onSave.mock.calls[0][0] as { weekday: number; start: string; end: string }[];
    expect(sent).toHaveLength(7);
    expect(new Set(sent.map((r) => r.weekday)).size).toBe(7);
    expect(sent.every((r) => r.start === "06:00" && r.end === "23:00")).toBe(true);
  });
  it("turning a day on gives it a range, and off removes it", () => {
    const onSave = setup();
    fireEvent.click(screen.getByRole("switch", { name: "Wednesday available" }));
    expect(within(screen.getByTestId("day-3")).getByLabelText("Wednesday range 1 from")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Monday available" }));
    fireEvent.click(screen.getByRole("button", { name: /Save week/ }));
    expect(onSave.mock.calls[0][0]).toEqual([{ weekday: 3, start: "09:00", end: "17:00" }]);
  });
  it("quick schedule fills Monday to Friday", () => {
    const onSave = setup([]);
    fireEvent.click(screen.getByRole("button", { name: /Weekdays 09:00/ }));
    fireEvent.click(screen.getByRole("button", { name: /Save week/ }));
    expect((onSave.mock.calls[0][0] as unknown[]).length).toBe(5);
  });
  it("explains an invalid range and blocks saving", () => {
    setup();
    fireEvent.change(screen.getByLabelText("Monday range 1 to"), { target: { value: "05:00" } });
    expect(screen.getByRole("alert").textContent).toMatch(/end time must be after/i);
    expect((screen.getByRole("button", { name: /Save week/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});
