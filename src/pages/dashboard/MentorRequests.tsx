import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Calendar, CalendarClock, Check, Clock, Loader2, MessageSquare, Video, Mic, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PersonLink } from "@/components/profile/PersonLink";
import { useDecideSession, useHostedSessions, useIncomingRequests, useMentorLiveSync, useRespondRequest, type IncomingRequest } from "@/hooks/useMentorPlatform";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { useMarkMentorRequestsSeen } from "@/hooks/useMentorRequestBadge";
import { NoteDialog, ProposeDialog } from "@/components/mentor/SessionActions";
import { PersonAvatar, PersonChip, QueryState, SessionStatusBadge } from "@/components/mentor/MentorUi";
import { KIND_LABEL, formatWhen, myTimeZone, relativeStart, requesterOf, type MentorSession } from "@/lib/mentorPlatform";

/** Mentees Requests: session bookings waiting for the mentor's decision. Only approving one creates a confirmed session. */
export default function MentorRequests() {
  const q = useHostedSessions("pending");
  const decide = useDecideSession();
  const { navigateToMessage } = useNavigateToMessage();
  const [approving, setApproving] = useState<MentorSession | null>(null);
  const [declining, setDeclining] = useState<MentorSession | null>(null);
  const [proposing, setProposing] = useState<MentorSession | null>(null);
  useMentorLiveSync();
  const items = q.data ?? [];

  // Opening this page marks the request alerts read (the requests themselves stay pending). A link from a notification highlights its request.
  const markSeen = useMarkMentorRequestsSeen();
  const [params, setParams] = useSearchParams();
  const wanted = params.get("request");
  const [highlight, setHighlight] = useState<string | null>(null);
  const scrolled = useRef<string | null>(null);
  useEffect(() => { markSeen(null); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wanted || scrolled.current === wanted || !items.some((s) => s.id === wanted)) return;
    scrolled.current = wanted;
    setHighlight(wanted);
    requestAnimationFrame(() => document.getElementById(`request-${wanted}`)?.scrollIntoView?.({ behavior: "smooth", block: "center" }));
    const t = setTimeout(() => { setHighlight(null); const n = new URLSearchParams(params); n.delete("request"); setParams(n, { replace: true }); }, 6000);
    return () => clearTimeout(t);
  }, [wanted, items]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Mentees Requests</h1>
        <p className="text-muted-foreground">Students ask for a time with you here. A session is only confirmed when you accept it, and then it appears for both of you. You can also reject a request or suggest another time.</p>
      </div>

      <QueryState query={q} empty={items.length === 0} emptyTitle="No booking requests are waiting" emptyHint="When a student requests a session, it appears here and in your notifications.">
        <ul className="space-y-4">
          {items.map((s) => {
            const who = requesterOf(s);
            const FormatIcon = s.format === "audio" ? Mic : Video;
            return (
              <li key={s.id} id={`request-${s.id}`} data-highlighted={highlight === s.id || undefined} className={`space-y-3 rounded-md border bg-card p-5 transition-shadow ${highlight === s.id ? "border-primary ring-2 ring-primary/40" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {who ? <PersonChip person={who} sub={who.username ? `@${who.username}${who.headline ? ` · ${who.headline}` : ""}` : who.headline ?? undefined} /> : <p className="text-sm text-muted-foreground">Student</p>}
                  <SessionStatusBadge status={s.status} />
                </div>
                <div>
                  <p className="font-semibold">{s.title}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-foreground/90"><span className="font-medium">Objective: </span>{s.agenda || "No objective was written."}</p>
                </div>
                <dl className="grid gap-x-6 gap-y-1 text-sm text-muted-foreground sm:grid-cols-2">
                  <div className="flex items-center gap-1"><Calendar className="h-3.5 w-3.5" /><dt className="sr-only">When</dt><dd>{formatWhen(s.starts_at)} <span className="text-xs">({relativeStart(s.starts_at)})</span></dd></div>
                  <div className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /><dt className="sr-only">Length</dt><dd>{s.duration_minutes} minutes</dd></div>
                  <div className="flex items-center gap-1"><FormatIcon className="h-3.5 w-3.5" /><dt className="sr-only">Format</dt><dd>{s.format === "audio" ? "Audio only" : "Video call"}</dd></div>
                  <div className="sm:col-span-2"><dt className="sr-only">Time zone</dt><dd className="text-xs">Times shown in your device's time zone ({myTimeZone()}). The request was made against your hours in {s.timezone}.</dd></div>
                  <div><dt className="inline font-medium">Requested: </dt><dd className="inline">{s.created_at ? formatWhen(s.created_at) : "recently"}</dd></div>
                </dl>
                {(s.conflicts_with_confirmed || (s.competing_requests ?? 0) > 0) && (
                  <div className="flex flex-wrap gap-2">
                    {s.conflicts_with_confirmed && <Badge variant="outline" className="border-destructive/40 text-destructive">This time overlaps a session you already confirmed. Reject it or suggest another time.</Badge>}
                    {(s.competing_requests ?? 0) > 0 && <Badge variant="outline" className="border-warning/40 text-warning">{s.competing_requests} other request{s.competing_requests === 1 ? "" : "s"} for this time. Accept one and reject the rest, or suggest another time.</Badge>}
                  </div>
                )}
                {s.proposal && <div role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm"><p className="font-medium">You suggested another time. Waiting for {who?.name ?? "the student"} to answer</p><p className="text-muted-foreground">{formatWhen(s.proposal.starts_at)}{s.proposal.note ? ` · “${s.proposal.note}”` : ""}</p></div>}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" disabled={!!s.conflicts_with_confirmed} title={s.conflicts_with_confirmed ? "This time overlaps a session you already confirmed" : undefined} onClick={() => setApproving(s)}><Check className="mr-1 h-4 w-4" />Accept</Button>
                  <Button size="sm" variant="outline" onClick={() => setDeclining(s)}><X className="mr-1 h-4 w-4" />Reject</Button>
                  {!s.proposal && <Button size="sm" variant="outline" onClick={() => setProposing(s)}><CalendarClock className="mr-1 h-4 w-4" />Propose another time</Button>}
                  {who && <Button size="sm" variant="ghost" onClick={() => navigateToMessage(who.id)}><MessageSquare className="mr-1 h-4 w-4" />Message</Button>}
                  {who && <PersonLink person={{ id: who.id, username: who.username, full_name: who.name }} className="inline-flex h-9 items-center rounded-md px-3 text-sm font-medium hover:bg-accent">View profile</PersonLink>}
                </div>
              </li>
            );
          })}
        </ul>
      </QueryState>

      <EarlierRequests />

      <AlertDialog open={!!approving} onOpenChange={(o) => !o && setApproving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Accept this session?</AlertDialogTitle>
            <AlertDialogDescription>
              {approving && <>It will be confirmed for {formatWhen(approving.starts_at)} ({approving.duration_minutes} min) and appear in Sessions for you and {requesterOf(approving)?.name ?? "the student"}. They are notified. If another approved session overlaps, the approval is refused and nothing changes.</>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <Button disabled={decide.isPending} onClick={() => approving && decide.mutate({ id: approving.id, action: "confirm" }, { onSettled: () => setApproving(null) })}>{decide.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Accept session</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {proposing && <ProposeDialog s={proposing} onClose={() => setProposing(null)} />}

      {declining && (
        <NoteDialog title="Reject this request?" hint="The student is told it was rejected and the time is released. A short reason helps them (optional)." button="Reject request" destructive pending={decide.isPending}
          onClose={() => setDeclining(null)} onSubmit={(note) => decide.mutate({ id: declining.id, action: "decline", note }, { onSettled: () => setDeclining(null) })} />
      )}
    </div>
  );
}

/** Questions and mentorship requests sent before the simplified flow. Shown only while some are still unanswered, so nothing is stranded. */
function EarlierRequests() {
  const q = useIncomingRequests(undefined, "pending");
  const respond = useRespondRequest();
  const [acting, setActing] = useState<{ req: IncomingRequest; action: "respond" | "accept" | "decline" } | null>(null);
  const [text, setText] = useState("");
  const items = q.data ?? [];
  if (!q.data || items.length === 0) return null;
  const required = acting?.action === "respond";
  return (
    <section className="space-y-3" aria-labelledby="er-h">
      <div><h2 id="er-h" className="text-lg font-semibold">Earlier questions and requests</h2><p className="text-sm text-muted-foreground">These were sent before booking requests became the way to reach you. They stay here until you answer.</p></div>
      <ul className="space-y-3">
        {items.map((r) => (
          <li key={r.id} className="space-y-2 rounded-md border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><PersonChip person={r.requester} /><Badge variant="outline" className="text-xs">{KIND_LABEL[r.kind]}</Badge></div>
            <p className="font-medium">{r.subject}</p>
            <p className="whitespace-pre-wrap text-sm text-foreground/90">{r.message}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => { setText(""); setActing({ req: r, action: "respond" }); }}>Reply</Button>
              {r.kind === "mentorship" && <Button size="sm" variant="secondary" onClick={() => { setText(""); setActing({ req: r, action: "accept" }); }}>Accept as mentee</Button>}
              <Button size="sm" variant="outline" onClick={() => { setText(""); setActing({ req: r, action: "decline" }); }}>Decline</Button>
            </div>
          </li>
        ))}
      </ul>
      <Dialog open={!!acting} onOpenChange={(o) => !o && setActing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{acting?.action === "respond" ? "Reply" : acting?.action === "accept" ? "Accept as mentee" : "Decline"}</DialogTitle><DialogDescription>{acting?.action === "respond" ? "Your answer is saved and the person is notified." : "The person is notified. A short note is optional."}</DialogDescription></DialogHeader>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2000} aria-label="Your note" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setActing(null)}>Cancel</Button>
            <Button disabled={respond.isPending || (required && !text.trim())} onClick={() => acting && respond.mutate({ id: acting.req.id, action: acting.action, response: text }, { onSuccess: () => setActing(null) })}>{respond.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Send</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
