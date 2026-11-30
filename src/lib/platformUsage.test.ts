import { describe, expect, it } from "vitest";
import { confirmationNeeded, costOf, customRange, fmtMoney, fmtMs, fmtNum, fmtPct, fmtBucket, presetRange, sourceLabel, fmtWindow } from "./platformUsage";

describe("usage display helpers", () => {
  it("shows unavailable as a dash, never as zero", () => {
    expect(fmtNum(null)).toBe("—"); expect(fmtNum(undefined)).toBe("—"); expect(fmtNum(0)).toBe("0");
    expect(fmtPct(null)).toBe("—"); expect(fmtPct(0)).toBe("0%"); expect(fmtMs(null)).toBe("—"); expect(fmtMs(0)).toBe("0 ms");
    expect(fmtMoney(null, "USD")).toBe("—"); expect(fmtMoney(0.00155, null)).toBe("—"); expect(fmtMoney(0, "USD")).toBe("USD 0.00");
  });
  it("formats numbers, durations and money", () => {
    expect(fmtNum(1234567)).toBe("1,234,567"); expect(fmtMs(250)).toBe("250 ms"); expect(fmtMs(2500)).toBe("2.5 s");
    expect(fmtMoney(0.00155, "USD")).toBe("USD 0.00155"); expect(fmtMoney(12.5, "USD")).toBe("USD 12.5");
    expect(fmtWindow(3600)).toBe("1 h"); expect(fmtWindow(90)).toBe("90 s"); expect(fmtWindow(600)).toBe("10 min");
  });
  it("labels the source of a token count honestly", () => {
    expect(sourceLabel("provider")).toBe("Provider-reported"); expect(sourceLabel("estimated")).toBe("Estimated"); expect(sourceLabel(null)).toBe("Unavailable");
  });
  it("only shows a total cost when exactly one currency is involved", () => {
    expect(costOf({ estimated_cost: null, cost_currencies: [] }).value).toBeNull();
    expect(costOf({ estimated_cost: 1.5, cost_currencies: ["USD"] })).toMatchObject({ value: 1.5, currency: "USD", note: null });
    expect(costOf({ estimated_cost: 1.5, cost_currencies: ["USD", "EUR"] }).value).toBeNull();
    expect(costOf({ estimated_cost: 0, cost_currencies: ["USD"] }).value).toBe(0);   // a real zero is a zero
  });
  it("builds UTC ranges and rejects bad custom ones", () => {
    const r = presetRange("24h", Date.parse("2026-10-31T10:00:00Z"));
    expect(r).toEqual({ from: "2026-10-30T10:00:00.000Z", to: "2026-10-31T10:00:00.000Z" });
    expect(customRange("2026-10-01", "2026-10-03").range).toEqual({ from: "2026-10-01T00:00:00.000Z", to: "2026-10-04T00:00:00.000Z" });
    expect(customRange("2026-10-05", "2026-10-03").error).toMatch(/before the start/);
    expect(customRange("2026-01-01", "2026-12-31").error).toMatch(/92 days/);
    expect(customRange("", "2026-10-03").error).toMatch(/both dates/);
  });
  it("labels chart buckets", () => {
    expect(fmtBucket("2026-10-31T09:00:00", "hour")).toBe("10-31 09:00"); expect(fmtBucket("2026-10-31T00:00:00", "day")).toBe("10-31");
  });
  it("recognises the database asking for confirmation", () => {
    expect(confirmationNeeded(new Error("confirmation_required: This change is high impact (removing the daily quota). Confirm to continue."))).toMatch(/high impact/);
    expect(confirmationNeeded(new Error("Maximum requests must be between 1 and 100000"))).toBeNull();
  });
});
