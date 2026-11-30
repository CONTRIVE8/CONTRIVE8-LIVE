import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useInviteToSession, useInvitees, useSession } from "@/hooks/useMentorPlatform";
import { PersonChip } from "@/components/mentor/MentorUi";
import { RESULT_TEXT, describeInvite, invitePolicyOf, type InviteResponse } from "@/lib/meetingInvites";
import { friendlyError, type MentorPerson } from "@/lib/mentorPlatform";

/**
 * Add people to a session. Only people you are allowed to see are found. The server decides, person by person, whether each invitation goes out,
 * waits for the mentor, or is refused (already in, already pending, no room left); this dialog shows exactly what it answered and never
 * claims success before it has.
 */
export function InviteDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<MentorPerson[]>([]);
  const [outcome, setOutcome] = useState<InviteResponse | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const invite = useInviteToSession();
  const session = useSession(sessionId).data;
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const found = useInvitees(sessionId, q);
  const shown = (found.data ?? []).filter((p) => !picked.some((x) => x.id === p.id));
  const isAttendee = session?.my_role === "participant";
  const asksFirst = isAttendee && invitePolicyOf(session ?? {}) === "approval";
  const places = session && session.capacity_used != null ? `${session.capacity_used} of ${session.capacity} places taken (not counting the mentor).` : null;

  const send = () => {
    setFailure(null);
    invite.mutate({ sessionId, userIds: picked.map((p) => p.id) }, {
      onSuccess: (r) => { setOutcome(r as InviteResponse); setPicked([]); },
      onError: (e) => setFailure(friendlyError(e, "The invitation could not be sent.")),
    });
  };

  if (outcome) {
    const d = describeInvite(outcome);
    const Icon = d.tone === "success" ? CheckCircle2 : d.tone === "warning" ? AlertTriangle : XCircle;
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Icon className={d.tone === "success" ? "h-5 w-5 text-success" : d.tone === "warning" ? "h-5 w-5 text-warning" : "h-5 w-5 text-destructive"} aria-hidden />{d.title}</DialogTitle>
            <DialogDescription>{outcome.used} of {outcome.capacity} places are taken or held by an open invitation (not counting the mentor).</DialogDescription>
          </DialogHeader>
          <ul className="space-y-1.5" aria-label="Invitation results">
            {outcome.results.map((r) => (
              <li key={r.user_id} className="flex items-center justify-between gap-3 rounded-lg border p-2 text-sm">
                <span className="truncate font-medium">{r.name}</span>
                <span className={r.result === "invited" || r.result === "requested" ? "text-success " : "text-muted-foreground"}>{RESULT_TEXT[r.result] ?? r.result}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setOutcome(null); setText(""); setQ(""); }}>Add more people</Button>
            <Button onClick={onClose}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add people to this meeting</DialogTitle>
          <DialogDescription>
            Search by name or username and tick one or more people.
            {asksFirst ? " The mentor is asked to approve your guests before they are invited." : ""}{places ? ` ${places}` : ""}
          </DialogDescription>
        </DialogHeader>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search people" aria-label="Search people" autoFocus />
        <div className="max-h-56 space-y-2 overflow-y-auto">
          {q.length >= 2 && found.isLoading && <p className="text-sm text-muted-foreground">Searching…</p>}
          {found.isError && <p className="text-sm text-destructive">Search failed. <button className="underline" onClick={() => found.refetch()}>Retry</button></p>}
          {q.length >= 2 && !found.isLoading && !found.isError && shown.length === 0 && <p className="text-sm text-muted-foreground">No one found.</p>}
          {picked.map((p) => <label key={p.id} className="flex items-center gap-2"><Checkbox checked onCheckedChange={() => setPicked((l) => l.filter((x) => x.id !== p.id))} /><PersonChip person={p} /></label>)}
          {shown.map((p) => <label key={p.id} className="flex items-center gap-2"><Checkbox checked={false} onCheckedChange={() => setPicked((l) => [...l, p])} /><PersonChip person={p} /></label>)}
        </div>
        {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={picked.length === 0 || invite.isPending} onClick={send}>
            {invite.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{asksFirst ? "Ask to invite" : "Invite"} {picked.length || ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
