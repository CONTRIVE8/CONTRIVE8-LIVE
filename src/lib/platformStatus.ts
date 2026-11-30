// Helpers for the platform on/off switches (registration, maintenance) that the screens share.
import type { PlatformStatus } from "./adminApi";

/**
 * The database refuses a sign-up with a message that starts "registrations_closed:". Supabase Auth passes that through as
 * either the text itself or its generic "Database error saving new user", so both mean the same thing here.
 */
export function isRegistrationClosedError(message: string | undefined | null): boolean {
  const m = String(message ?? "").toLowerCase();
  return m.includes("registrations_closed") || m.includes("database error saving new user");
}

/** Maintenance applies to everyone except admins; the sign-in page stays reachable so admins can get in. */
export function shouldShowMaintenance(status: Pick<PlatformStatus, "maintenance_mode"> | undefined, isAdmin: boolean, pathname: string): boolean {
  if (!status?.maintenance_mode || isAdmin) return false;
  return !(pathname === "/auth" || pathname.startsWith("/auth/") || pathname === "/reset-password");
}
