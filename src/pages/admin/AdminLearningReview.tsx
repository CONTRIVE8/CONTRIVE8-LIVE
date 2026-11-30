import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, Check, ExternalLink, FileText, ShieldAlert } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PersonLink } from "@/components/profile/PersonLink";
import { reportCategoryLabel, moderationLabel, actionLabel } from "@/lib/learningModeration";
import { ModerationBadge, StatusBadge } from "@/components/learning/admin/adminShared";
import { ModerationDialog } from "@/components/learning/admin/ModerationDialog";
import { actionsFor, isDestructive, itemPath } from "@/components/learning/admin/adminUtils";
import { useAdminLearningItem, useMediaUrl, thumbnailUrl, type AdminQuestion, type ModerateAction } from "@/hooks/useLearning";
import { typeLabel } from "@/lib/learning";

const isSafeUrl = (u: string | null | undefined) => { try { return !!u && ["http:", "https:"].includes(new URL(u).protocol); } catch { return false; } };
const asArray = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === "" ? [] : [String(v)]);

function Attachment({ label, path, bucket }: { label: string; path: string; bucket?: string }) {
  const url = useMediaUrl(path, { bucket });
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <FileText className="h-4 w-4 text-muted-foreground" aria-hidden />
      <span className="font-medium">{label}</span>
      <span className="min-w-0 truncate text-xs text-muted-foreground">{path.split("/").pop()}</span>
      {url.isLoading ? <span className="text-xs text-muted-foreground">Loading…</span>
        : url.data ? <Button asChild size="sm" variant="outline" className="h-7"><a href={url.data} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-3.5 w-3.5" />Open</a></Button>
        : <Button size="sm" variant="outline" className="h-7" onClick={() => void url.refetch()}>Retry</Button>}
    </li>
  );
}

function QuestionBlock({ q, n }: { q: AdminQuestion; n: number }) {
  const correct = asArray(q.correct);
  return (
    <li className="rounded-lg border p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Q{n}</span><Badge variant="outline">{q.kind.replace("_", "/")}</Badge><span>{q.points} pt{q.points === 1 ? "" : "s"}</span>
      </div>
      <p className="break-words font-medium">{q.prompt}</p>
      {q.kind === "short" ? (
        <p className="text-sm">Accepted answers: <span className="font-medium">{q.accepted.length ? q.accepted.join(", ") : "none set"}</span></p>
      ) : (
        <ul className="space-y-1">
          {q.options.map((o) => {
            const right = correct.includes(o.id);
            return (
              <li key={o.id} className={`flex items-start gap-2 rounded-md px-2 py-1 text-sm ${right ? "bg-success/10 text-success " : ""}`}>
                {right ? <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <span className="w-4 shrink-0" />}
                <span className="break-words">{o.text}</span>{right && <span className="sr-only"> (correct answer)</span>}
              </li>
            );
          })}
        </ul>
      )}
      {q.explanation && <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Explanation:</span> {q.explanation}</p>}
    </li>
  );
}

