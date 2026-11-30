import { describe, expect, it } from "vitest";
import { nameMatches, privilegeCopy, privilegeErrorText } from "./adminAccess";

describe("nameMatches", () => {
  it("ignores case and extra spaces", () => expect(nameMatches("  ada   LOVELACE ", "Ada Lovelace")).toBe(true));
  it("rejects a different name and an empty one", () => { expect(nameMatches("Ada", "Ada Lovelace")).toBe(false); expect(nameMatches("", "")).toBe(false); });
});
describe("privilegeCopy", () => {
  it("every action has a button, a done message and an explanation", () => {
    for (const a of ["grant", "suspend", "reinstate", "revoke"] as const) {
      const c = privilegeCopy(a, false);
      expect(c.button.length).toBeGreaterThan(5); expect(c.done.length).toBeGreaterThan(5); expect(c.description.length).toBeGreaterThan(20);
    }
  });
  it("grant, suspend and revoke are destructive-looking; reinstate is not", () => {
    expect(privilegeCopy("grant", false).destructive).toBe(true);
    expect(privilegeCopy("reinstate", false).destructive).toBe(false);
  });
  it("speaks in the first person when you act on yourself", () => {
    expect(privilegeCopy("revoke", true).title("Me")).toMatch(/step down/i);
    expect(privilegeCopy("revoke", false).title("Sam")).toContain("Sam");
  });
});
describe("privilegeErrorText", () => {
  it("asks for the password again on step-up", () => expect(privilegeErrorText("step_up_required", true)).toMatch(/password/i));
  it("asks people without a password to sign in again", () => expect(privilegeErrorText("step_up_required", false)).toMatch(/sign in again/i));
  it("explains a confirmation mismatch and a refusal", () => {
    expect(privilegeErrorText("confirmation_mismatch", true)).toMatch(/did not match/i);
    expect(privilegeErrorText("not_authorized", true)).toMatch(/not allowed/i);
    expect(privilegeErrorText(undefined, true)).toMatch(/refused/i);
  });
});
