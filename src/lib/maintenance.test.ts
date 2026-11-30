import { describe, expect, it } from "vitest";
import { DEFAULT_MAINTENANCE_TEXT, isMaintenanceError, maintenanceText } from "./maintenance";

describe("isMaintenanceError", () => {
  it("recognises the SQLSTATE, the hint and the detail", () => {
    expect(isMaintenanceError({ code: "MT001", message: "x" })).toBe(true);
    expect(isMaintenanceError({ hint: "maintenance_mode" })).toBe(true);
    expect(isMaintenanceError({ details: "maintenance_mode" })).toBe(true);
  });
  it("is false for other errors and for non-objects", () => {
    expect(isMaintenanceError({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMaintenanceError(null)).toBe(false);
    expect(isMaintenanceError("maintenance_mode")).toBe(false);
  });
});
describe("maintenanceText", () => {
  it("shows the admin's own message", () => expect(maintenanceText({ code: "MT001", message: "Back at 6pm" })).toBe("Back at 6pm"));
  it("falls back to the default", () => { expect(maintenanceText({ code: "MT001" })).toBe(DEFAULT_MAINTENANCE_TEXT); expect(maintenanceText(undefined)).toBe(DEFAULT_MAINTENANCE_TEXT); });
  it("uses only the first line", () => expect(maintenanceText({ message: "Soon\nCONTEXT: x" })).toBe("Soon"));
});
