import { describe, it, expect } from "vitest";
import { olderThanFilter, fromCursorFilter, oldestCursor, PAGE_SIZE } from "./messagePagination";

const c = { created_at: "2026-10-04T12:34:56.123456+00:00", id: "abc" };

describe("messagePagination", () => {
  it("builds an 'older than' filter with an id tie-breaker", () => {
    expect(olderThanFilter(c)).toBe(
      "created_at.lt.2026-10-04T12:34:56.123456+00:00,and(created_at.eq.2026-10-04T12:34:56.123456+00:00,id.lt.abc)",
    );
  });

  it("builds a 'from cursor onwards' filter that includes the cursor row", () => {
    expect(fromCursorFilter(c)).toBe(
      "created_at.gt.2026-10-04T12:34:56.123456+00:00,and(created_at.eq.2026-10-04T12:34:56.123456+00:00,id.gte.abc)",
    );
  });

  it("keeps microsecond precision (never goes through Date)", () => {
    expect(olderThanFilter(c)).toContain(".123456+");
  });

  it("takes the oldest row of a newest-first page as the next cursor", () => {
    const page = [
      { created_at: "t3", id: "3" },
      { created_at: "t2", id: "2" },
      { created_at: "t1", id: "1" },
    ];
    expect(oldestCursor(page)).toEqual({ created_at: "t1", id: "1" });
    expect(oldestCursor([])).toBeNull();
  });

  it("uses a page size that is a sensible chunk", () => {
    expect(PAGE_SIZE).toBeGreaterThanOrEqual(20);
  });
});
