import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Calendar, Clock, Mic, UserPlus, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useSession } from "@/hooks/useMentorPlatform";
import { MeetingRoom } from "@/components/mentor/MeetingRoom";
import { InviteDialog } from "@/components/mentor/InviteDialog";
import { SessionActions } from "@/components/mentor/SessionActions";
import { PersonChip, QueryState, SessionStatusBadge } from "@/components/mentor/MentorUi";
import { formatWhen, myTimeZone, relativeStart } from "@/lib/mentorPlatform";
import { canOpenInvite } from "@/lib/meetingInvites";
import { useAuth } from "@/contexts/AuthContext";
import { useManageSession } from "@/hooks/useMentorPlatform";

/** One session: details, who is in it, its history, and the meeting room. Only people in the session can open it. */
export default function SessionPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const q = useSession(sessionId);
  const manage = useManageSession();
  const [inRoom, setInRoom] = useState(false);
  const [inviting, setInviting] = useState(false);
  const s = q.data;
  const notFound = q.isError && /not found/i.test((q.error as Error)?.message ?? "");
  const viewerIsMentor = !!s && s.mentor.id === user?.id;

  if (notFound) {
    return <div className="py-20 text-center"><h2 className="text-xl font-semibold">Session not found</h2><p className="text-sm text-muted-foreground">It may have been removed, or you aren't part of it.</p><Button variant="link" onClick={() => navigate(-1)}>Go back</Button></div>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Button variant="ghost" size="sm" className="gap-2" onClick={() => navigate(-1)}><ArrowLeft className="h-4 w-4" />Back</Button>
      <QueryState query={q} skeletonRows={3}>
        {s && (inRoom ? <MeetingRoom session={s} onClosed={() => { setInRoom(false); q.refetch(); }} /> : (
          <>
            <div className="space-y-3 rounded-md border bg-card p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="text-2xl font-bold">{s.title}</h1>
                  <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><Calendar className="h-4 w-4" />{formatWhen(s.starts_at)}</span>
                    <span className="inline-flex items-center gap-1"><Clock className="h-4 w-4" />{s.duration_minutes} min</span>
                    <span className="inline-flex items-center gap-1">{s.format === "audio" ? <Mic className="h-4 w-4" /> : <Video className="h-4 w-4" />}{s.format === "audio" ? "Audio only" : "Video"}</span>
                    {(s.status === "confirmed" || s.status === "requested") && <span>{relativeStart(s.starts_at)}</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">Times are shown in your time zone ({myTimeZone()}). The mentor's time zone is {s.timezone}.</p>
                </div>
                <SessionStatusBadge status={s.status} />
              </div>
              {s.agenda && <p className="whitespace-pre-wrap text-sm">{s.agenda}</p>}
              {s.cancel_reason && <p className="text-sm italic text-muted-foreground">Reason: {s.cancel_reason}</p>}
              {s.decision_note && <p className="text-sm italic text-muted-foreground">Note from the mentor: {s.decision_note}</p>}

              <div className="flex flex-wrap items-center gap-2 pt-2">
                {s.can_join
                  ? <Button size="lg" onClick={() => setInRoom(true)}><Video className="mr-2 h-5 w-5" />Join the meeting</Button>
                  : (s.status === "confirmed" || s.status === "live") && <p className="text-sm text-muted-foreground">The room opens 10 minutes before the start.</p>}
                <SessionActions s={s} viewerIsMentor={viewerIsMentor} hideJoin />
                {(s.status === "confirmed" || s.status === "requested" || s.status === "live") && s.my_role && canOpenInvite(s) && <Button variant="outline" onClick={() => setInviting(true)}><UserPlus className="mr-2 h-4 w-4" />Add member</Button>}
              </div>
            </div>

            <div className="grid gap-6 md:grid-cols-2">
              <div className="space-y-3 rounded-md border bg-card p-5">
                <h2 className="font-semibold">People ({s.participants.length})</h2>
                {s.participants.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2">
                    <PersonChip person={p} />
                    <span className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[10px] capitalize">{p.role === "participant" ? "attendee" : p.role}</Badge>
                      {p.status !== "accepted" && <Badge className="border-0 bg-warning/10 text-[10px] text-warning">{p.status === "invited" ? "Invited" : p.invited_by?.name ? `Asked by ${p.invited_by.name}` : "Awaiting approval"}</Badge>}
                      {s.is_host && p.status === "requested" && <>
                        <Button size="sm" onClick={() => manage.mutate({ sessionId: s.id, userId: p.id, action: "approve" })}>Approve</Button>
                        <Button size="sm" variant="outline" onClick={() => manage.mutate({ sessionId: s.id, userId: p.id, action: "reject" })}>Reject</Button>
                      </>}
                      {s.is_host && p.role !== "host" && p.status !== "removed" && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => manage.mutate({ sessionId: s.id, userId: p.id, action: "remove" })}>Remove</Button>}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-3 rounded-md border bg-card p-5">
                <h2 className="font-semibold">History</h2>
                {(s.history ?? []).length === 0 && <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>}
                <ol className="space-y-1.5 text-sm">
                  {(s.history ?? []).map((h, i) => <li key={i} className="flex justify-between gap-3"><span className="capitalize">{h.event.replace(/_/g, " ")}{h.by ? ` · ${h.by}` : ""}</span><span className="shrink-0 text-xs text-muted-foreground">{formatWhen(h.at)}</span></li>)}
                </ol>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Back to <Link className="underline" to={viewerIsMentor ? "/dashboard/mentor/sessions" : "/dashboard/mentors/sessions"}>all sessions</Link>.</p>
            {inviting && <InviteDialog sessionId={s.id} onClose={() => setInviting(false)} />}
          </>
        ))}
      </QueryState>
    </div>
  );
}
