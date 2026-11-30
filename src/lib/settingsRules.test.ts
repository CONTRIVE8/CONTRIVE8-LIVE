import { describe, it, expect } from "vitest";
import {
  ACCENTS, DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_GROUPS, canConfirmDelete, describeAuthError, normalizeAppearance, validateEmailChange, validatePasswordChange,
} from "./settingsRules";

describe("notification groups", () => {
  it("cover every key of the preferences exactly once, under the five requested headings", () => {
    expect(NOTIFICATION_GROUPS.map((g) => g.title)).toEqual(["Connections", "Social", "Messages", "SeedShorts", "Innovation"]);
    const keys = NOTIFICATION_GROUPS.flatMap((g) => g.items.map((i) => i.key)).sort();
    expect(keys).toEqual(Object.keys(DEFAULT_NOTIFICATION_PREFS).sort());
  });
});
describe("change email", () => {
  const ok = { currentEmail: "me@x.io", newEmail: "new@x.io", confirmEmail: "new@x.io", password: "secret", needsPassword: true };
  it("accepts a valid change", () => expect(validateEmailChange(ok)).toBeNull());
  it("refuses an empty, malformed, unchanged or unconfirmed address", () => {
    expect(validateEmailChange({ ...ok, newEmail: "" })).toMatch(/Enter your new email/);
    expect(validateEmailChange({ ...ok, newEmail: "nope", confirmEmail: "nope" })).toMatch(/valid email/);
    expect(validateEmailChange({ ...ok, newEmail: "ME@x.io", confirmEmail: "ME@x.io" })).toMatch(/already your email/);
    expect(validateEmailChange({ ...ok, confirmEmail: "other@x.io" })).toMatch(/don't match/);
  });
  it("needs the password only for people who have one", () => {
    expect(validateEmailChange({ ...ok, password: "" })).toMatch(/current password/);
    expect(validateEmailChange({ ...ok, password: "", needsPassword: false })).toBeNull();
  });
});
describe("change password", () => {
  it("accepts a good one", () => expect(validatePasswordChange({ current: "old-pass", next: "new-password", confirm: "new-password" })).toBeNull());
  it("checks each rule", () => {
    expect(validatePasswordChange({ current: "", next: "new-password", confirm: "new-password" })).toMatch(/current/);
    expect(validatePasswordChange({ current: "a", next: "short", confirm: "short" })).toMatch(/at least 8/);
    expect(validatePasswordChange({ current: "same-pass1", next: "same-pass1", confirm: "same-pass1" })).toMatch(/different/);
    expect(validatePasswordChange({ current: "old", next: "new-password", confirm: "new-passwor" })).toMatch(/don't match/);
  });
});
describe("delete confirmation", () => {
  it("needs exactly DELETE (not delete, not 'DELETE ME')", () => {
    expect(canConfirmDelete("DELETE")).toBe(true);
    expect(canConfirmDelete("  DELETE ")).toBe(true);
    expect(canConfirmDelete("delete")).toBe(false);
    expect(canConfirmDelete("DELETE ME")).toBe(false);
    expect(canConfirmDelete("")).toBe(false);
  });
});
describe("describeAuthError", () => {
  it("wrong current password", () => expect(describeAuthError({ message: "Invalid login credentials" })).toBe("Your current password is incorrect."));
  it("email taken", () => expect(describeAuthError({ message: "A user with this email address has already been registered" })).toMatch(/already used/));
  it("rate limit", () => expect(describeAuthError({ message: "For security purposes, you can only request this after 55 seconds" })).toMatch(/Too many/));
});
describe("normalizeAppearance", () => {
  it("fills gaps and rejects junk", () => {
    expect(normalizeAppearance(null)).toEqual({ theme: "dark", accent: "violet", density: "comfortable", animations: true });
    expect(normalizeAppearance({ theme: "dark", accent: "neon", density: "tiny", animations: "no" })).toEqual({ theme: "dark", accent: "violet", density: "comfortable", animations: true });
    expect(normalizeAppearance({ theme: "light", accent: "rose", density: "compact", animations: false })).toEqual({ theme: "light", accent: "rose", density: "compact", animations: false });
    expect(normalizeAppearance({ theme: "system" }).theme).toBe("dark");      // the app no longer follows the operating system
  });
  it("offers the five accents the database allows", () => expect(ACCENTS.map((a) => a.value)).toEqual(["violet", "blue", "emerald", "rose", "amber"]));
});
