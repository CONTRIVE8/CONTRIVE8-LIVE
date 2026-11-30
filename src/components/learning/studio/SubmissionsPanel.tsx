import { useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, FileText, Inbox, Loader2, RotateCcw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { PersonLink } from "@/components/profile/PersonLink";
import { useMediaUrl, useSubmissions, type SubmissionRow } from "@/hooks/useLearning";
import { isHttpUrl } from "./studioModel";
import { cn } from "@/lib/utils";

const initials = (n?: string | null) => (n ? n.split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2) : "U");
const SUBMISSION_STATUS: Record<string, { label: string; tone: string }> = {
  submitted: { label: "Waiting for review", tone: "border-warning/40 bg-warning/10 text-warning " },
  needs_changes: { label: "Changes requested", tone: "border-clay/40 bg-clay/10 text-clay " },
  accepted: { label: "Accepted", tone: "border-success/40 bg-success/10 text-success " },
};

function SubmissionFile({ path }: { path: string }) {
  const url = useMediaUrl(path);
  if (url.isLoading) return <Skeleton className="h-8 w-40" />;
  if (url.isError || !url.data) return <p className="text-xs text-destructive">Couldn't load the attached file.</p>;
  return (
    <a href={url.data} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm hover:bg-muted">
      <FileText className="h-4 w-4" aria-hidden />Attached file<span className="sr-only"> (opens in a new tab)</span><ExternalLink className="h-3 w-3 text-muted-foreground" aria-hidden />
    </a>
  );
}

function SubmissionCard({ s, onReview, reviewing }: {
  s: SubmissionRow; reviewing: boolean; onReview: (id: string, status: "accepted" | "needs_changes", feedback: string) => Promise<void>;
}) {
  const [feedback, setFeedback] = useState(s.feedback ?? "");
  const st = SUBMISSION_STATUS[s.status] ?? SUBMISSION_STATUS.submitted;
  const person = s.student;
  const name = person.full_name || person.username || "Student";
  const fid = `feedback-${s.id}`;

  return (
    <li className="space-y-4 rounded-md border border-border/60 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PersonLink person={person} className="flex min-w-0 items-center gap-2 hover:text-primary">
          <Avatar className="h-8 w-8"><AvatarImage src={person.avatar_url ?? undefined} alt="" /><AvatarFallback className="text-xs">{initials(person.full_name)}</AvatarFallback></Avatar>
          <span className="truncate text-sm font-medium">{name}</span>
        </PersonLink>
        <div className="flex items-center gap-2">
          <time className="text-xs text-muted-foreground" dateTime={s.updated_at}>{new Date(s.updated_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</time>
          <Badge variant="outline" className={cn("font-medium", st.tone)}>{st.label}</Badge>
        </div>
      </div>

      {s.body.trim() && <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-sm">{s.body}</p>}

      {(s.links.length > 0 || s.file_path) && (
        <div className="flex flex-wrap items-center gap-2">
          {s.links.map((l) => isHttpUrl(l)
            ? <a key={l} href={l} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm hover:bg-muted"><ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate">{l}</span><span className="sr-only"> (opens in a new tab)</span></a>
            : <span key={l} className="max-w-full truncate rounded-md border px-2.5 py-1.5 text-sm text-muted-foreground">{l}</span>)}
          {s.file_path && <SubmissionFile path={s.file_path} />}
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor={fid}>Feedback for {name}</Label>
        <Textarea id={fid} rows={3} maxLength={2000} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="What went well, and what to improve." />
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" disabled={reviewing} onClick={() => onReview(s.id, "accepted", feedback.trim())}>
            {reviewing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}Accept
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={reviewing || !feedback.trim()} onClick={() => onReview(s.id, "needs_changes", feedback.trim())}>
            <RotateCcw className="mr-1.5 h-4 w-4" />Needs changes
          </Button>
        </div>
        {!feedback.trim() && <p className="text-xs text-muted-foreground">Write feedback to ask for changes.</p>}
      </div>
    </li>
  );
}

/** The mentor's review queue for a project or assignment. */
export function SubmissionsPanel({ contentId }: { contentId: string }) {
  const { data, isLoading, isError, refetch, review } = useSubmissions(contentId);
  const [busyId, setBusyId] = useState<string | null>(null);

  const onReview = async (id: string, status: "accepted" | "needs_changes", feedback: string) => {
    setBusyId(id);
    try { await review.mutateAsync({ id, status, feedback }); } catch { /* toasted by the hook */ } finally { setBusyId(null); }
  };

  const rows = data ?? [];
  const waiting = rows.filter((r) => r.status === "submitted").length;

  return (
    <section className="space-y-4" aria-labelledby="subs-heading">
      <div>
        <h3 id="subs-heading" className="text-base font-semibold">Submissions <span className="text-muted-foreground">({rows.length})</span></h3>
        {waiting > 0 && <p className="text-xs text-muted-foreground">{waiting} waiting for your review</p>}
      </div>
      {isLoading && <div className="space-y-3" aria-busy="true"><Skeleton className="h-40 w-full" /><Skeleton className="h-40 w-full" /></div>}
      {isError && (
        <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't load submissions</AlertTitle>
          <AlertDescription className="flex items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => refetch()}>Retry</Button></AlertDescription></Alert>
      )}
      {!isLoading && !isError && rows.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-md border border-dashed p-8 text-center">
          <Inbox className="h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="font-medium">No submissions yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">When learners submit their work it will show up here for review.</p>
        </div>
      )}
      <ul className="space-y-3">
        {rows.map((s) => <SubmissionCard key={s.id} s={s} reviewing={busyId === s.id} onReview={onReview} />)}
      </ul>
    </section>
  );
}
