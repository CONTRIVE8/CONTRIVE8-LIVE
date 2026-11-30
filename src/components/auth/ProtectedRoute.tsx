import { useEffect } from "react";
import { Navigate, Outlet, useLocation, type Location } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { AppLoader } from "@/components/brand/AppLoader";
import { Button } from "@/components/ui/button";
import { VerifyEmailPending } from "@/components/auth/VerifyEmailPending";
import { useToast } from "@/hooks/use-toast";
import { getDashboardPathForRole, type AppRole } from "@/lib/dashboardRoutes";
import { COMPLETE_PROFILE_PATH } from "@/lib/profileCompletion";
import { useProfileCompletion } from "@/hooks/useProfileCompletion";
import "@/lib/appearanceBoot"; // applies the saved accent / density / animations before the first screen is drawn

interface ProtectedRouteProps {
  requiredRole?: "admin" | "student" | "innovator" | "startup" | "mentor" | "investor";
  children?: React.ReactNode;
}

const Spinner = ({ compact = false }: { compact?: boolean }) => <AppLoader variant={compact ? "compact" : "screen"} />;

/** The signed-in user's account could not be loaded (a network or database problem). Never let them into the app on a guess. */
function AccountLoadError() {
  const { refreshAuth, signOut } = useAuth();
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-4">
      <div role="alert" className="w-full max-w-sm rounded-lg border border-border/60 bg-card p-6 text-center">
        <h1 className="text-lg font-semibold">We couldn't load your account</h1>
        <p className="mt-2 text-sm text-muted-foreground">Check your connection and try again.</p>
        <div className="mt-5 flex flex-col gap-2">
          <Button onClick={() => void refreshAuth()}>Try again</Button>
          <Button variant="ghost" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </div>
    </main>
  );
}

/** Where to send someone once their profile is complete: where they were headed, or their home dashboard. */
export function destinationAfterCompletion(from: Partial<Location> | undefined, role: AppRole | null): string {
  const p = from?.pathname;
  const unusable = !p || !p.startsWith("/") || p.startsWith("//") || [COMPLETE_PROFILE_PATH, "/onboarding", "/auth"].includes(p);
  return unusable ? getDashboardPathForRole(role) : `${p}${from?.search ?? ""}${from?.hash ?? ""}`;
}

function CompletionRedirect({ to }: { to: string }) {
  const { toast } = useToast();
  useEffect(() => { toast({ title: "Your profile is complete", description: "Welcome to CONTRIVE8." }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <Navigate to={to} replace />;
}

export function ProtectedRoute({ requiredRole, children }: ProtectedRouteProps) {
  const { user, role, profile, isLoading, isProfileReady, roleLoadFailed, signOut } = useAuth();
  const completion = useProfileCompletion();
  const location = useLocation();

  // `isLoading` only covers the session check. The profile and role arrive a moment later, and a guard that decided before
  // they arrived would let an incomplete profile straight in. So wait for the account to be ready.
  if (isLoading || (user && !isProfileReady)) return <Spinner />;

  if (!user) {
    return <Navigate to="/auth" state={{ from: location }} replace />;
  }

  // An e-mail + password account must have verified its address before it can use anything behind the sign-in. (Google / other
  // providers verify the address themselves, and Supabase marks those accounts confirmed.)
  if (user.email && !user.email_confirmed_at && !user.confirmed_at) return <VerifyEmailPending email={user.email} onSignOut={() => void signOut()} />;

  // Signed in, but the profile could not be loaded: say so (with a retry). Never guess.
  if (!profile) return <AccountLoadError />;

  const path = location.pathname;

  // Check if user needs onboarding (except for the onboarding page itself)
  // Admins skip onboarding — they manage the platform, not use it as a regular user
  if (!profile.is_onboarded && role !== "admin" && path !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }

  // Admins should always see the admin dashboard, not the user dashboard
  if (role === "admin" && path.startsWith("/dashboard")) {
    return <Navigate to="/admin" replace />;
  }

  // PROFILE COMPLETION GATE. Once someone has chosen a role, they need a basic profile (name, @username, headline, photo,
  // 3 skills) before using the platform. The decision comes from the profile loaded from the database for this account,
  // on every route inside this guard, so typing another address cannot get around it. Admins are exempt, like onboarding.
  if (role !== "admin" && profile.is_onboarded && path !== "/onboarding") {
    if (path === COMPLETE_PROFILE_PATH) {
      // Already complete (finished just now, or opened by hand): carry on to where they were headed.
      if (!completion.checking && completion.complete) {
        return <CompletionRedirect to={destinationAfterCompletion((location.state as { from?: Location } | null)?.from, role)} />;
      }
    } else {
      if (completion.checking) return <Spinner compact />;
      if (!completion.complete) return <Navigate to={COMPLETE_PROFILE_PATH} state={{ from: location }} replace />;
    }
  }
  if (path === COMPLETE_PROFILE_PATH && role === "admin") return <Navigate to="/admin" replace />;

  // Redirect role-specific users from generic /dashboard to their role dashboard
  if (
    role &&
    role !== "admin" &&
    path === "/dashboard"
  ) {
    const target = getDashboardPathForRole(role);
    if (target !== "/dashboard") {
      return <Navigate to={target} replace />;
    }
  }

  // The role could not be READ (network or database error). That is not the same as "not allowed": offer a retry.
  if (requiredRole && roleLoadFailed && role !== requiredRole) return <AccountLoadError />;

  // Check for required role
  if (requiredRole && role !== requiredRole) {
    // Admin can access everything
    if (role === "admin") {
      return children ? <>{children}</> : <Outlet />;
    }
    return <Navigate to="/unauthorized" replace />;
  }

  return children ? <>{children}</> : <Outlet />;
}
