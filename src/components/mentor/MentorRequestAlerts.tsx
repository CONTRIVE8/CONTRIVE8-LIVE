import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { MK } from "@/hooks/useMentorPlatform";
import { requestBadgeKey, useMarkMentorRequestsSeen } from "@/hooks/useMentorRequestBadge";

export const REQUESTS_PATH = "/dashboard/mentor/requests";
interface AlertRow { id?: string; type?: string; title?: string; message?: string | null; target_id?: string | null; is_read?: boolean }

/**
 * Mounted once for a signed-in mentor. Listens to THEIR OWN notification rows (filtered by their user id; row-level security guarantees nobody else
 * receives them) and keeps the sidebar badge, the request list and the bell in step, with a toast for a brand-new request.
 * One channel per mount, removed on unmount; the badge is re-read from the database every time the channel (re)connects, so nothing missed while offline is lost.
 */
export function MentorRequestAlerts() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  const markSeen = useMarkMentorRequestsSeen();
  const seen = useRef(new Set<string>());                 // alert ids already toasted (a duplicate event never toasts twice)
  const live = useRef({ pathname, navigate, toast, markSeen });
  live.current = { pathname, navigate, toast, markSeen };

  useEffect(() => {
    if (!user) return;
    const uid = user.id;
    const refresh = () => {
      qc.invalidateQueries({ queryKey: requestBadgeKey(uid) });
      qc.invalidateQueries({ queryKey: [MK] });
    };
    const channel = supabase
      .channel(`mentor-request-alerts-${uid}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, (p) => {
        const row = (p.new ?? {}) as AlertRow;
        refresh();
        if (row.type !== "mentor_session_request_received" || !row.id || seen.current.has(row.id)) return;
        seen.current.add(row.id);
        const target = row.target_id ?? null;
        const here = live.current.pathname.startsWith(REQUESTS_PATH) && document.visibilityState === "visible";
        // already looking at Mentees Requests: the new request appears in the list, so its alert counts as seen at once
        if (here) live.current.markSeen(target);
        live.current.toast({
          title: row.title || "New mentoring request",
          description: row.message || "A student has requested a mentoring session with you.",
          action: (
            <ToastAction altText="View request" onClick={() => live.current.navigate(target ? `${REQUESTS_PATH}?request=${target}` : REQUESTS_PATH)}>View Request</ToastAction>
          ),
        });
      })
      // read on another device, or answered: the badge follows
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, (p) => {
        const t = (p.new as AlertRow | undefined)?.type;
        if (!t || t.startsWith("mentor")) refresh();
      })
      .subscribe((status) => { if (status === "SUBSCRIBED") refresh(); });   // first connect and every reconnect: read the truth from the database
    const online = () => refresh();
    window.addEventListener("online", online);
    return () => { window.removeEventListener("online", online); supabase.removeChannel(channel); };
  }, [user?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
