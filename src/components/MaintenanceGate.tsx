import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Wrench } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { usePlatformStatus } from "@/hooks/useAdmin";
import { shouldShowMaintenance } from "@/lib/platformStatus";

/**
 * While maintenance mode is on, everyone except admins sees this page instead of the app. The sign-in page is left reachable
 * so an admin can still get in. (The database also refuses new content from non-admins; see the admin migration.)
 * If the status cannot be read, the app stays available: a failed status check must never take the site down.
 */
export function MaintenanceGate({ children }: { children: ReactNode }) {
  const { role } = useAuth();
  const { pathname } = useLocation();
  const { data } = usePlatformStatus();
  if (!shouldShowMaintenance(data, role === "admin", pathname)) return <>{children}</>;
  return (
    <main className="min-h-screen flex items-center justify-center bg-background p-6">
      <div role="status" className="max-w-md text-center space-y-4">
        <div className="mx-auto h-14 w-14 rounded-lg bg-primary/10 text-primary flex items-center justify-center"><Wrench className="h-7 w-7" aria-hidden /></div>
        <h1 className="text-2xl font-bold text-foreground">We'll be right back</h1>
        <p className="text-muted-foreground whitespace-pre-wrap">{data?.maintenance_message?.trim() || "CONTRIVE8 is down for maintenance. Please check back shortly."}</p>
        <a href="/auth" className="text-sm text-accent hover:underline">Administrator sign in</a>
      </div>
    </main>
  );
}
