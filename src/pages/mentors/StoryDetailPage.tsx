import { useEffect } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Clock, Eye, Pencil } from "lucide-react";
import { format } from "date-fns";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { useRecordOpen, useRelatedStories, useStory } from "@/hooks/useStories";
import { QueryState } from "@/components/mentor/MentorUi";
import { ArticleBody } from "@/components/stories/ArticleBody";
import { StoryCommentLink, StoryLikeButton, ReportButton, StoryShareButton } from "@/components/stories/StoryActions";
import { StoryAuthorLine, StoryCard, StoryCover, mentorProfilePath } from "@/components/stories/StoryCard";
import { StoryComments } from "@/components/stories/Comments";
import { isHttps } from "@/lib/stories";

/** The full article: cover, author, the text, the discussion and related stories. Drafts show only to their author. */
export default function StoryDetailPage() {
  const { id } = useParams(); const nav = useNavigate(); const loc = useLocation();
  const q = useStory(id); const related = useRelatedStories(q.data?.status === "published" ? id : undefined);
  const s = q.data;
  useRecordOpen(s);
  useEffect(() => { if (s && loc.hash === "#comments") document.getElementById("comments")?.scrollIntoView({ behavior: "smooth" }); }, [s?.id, loc.hash]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (s) document.title = `${s.title} · CONTRIVE8`; }, [s]);
  const live = s?.status === "published" && s.moderation_status === "none";
  const back = () => (window.history.length > 1 && loc.key !== "default" ? nav(-1) : nav("/dashboard/mentors/stories"));

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <Button variant="ghost" size="sm" onClick={back} className="gap-2"><ArrowLeft className="h-4 w-4" />Back to stories</Button>
      <QueryState query={q} skeletonRows={3}>
        {s && (
          <>
            {s.moderation_status !== "none" && <Alert variant="destructive"><AlertTitle>The moderators took this story down</AlertTitle><AlertDescription>{s.moderation_reason ?? "It broke the community guidelines."} Only you can see it.</AlertDescription></Alert>}
            {s.status !== "published" && s.moderation_status === "none" && <Alert><AlertTitle>{s.status === "draft" ? "This is a draft" : "This story is archived"}</AlertTitle><AlertDescription>Only you can see it. Readers can't find it until you publish it.</AlertDescription></Alert>}
            <article className="space-y-6">
              <div className="aspect-[2/1] overflow-hidden rounded-lg border bg-muted"><StoryCover story={s} /></div>
              <header className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  {s.category_label && <Badge variant="secondary" className="bg-primary/10 text-primary">{s.category_label}</Badge>}
                  <span className="flex items-center gap-1 text-sm text-muted-foreground"><Clock className="h-3.5 w-3.5" />{s.reading_minutes} min read</span>
                  {s.is_mine && live && <span className="flex items-center gap-1 text-sm text-muted-foreground"><Eye className="h-3.5 w-3.5" />{s.views_count} readers</span>}
                </div>
                <h1 className="font-display text-3xl font-bold leading-tight sm:text-4xl">{s.title}</h1>
                {s.subtitle && <p className="text-lg text-muted-foreground">{s.subtitle}</p>}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <StoryAuthorLine story={s} showWhen={false} />
                  <div className="flex items-center gap-2">
                    {s.is_mine ? <Button asChild size="sm" variant="outline"><Link to={`/dashboard/mentor/stories/${s.id}/edit`}><Pencil className="mr-1 h-3 w-3" />Edit story</Link></Button>
                      : <ConnectButton targetUserId={s.author_user_id} size="sm" variant="outline" name={s.author.name} />}
                    <Button asChild size="sm" variant="ghost"><Link to={mentorProfilePath(s.mentor_id)}>Mentor profile</Link></Button>
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">Published {format(new Date(s.published_at), "d MMMM yyyy")}{s.updated_at > s.published_at && new Date(s.updated_at).getTime() - new Date(s.published_at).getTime() > 3600_000 ? ` · updated ${format(new Date(s.updated_at), "d MMM yyyy")}` : ""}</p>
              </header>
              <ArticleBody content={s.content} format={s.content_format} />
              {s.tags.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Tags">{s.tags.map((t) => <li key={t}><Link to={`/dashboard/mentors/stories?tag=${encodeURIComponent(t)}`} className="rounded-full bg-secondary/60 px-3 py-1 text-sm text-muted-foreground hover:text-foreground">#{t}</Link></li>)}</ul>}
              {s.source_links.length > 0 && (
                <section aria-label="References" className="rounded-md border p-4"><h2 className="mb-2 text-sm font-semibold">References</h2>
                  <ul className="list-disc space-y-1 pl-5 text-sm">{s.source_links.filter((r) => isHttps(r.url)).map((r, i) => <li key={i}><a className="text-primary underline" href={r.url} target="_blank" rel="noopener noreferrer nofollow">{r.title || r.url}</a></li>)}</ul></section>
              )}
              {live && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-y py-2">
                  <div className="-ml-2 flex items-center"><StoryLikeButton story={s} /><StoryCommentLink story={s} /><StoryShareButton story={s} /></div>
                  {!s.is_mine && <ReportButton type="story" id={s.id} />}
                </div>
              )}
            </article>
            {live && <StoryComments storyId={s.id} count={s.comments_count} open />}
            {live && (related.data?.length ?? 0) > 0 && (
              <section aria-labelledby="rel-h" className="space-y-4"><h2 id="rel-h" className="font-display text-xl font-semibold">Keep reading</h2>
                <ul className="grid gap-5 sm:grid-cols-2">{related.data!.slice(0, 4).map((r) => <li key={r.id}><StoryCard story={r} /></li>)}</ul>
                <div className="text-center"><Button asChild variant="outline"><Link to="/dashboard/mentors/stories">Back to all stories</Link></Button></div></section>
            )}
          </>
        )}
      </QueryState>
    </div>
  );
}
