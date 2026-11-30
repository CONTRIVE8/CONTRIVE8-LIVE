import { describe, expect, it } from "vitest";
import { validateRules } from "@/lib/mentorPlatform";
import { MAX_RANGES_PER_DAY, WEEK_ORDER, WORKDAYS, addRange, copyDay, removeRange, rulesForDay, sameHours, sameRules, setDayOn, updateRange } from "@/lib/weeklySchedule";

describe("weekly schedule helpers", () => {
  it("lists the week Monday first, and every day once", () => {
    expect([...WEEK_ORDER]).toEqual([1, 2, 3, 4, 5, 6, 0]);
  });
  it("turns a day on with a default range and off again without touching other days", () => {
    const start = [{ weekday: 1, start: "06:00", end: "23:00" }];
    const on = setDayOn(start, 2, true);
    expect(rulesForDay(on, 2)).toEqual([{ weekday: 2, start: "09:00", end: "17:00" }]);
    expect(rulesForDay(on, 1)).toEqual(start);
    expect(setDayOn(on, 2, true)).toBe(on);
    expect(setDayOn(on, 2, false)).toEqual(start);
  });
  it("copies one day to every other day, replacing theirs", () => {
    const rules = [{ weekday: 1, start: "06:00", end: "23:00" }, { weekday: 3, start: "10:00", end: "11:00" }];
    const out = copyDay(rules, 1, WEEK_ORDER);
    expect(WEEK_ORDER.every((d) => rulesForDay(out, d).length === 1 && rulesForDay(out, d)[0].start === "06:00")).toBe(true);
    expect(validateRules(out)).toBeNull();
  });
  it("copies multiple ranges and never duplicates the source day", () => {
    const rules = [{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "14:00", end: "18:00" }];
    const out = copyDay(rules, 1, [1, 2]);
    expect(rulesForDay(out, 1)).toHaveLength(2);
    expect(rulesForDay(out, 2)).toHaveLength(2);
  });
  it("adds a non-overlapping second range and stops at the per-day limit", () => {
    let r = setDayOn([], 1, true);
    r = addRange(r, 1);
    expect(rulesForDay(r, 1)).toHaveLength(2);
    expect(validateRules(r)).toBeNull();
    for (let i = 0; i < 10; i++) r = addRange(r, 1);
    expect(rulesForDay(r, 1).length).toBeLessThanOrEqual(MAX_RANGES_PER_DAY);
  });
  it("edits and removes a single range", () => {
    const r = sameHours([1]);
    const edited = updateRange(r, 1, 0, { end: "20:00" });
    expect(rulesForDay(edited, 1)[0].end).toBe("20:00");
    expect(removeRange(edited, 1, 0)).toEqual([]);
  });
  it("presets build a valid week", () => {
    expect(sameHours(WORKDAYS)).toHaveLength(5);
    expect(sameHours(WEEK_ORDER)).toHaveLength(7);
    expect(validateRules(sameHours(WEEK_ORDER))).toBeNull();
  });
  it("sameRules ignores order", () => {
    const a = sameHours([2, 1]); const b = sameHours([1, 2]);
    expect(sameRules(a, b)).toBe(true);
    expect(sameRules(a, sameHours([1]))).toBe(false);
  });
});
