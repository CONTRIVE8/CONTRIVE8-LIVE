import { describe, expect, it } from "vitest";
import { SESSION_STATUS, SLOT_REASON_TEXT, describeOverride, friendlyError, groupSlotsByDay, monthGrid, monthRange } from "./mentorPlatform";

describe("booking helpers", () => {
  it("a pending request is labelled Pending and a declined one Rejected (never shown as confirmed)", () => {
    expect(SESSION_STATUS.requested.label).toBe("Pending");
    expect(SESSION_STATUS.declined.label).toBe("Rejected");
    expect(SESSION_STATUS.confirmed.label).toBe("Confirmed");
    expect(SESSION_STATUS.requested.label).not.toBe(SESSION_STATUS.confirmed.label);
  });
  it("every reason the server can give for no times has a clear explanation", () => {
    for (const r of ["own", "not_accepting", "unavailable", "no_hours", "none_in_range"] as const) {
      expect(SLOT_REASON_TEXT[r].title.length).toBeGreaterThan(3);
      expect(SLOT_REASON_TEXT[r].body.length).toBeGreaterThan(10);
    }
  });
  it("monthGrid pads to whole weeks, Sunday first, with every day once", () => {
    const weeks = monthGrid(2026, 9);               // October 2026 starts on a Thursday
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0].slice(0, 4).every((d) => d === null)).toBe(true);
    expect(weeks[0][4]?.getDate()).toBe(1);
    const days = weeks.flat().filter(Boolean) as Date[];
    expect(days.length).toBe(31);
    expect(new Set(days.map((d) => d.getDate())).size).toBe(31);
  });
  it("monthRange never asks for more than the server's 31 days, for any month", () => {
    for (let y = 2026; y <= 2028; y++) for (let m = 0; m < 12; m++) {
      const r = monthRange(y, m);
      const days = (Date.parse(r.to) - Date.parse(r.from)) / 86400000;
      expect(days, `${y}-${m + 1}`).toBeLessThanOrEqual(31);
      expect(days).toBeGreaterThanOrEqual(28);
    }
    expect(monthRange(2026, 10)).toEqual({ from: "2026-10-31", to: "2026-12-01" });   // 30-day month: padded both sides
    expect(monthRange(2026, 9)).toEqual({ from: "2026-09-30", to: "2026-10-31" });    // 31-day month: end padding dropped
  });
  it("describeOverride reads naturally", () => {
    expect(describeOverride({ kind: "block", from_date: "2026-11-02", to_date: "2026-11-02", start: null, end: null })).toBe("Time off · 2026-11-02 (all day)");
    expect(describeOverride({ kind: "block", from_date: "2026-11-02", to_date: "2026-11-04", start: null, end: null })).toBe("Time off · 2026-11-02 to 2026-11-04 (all day)");
    expect(describeOverride({ kind: "extra", from_date: "2026-11-07", to_date: "2026-11-07", start: "10:00", end: "11:00" })).toBe("Extra hours · 2026-11-07 10:00-11:00");
  });
  it("slots group by the viewer's own calendar day", () => {
    const g = groupSlotsByDay(["2026-11-02T23:30:00Z", "2026-11-03T00:30:00Z"], "Asia/Kolkata");   // +05:30: both fall on the 3rd
    expect(g).toHaveLength(1);
    expect(g[0].day).toBe("2026-11-03");
    expect(groupSlotsByDay(["2026-11-02T23:30:00Z", "2026-11-03T00:30:00Z"], "UTC")).toHaveLength(2);
  });
  it("a taken slot is explained in plain words, never as a database error", () => {
    expect(friendlyError({ message: 'conflicting key value violates exclusion constraint "mentor_sessions_no_overlap"' })).toMatch(/just taken/i);
    expect(friendlyError({ message: "That time is no longer available. Please pick another slot." })).toMatch(/no longer available/);
  });
});
