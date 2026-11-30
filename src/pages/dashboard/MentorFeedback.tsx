import { Link } from "react-router-dom";
import { MessageSquareHeart, MessagesSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useReceivedReviews } from "@/hooks/useMentorPlatform";
import { useMyFeedback } from "@/hooks/usePlatformFeedback";
import { PersonChip, QueryState, Stars } from "@/components/mentor/MentorUi";
import { formatWhen } from "@/lib/mentorPlatform";

/**
 * Feedback: what mentees wrote about your sessions (read-only; you can't edit or delete it, and you only ever see your own),
 * plus the way to send feedback about CONTRIVE8 itself, which is kept separate.
 */
export default function MentorFeedback() {
  const q = useReceivedReviews();
  const mine = useMyFeedback("mentor");
  const unread = (mine.data ?? []).filter((f) => f.unread_reply).length;
  const d = q.data;
  const max = d ? Math.max(1, ...Object.values(d.distribution ?? {}).map(Number)) : 1;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Feedback</h1>
        <p className="text-muted-foreground">Ratings and comments from mentees after completed sessions.</p>
      </div>

      <QueryState query={q} empty={!!d && d.count === 0} emptyTitle="No mentee feedback yet" emptyHint="After a session is completed, the mentee can rate it. Their rating and comment appear here.">
        {d && (
          <div className="space-y-5">
            <Card><CardContent className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center">
              <div className="text-center sm:w-36"><p className="text-4xl font-bold">{d.rating != null ? d.rating.toFixed(1) : "–"}</p><Stars value={d.rating ?? 0} /><p className="mt-1 text-xs text-muted-foreground">{d.count} review{d.count === 1 ? "" : "s"}</p></div>
              <ul className="flex-1 space-y-1" aria-label="Rating breakdown">
                {[5, 4, 3, 2, 1].map((n) => {
                  const c = Number(d.distribution?.[String(n)] ?? 0);
                  return <li key={n} className="flex items-center gap-2 text-xs"><span className="w-4 text-right">{n}</span><div className="h-2 flex-1 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-warning/30" style={{ width: `${(c / max) * 100}%` }} /></div><span className="w-6 text-muted-foreground">{c}</span></li>;
                })}
              </ul>
            </CardContent></Card>
            <ul className="space-y-3">
              {d.items.map((r) => (
                <li key={r.id} className="space-y-2 rounded-md border bg-card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2"><PersonChip person={r.reviewer} /><Stars value={r.rating} /></div>
                  {r.body ? <p className="whitespace-pre-wrap text-sm">{r.body}</p> : <p className="text-sm italic text-muted-foreground">No comment.</p>}
                  <p className="text-xs text-muted-foreground">Session: {r.session_title} · {formatWhen(r.created_at)}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </QueryState>

      <Card>
        <CardHeader><CardTitle className="text-base">Feedback about CONTRIVE8</CardTitle><CardDescription>This is separate from mentee feedback. It goes to the CONTRIVE8 team, who can reply to you.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button asChild variant="outline"><Link to="/dashboard/mentor/give-feedback"><MessageSquareHeart className="mr-2 h-4 w-4" />Give Mentor Feedback</Link></Button>
          <Button asChild variant="outline"><Link to="/dashboard/mentor/my-feedback"><MessagesSquare className="mr-2 h-4 w-4" />My Feedback{unread > 0 && <Badge className="ml-2">{unread}</Badge>}</Link></Button>
        </CardContent>
      </Card>
    </div>
  );
}
