import { describe, it, expect } from "vitest";
import { primaryRole, baseRoleOf, pageCount, rangeLabel, reasonOk, checkWeights, weightShare, sanitizeSearch, computeEvolution, newSendKey, startOfDay, endOfDayExclusive, actionLabel } from "./adminUtils";
import { isRegistrationClosedError, shouldShowMaintenance } from "./platformStatus";
import { DEFAULT_VALIDATION_WEIGHTS, parseValidationWeights, weightedScore } from "../../supabase/functions/_shared/aiMath";

describe("roles", () => {
  it("admin outranks mentor outranks the everyday role", () => {
    expect(primaryRole(["student", "mentor", "admin"])).toBe("admin");
    expect(primaryRole(["investor", "mentor"])).toBe("mentor");
    expect(primaryRole(["startup"])).toBe("startup");
    expect(primaryRole([])).toBe("student");
    expect(primaryRole(null)).toBe("student");
  });
  it("baseRoleOf ignores mentor and admin", () => {
    expect(baseRoleOf(["admin", "mentor", "innovator"])).toBe("innovator");
    expect(baseRoleOf(["admin"])).toBe("student");
  });
});

describe("paging and reasons", () => {
  it("counts pages", () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(20)).toBe(1);
    expect(pageCount(21)).toBe(2);
    expect(rangeLabel(133, 20, 20)).toBe("Showing 21-40 of 133");
    expect(rangeLabel(0, 0, 0)).toBe("No results");
  });
  it("requires a real reason", () => {
    expect(reasonOk("  ")).toBe(false);
    expect(reasonOk("ab")).toBe(false);
    expect(reasonOk(" spam ")).toBe(true);
    expect(reasonOk(null)).toBe(false);
  });
});

describe("AI weights", () => {
  it("accepts whole numbers 0-100 with a positive total", () => {
    expect(checkWeights({ a: 40, b: 30, c: 20, d: 10 })).toEqual({ ok: true, total: 100 });
    expect(checkWeights({ a: "5", b: 0 }).ok).toBe(true);
  });
  it("rejects bad values", () => {
    expect(checkWeights({ a: 0, b: 0 }).ok).toBe(false);
    expect(checkWeights({ a: -1, b: 5 }).ok).toBe(false);
    expect(checkWeights({ a: 101 }).ok).toBe(false);
    expect(checkWeights({ a: 1.5 }).ok).toBe(false);
    expect(checkWeights({ a: "" }).ok).toBe(false);
    expect(checkWeights({ a: "x" }).ok).toBe(false);
  });
  it("shows the real share", () => {
    expect(weightShare(30, 120)).toBe(25);
    expect(weightShare(5, 0)).toBe(0);
  });
  it("scores with saved weights", () => {
    const parts = { demand: 100, feasibility: 0, innovation: 0, scalability: 0 };
    expect(weightedScore(parts, DEFAULT_VALIDATION_WEIGHTS)).toBe(40);
    expect(weightedScore(parts, { demand: 1, feasibility: 0, innovation: 0, scalability: 0 })).toBe(100);
    expect(weightedScore(parts, { demand: 4, feasibility: 3, innovation: 2, scalability: 1 })).toBe(40);
    expect(weightedScore(parts, { demand: 0, feasibility: 0, innovation: 0, scalability: 0 })).toBe(0);
  });
  it("falls back to defaults for unusable saved weights", () => {
    expect(parseValidationWeights(null)).toEqual(DEFAULT_VALIDATION_WEIGHTS);
    expect(parseValidationWeights({ demand: 1 })).toEqual(DEFAULT_VALIDATION_WEIGHTS);
    expect(parseValidationWeights({ demand: 0, feasibility: 0, innovation: 0, scalability: 0 })).toEqual(DEFAULT_VALIDATION_WEIGHTS);
    expect(parseValidationWeights({ demand: 50, feasibility: 50, innovation: 0, scalability: 0 }).demand).toBe(50);
  });
});

describe("helpers", () => {
  it("sanitizes search text", () => {
    expect(sanitizeSearch("a,b(c)%*\"'")).toBe("a b c");
    expect(sanitizeSearch("x".repeat(200)).length).toBe(80);
  });
  it("makes unique send keys", () => {
    expect(newSendKey()).not.toBe(newSendKey());
  });
  it("date range edges", () => {
    expect(startOfDay("")).toBeUndefined();
    const start = new Date(startOfDay("2026-01-31") as string).getTime();
    const end = new Date(endOfDayExclusive("2026-01-31") as string).getTime();
    expect(end).toBeGreaterThan(start);
    expect(end - start).toBeGreaterThanOrEqual(23 * 3600000);
    expect(end - start).toBeLessThanOrEqual(25 * 3600000);
    expect(endOfDayExclusive("nope")).toBeUndefined();
  });
  it("labels unknown actions without crashing", () => {
    expect(actionLabel("role.changed")).toBe("Role changed");
    expect(typeof actionLabel("something.new")).toBe("string");
  });
  it("computes idea evolution only from scored multi-version ideas", () => {
    const out = computeEvolution([
      { workspace_id: "a", version: 2, score: 70 }, { workspace_id: "a", version: 1, score: 50 },
      { workspace_id: "b", version: 1, score: 60 },
      { workspace_id: "c", version: 1, score: 80 }, { workspace_id: "c", version: 2, score: null }, { workspace_id: "c", version: 3, score: 60 },
    ]);
    expect(out.map((e) => [e.id, e.delta])).toEqual([["a", 20], ["c", -20]]);
  });
});

describe("platform status", () => {
  it("recognises closed registration", () => {
    expect(isRegistrationClosedError("registrations_closed: nope")).toBe(true);
    expect(isRegistrationClosedError("Database error saving new user")).toBe(true);
    expect(isRegistrationClosedError("Invalid login")).toBe(false);
  });
  it("maintenance spares admins and the sign-in page", () => {
    const on = { maintenance_mode: true };
    expect(shouldShowMaintenance(on, false, "/dashboard")).toBe(true);
    expect(shouldShowMaintenance(on, true, "/dashboard")).toBe(false);
    expect(shouldShowMaintenance(on, false, "/auth")).toBe(false);
    expect(shouldShowMaintenance({ maintenance_mode: false }, false, "/dashboard")).toBe(false);
    expect(shouldShowMaintenance(undefined, false, "/dashboard")).toBe(false);
  });
});
