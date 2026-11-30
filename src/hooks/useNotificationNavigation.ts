import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import type { Notification } from "@/hooks/useNotifications";
import { commentParentHref, notificationDestination } from "@/lib/notificationRules";

/**
 * Opening a notification: mark THAT notification read (the badge drops at once),
 * then go to exactly what it is about. A mention goes to the post itself.
 */
export function useNotificationNavigation(markAsRead: { mutate: (id: string) => void }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { refreshAuth } = useAuth();

  return async (n: Notification) => {
    if (!n.is_read) markAsRead.mutate(n.id); // not awaited: navigation shouldn't wait on the network
    // Approval changes what this person is (a mentor). Reload that first, or the mentor dashboard would bounce them back.
    if (n.target_type === "mentor_home") await refreshAuth();
    const dest = notificationDestination(n);
    if (!dest) return;
    if ("href" in dest) { navigate(dest.href); return; }

    // A mention in a COMMENT: find the page that comment is on.
    const { data } = await supabase.from("comments").select("target_type, target_id").eq("id", dest.commentId).maybeSingle();
    const href = commentParentHref(data);
    if (href) navigate(href);
    else toast({ title: "That comment is no longer available" });
  };
}
