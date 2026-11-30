import { describe, it, expect } from "vitest";
import { dayLabel, startsNewDay, isSameDay } from "./messageDates";

// Built from local-time parts so the tests don't depend on the machine's timezone.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();
const NOW = new Date(2026, 9, 4, 15); // 4 Oct 2026, 15:00 local

describe("dayLabel", () => {
  it("says Today and Yesterday", () => {
    expect(dayLabel(at(2026, 10, 4, 1), NOW)).toBe("Today");
    expect(dayLabel(at(2026, 10, 4, 23), NOW)).toBe("Today");
    expect(dayLabel(at(2026, 10, 3, 23), NOW)).toBe("Yesterday");
  });

  it("handles month boundaries for Yesterday", () => {
    expect(dayLabel(at(2026, 9, 30), new Date(2026, 9, 1, 9))).toBe("Yesterday");
  });

  it("shows weekday + date within the current year", () => {
    expect(dayLabel(at(2026, 8, 12), NOW)).toMatch(/Wed/);
    expect(dayLabel(at(2026, 8, 12), NOW)).toMatch(/12 Aug/);
  });

  it("includes the year for older years", () => {
    expect(dayLabel(at(2025, 3, 5), NOW)).toMatch(/5 Mar 2025/);
  });
});

describe("startsNewDay", () => {
  it("is true for the first message", () => {
    expect(startsNewDay(undefined, at(2026, 10, 4))).toBe(true);
  });
  it("is false for two messages on the same day, true across midnight", () => {
    expect(startsNewDay(at(2026, 10, 4, 9), at(2026, 10, 4, 21))).toBe(false);
    expect(startsNewDay(at(2026, 10, 3, 23), at(2026, 10, 4, 0))).toBe(true);
  });
  it("isSameDay compares calendar days, not 24h windows", () => {
    expect(isSameDay(new Date(2026, 9, 3, 23, 59), new Date(2026, 9, 4, 0, 1))).toBe(false);
  });
});
