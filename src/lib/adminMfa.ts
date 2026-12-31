import { supabase } from "@/integrations/supabase/client";

/**
 * Admin multi-factor authentication (TOTP, via Supabase Auth).
 *  - the browser only decides which screen to show; the DATABASE enforces it: has_role('admin') is false for a session that has not
 *    completed MFA (AAL2), see migration 20261122110000.
 */
export type MfaStep = "allowed" | "challenge" | "enroll";

export interface MfaLevels {
  currentLevel: string | null;
  nextLevel: string | null;
  /** number of VERIFIED authenticator-app factors on the account */
  verifiedTotp: number;
}

/** Pure decision: what an admin must do before the admin area opens. */
export function decideMfaStep(l: MfaLevels): MfaStep {
  // AAL2 with nextLevel AAL1 is a stale token after factor removal. Require a live verified TOTP factor as well.
  if (l.currentLevel === "aal2" && l.nextLevel === "aal2" && l.verifiedTotp > 0) return "allowed";
  if (l.verifiedTotp > 0) return "challenge";
  return "enroll";
}

export async function readMfaLevels(): Promise<MfaLevels> {
  const [aal, factors] = await Promise.all([supabase.auth.mfa.getAuthenticatorAssuranceLevel(), supabase.auth.mfa.listFactors()]);
  if (aal.error) throw aal.error;
  if (factors.error) throw factors.error;
  return { currentLevel: aal.data.currentLevel, nextLevel: aal.data.nextLevel, verifiedTotp: factors.data.totp.length };
}

/** Writes to the security log. Never throws: logging must not get in the way of signing in. */
export async function logSecurityEvent(type: string, details: Record<string, unknown> = {}): Promise<void> {
  try {
    await (supabase as unknown as { rpc: (n: string, a: object) => Promise<unknown> }).rpc("log_security_event", { p_type: type, p_details: details });
  } catch { /* best effort */ }
}

export interface Enrollment { factorId: string; qrSvg: string; secret: string }

/** Starts enrolment. Half-finished attempts (unverified factors) are removed first so the person is never stuck on "name already exists". */
export async function startTotpEnrollment(): Promise<Enrollment> {
  const list = await supabase.auth.mfa.listFactors();
  for (const f of list.data?.all ?? []) {
    if (f.factor_type === "totp" && f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `CONTRIVE8 admin ${new Date().toISOString().slice(0, 10)}` });
  if (error || !data) throw error ?? new Error("Could not start enrolment");
  void logSecurityEvent("mfa_enroll_started");
  return { factorId: data.id, qrSvg: data.totp.qr_code, secret: data.totp.secret };
}

/** Checks a 6-digit code. On success the session is upgraded to AAL2 and the refreshed token is stored by the client. */
export async function verifyTotp(factorId: string, code: string, kind: "enrol" | "sign-in"): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!/^\d{6}$/.test(code)) return { ok: false, message: "Enter the 6-digit code from your authenticator app." };
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
  if (error) {
    void logSecurityEvent("mfa_failed", { kind });
    return { ok: false, message: "That code is not correct or has expired. Wait for the next code and try again." };
  }
  void logSecurityEvent(kind === "enrol" ? "mfa_enrolled" : "mfa_verified");
  return { ok: true };
}

export async function firstVerifiedTotpFactorId(): Promise<string | null> {
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw error;
  return data.totp[0]?.id ?? null;
}
