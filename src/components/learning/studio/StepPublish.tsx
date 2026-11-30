import { AlertTriangle, CheckCircle2, Circle, Loader2, Rocket, Save, XCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useMarkChangesDone } from "@/hooks/useLearning";
import { LearningCard } from "@/components/learning/LearningCard";
import { useCategories, useContainerItems, useQuestions, type ContentDraft, type LearningCardData } from "@/hooks/useLearning";
import { isContainerType, isQuizType } from "@/lib/learning";
import type { Readiness } from "./usePublishReadiness";
import { StatusBadge } from "./StatusBadge";

/** Step 5: how the card will look, and which requirements are met. */
export function StepPreview({ draft, contentId, status, readiness }: { draft: ContentDraft; contentId: string | undefined; status: string; readiness: Readiness }) {
  const categories = useCategories();
  const questions = useQuestions(isQuizType(draft.type) ? contentId : undefined);
  const items = useContainerItems(isContainerType(draft.type) ? contentId : undefined);
  const category = categories.data?.find((c) => c.id === draft.category_id);
  const card: LearningCardData = {
    id: contentId ?? "preview", type: draft.type, title: draft.title.trim() || "Untitled", description: draft.description, thumbnail_path: draft.thumbnail_path,
    duration_minutes: draft.duration_minutes, difficulty: draft.difficulty, skills: draft.skills, topics: draft.topics, status, page_count: draft.page_count,
    category: category ? { id: category.id, name: category.name } : null, creator: null, views: 0, likes: 0, comments: 0, saves: 0, completions: 0,
    published_at: null, is_featured: false, lesson_count: items.data?.length ?? null, question_count: questions.data?.length ?? null, my: null,
  };
  const recommended = [
    { label: "Add a description", ok: draft.description.trim().length >= 20 },
    { label: "Choose a category", ok: !!draft.category_id },
    { label: "Add a thumbnail", ok: !!draft.thumbnail_path },
    { label: "Add topics or skills", ok: draft.topics.length + draft.skills.length > 0 },
  ];

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,20rem)_1fr]">
      <div className="space-y-2">
        <p className="text-sm font-medium">How learners will see it</p>
        <div ref={(el) => { if (el) el.inert = true; }} className="select-none">
          <LearningCard item={card} to={contentId ? `/dashboard/learning/c/${contentId}` : "#"} />
        </div>
      </div>
      <div className="space-y-6">
        <section aria-labelledby="req-heading" className="space-y-2">
          <h3 id="req-heading" className="text-base font-semibold">Required to publish</h3>
          <ul className="space-y-1.5">
            {readiness.checklist.map((c) => (
              <li key={c.label} className="flex items-center gap-2 text-sm">
                {c.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden /> : <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden />}
                <span className={c.ok ? "" : "font-medium"}><span className="sr-only">{c.ok ? "Done: " : "Missing: "}</span>{c.label}</span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="rec-heading" className="space-y-2">
          <h3 id="rec-heading" className="text-base font-semibold">Recommended</h3>
          <ul className="space-y-1.5">
            {recommended.map((c) => (
              <li key={c.label} className="flex items-center gap-2 text-sm">
                {c.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
                <span className={c.ok ? "text-muted-foreground" : ""}><span className="sr-only">{c.ok ? "Done: " : "Optional: "}</span>{c.label}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

/** Step 6: save a draft or publish. Mentors publish directly; there is no approval queue. */
export function StepPublish({ contentId, changesCompletedAt, status, moderationReason, moderationStatus, readiness, dirty, itemsDirty, canEdit, busy, onSave, onPublish, onUnpublish }: {
  contentId: string | null; changesCompletedAt: string | null;
  status: string; moderationStatus: string | null; moderationReason: string | null; readiness: Readiness; dirty: boolean; itemsDirty: boolean; canEdit: boolean; busy: boolean;
  onSave: () => void; onPublish: () => void; onUnpublish: () => void;
}) {
  const published = status === "published";
  const moderated = !!moderationStatus && moderationStatus !== "none";
  const hidden = moderationStatus === "hidden";
  const changesAsked = moderationStatus === "changes_requested";
  const markDone = useMarkChangesDone();
  const [note, setNote] = useState("");
  const blockers = [...readiness.problems, ...(itemsDirty ? ["Save your item list first (Content step, “Save items”)"] : [])];
  const cannotPublish = !canEdit || busy || readiness.loading || blockers.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted-foreground">Current status</span><StatusBadge status={status} /></div>

      {changesAsked && (
        <Alert><AlertTriangle className="h-4 w-4" /><AlertTitle>A moderator asked for changes</AlertTitle>
          <AlertDescription className="space-y-3">
            <p className="break-words">{moderationReason || "No details were given."}</p>
            <p className="text-xs">Your content stays live while you fix it. Save your edits, then tell the moderators you are done.</p>
            {changesCompletedAt ? (
              <p className="text-sm font-medium">You marked the changes as done on {new Date(changesCompletedAt).toLocaleDateString()}. A moderator will confirm.</p>
            ) : contentId && (
              <div className="space-y-2">
                <Textarea aria-label="Note for the moderators (optional)" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you change? (optional)" disabled={!canEdit || dirty} />
                <Button type="button" size="sm" disabled={!canEdit || busy || dirty || markDone.isPending} onClick={() => markDone.mutate({ id: contentId, note })}>
                  {markDone.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}I've made the changes
                </Button>
                {dirty && <p className="text-xs">Save your changes first.</p>}
              </div>
            )}
          </AlertDescription></Alert>
      )}
      {hidden && (
        <Alert variant="destructive"><AlertTriangle className="h-4 w-4" /><AlertTitle>A moderator temporarily hid this</AlertTitle>
          <AlertDescription>{moderationReason} You can edit it, but it can only be published again after a moderator restores it.</AlertDescription></Alert>
      )}

      {dirty && <p role="status" className="text-sm font-medium text-warning ">You have unsaved changes. Saving or publishing includes them.</p>}

      {blockers.length > 0 && !published && (
        <Alert><AlertTriangle className="h-4 w-4" /><AlertTitle>Before you can publish</AlertTitle>
          <AlertDescription><ul className="mt-1 list-disc space-y-0.5 pl-4">{blockers.map((b) => <li key={b}>{b}</li>)}</ul></AlertDescription></Alert>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button type="button" variant="outline" onClick={onSave} disabled={!canEdit || busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}{published ? "Save changes" : "Save draft"}
        </Button>
        {published ? (
          <Button type="button" variant="secondary" onClick={onUnpublish} disabled={!canEdit || busy}>Unpublish</Button>
        ) : (
          <Button type="button" onClick={onPublish} disabled={cannotPublish || hidden}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Rocket className="mr-2 h-4 w-4" />}{moderated && !changesAsked ? "Republish" : "Publish now"}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Mentors publish directly: there is no approval step. Learners see it as soon as you publish, and you can unpublish at any time.</p>
    </div>
  );
}
