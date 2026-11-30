import { Link } from "react-router-dom";
import { format } from "date-fns";
import { ExternalLink, Github, Lock, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { PostItem } from "@/hooks/useTeammateBoard";
import { safeExternalUrl } from "@/lib/hackradarRules";
import { matchLabel, matchTone } from "@/lib/teammateRules";
import { PostActions } from "./PostCard";

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="text-sm text-foreground mt-0.5 break-words">{children}</dd></div>
);

/** The whole post, readable in one place: full message, every skill and role, the team, links, dates, and the actions. */
export function PostDetailDialog({ post, signedIn, onClose }: { post: PostItem | null; signedIn: boolean; onClose: () => void }) {
  const gh = safeExternalUrl(post?.links?.github); const pf = safeExternalUrl(post?.links?.portfolio);
  return (
    <Dialog open={!!post} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl" data-testid="post-detail">
        {post && (
          <>
            <DialogHeader>
              <DialogTitle className="break-words pr-6">{post.headline}</DialogTitle>
              <DialogDescription>
                {post.hackathon_title ? <>For <Link to={`/dashboard/hackathon/${post.hackathon_id}`} className="text-primary hover:underline">{post.hackathon_title}</Link> · </> : null}
                posted {format(new Date(post.created_at), "MMM d, yyyy")}{post.updated_at !== post.created_at ? `, updated ${format(new Date(post.updated_at), "MMM d, yyyy")}` : ""}
              </DialogDescription>
            </DialogHeader>
            <dl className="space-y-4">
              <Row label="Posted by">
                {post.author.username ? <Link to={`/dashboard/profile/${post.author.username}`} className="text-primary hover:underline">{post.author.full_name || post.author.username}</Link> : post.author.full_name || "Member"}
                {post.author.headline ? <span className="text-muted-foreground"> · {post.author.headline}</span> : null}
              </Row>
              <Row label="Skill match"><span className={matchTone(post.match.level)}>{matchLabel(post.match)}</span>
                {post.match.missing.length > 0 && <span className="block text-xs text-muted-foreground">Not on your profile yet: {post.match.missing.join(", ")}</span>}</Row>
              {post.message && <Row label="Message"><span className="whitespace-pre-line">{post.message}</span></Row>}
              {post.skills.length > 0 && <Row label="Skills needed"><span className="flex flex-wrap gap-1.5 mt-1">{post.skills.map((s) => <Badge key={s} variant={post.match.matched.includes(s) ? "default" : "secondary"}>{s}</Badge>)}</span></Row>}
              {post.roles.length > 0 && <Row label="Roles needed"><span className="flex flex-wrap gap-1.5 mt-1">{post.roles.map((r) => <Badge key={r} variant="outline">{r}</Badge>)}</span></Row>}
              {post.role_preference && <Row label="Their role">{post.role_preference}</Row>}
              {post.availability && <Row label="Availability">{post.availability}</Row>}
              {post.team && (
                <Row label="Team"><span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" aria-hidden />{post.team.name} · {post.team.members}/{post.team.max_size} members{post.spots_needed ? ` · recruiting ${post.spots_needed}` : ""}{post.team.is_open ? "" : " · closed to new members"}</span></Row>
              )}
              <Row label="Links">
                <span className="flex flex-wrap gap-3">
                  {gh && <a href={gh} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary hover:underline"><Github className="h-3.5 w-3.5" aria-hidden />GitHub</a>}
                  {pf && <a href={pf} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-primary hover:underline"><ExternalLink className="h-3.5 w-3.5" aria-hidden />Portfolio</a>}
                  {post.links_locked === "sign_in" && <span className="inline-flex items-center gap-1 text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden />Sign in to see links</span>}
                  {!gh && !pf && !post.links_locked && <span className="text-muted-foreground">None shared</span>}
                </span>
              </Row>
            </dl>
            <div className="pt-2 border-t border-border/50"><PostActions post={post} signedIn={signedIn} /></div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
