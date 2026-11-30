import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { ToastAction } from "@/components/ui/toast";
import { MK, useManageSession } from "@/hooks/useMentorPlatform";

interface Person { id?: string; name?: string; avatar_url?: string | null }
interface InviteData { kind?: string; session_id?: string; title?: string; mentor?: Person; inviter?: Person; subject?: Person; starts_at?: string; timezone?: string }
interface AlertRow { id?: string; type?: string; title?: string; message?: string | null; target_id?: string | null; data?: InviteData | null }
const KINDS = new Set(["invitation", "invite_request", "invite_approved", "invite_rejected"]);

/**
 * Mounted once for every signed-in person. Meeting-invitation alerts arrive on the same notifications table the bell already uses (filtered to the
 * viewer's own rows, which row-level security also guarantees). An invitation shows who invited you with their photo and lets you answer there and then;
 * a request to invite someone shows the mentor Approve / Reject. One channel per mount, removed on unmount; a repeated event never toasts twice.
 */
export function MeetingInviteAlerts() {
  const { user } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const manage = useManageSession();
  const seen = useRef(new Set<string>());
  const live = useRef({ navigate, toast, manage });
  live.current = { navigate, toast, manage };

  useEffect(() => {
    if (!user) return;
    const uid = user.id;
    const refresh = () => qc.invalidateQueries({ queryKey: [MK] });
    const channel = supabase
      .channel(`meeting-invite-alerts-${uid}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, (p) => {
        const row = (p.new ?? {}) as AlertRow;
        const d = row.data;
        if (row.type !== "mentor_session" || !d?.kind || !KINDS.has(d.kind) || !row.id || seen.current.has(row.id)) return;
        seen.current.add(row.id);
        refresh();
        const sessionId = d.session_id ?? row.target_id ?? undefined;
        if (!sessionId) return;
        const who = d.kind === "invitation" ? d.inviter : d.kind === "invite_request" ? d.inviter : d.subject;
        const t = live.current.toast({
          title: row.title || "Meeting invitation",
          description: (
            <div className="space-y-2">
              <div className="flex items-start gap-2">
                {who?.avatar_url ? <img src={who.avatar_url} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" /> : <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">{(who?.name ?? "?").slice(0, 1)}</span>}
                <p className="text-sm">{row.message}</p>
              </div>
              {d.kind === "invitation" && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => { live.current.manage.mutate({ sessionId, userId: uid, action: "accept" }); t.dismiss(); }}>Accept</Button>
                  <Button size="sm" variant="outline" onClick={() => { live.current.manage.mutate({ sessionId, userId: uid, action: "decline" }); t.dismiss(); }}>Decline</Button>
                </div>
              )}
              {d.kind === "invite_request" && d.subject?.id && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => { live.current.manage.mutate({ sessionId, userId: d.subject!.id!, action: "approve" }); t.dismiss(); }}>Approve</Button>
                  <Button size="sm" variant="outline" onClick={() => { live.current.manage.mutate({ sessionId, userId: d.subject!.id!, action: "reject" }); t.dismiss(); }}>Decline</Button>
                </div>
              )}
            </div>
          ),
          action: <ToastAction altText="View meeting" onClick={() => live.current.navigate(`/dashboard/session/${sessionId}`)}>View</ToastAction>,
        });
      })
      .subscribe((status) => { if (status === "SUBSCRIBED") refresh(); });   // first connect and every reconnect: re-read the truth
    const online = () => refresh();
    window.addEventListener("online", online);
    return () => { window.removeEventListener("online", online); supabase.removeChannel(channel); };
  }, [user?.id, qc]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
