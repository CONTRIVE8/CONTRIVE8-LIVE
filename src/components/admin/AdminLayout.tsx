import { useEffect } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { AdminSidebar } from "./AdminSidebar";
import { Sun, Moon, ShieldAlert } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { useRealtime } from "@/hooks/useRealtime";
import { usePendingCounts } from "@/hooks/useAdmin";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { AdminApiError } from "@/lib/adminApi";

/**
 * The server is the real gatekeeper: this call is made by every admin page load and again every minute. If the database says
 * the person is no longer an admin (role removed, account suspended) they are sent away immediately instead of seeing
 * screens whose every button would fail.
 */
function useAdminStillAllowed() {
  const { error } = usePendingCounts();
  const { refreshAuth } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const revoked = error instanceof AdminApiError && error.notAdmin;
  useEffect(() => {
    if (!revoked) return;
    toast({ title: "Admin access ended", description: "Your account no longer has admin access.", variant: "destructive" });
    void refreshAuth().finally(() => navigate("/dashboard", { replace: true }));
  }, [revoked]); // eslint-disable-line react-hooks/exhaustive-deps
  return revoked;
}

function AdminLayoutInner() {
  const { theme, setTheme } = useTheme();
  useRealtime(true);
  const revoked = useAdminStillAllowed();

  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full relative">
        <AdminSidebar />
        <SidebarInset className="flex flex-col flex-1 relative min-w-0">
          <header className="sticky top-0 z-40 border-b border-border/50 bg-background">
            <div className="flex h-14 items-center gap-4 px-4 sm:px-6">
              <SidebarTrigger className="-ml-2 text-muted-foreground hover:text-foreground" aria-label="Open or close the menu" />
              <span className="text-sm font-medium text-destructive/80 flex items-center gap-2"><ShieldAlert className="h-4 w-4" aria-hidden />Admin Panel</span>
              <div className="ml-auto">
                <Button variant="ghost" size="icon" aria-pressed={theme !== "light"} title={theme === "light" ? "Switch to dark mode" : "Switch to light mode"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")} className="text-muted-foreground hover:text-foreground">
                  <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                  <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                  <span className="sr-only">Toggle theme</span>
                </Button>
              </div>
            </div>
          </header>
          <main className="flex-1 p-4 sm:p-8 overflow-auto">
            {revoked ? null : (
              <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
                <Outlet />
              </motion.div>
            )}
          </main>
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}

// Admin two-step verification is switched off for now. To bring it back: wrap this in <AdminMfaGate> (./AdminMfaGate), run
// docs/security/ADMIN_MFA_OFF_ON.sql (turn ON), and set the edge secret ADMIN_MFA_REQUIRED=true.
export function AdminLayout() {
  return <AdminLayoutInner />;
}
