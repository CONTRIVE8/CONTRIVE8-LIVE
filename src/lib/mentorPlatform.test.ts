import { describe, expect, it } from "vitest";
import {
  checkResourceFile, dayKey, friendlyError, groupSlotsByDay, initials, openStatus, parseLinks, ratingText, relativeStart,
  resourceStoragePath, sortRules, validateRules, formatBytes, RESOURCE_MAX_BYTES,
} from "@/lib/mentorPlatform";

describe("ratings are never invented", () => {
  it("shows 'No reviews yet' without reviews", () => {
    expect(ratingText(null, 0)).toBe("No reviews yet");
    expect(ratingText(0, 0)).toBe("No reviews yet");
    expect(ratingText(5, 0)).toBe("No reviews yet");
  });
  it("shows the average and count when there are reviews", () => {
    expect(ratingText(4.75, 4)).toBe("4.8 (4 reviews)");
    expect(ratingText(5, 1)).toBe("5.0 (1 review)");
  });
});

describe("open status", () => {
  const base = { accepts_guidance: true, accepts_mentees: true, bookable: true, availability: "available" };
  it("lists what the mentor accepts", () => {
    expect(openStatus(base)).toEqual({ label: "Open for guidance, new mentees, bookings", open: true });
    expect(openStatus({ ...base, accepts_mentees: false, bookable: false })).toEqual({ label: "Open for guidance", open: true });
  });
  it("says so plainly when closed", () => {
    expect(openStatus({ ...base, accepts_guidance: false, accepts_mentees: false, bookable: false }).open).toBe(false);
    expect(openStatus({ ...base, availability: "unavailable" })).toEqual({ label: "Not available right now", open: false });
  });
});

describe("availability editor checks (mirror the server)", () => {
  it("accepts valid, non-overlapping ranges", () => {
    expect(validateRules([{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "13:00", end: "17:00" }, { weekday: 2, start: "09:00", end: "10:00" }])).toBeNull();
  });
  it("rejects overlaps on the same day but not across days", () => {
    expect(validateRules([{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 1, start: "11:00", end: "13:00" }])).toMatch(/overlap/);
    expect(validateRules([{ weekday: 1, start: "09:00", end: "12:00" }, { weekday: 2, start: "11:00", end: "13:00" }])).toBeNull();
  });
  it("allows back-to-back ranges", () => {
    expect(validateRules([{ weekday: 3, start: "09:00", end: "10:00" }, { weekday: 3, start: "10:00", end: "11:00" }])).toBeNull();
  });
  it("rejects an end before the start, and bad times", () => {
    expect(validateRules([{ weekday: 1, start: "12:00", end: "09:00" }])).toMatch(/after the start/);
    expect(validateRules([{ weekday: 1, start: "9am", end: "10:00" }])).toMatch(/09:30/);
    expect(validateRules([{ weekday: 1, start: "09:00", end: "25:00" }])).toMatch(/09:30/);
  });
  it("accepts 24:00 as the end of the day and caps the number of ranges", () => {
    expect(validateRules([{ weekday: 1, start: "20:00", end: "24:00" }])).toBeNull();
    expect(validateRules(Array.from({ length: 29 }, (_, i) => ({ weekday: i % 7, start: "00:00", end: "00:01" })))).toMatch(/28/);
  });
  it("sorts by day then start", () => {
    expect(sortRules([{ weekday: 2, start: "09:00", end: "10:00" }, { weekday: 1, start: "14:00", end: "15:00" }, { weekday: 1, start: "09:00", end: "10:00" }].map((r) => ({ ...r }))).map((r) => `${r.weekday}${r.start}`)).toEqual(["109:00", "114:00", "209:00"]);
  });
});

