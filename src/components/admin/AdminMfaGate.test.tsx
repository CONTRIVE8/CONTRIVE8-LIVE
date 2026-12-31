/* eslint-disable @typescript-eslint/no-explicit-any */
/** Admin MFA: the pure decision, and the gate that keeps the admin area closed until two-step verification is done. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ levels: vi.fn(), start: vi.fn(), factor: vi.fn(), verify: vi.fn(), log: vi.fn() }));
vi.mock("@/lib/adminMfa", async (orig) => ({
  ...(await orig<any>()),
  readMfaLevels: (...a: any[]) => h.levels(...a),
  startTotpEnrollment: (...a: any[]) => h.start(...a),
  firstVerifiedTotpFactorId: (...a: any[]) => h.factor(...a),
  verifyTotp: (...a: any[]) => h.verify(...a),
  logSecurityEvent: (...a: any[]) => h.log(...a),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ signOut: vi.fn() }) }));

import { decideMfaStep } from "@/lib/adminMfa";
import { AdminMfaGate } from "./AdminMfaGate";

describe("decideMfaStep", () => {
  it("opens only for a session that already completed MFA", () => {
    expect(decideMfaStep({ currentLevel: "aal2", nextLevel: "aal2", verifiedTotp: 1 })).toBe("allowed");
  });
  it("does not accept a stale AAL2 token after factor removal", () => {
    expect(decideMfaStep({ currentLevel: "aal2", nextLevel: "aal1", verifiedTotp: 0 })).toBe("enroll");
  });
  it("asks for a code when an authenticator is enrolled but this sign-in has not used it", () => {
    expect(decideMfaStep({ currentLevel: "aal1", nextLevel: "aal2", verifiedTotp: 1 })).toBe("challenge");
    expect(decideMfaStep({ currentLevel: "aal1", nextLevel: "aal1", verifiedTotp: 1 })).toBe("challenge");
  });
  it("forces enrolment when the admin has no authenticator yet (never a way around it)", () => {
    expect(decideMfaStep({ currentLevel: "aal1", nextLevel: "aal1", verifiedTotp: 0 })).toBe("enroll");
    expect(decideMfaStep({ currentLevel: null, nextLevel: null, verifiedTotp: 0 })).toBe("enroll");
  });
});

describe("AdminMfaGate", () => {
  beforeEach(() => {
    // jsdom has no layout or hit testing for the OTP password manager badge.
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    if (!document.elementFromPoint) document.elementFromPoint = () => null;
    for (const f of Object.values(h)) f.mockReset();
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("renders the admin area only after verification", async () => {
    h.levels.mockResolvedValue({ currentLevel: "aal2", nextLevel: "aal2", verifiedTotp: 1 });
    render(<AdminMfaGate><div>secret admin page</div></AdminMfaGate>);
    await waitFor(() => expect(screen.getByText("secret admin page")).toBeTruthy());
  });
  it("shows the code prompt, not the admin page, for a password-only session", async () => {
    h.levels.mockResolvedValue({ currentLevel: "aal1", nextLevel: "aal2", verifiedTotp: 1 });
    h.factor.mockResolvedValue("f1");
    render(<AdminMfaGate><div>secret admin page</div></AdminMfaGate>);
    await waitFor(() => expect(screen.getByText("Two-step verification")).toBeTruthy());
    expect(screen.queryByText("secret admin page")).toBeNull();
    expect(h.start).not.toHaveBeenCalled();
    expect(h.log).toHaveBeenCalledWith("admin_gate_blocked", { step: "challenge" });
  });
  it("walks a first-time admin through enrolment", async () => {
    h.levels.mockResolvedValue({ currentLevel: "aal1", nextLevel: "aal1", verifiedTotp: 0 });
    h.start.mockResolvedValue({ factorId: "f9", qrSvg: "<svg xmlns='http://www.w3.org/2000/svg'/>", secret: "ABCDEF234567" });
    render(<AdminMfaGate><div>secret admin page</div></AdminMfaGate>);
    await waitFor(() => expect(screen.getByText("Set up two-step verification")).toBeTruthy());
    expect(screen.getByText("ABCDEF234567")).toBeTruthy();
    expect(screen.queryByText("secret admin page")).toBeNull();
  });
  it("fails closed with a retry when the check itself fails", async () => {
    h.levels.mockRejectedValue(new Error("network"));
    render(<AdminMfaGate><div>secret admin page</div></AdminMfaGate>);
    await waitFor(() => expect(screen.getByText(/could not check your two-step verification/)).toBeTruthy());
    expect(screen.queryByText("secret admin page")).toBeNull();
  });
});
