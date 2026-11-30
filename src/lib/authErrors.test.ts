import { describe, it, expect } from "vitest";
import { friendlyAuthError, readAuthLinkProblem, WEAK_PASSWORD_MESSAGE, isWeakPasswordError } from "./authErrors";

describe("friendlyAuthError", () => {
  it("rejects compromised passwords without saying why", () => {
    const e = { code: "weak_password", message: "Password is known to be weak and easy to guess, please choose a different one." };
    expect(isWeakPasswordError(e)).toBe(true);
    expect(friendlyAuthError(e)).toBe(WEAK_PASSWORD_MESSAGE);
    expect(WEAK_PASSWORD_MESSAGE).not.toMatch(/breach database|pwned|haveibeenpwned|list/i);
  });
  it("maps the common cases", () => {
    expect(friendlyAuthError({ code: "email_not_confirmed", message: "Email not confirmed" })).toMatch(/verify your email/i);
    expect(friendlyAuthError({ code: "over_email_send_rate_limit", message: "x", status: 429 })).toMatch(/Too many emails/);
    expect(friendlyAuthError({ message: "Invalid login credentials" })).toMatch(/Invalid email or password/);
    expect(friendlyAuthError({ code: "otp_expired", message: "Email link is invalid or has expired" })).toMatch(/expired/);
  });
});
describe("readAuthLinkProblem", () => {
  it("reads an expired link from the address", () => {
    expect(readAuthLinkProblem("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid", "")?.code).toBe("otp_expired");
    expect(readAuthLinkProblem("", "?error=access_denied")?.code).toBe("link_error");
    expect(readAuthLinkProblem("", "")).toBeNull();
  });
});