describe("slots are grouped by the viewer's own calendar day", () => {
  it("splits at local midnight, not UTC midnight", () => {
    // 23:30 UTC and 00:30 UTC are the same day in UTC but different days in Kolkata (UTC+5:30)
    const slots = ["2026-03-01T18:00:00Z", "2026-03-01T19:00:00Z"]; // 23:30 and 00:30 (next day) in Kolkata
    expect(groupSlotsByDay(slots, "Asia/Kolkata").map((d) => d.day)).toEqual(["2026-03-01", "2026-03-02"]);
    expect(groupSlotsByDay(slots, "UTC").map((d) => d.day)).toEqual(["2026-03-01"]);
  });
  it("handles a daylight-saving change (a 24h day is not assumed)", () => {
    // US spring forward: 2026-03-08 02:00 -> 03:00 in New York
    expect(dayKey("2026-03-08T04:59:00Z", "America/New_York")).toBe("2026-03-07");
    expect(dayKey("2026-03-08T05:00:00Z", "America/New_York")).toBe("2026-03-08");
    expect(dayKey("2026-03-09T03:59:00Z", "America/New_York")).toBe("2026-03-08");
    expect(dayKey("2026-03-09T04:00:00Z", "America/New_York")).toBe("2026-03-09");
  });
  it("sorts slots", () => {
    expect(groupSlotsByDay(["2026-03-01T12:00:00Z", "2026-03-01T10:00:00Z"], "UTC")[0].slots).toEqual(["2026-03-01T10:00:00Z", "2026-03-01T12:00:00Z"]);
  });
});

describe("relative start", () => {
  const now = new Date("2026-03-01T10:00:00Z");
  it("describes the time to go", () => {
    expect(relativeStart("2026-03-01T10:20:00Z", now)).toBe("in 20 min");
    expect(relativeStart("2026-03-01T13:00:00Z", now)).toBe("in 3 h");
    expect(relativeStart("2026-03-04T10:00:00Z", now)).toBe("in 3 days");
    expect(relativeStart("2026-03-01T09:50:00Z", now)).toBe("starting now");
    expect(relativeStart("2026-03-01T07:00:00Z", now)).toBe("started");
  });
});

describe("resource uploads", () => {
  it("accepts a normal PDF and rejects the wrong type, empty and oversize files", () => {
    expect(checkResourceFile({ name: "a.pdf", type: "application/pdf", size: 1000 })).toBeNull();
    expect(checkResourceFile({ name: "a.exe", type: "application/x-msdownload", size: 1000 })).toMatch(/isn't supported/);
    expect(checkResourceFile({ name: "a.pdf", type: "application/pdf", size: 0 })).toMatch(/empty/);
    expect(checkResourceFile({ name: "a.pdf", type: "application/pdf", size: RESOURCE_MAX_BYTES + 1 })).toMatch(/20 MB/);
    expect(checkResourceFile({ name: "a.pdf", type: "application/pdf", size: RESOURCE_MAX_BYTES })).toBeNull();
  });
  it("storage paths start with the owner's id (the storage policy checks that folder) and are cleaned", () => {
    const p = resourceStoragePath("user-123", "../My Résumé (final).pdf", "ab12");
    expect(p.startsWith("user-123/ab12-")).toBe(true);
    expect(p).not.toContain("..");
    expect(p).not.toMatch(/[ ()é]/);
    expect(p.split("/")).toHaveLength(2);
  });
  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});

describe("request links", () => {
  it("keeps up to five http(s) links and reports the rest", () => {
    const r = parseLinks("https://a.com, http://b.com ftp://c.com javascript:alert(1) https://d.com");
    expect(r.links).toEqual(["https://a.com", "http://b.com", "https://d.com"]);
    expect(r.invalid).toEqual(["ftp://c.com", "javascript:alert(1)"]);
    expect(parseLinks("https://1.com https://2.com https://3.com https://4.com https://5.com https://6.com").invalid).toEqual(["https://6.com"]);
  });
});

describe("friendly errors", () => {
  it("passes the database's plain-English refusals through", () => {
    expect(friendlyError(new Error("That time is no longer available. Please pick another slot."))).toBe("That time is no longer available. Please pick another slot.");
  });
  it("hides technical failures", () => {
    expect(friendlyError(new Error('permission denied for table mentors'))).toBe("You don't have permission to do that.");
    expect(friendlyError(new Error('relation "mentor_x" does not exist'))).toMatch(/try again/i);
    expect(friendlyError(new Error("TypeError: Failed to fetch"))).toMatch(/connection/);
    expect(friendlyError(undefined)).toMatch(/try again/i);
  });
  it("explains a double-booking", () => {
    expect(friendlyError(new Error('conflicting key value violates exclusion constraint "mentor_sessions_no_overlap"'))).toMatch(/just taken/);
  });
});

describe("initials", () => {
  it("takes the first letters", () => {
    expect(initials("Asha Rao Kulkarni")).toBe("AR");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});
