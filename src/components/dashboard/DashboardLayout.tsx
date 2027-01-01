import { Outlet, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { useEffect, useRef } from "react";
import { SidebarProvider, SidebarInset, useSidebar } from "@/components/ui/sidebar";
import { DashboardSidebar } from "./DashboardSidebar";
import { DashboardHeader } from "./DashboardHeader";
import { MentorRequestAlerts } from "@/components/mentor/MentorRequestAlerts";
import { MeetingInviteAlerts } from "@/components/mentor/MeetingInviteAlerts";
import { useAuth } from "@/contexts/AuthContext";

/** On the AI workspace the main sidebar shrinks to its icon rail so the conversation gets the room; it is restored when leaving. */
function CollapseRailOnAI({ active }: { active: boolean }) {
  const { open, setOpen, isMobile } = useSidebar();
  const restore = useRef<boolean | null>(null);
  useEffect(() => {
    if (isMobile) return;
    if (active && restore.current === null) { restore.current = open; setOpen(false); }
    if (!active && restore.current !== null) { setOpen(restore.current); restore.current = null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, isMobile]);
  return null;
}

export function DashboardLayout() {
  const location = useLocation();
  const isMessagesRoute = location.pathname === "/dashboard/messages";
  const isShortsRoute = location.pathname === "/dashboard/shorts";
  const { role } = useAuth();
  const isAIRoute = location.pathname === "/dashboard/ai" || location.pathname.startsWith("/dashboard/ai/");

  return (
    <SidebarProvider>
      {role === "mentor" && <MentorRequestAlerts />}
      <MeetingInviteAlerts />
      <CollapseRailOnAI active={isAIRoute} />
      <div className="min-h-screen flex w-full relative">
        {/* Decorative background elements */}
        <div className="fixed inset-0 pointer-events-none overflow-hidden">
        </div>

        {!isAIRoute && <DashboardSidebar />}
        <SidebarInset className={`flex flex-col flex-1 relative min-w-0 ${isAIRoute ? "h-dvh overflow-hidden" : ""}`}>
          {!isAIRoute && <DashboardHeader />}
          <div className={`flex-1 min-h-0 ${isAIRoute || isShortsRoute ? "overflow-hidden" : "overflow-auto"} ${isMessagesRoute || isAIRoute || isShortsRoute ? "" : "p-6 sm:p-8"}`}>
            {isMessagesRoute || isAIRoute || isShortsRoute ? (
              <Outlet />
            ) : (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3 }}
              >
                <Outlet />
              </motion.div>
            )}
          </div>
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}
