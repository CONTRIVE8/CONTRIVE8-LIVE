import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCancelSession, useDecideSession, useManageSession, useProposeTime, useRescheduleSession, useRespondProposal, useSubmitReview } from "@/hooks/useMentorPlatform";
import { SlotPicker } from "@/components/mentor/SlotPicker";
import { StarInput } from "@/components/mentor/MentorUi";
import { formatWhen, myTimeZone, type MentorSession } from "@/lib/mentorPlatform";

/** The buttons that make sense for this session and viewer. The server still checks every action. */
/** `hideJoin` is for the session page itself, where the big "Join the meeting" button already is the way in. */
export function SessionActions({ s, viewerIsMentor, hideJoin = false }: { s: MentorSession; viewerIsMentor: boolean; hideJoin?: boolean }) {
  const decide = useDecideSession();
  const manage = useManageSession();
  const respond = useRespondProposal();
  const [dlg, setDlg] = useState<null | "decline" | "cancel" | "reschedule" | "review" | "propose" | "refuse">(null);
  const live = s.status === "confirmed" || s.status === "live";
  const waiting = s.status === "requested";
  const canChange = live || waiting;
  const { user } = useAuth();
  const mine = s.my_role !== null;

  return (
    <>
      {s.my_invite === "invited" && (
        <>
          <Button size="sm" disabled={manage.isPending} onClick={() => manage.mutate({ sessionId: s.id, userId: user?.id ?? null, action: "accept" })}>Accept invite</Button>
          <Button size="sm" variant="outline" disabled={manage.isPending} onClick={() => manage.mutate({ sessionId: s.id, userId: user?.id ?? null, action: "decline" })}>Decline</Button>
        </>
      )}
      {viewerIsMentor && waiting && (
        <>
          <Button size="sm" disabled={decide.isPending || !!s.conflicts_with_confirmed} title={s.conflicts_with_confirmed ? "This time overlaps a session you already confirmed. Reject it or propose another time." : undefined}
            onClick={() => decide.mutate({ id: s.id, action: "confirm" })}>{decide.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Accept</Button>
          <Button size="sm" variant="outline" onClick={() => setDlg("decline")}>Reject</Button>
        </>
      )}
      {viewerIsMentor && canChange && s.status !== "live" && !s.proposal && <Button size="sm" variant="outline" onClick={() => setDlg("propose")}>Propose another time</Button>}
      {s.can_answer_proposal && s.proposal && (
        <>
          <Button size="sm" disabled={respond.isPending} onClick={() => respond.mutate({ id: s.id, accept: true })}>{respond.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Accept new time</Button>
          <Button size="sm" variant="outline" disabled={respond.isPending} onClick={() => setDlg("refuse")}>Decline new time</Button>
        </>
      )}
      {s.can_join && !hideJoin && <Button asChild size="sm"><Link to={`/dashboard/session/${s.id}`}><Video className="mr-1 h-4 w-4" />Join</Link></Button>}
      {!s.can_join && <Button asChild size="sm" variant="outline"><Link to={`/dashboard/session/${s.id}`}>Details</Link></Button>}
      {mine && !viewerIsMentor && canChange && s.status !== "live" && <Button size="sm" variant="outline" onClick={() => setDlg("reschedule")}>Reschedule</Button>}
      {canChange && s.status !== "live" && (s.my_role === "host" || s.my_role === "cohost" || s.created_by === user?.id) && (
        <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDlg("cancel")}>Cancel</Button>
      )}
      {s.can_review && <Button size="sm" onClick={() => setDlg("review")}>Leave a review</Button>}

      {dlg === "decline" && <NoteDialog title="Reject this request" hint="They are told it was rejected and the time is released. A short reason helps (optional)." button="Reject request" destructive pending={decide.isPending}
        onClose={() => setDlg(null)} onSubmit={(note) => decide.mutate({ id: s.id, action: "decline", note }, { onSuccess: () => setDlg(null) })} />}
      {dlg === "propose" && <ProposeDialog s={s} onClose={() => setDlg(null)} />}
      {dlg === "refuse" && <NoteDialog title="Decline the new time" hint={s.status === "requested" ? "Your request will be closed. You can book another time any time." : "Your session stays at its original time."} button="Decline new time" destructive pending={respond.isPending}
        onClose={() => setDlg(null)} onSubmit={(note) => respond.mutate({ id: s.id, accept: false, note }, { onSuccess: () => setDlg(null) })} />}
      {dlg === "cancel" && <CancelDialog s={s} onClose={() => setDlg(null)} />}
      {dlg === "reschedule" && <RescheduleDialog s={s} viewerIsMentor={viewerIsMentor} onClose={() => setDlg(null)} />}
      {dlg === "review" && <ReviewDialog s={s} onClose={() => setDlg(null)} />}
    </>
  );
}

export function NoteDialog({ title, hint, button, destructive, pending, onClose, onSubmit, required }: {
  title: string; hint: string; button: string; destructive?: boolean; pending: boolean; required?: boolean; onClose: () => void; onSubmit: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{hint}</DialogDescription></DialogHeader>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={500} aria-label="Note" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button variant={destructive ? "destructive" : "default"} disabled={pending || (required && !note.trim())} onClick={() => onSubmit(note)}>{pending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{button}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The mentor suggests another time. Nothing moves until the mentee accepts; the server checks the time is still free when they do. */
export function ProposeDialog({ s, onClose }: { s: MentorSession; onClose: () => void }) {
  const propose = useProposeTime();
  const [when, setWhen] = useState("");
  const [note, setNote] = useState("");
  const valid = when !== "" && !Number.isNaN(new Date(when).getTime()) && new Date(when).getTime() > Date.now();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Propose another time</DialogTitle>
          <DialogDescription>Currently {formatWhen(s.starts_at, myTimeZone())}. {s.status === "confirmed" ? "The session stays reserved at its current time until they accept the new one." : "The request stays pending until they accept the new time."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><label htmlFor="pr-when" className="text-sm font-medium">New date and time ({myTimeZone()})</label><Input id="pr-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            {when !== "" && !valid && <p role="alert" className="text-xs text-destructive">Pick a time in the future.</p>}</div>
          <div className="space-y-1"><label htmlFor="pr-note" className="text-sm font-medium">Note (optional)</label><Textarea id="pr-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Why this time works better" /></div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button disabled={!valid || propose.isPending} onClick={() => propose.mutate({ id: s.id, startsAt: new Date(when).toISOString(), note }, { onSuccess: onClose })}>{propose.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Send suggestion</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ s, onClose }: { s: MentorSession; onClose: () => void }) {
  const cancel = useCancelSession();
  return <NoteDialog title="Cancel this session?" hint="Everyone in it is notified. A mentee can cancel up to 2 hours before the start; a mentor at any time." button="Cancel session" destructive pending={cancel.isPending}
    onClose={onClose} onSubmit={(reason) => cancel.mutate({ id: s.id, reason }, { onSuccess: onClose })} />;
}

function RescheduleDialog({ s, viewerIsMentor, onClose }: { s: MentorSession; viewerIsMentor: boolean; onClose: () => void }) {
  const move = useRescheduleSession();
  const [slot, setSlot] = useState<string | null>(null);
  const [custom, setCustom] = useState("");
  const startsAt = viewerIsMentor ? (custom ? new Date(custom).toISOString() : null) : slot;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Move “{s.title}”</DialogTitle>
          <DialogDescription>{viewerIsMentor ? "Pick a new time. It stays confirmed, and everyone is told." : "Pick a free time. The mentor needs to confirm the new time again."}</DialogDescription>
        </DialogHeader>
        {viewerIsMentor
          ? <div className="space-y-1"><label htmlFor="rs" className="text-sm font-medium">New date and time (your time zone)</label><Input id="rs" type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} /></div>
          : <SlotPicker mentorId={s.mentor.mentor_id} duration={s.duration_minutes} value={slot} onChange={setSlot} />}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Back</Button>
          <Button disabled={!startsAt || move.isPending} onClick={() => startsAt && move.mutate({ id: s.id, startsAt }, { onSuccess: onClose })}>{move.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Move session</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReviewDialog({ s, onClose }: { s: MentorSession; onClose: () => void }) {
  const submit = useSubmitReview();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>How was “{s.title}”?</DialogTitle><DialogDescription>Your rating is public on {s.mentor.name}'s profile, with your name. You can review each session once.</DialogDescription></DialogHeader>
        <StarInput value={rating} onChange={setRating} />
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={1500} placeholder="What was useful? (optional)" aria-label="Review" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Not now</Button>
          <Button disabled={rating < 1 || submit.isPending} onClick={() => submit.mutate({ sessionId: s.id, rating, body }, { onSuccess: onClose })}>{submit.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Submit review</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
