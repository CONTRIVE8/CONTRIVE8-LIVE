import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, Calendar, Clock, Inbox, Loader2, Mic, Star, Video } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PersonLink } from "@/components/profile/PersonLink";
import {
  formatWhen, initials, myTimeZone, relativeStart, SESSION_STATUS, REQUEST_STATUS, TONE_CLASS,
  type MentorPerson, type MentorSession, type RequestStatus, type SessionStatus,
} from "@/lib/mentorPlatform";

/** Loading / error-with-retry / empty / content, in one place, so no screen ever falls back to made-up data. */
export function QueryState({ query, empty, emptyTitle, emptyHint, emptyAction, children, skeletonRows = 3 }: {
  query: { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown; data: unknown };
  empty?: boolean; emptyTitle?: string; emptyHint?: string; emptyAction?: React.ReactNode; children: React.ReactNode; skeletonRows?: number;
}) {
  if (query.isLoading) {
    return <div className="space-y-3" aria-busy="true" aria-label="Loading">{Array.from({ length: skeletonRows }).map((_, i) => <Skeleton key={i} className="h-20 w-full rounded-md" />)}</div>;
  }
  if (query.isError) {
    const msg = (query.error as { message?: string } | null)?.message;
    return (
      <div role="alert" className="flex flex-col items-center gap-3 rounded-md border border-dashed p-8 text-center">
        <AlertCircle className="h-8 w-8 text-destructive" />
        <p className="text-sm text-muted-foreground">{msg && !/^(error|pgrst|\d{5})/i.test(msg) ? msg : "We couldn't load this. Please try again."}</p>
        <Button variant="outline" size="sm" onClick={() => query.refetch()}>Try again</Button>
      </div>
    );
  }
  if (empty) return <EmptyBox title={emptyTitle ?? "Nothing here yet"} hint={emptyHint} action={emptyAction} />;
  return <>{children}</>;
}

export function EmptyBox({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed p-8 text-center">
      <Inbox className="h-7 w-7 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      {hint && <p className="max-w-md text-sm text-muted-foreground">{hint}</p>}
      {action}
    </div>
  );
}

export function PersonAvatar({ person, className = "h-10 w-10" }: { person: Pick<MentorPerson, "name" | "avatar_url">; className?: string }) {
  return (
    <Avatar className={className}>
      <AvatarImage src={person.avatar_url || undefined} alt="" />
      <AvatarFallback className="bg-primary text-xs text-white">{initials(person.name)}</AvatarFallback>
    </Avatar>
  );
}

export function PersonChip({ person, sub }: { person: MentorPerson; sub?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <PersonLink person={{ id: person.id, username: person.username, full_name: person.name }} label>
        <PersonAvatar person={person} />
      </PersonLink>
      <div className="min-w-0">
        <PersonLink person={{ id: person.id, username: person.username, full_name: person.name }} className="block truncate text-sm font-semibold hover:underline">{person.name}</PersonLink>
        {(sub ?? person.headline) && <p className="truncate text-xs text-muted-foreground">{sub ?? person.headline}</p>}
      </div>
    </div>
  );
}

export function SessionStatusBadge({ status }: { status: SessionStatus }) {
  const m = SESSION_STATUS[status];
  return <Badge className={`${TONE_CLASS[m.tone]} border-0 text-xs`}>{m.label}</Badge>;
}
export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  const m = REQUEST_STATUS[status];
  return <Badge className={`${TONE_CLASS[m.tone]} border-0 text-xs`} title={m.hint}>{m.label}</Badge>;
}

export function Stars({ value, size = "h-4 w-4" }: { value: number; size?: string }) {
  return (
    <span className="inline-flex" role="img" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => <Star key={n} className={`${size} ${n <= Math.round(value) ? "fill-warning text-warning" : "text-muted-foreground/40"}`} />)}
    </span>
  );
}

