import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { ExternalLink, Github, Loader2, Lock, MessageSquare, Send, UserPlus, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { useTeammateActions, type PostItem } from "@/hooks/useTeammateBoard";
import { applyBlockText, matchLabel, matchTone, myPostsHref } from "@/lib/teammateRules";
import { safeExternalUrl } from "@/lib/hackradarRules";
import { PostDetailDialog } from "./PostDetail";

type Mode = "apply" | "respond" | "invite" | null;

export function PostActions({ post, signedIn }: { post: PostItem; signedIn: boolean }) {
  const [mode, setMode] = useState<Mode>(null);
  const { navigateToMessage } = useNavigateToMessage();
  const a = post.actions; const team = post.team;
  const block = applyBlockText(a.apply_block);
  return (
    <>
      <div className="flex flex-wrap gap-2">
          {post.is_owner ? <Button size="sm" variant="outline" asChild><Link to={myPostsHref()}>Your post: manage in My posts</Link></Button>
            : !signedIn ? <Button size="sm" asChild><Link to="/auth">Sign in to respond</Link></Button>
            : (
              <>
                {team && !block && <Button size="sm" onClick={() => setMode("apply")}><Users className="h-3 w-3 mr-1" />Apply to team</Button>}
                {!team && !a.responded && <Button size="sm" onClick={() => setMode("respond")}><Send className="h-3 w-3 mr-1" />I'm interested</Button>}
                {!team && a.responded && <Badge variant="secondary">Response sent</Badge>}
                {a.invite_team && <Button size="sm" variant="outline" onClick={() => setMode("invite")}><UserPlus className="h-3 w-3 mr-1" />Invite to {a.invite_team.name}</Button>}
                {a.can_message && <Button size="sm" variant="ghost" onClick={() => navigateToMessage(post.author.id)}><MessageSquare className="h-3 w-3 mr-1" />Message</Button>}
              </>
            )}
          {team && block && signedIn && !post.is_owner && <span className="text-xs text-muted-foreground self-center" data-testid="apply-block">{block}</span>}
        </div>
      <ActionDialog mode={mode} post={post} onClose={() => setMode(null)} />
    </>
  );
}

export function PostCard({ post, signedIn, showHackathon = true }: { post: PostItem; signedIn: boolean; showHackathon?: boolean }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const m = post.match; const team = post.team;
  const gh = safeExternalUrl(post.links?.github); const pf = safeExternalUrl(post.links?.portfolio);
  const author = post.author.full_name || post.author.username || "Member";

  return (
    <Card className="border-border/60" data-testid="post-card">
      <CardContent className="p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="font-semibold text-foreground break-words"><button type="button" onClick={() => setOpen(true)} className="text-left hover:text-primary focus-visible:underline" aria-label={`Open post: ${post.headline}`}>{post.headline}</button></h4>
            <p className="text-xs text-muted-foreground mt-1">
              {post.author.username ? <Link to={`/dashboard/profile/${post.author.username}`} className="hover:text-primary">{author}</Link> : author}
              {post.author.headline ? ` · ${post.author.headline}` : ""} · {formatDistanceToNow(new Date(post.created_at), { addSuffix: true })}
            </p>
            {showHackathon && post.hackathon_title && (
              <button type="button" onClick={() => navigate(`/dashboard/hackathon/${post.hackathon_id}`)} className="text-xs text-primary hover:underline mt-1 inline-flex items-center gap-1">{post.hackathon_title}<ExternalLink className="h-3 w-3" aria-hidden /></button>
            )}
          </div>
          <span className={`text-xs font-medium shrink-0 text-right ${matchTone(m.level)}`} data-testid="match-label">{matchLabel(m)}</span>
        </div>

        {post.message && <p className="text-sm text-muted-foreground whitespace-pre-line break-words line-clamp-3">{post.message}</p>}

        {team && (
          <p className="text-xs text-muted-foreground flex items-center gap-1"><Users className="h-3 w-3" aria-hidden />Team <span className="font-medium text-foreground">{team.name}</span> · {team.members}/{team.max_size} members{post.spots_needed ? ` · recruiting ${post.spots_needed}` : ""}</p>
        )}

        {(post.skills.length > 0 || post.roles.length > 0) && (
          <div className="flex flex-wrap gap-1.5">
            {post.skills.map((s) => (
              <Badge key={s} variant={m.matched.includes(s) ? "default" : "secondary"} className="text-[10px]" title={m.matched.includes(s) ? "You have this skill" : undefined}>{s}</Badge>
            ))}
            {post.roles.map((r) => <Badge key={`r-${r}`} variant="outline" className="text-[10px]">{r}</Badge>)}
          </div>
        )}
        {m.level === "partial" || m.level === "few" || m.level === "strong" ? (
          m.missing.length > 0 && <p className="text-[11px] text-muted-foreground">Not on your profile yet: {m.missing.join(", ")}</p>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground pt-2 border-t border-border/50">
          {gh && <a href={gh} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-primary"><Github className="h-3 w-3" aria-hidden />GitHub</a>}
          {pf && <a href={pf} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 hover:text-primary"><ExternalLink className="h-3 w-3" aria-hidden />Portfolio</a>}
          {post.links_locked === "sign_in" && <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" aria-hidden />Sign in to see links</span>}
          {post.availability && <span>{post.availability}</span>}
          {post.role_preference && <span>Wants to be: {post.role_preference}</span>}
        </div>

        <div className="flex flex-wrap items-start gap-2">
          <PostActions post={post} signedIn={signedIn} />
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>View details</Button>
        </div>
      <PostDetailDialog post={open ? post : null} signedIn={signedIn} onClose={() => setOpen(false)} />
      </CardContent>

    </Card>
  );
}

function ActionDialog({ mode, post, onClose }: { mode: Mode; post: PostItem; onClose: () => void }) {
  const act = useTeammateActions();
  const [message, setMessage] = useState(""); const [role, setRole] = useState("");
  const pending = act.apply.isPending || act.respond.isPending || act.invite.isPending;
  const title = mode === "apply" ? `Apply to ${post.team?.name ?? "this team"}` : mode === "invite" ? `Invite ${post.author.full_name ?? "this member"} to ${post.actions.invite_team?.name ?? "your team"}` : "Tell them you're interested";
  const desc = mode === "apply" ? "The team owner sees your message and can accept or decline."
    : mode === "invite" ? "They can accept or decline. The invitation is rejected if your team is full."
    : "The author is notified with your message and can reply to you directly.";
  const send = async () => {
    try {
      if (mode === "apply") await act.apply.mutateAsync({ team: post.team!.id, message, role });
      else if (mode === "invite") await act.invite.mutateAsync({ team: post.actions.invite_team!.id, invitee: post.author.id, message });
      else await act.respond.mutateAsync({ post: post.id, message });
      setMessage(""); setRole(""); onClose();
    } catch { /* shown by the hook */ }
  };
  return (
    <Dialog open={!!mode} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{desc}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {mode === "apply" && <div><Label className="text-xs" htmlFor={`ar-${post.id}`}>Role you'd take</Label><Input id={`ar-${post.id}`} value={role} maxLength={40} onChange={(e) => setRole(e.target.value)} placeholder="Frontend engineer" /></div>}
          <div><Label className="text-xs" htmlFor={`am-${post.id}`}>Message {mode === "respond" ? "(optional)" : ""}</Label><Textarea id={`am-${post.id}`} value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} placeholder="What you bring and why this is a fit" /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={pending} onClick={send}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : mode === "apply" ? "Send application" : mode === "invite" ? "Send invitation" : "Send"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
