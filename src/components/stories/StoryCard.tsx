import { Link } from "react-router-dom";
import { ArrowRight, BadgeCheck, Clock, Pencil } from "lucide-react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PersonAvatar } from "@/components/mentor/MentorUi";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { StoryCommentLink, StoryLikeButton, StoryShareButton } from "@/components/stories/StoryActions";
import type { StoryCardData } from "@/hooks/useStories";
import { storyPath } from "@/lib/stories";

export const mentorProfilePath = (mentorId: string) => `/dashboard/mentor/${mentorId}`;
export const whenLabel = (iso: string) => { const d = new Date(iso); return Date.now() - d.getTime() < 7 * 86400_000 ? `${formatDistanceToNowStrict(d)} ago` : format(d, "d MMM yyyy"); };

export function StoryAuthorLine({ story, linkProfile = true, showWhen = true }: { story: Pick<StoryCardData, "mentor_id" | "author" | "published_at" | "reading_minutes">; linkProfile?: boolean; showWhen?: boolean }) {
  const a = story.author;
  const body = (
    <>
      <PersonAvatar person={{ name: a.name, avatar_url: a.avatar_url }} className="h-10 w-10 ring-2 ring-primary/30" />
      <span className="min-w-0 text-left">
        <span className="flex items-center gap-1 text-sm font-semibold"><span className="truncate">{a.name}</span>{a.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-primary" aria-label="Verified mentor" />}</span>
        <span className="block truncate text-xs text-muted-foreground">{a.headline || "Mentor"}{showWhen ? ` · ${whenLabel(story.published_at)}` : ""}</span>
      </span>
    </>
  );
  return linkProfile
    ? <Link to={mentorProfilePath(story.mentor_id)} className="flex min-w-0 items-center gap-3 rounded-lg hover:opacity-90" aria-label={`Open ${a.name}'s mentor profile`} onClick={(e) => e.stopPropagation()}>{body}</Link>
    : <div className="flex min-w-0 items-center gap-3">{body}</div>;
}

/** Placeholder cover for a story without an image: a soft gradient with the category, so a feed without photos still looks editorial. */
export function StoryCover({ story, className = "" }: { story: Pick<StoryCardData, "cover_url" | "category_label" | "title">; className?: string }) {
  return story.cover_url
    ? <img src={story.cover_url} alt="" loading="lazy" decoding="async" className={`h-full w-full object-cover ${className}`} />
    : (
      <div className={`flex h-full w-full items-end bg-primary/25 p-4 ${className}`} aria-hidden="true">
        <span className="text-xs font-medium uppercase tracking-widest text-foreground/60">{story.category_label ?? "Story"}</span>
      </div>
    );
}

export function StoryCard({ story, priority = false }: { story: StoryCardData; priority?: boolean }) {
  const to = storyPath(story.id);
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-lg border bg-card transition-all hover:border-primary/40 hover:shadow-primary/5" aria-labelledby={`st-${story.id}`}>
      <Link to={to} tabIndex={-1} aria-hidden="true" className="block aspect-[16/9] overflow-hidden bg-muted">
        {story.cover_url ? <img src={story.cover_url} alt="" loading={priority ? "eager" : "lazy"} decoding="async" className="h-full w-full object-cover transition-transform duration-500 " /> : <StoryCover story={story} />}
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <StoryAuthorLine story={story} />
        <div className="flex flex-wrap items-center gap-2">
          {story.category_label && <Badge variant="secondary" className="bg-primary/10 text-primary">{story.category_label}</Badge>}
          <span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-3 w-3" />{story.reading_minutes} min read</span>
        </div>
        <h3 id={`st-${story.id}`} className="font-display text-lg font-semibold leading-snug"><Link to={to} className="hover:underline">{story.title}</Link></h3>
        <p className="line-clamp-3 flex-1 text-sm text-muted-foreground">{story.excerpt}</p>
        {story.tags.length > 0 && <ul className="flex flex-wrap gap-1.5" aria-label="Tags">{story.tags.slice(0, 3).map((t) => <li key={t} className="rounded-full bg-secondary/60 px-2 py-0.5 text-xs text-muted-foreground">#{t}</li>)}</ul>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <div className="-ml-2 flex items-center"><StoryLikeButton story={story} /><StoryCommentLink story={story} /><StoryShareButton story={story} /></div>
          <div className="flex items-center gap-2">
            {story.is_mine
              ? <Button asChild size="sm" variant="outline"><Link to={`/dashboard/mentor/stories`}><Pencil className="mr-1 h-3 w-3" />Manage</Link></Button>
              : <ConnectButton targetUserId={story.author_user_id} size="sm" variant="outline" name={story.author.name} />}
            <Button asChild size="sm"><Link to={to}>Read more<ArrowRight className="ml-1 h-3 w-3" /></Link></Button>
          </div>
        </div>
      </div>
    </article>
  );
}
