import { useState } from "react";
import { ArrowBigDown, ArrowBigUp, ArrowLeft, Bookmark, Brain, Briefcase, DollarSign, Flag, Heart, Loader2, MessageSquare, RefreshCw, Send, Share2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useIdeaComments } from "@/hooks/useIdeasHub";
import { friendlyIdeaError, type HubIdea } from "@/lib/ideasHub";
import type { IdeaActions } from "./IdeaCard";
import { domainColor, initials } from "./ideaUi";

interface Props extends IdeaActions { idea: HubIdea; currentUserId?: string; onBack: () => void; startingWorkspace?: boolean }

export function IdeaDetail({ idea, currentUserId, onBack, startingWorkspace, ...a }: Props) {
  const mine = currentUserId === idea.user_id;
  const { comments, isLoading, isError, refetch, add } = useIdeaComments(idea.id);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const content = text.trim();
    if (!content) return;
    setError(null);
    try { await add.mutateAsync(content); setText(""); } catch (e) { setError(friendlyIdeaError(e, "Couldn't post your comment.")); }
  };
  const icon = "inline-flex items-center gap-1.5 h-10 px-2 rounded-md hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring text-sm";
  const Section = ({ title, body }: { title: string; body: string | null }) => body ? (
    <div className="bg-secondary/30 rounded-md p-5"><h4 className="font-semibold mb-2">{title}</h4><p className="text-muted-foreground whitespace-pre-wrap">{body}</p></div>
  ) : null;

  return (
    <div className="fixed inset-0 z-50 bg-background overflow-hidden flex flex-col" role="dialog" aria-label={idea.title}>
      <div className="flex items-center gap-3 p-4 border-b border-border/50 bg-card shrink-0">
        <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to Ideas Hub"><ArrowLeft className="h-5 w-5" /></Button>
        <div className="flex-1 min-w-0">
          <h2 className="font-semibold truncate">{idea.title}</h2>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <Badge className={`${domainColor(idea.domain)} text-xs`} variant="outline">{idea.domain}</Badge>
            {idea.is_ai_generated && <Badge variant="secondary" className="bg-primary/10 text-primary border-0 text-xs gap-1"><Brain className="h-3 w-3" /> AI Generated</Badge>}
            {!idea.is_published && <Badge variant="outline" className="text-xs">Draft</Badge>}
          </div>
        </div>
      </div>

      <ScrollArea className="flex-1">
        <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-6">
          <div className="flex items-center gap-3">
            <Avatar className="h-10 w-10"><AvatarImage src={idea.author?.avatar_url || undefined} /><AvatarFallback className="bg-primary/10 text-primary">{initials(idea.author?.full_name)}</AvatarFallback></Avatar>
            <div>
              <p className="font-medium">{mine ? "You" : idea.author?.full_name || "Anonymous"}</p>
              <p className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(idea.created_at), { addSuffix: true })}</p>
            </div>
          </div>

          <p className="text-lg leading-relaxed text-foreground/90 whitespace-pre-wrap">{idea.description}</p>
          <Section title="Problem" body={idea.problem_statement} />
          <Section title="Solution" body={idea.solution} />
          <Section title="Target market" body={idea.target_market} />

          <div className="flex flex-wrap items-center justify-between gap-2 py-3 border-y border-border/50">
            <div className="flex items-center gap-1" role="group" aria-label="Vote on the quality of this idea">
              <button type="button" className={`${icon} ${idea.my_vote === "up" ? "text-primary" : ""}`} disabled={mine} aria-pressed={idea.my_vote === "up"} aria-label={idea.my_vote === "up" ? "Remove your upvote" : "Upvote"} onClick={() => a.onVote(idea, "up")}><ArrowBigUp className={`h-6 w-6 ${idea.my_vote === "up" ? "fill-primary" : ""}`} /></button>
              <span className="font-semibold tabular-nums min-w-[1.5rem] text-center" aria-label={`Net score ${idea.votes_count}`}>{idea.votes_count}</span>
              <button type="button" className={`${icon} ${idea.my_vote === "down" ? "text-destructive" : ""}`} disabled={mine} aria-pressed={idea.my_vote === "down"} aria-label={idea.my_vote === "down" ? "Remove your downvote" : "Downvote"} onClick={() => a.onVote(idea, "down")}><ArrowBigDown className={`h-6 w-6 ${idea.my_vote === "down" ? "fill-destructive" : ""}`} /></button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" className={icon} aria-pressed={idea.liked} aria-label={idea.liked ? "Unlike" : "Like"} onClick={() => a.onLike(idea)}><Heart className={`h-5 w-5 ${idea.liked ? "text-destructive fill-destructive" : ""}`} />{idea.likes_count}</button>
              <button type="button" className={icon} aria-label="Share" onClick={() => a.onShare(idea)}><Share2 className="h-5 w-5" /></button>
              <button type="button" className={icon} aria-label="AI budget estimate" onClick={() => a.onBudget(idea)}><DollarSign className="h-5 w-5" /></button>
              <button type="button" className={icon} aria-pressed={idea.saved} aria-label={idea.saved ? "Unsave" : "Save"} onClick={() => a.onSave(idea)}><Bookmark className={`h-5 w-5 ${idea.saved ? "text-primary fill-primary" : ""}`} /></button>
              {!mine && <button type="button" className={icon} aria-label="Report idea" onClick={() => a.onReport(idea)}><Flag className="h-5 w-5" /></button>}
            </div>
          </div>

          {idea.my_workspace_id ? (
            <Button className="gap-2" onClick={() => a.onOpenWorkspace(idea.my_workspace_id!)}><Briefcase className="h-4 w-4" /> Open workspace</Button>
          ) : idea.is_published ? (
            <Button className="gap-2" disabled={startingWorkspace} onClick={() => a.onStartWorkspace(idea)}>
              {startingWorkspace ? <Loader2 className="h-4 w-4 animate-spin" /> : <Briefcase className="h-4 w-4" />} Start a Workspace
            </Button>
          ) : null}

          <div className="space-y-4 pb-8">
            <h3 className="font-semibold text-lg flex items-center gap-2"><MessageSquare className="h-5 w-5" /> Comments ({idea.comments_count})</h3>
            {idea.is_published && (
              <div className="flex gap-2">
                <Input value={text} maxLength={2000} onChange={(e) => setText(e.target.value)} placeholder="Add a comment…" aria-label="Add a comment" className="flex-1 bg-secondary/30"
                  onKeyDown={(e) => { if (e.key === "Enter") void send(); }} />
                <Button size="icon" onClick={send} disabled={!text.trim() || add.isPending} aria-label="Post comment">
                  {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
              </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {isLoading ? (
              <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : isError ? (
              <div className="text-center py-6 space-y-2"><p className="text-sm text-muted-foreground">Couldn't load comments.</p><Button variant="outline" size="sm" onClick={() => refetch()}><RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Retry</Button></div>
            ) : comments.length === 0 ? (
              <p className="text-sm text-center text-muted-foreground py-6">No comments yet. Be the first!</p>
            ) : (
              <ul className="space-y-4">
                {comments.map((c) => (
                  <li key={c.id} className="flex gap-3">
                    <Avatar className="h-9 w-9 shrink-0"><AvatarImage src={c.author?.avatar_url || undefined} /><AvatarFallback className="text-xs bg-primary/10 text-primary">{initials(c.author?.full_name)}</AvatarFallback></Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="bg-secondary/30 rounded-md px-4 py-3"><span className="font-medium text-sm">{c.author?.full_name || "User"}</span><p className="text-sm text-foreground/90 mt-1 break-words">{c.content}</p></div>
                      <span className="text-xs text-muted-foreground px-3 mt-1 inline-block">{formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
