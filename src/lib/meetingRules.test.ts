import { describe, expect, it } from "vitest";
import { FINAL_MS, GRACE_MS, REMINDER_MS, clockLabel, clockNotice, formatCountdown, gridClass, sessionClock, spotlightId } from "./meetingRules";

const S = "2026-11-01T10:00:00.000Z", E30 = "2026-11-01T10:30:00.000Z";
const at = (iso: string, plusMs = 0) => new Date(iso).getTime() + plusMs;

describe("sessionClock", () => {
  it("is 'early' before the start, with the time until it", () => {
    const c = sessionClock(S, E30, at(S, -120_000)); expect(c.phase).toBe("early"); expect(c.untilStartMs).toBe(120_000); expect(clockLabel(c)).toBe("Starts in 2:00");
  });
  it("runs, then reminds at 5 minutes, then the final minute", () => {
    expect(sessionClock(S, E30, at(E30, -(REMINDER_MS + 1000))).phase).toBe("running");
    expect(sessionClock(S, E30, at(E30, -REMINDER_MS)).phase).toBe("reminder");
    expect(sessionClock(S, E30, at(E30, -(FINAL_MS + 1000))).phase).toBe("reminder");
    expect(sessionClock(S, E30, at(E30, -FINAL_MS)).phase).toBe("final");
    expect(sessionClock(S, E30, at(E30, -1000)).phase).toBe("final");
  });
  it("after the scheduled end it is 'over' for the grace period, then 'closing'", () => {
    const over = sessionClock(S, E30, at(E30, 60_000)); expect(over.phase).toBe("over"); expect(over.overByMs).toBe(60_000); expect(clockLabel(over)).toMatch(/Time is up/);
    expect(sessionClock(S, E30, at(E30, GRACE_MS)).phase).toBe("over");
    expect(sessionClock(S, E30, at(E30, GRACE_MS + 1000)).phase).toBe("closing");
  });
  it("the time left is worked out from the stored end time, so it does not depend on when the page opened", () => {
    const now = at(S, 10 * 60_000);
    expect(sessionClock(S, E30, now).remainingMs).toBe(20 * 60_000);
    expect(sessionClock(S, E30, now).remainingMs).toBe(sessionClock(S, E30, now).remainingMs);
  });
  it("progress goes from 0 to 1 and stays inside", () => {
    expect(sessionClock(S, E30, at(S, -5000)).progress).toBe(0); expect(sessionClock(S, E30, at(S, 15 * 60_000)).progress).toBeCloseTo(0.5); expect(sessionClock(S, E30, at(E30, 99_000)).progress).toBe(1);
  });
  it("different booked lengths give different end times", () => {
    const E60 = "2026-11-01T11:00:00.000Z"; const now = at(S, 20 * 60_000);
    expect(sessionClock(S, E30, now).remainingMs).toBe(10 * 60_000); expect(sessionClock(S, E60, now).remainingMs).toBe(40 * 60_000);
  });
  it("bad timestamps do not crash", () => { expect(sessionClock("nope", "nope", 0).phase).toBe("running"); });
});

describe("formatCountdown / notices", () => {
  it("formats minutes and hours and never goes negative", () => {
    expect(formatCountdown(65_000)).toBe("1:05"); expect(formatCountdown(3_725_000)).toBe("1:02:05"); expect(formatCountdown(-5000)).toBe("0:00"); expect(formatCountdown(59_001)).toBe("1:00");
  });
  it("only the three cue phases have a notice, so nothing nags during a normal session", () => {
    expect(clockNotice("running")).toBeNull(); expect(clockNotice("early")).toBeNull(); expect(clockNotice("closing")).toBeNull();
    expect(clockNotice("reminder")?.title).toMatch(/5 minutes/); expect(clockNotice("final")?.title).toMatch(/1 minute/); expect(clockNotice("over")?.title).toMatch(/over/i);
  });
});

describe("gridClass", () => {
  it("one, two, three-four, five-six, many", () => {
    expect(gridClass(1)).toBe("grid-cols-1"); expect(gridClass(2)).toContain("md:grid-cols-2"); expect(gridClass(4)).toContain("sm:grid-cols-2");
    expect(gridClass(6)).toContain("lg:grid-cols-3"); expect(gridClass(12)).toContain("xl:grid-cols-4");
  });
});

describe("spotlightId", () => {
  const t = (id: string, o: Partial<{ isLocal: boolean; sharingScreen: boolean; speaking: boolean }> = {}) => ({ id, isLocal: false, sharingScreen: false, speaking: false, ...o });
  it("a shared screen wins", () => { expect(spotlightId([t("me", { isLocal: true }), t("a", { speaking: true }), t("b", { sharingScreen: true })])).toBe("b"); });
  it("then someone else who is speaking", () => { expect(spotlightId([t("me", { isLocal: true, speaking: true }), t("a"), t("b", { speaking: true })])).toBe("b"); });
  it("then the first other person, and you only when you are alone", () => {
    expect(spotlightId([t("me", { isLocal: true }), t("a")])).toBe("a"); expect(spotlightId([t("me", { isLocal: true })])).toBe("me"); expect(spotlightId([])).toBeNull();
  });
});
