import { useState } from "react";
import { formatDistanceToNow, format } from "date-fns";
import { Activity, CheckCircle2, FilePlus2, Loader2, PenLine, Trash2, UserCog, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PersonAvatar } from "@/components/workspace/TeamBits";
import { activityView, type ActivityEntry, type ActivityTone } from "@/lib/teamWorkspace";

const TONE_ICON: Record<ActivityTone, React.ElementType> = { create: FilePlus2, update: PenLine, done: CheckCircle2, member: UserCog, danger: Trash2, info: Info };
const TONE_CLASS: Record<ActivityTone, string> = {
  create: "text-primary bg-primary/10", update: "text-warning bg-warning/10", done: "text-success bg-success/10",
  member: "text-primary bg-primary/10", danger: "text-destructive bg-destructive/10", info: "text-muted-foreground bg-muted",
};

/** Who did what, when - newest first. The history is written by the database itself; nobody (not even an admin) can edit or delete an entry. */
export function WorkspaceActivity({ entries, isLoading, isError, onRetry, onLoadMore }: {
  entries: ActivityEntry[]; isLoading: boolean; isError: boolean; onRetry: () => void; onLoadMore: () => Promise<number>;
}) {
  const [more, setMore] = useState(false);
  const [done, setDone] = useState(false);
  const loadMore = async () => { setMore(true); try { const n = await onLoadMore(); if (n === 0) setDone(true); } finally { setMore(false); } };
  return (
    <Card className="bg-card/80 border-border/50">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2"><Activity className="h-5 w-5 text-primary" /> Activity</CardTitle>
        <CardDescription>Every important change by anyone on the team, in order.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading activity…</p>
          : isError ? <p className="text-sm text-destructive" role="alert">Couldn't load the activity. <button className="underline" onClick={onRetry}>Try again</button></p>
          : entries.length === 0 ? <p className="text-sm text-muted-foreground text-center py-6">Nothing has happened yet.</p>
          : (
            <>
              <ol className="space-y-3" aria-label="Activity history">
                {entries.map((a) => {
                  const v = activityView(a.action);
                  const Icon = TONE_ICON[v.tone];
                  return (
                    <li key={a.id} className="flex gap-3" data-testid="activity-entry">
                      <span className={`mt-0.5 h-8 w-8 shrink-0 rounded-full flex items-center justify-center ${TONE_CLASS[v.tone]}`}><Icon className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm"><span className="font-medium">{a.actor_name}</span> <span className="text-muted-foreground">{v.label}</span></p>
                        {a.summary && <p className="text-sm text-foreground/80 break-words">{a.summary}</p>}
                        <time className="text-xs text-muted-foreground" dateTime={a.created_at} title={format(new Date(a.created_at), "PPpp")}>{formatDistanceToNow(new Date(a.created_at), { addSuffix: true })}</time>
                      </div>
                      <PersonAvatar person={{ full_name: a.actor_name, username: null, avatar_url: a.actor_avatar }} className="h-6 w-6 hidden sm:flex" />
                    </li>
                  );
                })}
              </ol>
              {!done && entries.length >= 30 && (
                <div className="pt-4 text-center"><Button variant="outline" size="sm" onClick={loadMore} disabled={more}>{more && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Show older activity</Button></div>
              )}
            </>
          )}
      </CardContent>
    </Card>
  );
}
