import { useEffect, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Building2, ChevronLeft, ChevronRight, Loader2, Search, Users } from "lucide-react";
import { format } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { QUEUE_PAGE, useApplicationQueue, type QueueItem } from "@/hooks/useAdminMentorApplications";
import { useReportedReviews, useSetReviewHidden } from "@/hooks/useMentorPlatform";
import { QueryState, Stars } from "@/components/mentor/MentorUi";
import { initials } from "@/lib/mentorPlatform";
import { APPLICATION_STATUS_LABEL, STATUS_COLORS as statusColors } from "@/lib/mentorApplication";


/** The queue: real applications from the database, searchable by name, expertise or organization. A row opens the full review page. */
export default function MentorApprovals() {
  const [params] = useSearchParams();
  const openId = params.get("open");
  const [status, setStatus] = useState("pending");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  // search runs in the database; wait for a pause in typing
  useEffect(() => { const t = setTimeout(() => { setQ(text); setPage(0); }, 300); return () => clearTimeout(t); }, [text]);
  const query = useApplicationQueue(status, q, page);

  // an older notification linked here with ?open=<id>: go straight to that application
  if (openId) return <Navigate to={`/admin/approvals/${openId}`} replace />;

  const counts = query.data?.counts;
  const items = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / QUEUE_PAGE));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-foreground"><Users className="h-6 w-6 text-success" />Mentor Approvals</h1>
        <p className="mt-1 text-muted-foreground">{counts ? `${counts.pending} pending application${counts.pending === 1 ? "" : "s"}.` : "Loading applications…"} Mentor feedback is in Feedback Center, separate from approvals.</p>
      </div>

      <div className="space-y-3 rounded-md border bg-card p-4">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name, expertise or organization…" className="pl-9" aria-label="Search applications" /></div>
        <Tabs value={status} onValueChange={(v) => { setStatus(v); setPage(0); }}>
          <TabsList className="h-auto flex-wrap">
            {(["pending", "approved", "rejected", "suspended", "all"] as const).map((s) => (
              <TabsTrigger key={s} value={s} className="capitalize">{s === "all" ? "All" : APPLICATION_STATUS_LABEL[s]}{counts ? <span className="ml-1.5 text-xs text-muted-foreground">{counts[s]}</span> : null}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>

      {query.isLoading ? (
        <div className="flex h-48 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Loading" /></div>
      ) : query.isError ? (
        <Card><CardContent className="space-y-3 p-8 text-center"><p className="font-medium">The applications could not be loaded.</p><p className="text-sm text-muted-foreground">{(query.error as Error)?.message}</p><Button onClick={() => query.refetch()}>Try again</Button></CardContent></Card>
      ) : (
        <div className="space-y-3">
          {items.map((app) => <ApplicationRow key={app.id} app={app} />)}
          {items.length === 0 && (
            <div className="py-12 text-center text-muted-foreground"><Users className="mx-auto mb-2 h-12 w-12 opacity-50" /><p>{(counts?.all ?? 0) === 0 ? "No applications yet" : "No applications match these filters"}</p></div>
          )}
          {pages > 1 && (
            <div className="flex items-center justify-between pt-2 text-sm text-muted-foreground">
              <span>Page {page + 1} of {pages} · {total} applications</span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="mr-1 h-4 w-4" />Previous</Button>
                <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next<ChevronRight className="ml-1 h-4 w-4" /></Button>
              </div>
            </div>
          )}
        </div>
      )}

      <ReportedReviews />
    </div>
  );
}

function ApplicationRow({ app }: { app: QueueItem }) {
  const name = app.name || "Unknown applicant";
  const role = [app.job_title, app.organization].filter(Boolean).join(" at ") || app.headline;
  return (
    <Card className={`border-border/50 `}>
      <CardContent className="p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <Avatar className="h-12 w-12 shrink-0"><AvatarImage src={app.avatar_url || undefined} alt="" /><AvatarFallback className="bg-primary text-white">{initials(name)}</AvatarFallback></Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-semibold text-foreground">{name}</p>
              {app.username && <span className="text-sm text-muted-foreground">@{app.username}</span>}
              <Badge className={`${statusColors[app.status]} border-0 text-xs`}>{APPLICATION_STATUS_LABEL[app.status]}</Badge>
            </div>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">{role ? <><Building2 className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{role}</span></> : <span className="italic">Designation not provided</span>}</p>
            <p className="text-sm text-muted-foreground">{app.years_experience ?? 0} years · {(app.expertise_areas ?? []).join(", ") || "No expertise listed"}</p>
            <p className="text-xs text-muted-foreground">Submitted {format(new Date(app.created_at), "d MMM yyyy, HH:mm")}{app.reviewed_at && app.status !== "pending" ? ` · ${APPLICATION_STATUS_LABEL[app.status]} ${format(new Date(app.reviewed_at), "d MMM yyyy")}` : ""}</p>
          </div>
          <Button asChild size="sm" variant={app.status === "pending" ? "default" : "outline"} className="shrink-0"><Link to={`/admin/approvals/${app.id}`}>{app.status === "pending" ? "Review application" : "View details"}</Link></Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ReportedReviews() {
  const q = useReportedReviews();
  const hide = useSetReviewHidden();
  return (
    <section className="space-y-3 pt-4" aria-labelledby="reported-reviews">
      <h2 id="reported-reviews" className="text-lg font-semibold">Reported mentor reviews</h2>
      <p className="text-sm text-muted-foreground">Hiding a review removes it from the mentor's profile and rating. Either choice closes the reports.</p>
      <QueryState query={q} empty={(q.data ?? []).length === 0} emptyTitle="No reported reviews" skeletonRows={1}>
        <div className="space-y-3">
          {(q.data ?? []).map((r) => (
            <Card key={r.review_id} className="border-border/50"><CardContent className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm"><span className="font-medium">{r.reviewer.name}</span> about <span className="font-medium">{r.mentor.name}</span></p>
                <div className="flex items-center gap-2"><Stars value={r.rating} />{r.is_hidden && <Badge variant="outline">Hidden</Badge>}</div>
              </div>
              {r.body && <p className="text-sm">{r.body}</p>}
              <p className="text-xs text-muted-foreground">{r.reports} report{r.reports === 1 ? "" : "s"} · latest reason: {r.last_reason}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="destructive" disabled={hide.isPending} onClick={() => hide.mutate({ id: r.review_id, hidden: true, reason: r.last_reason })}>Hide review</Button>
                <Button size="sm" variant="outline" disabled={hide.isPending} onClick={() => hide.mutate({ id: r.review_id, hidden: false })}>Keep it (dismiss reports)</Button>
              </div>
            </CardContent></Card>
          ))}
        </div>
      </QueryState>
    </section>
  );
}
