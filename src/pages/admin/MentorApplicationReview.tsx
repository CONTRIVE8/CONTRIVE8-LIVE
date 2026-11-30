import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle, ExternalLink, Loader2, PauseCircle, PlayCircle, ShieldAlert, XCircle } from "lucide-react";
import { format } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ApplicationDetails } from "@/components/mentor/ApplicationDetails";
import { useApplicationDecisions, useApplicationRecord, type ReviewRecord } from "@/hooks/useAdminMentorApplications";
import { initials } from "@/lib/mentorPlatform";
import { APPLICATION_STATUS_LABEL, STATUS_COLORS as statusColors } from "@/lib/mentorApplication";

type Action = "approve" | "reject" | "suspend" | "reinstate" | null;
const when = (s: string | null | undefined) => (s ? format(new Date(s), "d MMM yyyy, HH:mm") : "Not available");

/** One application in full, with the decision tools. Every decision runs in the database, which re-checks that the caller is an admin and that the status is still what this screen shows. */
export default function MentorApplicationReview() {
  const { applicationId } = useParams();
  const rec = useApplicationRecord(applicationId);
  const decisions = useApplicationDecisions();
  const [action, setAction] = useState<Action>(null);
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");

  const close = () => { setAction(null); setText(""); setNotes(""); };
  const busy = decisions.approve.isPending || decisions.reject.isPending || decisions.suspend.isPending || decisions.reinstate.isPending;

  if (rec.isLoading) return <div className="flex h-96 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Loading" /></div>;
  if (rec.isError || !rec.data) {
    const msg = (rec.error as Error | null)?.message ?? "";
    return (
      <div className="mx-auto max-w-xl space-y-4 py-16 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-muted-foreground" />
        <h1 className="text-xl font-semibold">{/not found/i.test(msg) ? "This application was not found" : "The application could not be opened"}</h1>
        <p className="text-sm text-muted-foreground">{/not found/i.test(msg) ? "It may have been removed." : msg || "Check your connection and try again."}</p>
        <div className="flex justify-center gap-3"><Button variant="outline" onClick={() => rec.refetch()}>Try again</Button><Button asChild><Link to="/admin/approvals">Back to Mentor Approvals</Link></Button></div>
      </div>
    );
  }
  const r: ReviewRecord = rec.data;
  const a = r.application;
  const name = a.full_name || r.applicant.full_name || "Unknown applicant";

  const run = () => {
    const done = { onSuccess: close };
    if (action === "approve") decisions.approve.mutate({ id: a.id, feedback: text, notes }, done);
    if (action === "reject") decisions.reject.mutate({ id: a.id, feedback: text, notes }, done);
    if (action === "suspend") decisions.suspend.mutate({ id: a.id, reason: text, notes }, done);
    if (action === "reinstate") decisions.reinstate.mutate({ id: a.id, note: text }, done);
  };
  const needsText = action === "reject" || action === "suspend";
  const copy: Record<Exclude<Action, null>, { title: string; description: string; label: string; field: string; destructive?: boolean }> = {
    approve: { title: `Approve ${name} as a mentor?`, description: "They get mentor access, appear in Find Mentor, can be booked, and are notified. They keep their student access too.", label: "Approve application", field: "Note to the applicant (optional)" },
    reject: { title: "Reject this application", description: "The applicant is notified with this reason and can improve the application and apply again.", label: "Reject application", field: "Reason for the applicant (required)", destructive: true },
    suspend: { title: `Suspend ${name}?`, description: "They disappear from Find Mentor, lose mentor access and cannot be booked. Upcoming sessions are cancelled and the participants are told.", label: "Suspend mentor", field: "Reason shown to the mentor (required)", destructive: true },
    reinstate: { title: `Reinstate ${name}?`, description: "Their mentor access, visibility and booking eligibility are restored, and they are notified.", label: "Reinstate mentor", field: "Note to the mentor (optional)" },
  };

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to="/admin/approvals"><ArrowLeft className="mr-1 h-4 w-4" />Mentor Approvals</Link></Button>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Avatar className="h-16 w-16"><AvatarImage src={r.applicant.avatar_url || undefined} alt="" /><AvatarFallback className="bg-primary text-white">{initials(name)}</AvatarFallback></Avatar>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold">{name}</h1>
            <Badge className={`${statusColors[a.status]} border-0`}>{APPLICATION_STATUS_LABEL[a.status]}</Badge>
            {r.applicant.is_banned && <Badge variant="destructive">Account banned</Badge>}
          </div>
          <p className="text-sm text-muted-foreground">{a.headline || r.applicant.headline || "No headline"}</p>
          <p className="text-xs text-muted-foreground">Submitted {when(a.created_at)}{a.reviewed_at && a.status !== "pending" ? ` · last decision ${when(a.reviewed_at)}` : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {r.applicant.username && <Button asChild variant="outline" size="sm"><a href={`/dashboard/profile/${r.applicant.username}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />Applicant profile</a></Button>}
          {r.mentor && a.status === "approved" && <Button asChild variant="outline" size="sm"><a href={`/dashboard/mentor/${r.mentor.id}`} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />Public mentor profile</a></Button>}
        </div>
      </div>

      {a.status === "pending" && (
        <div className="flex flex-col gap-3 rounded-md border border-warning/30 bg-warning/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">This application is waiting for a decision.</p>
          <div className="flex gap-2">
            <Button variant="outline" className="hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => setAction("reject")}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
            <Button disabled={busy} onClick={() => setAction("approve")}><CheckCircle className="mr-1 h-4 w-4" />Approve</Button>
          </div>
        </div>
      )}
      {a.status === "approved" && (
        <div className="flex flex-col gap-3 rounded-md border p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">This mentor is live in Find Mentor. Suspending hides them, blocks bookings and cancels upcoming sessions.</p>
          <Button variant="outline" className="hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => setAction("suspend")}><PauseCircle className="mr-1 h-4 w-4" />Suspend mentor</Button>
        </div>
      )}
      {a.status === "suspended" && (
        <div className="flex flex-col gap-3 rounded-md border border-warning/30 bg-warning/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">Suspended{a.admin_feedback ? `: ${a.admin_feedback}` : ""}</p>
          <Button disabled={busy} onClick={() => setAction("reinstate")}><PlayCircle className="mr-1 h-4 w-4" />Reinstate mentor</Button>
        </div>
      )}
      {a.status === "rejected" && a.admin_feedback && <p className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm"><span className="font-medium">Reason given to the applicant:</span> {a.admin_feedback}</p>}

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <ApplicationDetails a={{ ...a, years_experience: a.years_experience }} />

        <aside className="space-y-4">
          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Account</CardTitle></CardHeader><CardContent className="space-y-1.5 text-sm">
            <p><span className="text-muted-foreground">Sign-in email:</span> {r.account.email || "Not available"}</p>
            <p><span className="text-muted-foreground">Joined:</span> {when(r.account.created_at)}</p>
            <p><span className="text-muted-foreground">Last sign-in:</span> {when(r.account.last_sign_in_at)}</p>
            <p className="flex flex-wrap items-center gap-1"><span className="text-muted-foreground">Roles:</span>{r.account.roles.length ? r.account.roles.map((x) => <Badge key={x} variant="secondary" className="font-normal capitalize">{x}</Badge>) : "None"}</p>
            {r.other_applications > 0 && <p className="text-muted-foreground">{r.other_applications} earlier application{r.other_applications === 1 ? "" : "s"} by this person.</p>}
          </CardContent></Card>

          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Existing CONTRIVE8 profile</CardTitle></CardHeader><CardContent className="space-y-1.5 text-sm">
            <p><span className="text-muted-foreground">Headline:</span> {r.applicant.headline || <span className="italic text-muted-foreground">Not provided</span>}</p>
            <p><span className="text-muted-foreground">Location:</span> {r.applicant.location || <span className="italic text-muted-foreground">Not provided</span>}</p>
            <p className="whitespace-pre-wrap"><span className="text-muted-foreground">Bio:</span> {r.applicant.bio || <span className="italic text-muted-foreground">Not provided</span>}</p>
            <p className="flex flex-wrap items-center gap-1"><span className="text-muted-foreground">Skills:</span>{r.applicant.skills?.length ? r.applicant.skills.map((s) => <Badge key={s} variant="secondary" className="font-normal">{s}</Badge>) : <span className="italic text-muted-foreground">Not provided</span>}</p>
          </CardContent></Card>

          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Private notes</CardTitle></CardHeader><CardContent className="text-sm">
            {r.private_notes ? <p className="whitespace-pre-wrap">{r.private_notes}</p> : <p className="italic text-muted-foreground">None. Notes are saved with a decision and are never shown to the applicant.</p>}
          </CardContent></Card>

          <Card><CardHeader className="pb-2"><CardTitle className="text-base">Review history</CardTitle></CardHeader><CardContent>
            {r.history.length === 0 ? <p className="text-sm italic text-muted-foreground">No history yet.</p> : (
              <ol className="space-y-3 text-sm">
                {r.history.map((h) => (
                  <li key={h.id} className="border-l-2 pl-3"><p className="font-medium capitalize">{h.action}<span className="font-normal text-muted-foreground"> · {h.action === "submitted" ? "applicant" : h.actor_name}</span></p><p className="text-xs text-muted-foreground">{when(h.created_at)}</p>{h.note && <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{h.note}</p>}</li>
                ))}
              </ol>
            )}
          </CardContent></Card>
        </aside>
      </div>

      <Dialog open={action !== null} onOpenChange={(o) => !o && !busy && close()}>
        <DialogContent>
          {action && (
            <>
              <DialogHeader><DialogTitle>{copy[action].title}</DialogTitle><DialogDescription>{copy[action].description}</DialogDescription></DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1.5"><Label htmlFor="decision-text">{copy[action].field}</Label><Textarea id="decision-text" rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder={action === "reject" ? "e.g. Please add more detail about your experience and the areas you can help with." : undefined} /></div>
                {action !== "reinstate" && <div className="space-y-1.5"><Label htmlFor="decision-notes">Private notes (optional, only admins see these)</Label><Textarea id="decision-notes" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>}
              </div>
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
                <Button variant={copy[action].destructive ? "destructive" : "default"} disabled={busy || (needsText && !text.trim())} onClick={run}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{copy[action].label}</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
