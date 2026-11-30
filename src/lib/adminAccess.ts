// Wording and small checks for the admin-access flow (kept free of React so they can be unit tested).
import type { PrivilegeAction } from "./adminApi";

export interface PrivilegeCopy { title: (name: string) => string; button: string; done: string; destructive: boolean; description: string }

export function privilegeCopy(action: PrivilegeAction, self: boolean): PrivilegeCopy {
  switch (action) {
    case "grant":
      return { title: (n) => `Make ${n} an admin?`, button: "Grant admin access", done: "Admin access granted", destructive: true,
        description: "Admins can read private contact details, suspend accounts, change platform settings and export data. Only do this for someone you trust. They and the other admins are notified." };
    case "suspend":
      return { title: (n) => (self ? "Suspend your own admin access?" : `Suspend ${n}'s admin access?`), button: "Suspend admin access", done: "Admin access suspended", destructive: true,
        description: "They lose admin powers immediately but keep their account and can be reinstated. The last active admin cannot be suspended." };
    case "reinstate":
      return { title: (n) => `Reinstate ${n} as admin?`, button: "Reinstate admin access", done: "Admin access reinstated", destructive: false,
        description: "Their admin powers come back immediately. They and the other admins are notified." };
    case "revoke":
      return { title: (n) => (self ? "Step down as admin?" : `Remove admin access from ${n}?`), button: "Remove admin access", done: "Admin access removed", destructive: true,
        description: "They keep their everyday role. The last remaining admin cannot be removed." };
  }
}

/** What to tell the admin when the server refuses (it returns a short code). */
export function privilegeErrorText(code: string | undefined, hasPassword: boolean): string {
  switch (code) {
    case "step_up_required": return hasPassword ? "Please enter your password again to confirm it is you." : "Please sign out and sign in again, then retry within 5 minutes.";
    case "confirmation_mismatch": return "The confirmation did not match this person. Nothing was changed.";
    case "not_authorized": return "You are not allowed to change admin access.";
    default: return code ? `The server refused this change (${code}). Nothing was changed.` : "The server refused this change. Nothing was changed.";
  }
}

/** The typed confirmation must equal the person's name (ignoring case and extra spaces). */
export function nameMatches(typed: string, name: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(name).length > 0 && norm(typed) === norm(name);
}