/** /admin/learning/review/:id: everything a mentor made, in any status, so a moderator can decide with the full picture. */
export default function AdminLearningReview() {
  const { id } = useParams<{ id: string }>();
  const q = useAdminLearningItem(id);
  const [action, setAction] = useState<ModerateAction | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const item = q.data;

  const back = <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to="/admin/learning"><ArrowLeft className="mr-1.5 h-4 w-4" />Back to Learning moderation</Link></Button>;
  if (q.isLoading) return <div className="space-y-4" aria-busy="true">{back}<Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>;
  if (q.isError) return <div className="space-y-4">{back}<Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't open this item</AlertTitle><AlertDescription className="flex flex-wrap items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => void q.refetch()}>Retry</Button></AlertDescription></Alert></div>;
  if (!item) return <div className="space-y-4">{back}<Alert><ShieldAlert className="h-4 w-4" /><AlertTitle>Not found</AlertTitle><AlertDescription>This item doesn't exist or was deleted by its creator.</AlertDescription></Alert></div>;

  const thumb = thumbnailUrl(item.thumbnail_path);
  const actions = actionsFor(item).filter((a) => ["request_changes", "hide", "reject", "restore", "resolve", "archive"].includes(a.action));
  const kids = item.children ?? [];

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 gap-4">
          {thumb && <img src={thumb} alt="" className="hidden h-20 w-32 shrink-0 rounded-lg object-cover sm:block" />}
          <div className="min-w-0 space-y-1.5">
            <h1 className="break-words text-2xl font-bold">{item.title}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Badge variant="outline">{typeLabel(item.type)}</Badge><StatusBadge status={item.status} /><ModerationBadge status={item.moderation_status} />
              {item.creator && <span>by <PersonLink person={item.creator} className="font-medium text-foreground hover:underline">{item.creator.full_name ?? item.creator.username ?? "Mentor"}</PersonLink></span>}
              {item.creator_status?.is_banned && <Badge variant="destructive">Creator banned</Badge>}
            </div>
            <p className="text-xs text-muted-foreground">Created {new Date(item.created_at).toLocaleString()} · Updated {new Date(item.updated_at).toLocaleString()} · {item.attempt_count} attempts · {item.submission_count} submissions</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {item.status === "published" && <Button asChild variant="outline" size="sm"><Link to={itemPath(item.id)}>Open as learner</Link></Button>}
          {actions.map((a) => (
            <Button key={a.action} size="sm" variant={isDestructive(a.action) ? "destructive" : "outline"} onClick={() => { setReportId(null); setAction(a.action); }}>{a.label}</Button>
          ))}
        </div>
      </div>

      {item.moderation_status && item.moderation_status !== "none" && (
        <Alert variant={item.moderation_status === "changes_requested" ? "default" : "destructive"}><ShieldAlert className="h-4 w-4" />
          <AlertTitle>{moderationLabel(item.moderation_status)}</AlertTitle>
          <AlertDescription className="break-words space-y-1">
            <p>{item.moderation_reason || "No reason recorded."}</p>
            {item.moderation_status === "changes_requested" && (item.changes_completed_at
              ? <p className="font-medium">The mentor marked the changes as done on {new Date(item.changes_completed_at).toLocaleString()}{item.changes_completed_note ? `: "${item.changes_completed_note}"` : "."}</p>
              : <p>Waiting for the mentor.</p>)}
          </AlertDescription></Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card><CardHeader><CardTitle className="text-base">Description</CardTitle></CardHeader><CardContent className="space-y-2 text-sm">
            <p className="whitespace-pre-wrap break-words">{item.description || "No description."}</p>
            {(item.topics.length > 0 || item.skills.length > 0) && <div className="flex flex-wrap gap-1.5">{[...item.topics, ...item.skills].map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}</div>}
          </CardContent></Card>

          {item.body && (
            <Card><CardHeader><CardTitle className="text-base">{item.type === "article" ? "Article body" : "Instructions"}</CardTitle></CardHeader>
              <CardContent><div className="prose prose-sm max-w-none dark:prose-invert"><ReactMarkdown components={{ a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> }}>{item.body}</ReactMarkdown></div></CardContent></Card>
          )}

          {item.external_url && (
            <Card><CardHeader><CardTitle className="text-base">External link</CardTitle></CardHeader><CardContent className="text-sm">
              {isSafeUrl(item.external_url) ? <a className="break-all text-primary hover:underline" href={item.external_url} target="_blank" rel="noopener noreferrer">{item.external_url}</a> : <span className="break-all text-destructive">Unsafe or invalid URL: {item.external_url}</span>}
            </CardContent></Card>
          )}

          {item.questions && (
            <Card><CardHeader><CardTitle className="text-base">Quiz structure ({item.questions.length} question{item.questions.length === 1 ? "" : "s"}) · pass mark {item.passing_percent}%{item.time_limit_minutes ? ` · ${item.time_limit_minutes} min` : ""}</CardTitle></CardHeader>
              <CardContent>{item.questions.length === 0 ? <p className="text-sm text-muted-foreground">No questions yet.</p> : <ol className="space-y-3">{item.questions.map((qu, i) => <QuestionBlock key={qu.id} q={qu} n={i + 1} />)}</ol>}<p className="mt-3 text-xs text-muted-foreground">Answer keys are visible to admins and the author only.</p></CardContent></Card>
          )}

          {kids.length > 0 && (
            <Card><CardHeader><CardTitle className="text-base">Course lessons ({kids.length})</CardTitle></CardHeader><CardContent>
              <ol className="list-decimal space-y-1.5 pl-5 text-sm">{kids.map((k) => <li key={k.id}><Link className="hover:underline" to={`/admin/learning/review/${k.id}`}>{k.title}</Link> <span className="text-xs text-muted-foreground">({typeLabel(k.type)}, {k.status})</span></li>)}</ol>
            </CardContent></Card>
          )}
        </div>

        <div className="space-y-4">
          <Card><CardHeader><CardTitle className="text-base">Attachments</CardTitle></CardHeader><CardContent>
            {item.attachments.media_path || item.attachments.captions_path || item.attachments.thumbnail_path ? (
              <ul className="space-y-2">
                {item.attachments.media_path && <Attachment label="Main file" path={item.attachments.media_path} />}
                {item.attachments.captions_path && <Attachment label="Captions" path={item.attachments.captions_path} />}
                {item.attachments.thumbnail_path && <Attachment label="Cover image" path={item.attachments.thumbnail_path} bucket="learning-thumbnails" />}
              </ul>
            ) : <p className="text-sm text-muted-foreground">No uploaded files.</p>}
          </CardContent></Card>

          <Card><CardHeader><CardTitle className="text-base">Reports ({item.reports?.length ?? 0})</CardTitle></CardHeader><CardContent>
            {(item.reports ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No one has reported this content.</p> : (
              <ul className="space-y-3 text-sm">{(item.reports ?? []).map((r) => (
                <li key={r.id} className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2"><Badge variant={r.status === "pending" ? "destructive" : "outline"}>{reportCategoryLabel(r.reason)}</Badge><span className="text-xs capitalize text-muted-foreground">{r.status}</span><span className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString()}</span></div>
                  {r.description && <p className="break-words">{r.description}</p>}
                  <p className="text-xs text-muted-foreground">By {r.reporter?.full_name ?? r.reporter?.username ?? "a member"}{r.resolution ? ` · Note: ${r.resolution}` : ""}</p>
                  {(r.status === "pending" || r.status === "reviewed") && <Button size="sm" variant="outline" onClick={() => { setReportId(r.id); setAction("dismiss_report"); }}>Dismiss this report</Button>}
                </li>))}</ul>
            )}
          </CardContent></Card>

          <Card><CardHeader><CardTitle className="text-base">Moderation history</CardTitle></CardHeader><CardContent>
            {(item.moderation_log ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No moderation actions yet.</p> : (
              <ul className="space-y-3 text-sm">{(item.moderation_log ?? []).map((m) => (
                <li key={m.id}>
                  <span className="font-medium">{actionLabel(m.action)}</span> <span className="text-xs text-muted-foreground">{new Date(m.created_at).toLocaleString()}</span>
                  <p className="text-xs text-muted-foreground">By {m.actor_name ?? "a moderator"}{m.from_moderation !== m.to_moderation ? ` · ${moderationLabel(m.from_moderation)} → ${moderationLabel(m.to_moderation)}` : ""}{m.from_status !== m.to_status ? ` · ${m.from_status} → ${m.to_status}` : ""}</p>
                  {m.reason && <p className="break-words">{m.reason}</p>}
                </li>))}</ul>
            )}
          </CardContent></Card>
        </div>
      </div>

      <ModerationDialog open={action !== null} onOpenChange={(o) => { if (!o) setAction(null); }} item={action ? { id: item.id, title: item.title } : null} action={action ?? "hide"} reportId={reportId} onDone={() => void q.refetch()} />
    </div>
  );
}
