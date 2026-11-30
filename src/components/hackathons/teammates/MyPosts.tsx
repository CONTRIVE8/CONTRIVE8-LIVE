import { useState } from "react";
import { format, formatDistanceToNow } from "date-fns";
import { Loader2, MessageSquare, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { useMyTeammatePosts, usePostResponses, useTeammateActions, type MyPost } from "@/hooks/useTeammateBoard";
import { closedReasonText } from "@/lib/teammateRules";
import { safeExternalUrl } from "@/lib/hackradarRules";
import { PostFormDialog } from "./PostFormDialog";

function Responses({ postId, onClose }: { postId: string | null; onClose: () => void }) {
  const q = usePostResponses(postId); const { navigateToMessage } = useNavigateToMessage();
  return (
    <Dialog open={!!postId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>People who responded</DialogTitle><DialogDescription>Only you can see this list.</DialogDescription></DialogHeader>
        {q.isLoading ? <Loader2 className="h-5 w-5 animate-spin mx-auto" aria-label="Loading" />
          : q.error ? <p role="alert" className="text-sm text-destructive">Could not load responses.</p>
          : !q.data?.length ? <p className="text-sm text-muted-foreground">No responses yet.</p>
          : <ul className="space-y-3">{q.data.map((r) => (
            <li key={r.id} className="rounded-lg border border-border p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium">{r.responder.full_name || r.responder.username || "Member"}<span className="text-xs text-muted-foreground font-normal">{r.responder.headline ? ` · ${r.responder.headline}` : ""}</span></p>
                <Button size="sm" variant="ghost" onClick={() => navigateToMessage(r.responder.id)}><MessageSquare className="h-3 w-3 mr-1" />Message</Button>
              </div>
              {r.message && <p className="text-sm text-muted-foreground whitespace-pre-line">{r.message}</p>}
              {r.responder.skills?.length > 0 && <div className="flex flex-wrap gap-1">{r.responder.skills.slice(0, 8).map((s) => <Badge key={s} variant="secondary" className="text-[10px]">{s}</Badge>)}</div>}
              <p className="text-[11px] text-muted-foreground">{formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}</p>
            </li>))}</ul>}
      </DialogContent>
    </Dialog>
  );
}

function Detail({ post, onClose }: { post: MyPost | null; onClose: () => void }) {
  return (
    <Dialog open={!!post} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="my-post-detail">
        {post && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words pr-6">{post.headline}</DialogTitle>
              <DialogDescription>{post.hackathon_title} · posted {format(new Date(post.created_at), "MMM d, yyyy")}, updated {format(new Date(post.updated_at), "MMM d, yyyy")}</DialogDescription>
            </DialogHeader>
            <dl className="space-y-3 text-sm">
              <div><dt className="text-[11px] uppercase text-muted-foreground">Status</dt><dd>{post.status === "open" ? "Open" : `Closed${post.closed_reason ? `: ${closedReasonText(post.closed_reason)}` : ""}`}</dd></div>
              {post.message && <div><dt className="text-[11px] uppercase text-muted-foreground">Message</dt><dd className="whitespace-pre-line break-words">{post.message}</dd></div>}
              {post.skills.length > 0 && <div><dt className="text-[11px] uppercase text-muted-foreground">Skills needed</dt><dd className="flex flex-wrap gap-1.5 mt-1">{post.skills.map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}</dd></div>}
              {post.roles.length > 0 && <div><dt className="text-[11px] uppercase text-muted-foreground">Roles needed</dt><dd className="flex flex-wrap gap-1.5 mt-1">{post.roles.map((r) => <Badge key={r} variant="outline">{r}</Badge>)}</dd></div>}
              {post.role_preference && <div><dt className="text-[11px] uppercase text-muted-foreground">Your role</dt><dd>{post.role_preference}</dd></div>}
              {post.availability && <div><dt className="text-[11px] uppercase text-muted-foreground">Availability</dt><dd>{post.availability}</dd></div>}
              {post.team && <div><dt className="text-[11px] uppercase text-muted-foreground">Team</dt><dd>{post.team.name} · {post.team.members}/{post.team.max_size} members{post.spots_needed ? ` · recruiting ${post.spots_needed}` : ""}{post.pending_applications ? ` · ${post.pending_applications} pending application(s)` : ""}</dd></div>}
              <div><dt className="text-[11px] uppercase text-muted-foreground">Links on this post</dt><dd className="flex flex-wrap gap-3">
                {safeExternalUrl(post.github_url) && <a className="text-primary hover:underline" href={safeExternalUrl(post.github_url)!} target="_blank" rel="noreferrer noopener">GitHub</a>}
                {safeExternalUrl(post.portfolio_url) && <a className="text-primary hover:underline" href={safeExternalUrl(post.portfolio_url)!} target="_blank" rel="noreferrer noopener">Portfolio</a>}
                {!safeExternalUrl(post.github_url) && !safeExternalUrl(post.portfolio_url) && <span className="text-muted-foreground">None</span>}</dd></div>
              <div><dt className="text-[11px] uppercase text-muted-foreground">Responses</dt><dd>{post.responses}</dd></div>
            </dl>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function MyPosts({ hackathons }: { hackathons: Array<{ id: string; title: string }> }) {
  const q = useMyTeammatePosts("all"); const act = useTeammateActions();
  const [edit, setEdit] = useState<MyPost | null>(null); const [open, setOpen] = useState<MyPost | null>(null); const [viewing, setViewing] = useState<string | null>(null);
  if (q.isLoading) return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></div>;
  if (q.error) return <p role="alert" className="text-sm text-destructive py-8 text-center">Could not load your posts. Please try again.</p>;
  const posts = q.data ?? [];
  if (!posts.length) return <p className="text-sm text-muted-foreground text-center py-12 border border-dashed border-border/60 rounded-md">You have not posted yet. Use "Find teammates" to create your first post.</p>;
  return (
    <div className="space-y-3" data-testid="my-posts">
      {posts.map((p) => (
        <Card key={p.id} className="border-border/60"><CardContent className="p-4 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <button type="button" onClick={() => setOpen(p)} className="font-medium break-words text-left hover:text-primary focus-visible:underline" aria-label={`Open post: ${p.headline}`}>{p.headline}</button>
              <p className="text-xs text-muted-foreground">{p.hackathon_title} · updated {formatDistanceToNow(new Date(p.updated_at), { addSuffix: true })}</p>
            </div>
            <Badge variant={p.status === "open" ? "default" : "secondary"}>{p.status === "open" ? "Open" : "Closed"}</Badge>
          </div>
          {p.status === "closed" && p.closed_reason && <p className="text-xs text-muted-foreground">{closedReasonText(p.closed_reason)}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>{p.responses} response{p.responses === 1 ? "" : "s"}</span>
            {p.team && <span>Team {p.team.name}: {p.team.members}/{p.team.max_size}{p.pending_applications ? ` · ${p.pending_applications} pending application${p.pending_applications === 1 ? "" : "s"}` : ""}</span>}
          </div>
          {p.status === "closed" && p.reopen_problem && <p className="text-xs text-warning">Can't reopen yet: {p.reopen_problem}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="ghost" onClick={() => setOpen(p)}>View details</Button>
            <Button size="sm" variant="outline" onClick={() => setEdit(p)}><Pencil className="h-3 w-3 mr-1" />Edit</Button>
            {!p.team_id && <Button size="sm" variant="outline" onClick={() => setViewing(p.id)} disabled={!p.responses}>View responses</Button>}
            {p.status === "open"
              ? <Button size="sm" variant="outline" disabled={act.close.isPending} onClick={() => act.close.mutate(p.id)}>Close post</Button>
              : <Button size="sm" variant="outline" disabled={act.reopen.isPending || !!p.reopen_problem} onClick={() => act.reopen.mutate(p.id)}>Reopen</Button>}
            <AlertDialog>
              <AlertDialogTrigger asChild><Button size="sm" variant="ghost" className="text-destructive">Delete</Button></AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader><AlertDialogTitle>Delete this post?</AlertDialogTitle><AlertDialogDescription>"{p.headline}" and its responses will be removed. This cannot be undone. Your team, if any, is not affected.</AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>Keep it</AlertDialogCancel><AlertDialogAction onClick={() => act.remove.mutate(p.id)}>Delete post</AlertDialogAction></AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </CardContent></Card>
      ))}
      <PostFormDialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)} hackathons={hackathons} post={edit} />
      <Detail post={open} onClose={() => setOpen(null)} />
      <Responses postId={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
