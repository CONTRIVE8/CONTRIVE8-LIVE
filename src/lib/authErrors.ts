/**
 * Plain-language messages for Supabase Auth errors. Deliberately vague about WHY a password was refused: telling someone that "this
 * exact password appears in a breach list" would turn the sign-up form into a lookup tool, so the message only says it is not safe to use.
 */
type AuthErr = { message?: string; code?: string; status?: number } | null | undefined;

export function isWeakPasswordError(e: AuthErr): boolean {
  return !!e && (e.code === "weak_password" || /weak|easy to guess|pwned|breach|compromised|known to be/i.test(e.message ?? ""));
}
export const isEmailNotConfirmed = (e: AuthErr) => !!e && (e.code === "email_not_confirmed" || /email not confirmed/i.test(e.message ?? ""));
export const isEmailRateLimited = (e: AuthErr) => !!e && (e.code === "over_email_send_rate_limit" || e.status === 429 || /rate limit|too many|security purposes/i.test(e.message ?? ""));

export const WEAK_PASSWORD_MESSAGE = "That password isn't safe to use because it is too easy to guess or has been exposed elsewhere. Please choose a different one (at least 8 characters, ideally a long passphrase).";

export function friendlyAuthError(e: AuthErr, fallback = "Something went wrong. Please try again."): string {
  if (!e) return fallback;
  if (isWeakPasswordError(e)) return WEAK_PASSWORD_MESSAGE;
  if (isEmailNotConfirmed(e)) return "Please verify your email first. We can send the link again.";
  if (isEmailRateLimited(e)) return "Too many emails requested. Please wait a minute and try again.";
  if (e.code === "otp_expired" || /expired|invalid.*(token|link)/i.test(e.message ?? "")) return "This link has expired or was already used. Request a new one.";
  if (/invalid login credentials/i.test(e.message ?? "")) return "Invalid email or password. Please try again.";
  if (/Failed to fetch|network/i.test(e.message ?? "")) return "Couldn't reach the server. Check your connection and try again.";
  return e.message || fallback;
}

/** Supabase reports a failed email link in the address (#error_code=otp_expired&...). Returns what happened, or null. */
export function readAuthLinkProblem(hash: string, search: string): { code: string; message: string } | null {
  const p = new URLSearchParams((hash.startsWith("#") ? hash.slice(1) : hash) || search.replace(/^\?/, ""));
  const code = p.get("error_code") ?? (p.get("error") ? "link_error" : null);
  if (!code) return null;
  return { code, message: code === "otp_expired" ? "This link has expired or was already used. Request a new one." : "This link isn't valid. Request a new one." };
}
