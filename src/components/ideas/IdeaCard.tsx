import { ArrowBigDown, ArrowBigUp, Bookmark, Brain, Briefcase, DollarSign, EyeOff, FileEdit, Flag, Heart, Loader2, MessageSquare, MoreHorizontal, Share2, Copy } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { type HubIdea, type VoteType, ideaStatus } from "@/lib/ideasHub";
import { domainColor, initials } from "./ideaUi";

export interface IdeaActions {
  onOpen: (i: HubIdea) => void;
  onVote: (i: HubIdea, t: VoteType) => void;
  onLike: (i: HubIdea) => void;
  onSave: (i: HubIdea) => void;
  onShare: (i: HubIdea) => void;
  onCopy: (i: HubIdea) => void;
  onBudget: (i: HubIdea) => void;
  onReport: (i: HubIdea) => void;
  onStartWorkspace: (i: HubIdea) => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onPublish: (i: HubIdea, published: boolean) => void;
  onFilterAuthor: (a: { id: string; name: string }) => void;
}

interface Props extends IdeaActions {
  idea: HubIdea;
  currentUserId?: string;
  startingWorkspace?: boolean;
  budgetBusy?: boolean;
}

/**
 * One idea. Vote (up/down) is the quality signal and shows the net score; the heart is a separate "I appreciate this" with its own count.
 * Every control is a real button that is always visible - nothing depends on hover - and has an accessible name.
 */
