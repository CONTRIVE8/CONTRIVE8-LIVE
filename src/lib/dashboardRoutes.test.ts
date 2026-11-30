import { describe, it, expect } from "vitest";
import { safePostAuthPath } from "./dashboardRoutes";

describe("safePostAuthPath: where someone lands right after signing in", () => {
  it("an ordinary user who once tried /admin signed out lands on their dashboard, not Access Denied", () => {
    expect(safePostAuthPath("/admin", "student")).toBe("/dashboard");
    expect(safePostAuthPath("/admin/users?x=1", "innovator")).toBe("/dashboard");
    expect(safePostAuthPath("/admin", "mentor")).toBe("/dashboard/mentor");
  });
  it("an admin may return to an admin page", () => {
    expect(safePostAuthPath("/admin/users", "admin")).toBe("/admin/users");
  });
  it("an admin is never sent into the member dashboard", () => {
    expect(safePostAuthPath("/dashboard/messages", "admin")).toBe("/admin");
  });
  it("members return to the page they wanted, with its query and hash", () => {
    expect(safePostAuthPath("/dashboard/learning/c/1?step=2#top", "student")).toBe("/dashboard/learning/c/1?step=2#top");
  });
  it("no destination means their own home", () => {
    expect(safePostAuthPath(undefined, "mentor")).toBe("/dashboard/mentor");
    expect(safePostAuthPath(null, null)).toBe("/dashboard");
    expect(safePostAuthPath(undefined, "admin")).toBe("/admin");
  });
  it("refuses addresses that are off-site or would loop", () => {
    for (const bad of ["https://evil.example", "//evil.example", "/\\evil", "/auth", "/unauthorized", "/onboarding", "/"]) {
      expect(safePostAuthPath(bad, "student"), bad).toBe("/dashboard");
    }
  });
});
