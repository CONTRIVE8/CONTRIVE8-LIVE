import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, MessageSquarePlus, MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { RatingStars, StatusBadge } from "@/components/feedback/FeedbackBits";
import { ReplyList, SubmissionCard } from "@/components/feedback/ConversationView";
import { useMyFeedback, useMyFeedbackThread } from "@/hooks/usePlatformFeedback";
import { categoryLabel, giveFeedbackPath, whenFull, type FeedbackAudience, type FeedbackRow } from "@/lib/platformFeedback";
import { cn } from "@/lib/utils";

function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-md border border-dashed p-8 text-center">
      <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : "We couldn't load this."}</p>
      <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
    </div>
  );
}

function Thread({ id, audience, onBack }: { id: string; audience: FeedbackAudience; onBack: () => void }) {
  const q = useMyFeedbackThread(id);
  return (
    <section className="space-y-4" aria-label="Feedback conversation">
      <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 lg:hidden"><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />All my feedback</Button>
      {q.isLoading ? <div aria-busy="true" className="space-y-3"><Skeleton className="h-48 w-full rounded-lg" /><Skeleton className="h-24 w-full rounded-lg" /></div>
        : q.isError ? <Failed error={q.error} retry={() => q.refetch()} />
        : q.data && (
          <>
            <SubmissionCard f={q.data.feedback} heading={<p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">You wrote</p>} />
            {q.data.replies.length === 0
              ? <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No reply yet. We'll notify you when the team responds.</p>
              : <ReplyList replies={q.data.replies} />}
            <p className="text-xs text-muted-foreground">This conversation is read-only. To add more, <Link className="underline" to={giveFeedbackPath(audience)}>send new feedback</Link>.</p>
          </>
        )}
    </section>
  );
}

function Row({ f, active, onOpen }: { f: FeedbackRow; active: boolean; onOpen: () => void }) {
  return (
    <li>
      <button
        type="button" onClick={onOpen} aria-current={active ? "true" : undefined}
        className={cn("w-full rounded-md border bg-card p-4 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", active && "border-primary bg-primary/5")}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 break-words font-medium">{f.title}</p>
          {f.unread_reply && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-primary" role="img" aria-label="Unread reply" />}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">{categoryLabel(f.category, f.audience)}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <RatingStars value={f.rating} />
          <StatusBadge status={f.status} />
          <span className="text-xs text-muted-foreground">{f.reply_count > 0 ? `${f.reply_count} ${f.reply_count === 1 ? "reply" : "replies"}` : "No reply yet"}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{whenFull(f.created_at)}</p>
      </button>
    </li>
  );
}

/** "My Feedback": only the signed-in person's own submissions for this dashboard, with the whole reply conversation. */
export function MyFeedbackPanel({ audience }: { audience: FeedbackAudience }) {
  const q = useMyFeedback(audience);
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const select = (id: string | null) => setParams(id ? { open: id } : {}, { replace: false });
  const items = q.data ?? [];
  const known = open && items.some((i) => i.id === open) ? open : null;
  const unknownLink = !!open && !q.isLoading && !q.isError && !known;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to={giveFeedbackPath(audience)} aria-label="Back to Give Feedback"><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />Back</Link></Button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">My Feedback</h1>
          <p className="text-muted-foreground">What you've sent to the CONTRIVE8 team, and what they replied. Only you can see this page.</p>
        </div>
        <Button asChild className="bg-primary text-primary-foreground"><Link to={giveFeedbackPath(audience)}><MessageSquarePlus className="mr-2 h-4 w-4" aria-hidden />Give feedback</Link></Button>
      </div>

      {q.isLoading ? <div aria-busy="true" className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-md" />)}</div>
        : q.isError ? <Failed error={q.error} retry={() => q.refetch()} />
        : items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
            <MessagesSquare className="h-9 w-9 text-muted-foreground" aria-hidden />
            <p className="font-medium">You haven't sent any feedback yet</p>
            <p className="max-w-sm text-sm text-muted-foreground">Tell us what's working and what isn't. Replies from the team will show up right here.</p>
            <Button asChild><Link to={giveFeedbackPath(audience)}>Give feedback</Link></Button>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
            <ul className={cn("space-y-3", known && "hidden lg:block")} aria-label="My feedback">
              {items.map((f) => <Row key={f.id} f={f} active={f.id === known} onOpen={() => select(f.id)} />)}
            </ul>
            <div className={cn(!known && "hidden lg:block")}>
              {known ? <Thread id={known} audience={audience} onBack={() => select(null)} />
                : <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
                    {unknownLink ? "That feedback wasn't found in your account." : "Choose a feedback item to read the conversation."}
                  </div>}
            </div>
          </div>
        )}
    </div>
  );
}

/** A small "My Feedback" block for the dashboards: the latest few items and a link. */
export function MyFeedbackPreview({ audience }: { audience: FeedbackAudience }) {
  const q = useMyFeedback(audience);
  const items = (q.data ?? []).slice(0, 3);
  const base = audience === "mentor" ? "/dashboard/mentor/my-feedback" : "/dashboard/my-feedback";
  const unread = (q.data ?? []).filter((i) => i.unread_reply).length;
  return (
    <section className="rounded-lg border bg-card p-5" aria-label="My Feedback">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">My Feedback{unread > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">{unread} new {unread === 1 ? "reply" : "replies"}</span>}</h2>
        <Button asChild variant="ghost" size="sm"><Link to={base}>View all</Link></Button>
      </div>
      {q.isLoading ? <Skeleton className="h-16 w-full rounded-md" />
        : q.isError ? <p className="text-sm text-muted-foreground">Couldn't load your feedback. <button className="underline" onClick={() => q.refetch()}>Try again</button></p>
        : items.length === 0 ? <p className="text-sm text-muted-foreground">Nothing sent yet. Your feedback and the team's replies will appear here.</p>
        : <ul className="space-y-2">{items.map((f) => (
            <li key={f.id}>
              <Link to={`${base}?open=${f.id}`} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 truncate font-medium">{f.unread_reply && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-primary align-middle" role="img" aria-label="Unread reply" />}{f.title}</span>
                <StatusBadge status={f.status} />
              </Link>
            </li>))}</ul>}
      <Button asChild variant="outline" size="sm" className="mt-3 w-full"><Link to={giveFeedbackPath(audience)}><MessageSquarePlus className="mr-2 h-4 w-4" aria-hidden />{audience === "mentor" ? "Give mentor feedback" : "Help us improve CONTRIVE8"}</Link></Button>
    </section>
  );
}