export function IdeaCard({ idea, currentUserId, startingWorkspace, budgetBusy, ...a }: Props) {
  const mine = currentUserId === idea.user_id;
  const status = ideaStatus(idea);
  const authorName = idea.author?.full_name || "Anonymous";
  const btn = "inline-flex items-center justify-center rounded-md h-9 min-w-9 px-1.5 gap-1 text-sm transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <Card className="h-full flex flex-col transition-shadow border-border/50 overflow-hidden cursor-pointer" data-testid="idea-card"
      onClick={(e) => {
        // a single click anywhere on the card opens the full idea - except on its own buttons, links and menus
        // (menus are portalled but React still bubbles their clicks here, so they are excluded too)
        if ((e.target as HTMLElement).closest('button, a, input, textarea, select, [role="menu"], [role="menuitem"]')) return;
        a.onOpen(idea);
      }}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge className={domainColor(idea.domain)} variant="outline">{idea.domain}</Badge>
            {idea.is_ai_generated && (
              <Badge variant="secondary" className="flex items-center gap-1 bg-primary/10 text-primary border-0"><Brain className="h-3 w-3" /> AI Generated</Badge>
            )}
            {status === "draft" && <Badge variant="outline" className="gap-1"><FileEdit className="h-3 w-3" /> Draft - only you can see this</Badge>}
            {status === "hidden" && <Badge variant="destructive" className="gap-1"><EyeOff className="h-3 w-3" /> Hidden by moderators</Badge>}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`More actions for ${idea.title}`}><MoreHorizontal className="h-4 w-4" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => a.onCopy(idea)}><Copy className="h-4 w-4 mr-2" /> Copy idea</DropdownMenuItem>
              <DropdownMenuItem onClick={() => a.onBudget(idea)}><DollarSign className="h-4 w-4 mr-2" /> AI budget estimate</DropdownMenuItem>
              {mine && status !== "hidden" && (
                <DropdownMenuItem onClick={() => a.onPublish(idea, status === "draft")}>
                  {status === "draft" ? <><Share2 className="h-4 w-4 mr-2" /> Publish</> : <><EyeOff className="h-4 w-4 mr-2" /> Make private</>}
                </DropdownMenuItem>
              )}
              {!mine && (<><DropdownMenuSeparator /><DropdownMenuItem onClick={() => a.onReport(idea)}><Flag className="h-4 w-4 mr-2" /> Report idea</DropdownMenuItem></>)}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <h3 className="mt-2 text-lg font-semibold text-foreground leading-snug">
          <button type="button" onClick={() => a.onOpen(idea)} className="text-left hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">
            {idea.title}
          </button>
        </h3>
      </CardHeader>

      <CardContent className="flex-1">
        <p className="text-muted-foreground text-sm line-clamp-3">{idea.description}</p>
        {idea.target_market && <p className="text-xs text-muted-foreground/70 mt-2">Target: {idea.target_market}</p>}
      </CardContent>

      <CardFooter className="flex flex-col gap-3 pt-4 border-t border-border/50">
        <div className="flex items-center gap-2 w-full min-w-0">
          <Avatar className="h-6 w-6 shrink-0">
            <AvatarImage src={idea.author?.avatar_url || undefined} />
            <AvatarFallback className="text-xs bg-primary/10 text-primary">{initials(idea.author?.full_name)}</AvatarFallback>
          </Avatar>
          {idea.author && !mine ? (
            <button type="button" className="text-sm text-muted-foreground hover:text-foreground truncate"
              title={`Show ideas by ${authorName}`} onClick={() => a.onFilterAuthor({ id: idea.user_id, name: authorName })}>{authorName}</button>
          ) : (
            <span className="text-sm text-muted-foreground truncate">{mine ? "You" : authorName}</span>
          )}
          <span className="text-xs text-muted-foreground/70 ml-auto whitespace-nowrap">{formatDistanceToNow(new Date(idea.created_at), { addSuffix: true })}</span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-y-2 w-full">
          <div className="flex items-center gap-1" role="group" aria-label="Vote on the quality of this idea">
            <button type="button" className={`${btn} ${idea.my_vote === "up" ? "text-primary bg-primary/10" : ""}`} aria-pressed={idea.my_vote === "up"}
              aria-label={idea.my_vote === "up" ? "Remove your upvote" : "Upvote"} disabled={mine} title={mine ? "You can't vote on your own idea" : "Upvote - this is a good idea"}
              onClick={() => a.onVote(idea, "up")}><ArrowBigUp className={`h-6 w-6 ${idea.my_vote === "up" ? "fill-primary" : ""}`} /></button>
            <span className="min-w-[1.5rem] text-center text-sm font-semibold tabular-nums" aria-label={`Net score ${idea.votes_count}`} title={`${idea.upvotes_count} up, ${idea.downvotes_count} down`}>{idea.votes_count}</span>
            <button type="button" className={`${btn} ${idea.my_vote === "down" ? "text-destructive bg-destructive/10" : ""}`} aria-pressed={idea.my_vote === "down"}
              aria-label={idea.my_vote === "down" ? "Remove your downvote" : "Downvote"} disabled={mine} title={mine ? "You can't vote on your own idea" : "Downvote - needs work"}
              onClick={() => a.onVote(idea, "down")}><ArrowBigDown className={`h-6 w-6 ${idea.my_vote === "down" ? "fill-destructive" : ""}`} /></button>
          </div>
          <div className="flex items-center gap-0.5">
            <button type="button" className={btn} aria-pressed={idea.liked} aria-label={idea.liked ? "Unlike" : "Like"} onClick={() => a.onLike(idea)}>
              <Heart className={`h-5 w-5 ${idea.liked ? "text-destructive fill-destructive" : ""}`} /><span className="tabular-nums" aria-label={`${idea.likes_count} likes`}>{idea.likes_count}</span>
            </button>
            <button type="button" className={btn} aria-label={`Comments: ${idea.comments_count}`} onClick={() => a.onOpen(idea)}>
              <MessageSquare className="h-5 w-5" /><span className="tabular-nums">{idea.comments_count}</span>
            </button>
            <button type="button" className={btn} aria-label="Share" onClick={() => a.onShare(idea)}><Share2 className="h-5 w-5" /></button>
            <button type="button" className={btn} aria-pressed={idea.saved} aria-label={idea.saved ? "Unsave" : "Save"} onClick={() => a.onSave(idea)}>
              <Bookmark className={`h-5 w-5 ${idea.saved ? "text-primary fill-primary" : ""}`} />
            </button>
          </div>
        </div>

        {budgetBusy && <p className="text-xs text-muted-foreground flex items-center gap-1 w-full"><Loader2 className="h-3 w-3 animate-spin" /> Estimating budget…</p>}

        {idea.my_workspace_id ? (
          <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => a.onOpenWorkspace(idea.my_workspace_id!)}>
            <Briefcase className="h-4 w-4" /> Open workspace
          </Button>
        ) : status === "public" ? (
          <Button variant="outline" size="sm" className="w-full gap-2" disabled={startingWorkspace} onClick={() => a.onStartWorkspace(idea)}>
            {startingWorkspace ? <Loader2 className="h-4 w-4 animate-spin" /> : <Briefcase className="h-4 w-4" />} Start a Workspace
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}
