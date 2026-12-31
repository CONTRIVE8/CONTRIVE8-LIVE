import { useEffect, useState } from "react";
import { Outlet, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { AdminSidebar } from "./AdminSidebar";
import { AdminMfaGate } from "./AdminMfaGate";
import { Sun, Moon, ShieldAlert } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { useRealtime } from "@/hooks/useRealtime";
import { usePendingCounts } from "@/hooks/useAdmin";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { AdminApiError } from "@/lib/adminApi";
import { supabase } from "@/integrations/supabase/client";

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

// DEV uses the existing administrator-only RLS-protected security setting.
// A missing row (e.g. AAL1 with MFA enforced), failure, or any value other
// than literal false requires MFA. This screen is not a security boundary;
// RPCs still check the authenticated user and the live DB policy.
function DevAdminLayout() {
  const [required, setRequired] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    async function readPolicy() {
      try {
        // Generated database types predate security_settings. Use a narrow
        // typed read-only interface rather than changing generated types.
        const client = supabase as unknown as {
          from(table: "security_settings"): {
            select(columns: "value"): {
              eq(column: "key", key: "admin_mfa_enforced"): {
                maybeSingle(): PromiseLike<{ data: { value: unknown } | null; error: unknown }>;
              };
            };
          };
        };
        const { data, error } = await client.from("security_settings").select("value")
          .eq("key", "admin_mfa_enforced").maybeSingle();
        if (active) setRequired(Boolean(error) || data?.value !== false);
      } catch {
        if (active) setRequired(true);
      }
    }
    void readPolicy();
    return () => { active = false; };
  }, []);
  if (required === null) {
    return <div role="status" className="p-8 text-muted-foreground">Checking administrator security settings…</div>;
  }
  return required ? <AdminMfaGate><AdminLayoutInner /></AdminMfaGate> : <AdminLayoutInner />;
}

export function AdminLayout() {
  const { user } = useAuth();
  const backend = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, "");
  if (backend === "https://pvtjbwhwehujmywfgtjj.supabase.co") {
    // Explicitly approved DEV-only password preview. Never mount the enrollment
    // component or read the UI MFA policy in this mode. ProtectedRoute and all
    // server-side admin authorization remain active. The database is authoritative.
    if (import.meta.env.VITE_DEV_PASSWORD_ONLY_ADMIN === "true") {
      return <AdminLayoutInner />;
    }
    return <DevAdminLayout key={user?.id} />;
  }
  return <AdminLayoutInner />;
}