export function StarInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [hover, setHover] = useState(0);
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n === 1 ? "" : "s"}`}
          onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(0)} onClick={() => onChange(n)} className="rounded p-0.5 focus-visible:outline focus-visible:outline-2">
          <Star className={`h-7 w-7 ${n <= (hover || value) ? "fill-warning text-warning" : "text-muted-foreground/40"}`} />
        </button>
      ))}
    </div>
  );
}

/**
 * One session. Which buttons show is decided by the caller through `actions`; the server still re-checks every action.
 * `viewerIsMentor` decides whose name is shown (the other side).
 */
export function SessionCard({ s, viewerIsMentor, actions }: { s: MentorSession; viewerIsMentor: boolean; actions?: React.ReactNode }) {
  const others = s.participants.filter((p) => p.role === "participant" && p.status === "accepted");
  const tz = myTimeZone();
  const FormatIcon = s.format === "audio" ? Mic : Video;
  const other = viewerIsMentor ? others[0] : s.mentor;
  const waitingOnMe = !!s.proposal && !!s.can_answer_proposal;
  return (
    <div className="rounded-md border bg-card p-4" data-status={s.status}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {other && <PersonAvatar person={other} className="hidden h-11 w-11 sm:flex" />}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/dashboard/session/${s.id}`} className="truncate font-semibold hover:underline">{s.title}</Link>
            <SessionStatusBadge status={s.status} />
            {s.my_invite && <Badge variant="outline" className="text-xs">{s.my_invite === "invited" ? "You are invited" : "Awaiting approval"}</Badge>}
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1"><Calendar className="h-3.5 w-3.5" />{formatWhen(s.starts_at)}</span>
            <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{s.duration_minutes} min</span>
            <span className="inline-flex items-center gap-1"><FormatIcon className="h-3.5 w-3.5" />{s.format === "audio" ? "Audio" : "Video"}</span>
            {(s.status === "confirmed" || s.status === "requested") && <span>{relativeStart(s.starts_at)}</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            {viewerIsMentor
              ? <>With {others.length ? others.map((p) => p.name).join(", ") : "no one yet"}</>
              : <>With <PersonLink person={{ id: s.mentor.id, username: s.mentor.username, full_name: s.mentor.name }} className="font-medium text-foreground hover:underline">{s.mentor.name}</PersonLink></>}
            {other?.username && <span className="text-muted-foreground"> · @{other.username}</span>}
            {" · "}{tz === s.timezone ? "" : `Mentor time zone ${s.timezone}`}
          </p>
          <p className="text-xs text-muted-foreground">Times in your time zone ({tz}){s.created_at ? ` · requested ${formatWhen(s.created_at)}` : ""}</p>
          {viewerIsMentor && s.status === "requested" && (s.conflicts_with_confirmed || (s.competing_requests ?? 0) > 0) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {s.conflicts_with_confirmed && <Badge variant="outline" className="border-destructive/40 text-xs text-destructive">Overlaps a session you confirmed</Badge>}
              {(s.competing_requests ?? 0) > 0 && <Badge variant="outline" className="border-warning/40 text-xs text-warning">{s.competing_requests} other request{s.competing_requests === 1 ? "" : "s"} for this time. Accept one, reject the rest.</Badge>}
            </div>
          )}
          {s.proposal && (
            <div role="status" className="mt-1 rounded-lg border border-primary/30 bg-primary/5 p-2 text-sm">
              <p className="font-medium">{waitingOnMe ? "A new time was suggested for you" : viewerIsMentor ? "You suggested another time. Waiting for an answer" : "Another time was suggested"}</p>
              <p className="text-muted-foreground">{formatWhen(s.proposal.starts_at)}{s.proposal.note ? ` · “${s.proposal.note}”` : ""}</p>
            </div>
          )}
          {s.agenda && <p className="line-clamp-2 text-sm text-foreground/80">{s.agenda}</p>}
          {s.cancel_reason && <p className="text-xs italic text-muted-foreground">Reason: {s.cancel_reason}</p>}
          {s.decision_note && <p className="text-xs italic text-muted-foreground">Note: {s.decision_note}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Busy({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <>{on && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{children}</>;
}
