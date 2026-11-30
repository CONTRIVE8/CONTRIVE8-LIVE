export type AppRole = "admin" | "student" | "innovator" | "startup" | "mentor" | "investor";

/**
 * Returns the home dashboard path for a given role.
 * Student & Innovator share the existing UserDashboard at `/dashboard`.
 *
 * Investor and Startup are frozen for V1 (see src/lib/featureFlags.ts) —
 * any existing user who already holds one of these roles is sent to the
 * main workspace instead of their (now-frozen) dedicated dashboard. This
 * only matters for pre-existing accounts; new users can no longer select
 * these roles during onboarding.
 */
export function getDashboardPathForRole(role: AppRole | null | undefined): string {
  switch (role) {
    case "admin":
      return "/admin";
    case "mentor":
      return "/dashboard/mentor";
    case "investor":
    case "startup":
    case "student":
    case "innovator":
    default:
      return "/dashboard";
  }
}

/** Routes that count as the role's "home" dashboard for redirect logic. */
export const ROLE_DASHBOARD_PATHS = [
  "/dashboard",
  "/dashboard/mentor",
] as const;
/**
 * Where to send someone right after they sign in or sign up. They go back to the page they were trying to reach ONLY when the
 * address is on this site and their role may open it; otherwise they land on their own dashboard. This is what stops a person who
 * once tried the /admin address while signed out from being sent to "Access Denied" after signing in with an ordinary account.
 * (This is a convenience check; the route guards and the database still make the real decision.)
 */
export function safePostAuthPath(from: string | null | undefined, role: AppRole | null | undefined): string {
  const home = getDashboardPathForRole(role);
  if (!from || !from.startsWith("/") || from.startsWith("//") || from.includes("\\")) return home;
  const path = from.split(/[?#]/)[0];
  if (["/auth", "/unauthorized", "/onboarding", "/"].includes(path)) return home;
  if ((path === "/admin" || path.startsWith("/admin/")) && role !== "admin") return home;
  // an admin never lives in the member dashboard
  if (role === "admin" && (path === "/dashboard" || path.startsWith("/dashboard/"))) return home;
  return from;
}
