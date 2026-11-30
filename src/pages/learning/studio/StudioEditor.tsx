import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, AlertTriangle, ArrowLeft, ArrowRight, ExternalLink, Loader2, Save } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  EMPTY_DRAFT, useContentMutations, useLearningCreatorStatus, useLearningItem,
  type ContentDraft, type LearningDetail,
} from "@/hooks/useLearning";
import { LEARNING_TYPES, isSubmissionType, learningPath, typeLabel, type LearningType } from "@/lib/learning";
import { NotCreatorCard } from "@/components/learning/studio/NotCreatorCard";
import { EditorStepper, STEPS } from "@/components/learning/studio/EditorStepper";
import { StatusBadge } from "@/components/learning/studio/StatusBadge";
import { ModerationNotice } from "@/components/learning/studio/ModerationNotice";
import { StepType } from "@/components/learning/studio/StepType";
import { StepDetails } from "@/components/learning/studio/StepDetails";
import { StepContent } from "@/components/learning/studio/StepContent";
import { StepSettings } from "@/components/learning/studio/StepSettings";
import { StepPreview, StepPublish } from "@/components/learning/studio/StepPublish";
import { usePublishReadiness } from "@/components/learning/studio/usePublishReadiness";
import { SubmissionsPanel } from "@/components/learning/studio/SubmissionsPanel";
import { STUDIO_ROOT, draftFromDetail, editablePatch, isHttpUrl, studioEditPath } from "@/components/learning/studio/studioModel";

const STEP_INFO: { title: string; blurb: string }[] = [
  { title: "What are you creating?", blurb: "Pick the kind of content. You can't change it after the first save." },
  { title: "Details", blurb: "Help learners find it and know what to expect." },
  { title: "Content", blurb: "Add the lesson itself." },
  { title: "Settings", blurb: "Control visibility, comments and downloads." },
  { title: "Preview", blurb: "Check how it looks and what's still missing." },
  { title: "Publish", blurb: "Save a draft, or make it live for learners." },
];

const isLearningType = (v: string | null): v is LearningType => LEARNING_TYPES.some((t) => t.value === v);
const titleProblem = (t: string) => (t.trim().length < 3 ? "Give it a title of at least 3 characters." : null);

function newDraft(type: LearningType, carry?: ContentDraft): ContentDraft {
  const base = EMPTY_DRAFT(type);
  if (type === "test") base.time_limit_minutes = 30; // tests are timed by default
  if (!carry) return base;
  return {
    ...base, title: carry.title, description: carry.description, category_id: carry.category_id, topics: carry.topics, skills: carry.skills,
    difficulty: carry.difficulty, duration_minutes: carry.duration_minutes, thumbnail_path: carry.thumbnail_path, visibility: carry.visibility, allow_comments: carry.allow_comments,
  };
}

function EditorBody({ id, detail, canEdit, initialType }: { id: string | undefined; detail: LearningDetail | null; canEdit: boolean; initialType: LearningType | null }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const { create, update, setStatus } = useContentMutations();

  const [draft, setDraft] = useState<ContentDraft>(() => (detail ? draftFromDetail(detail) : newDraft(initialType ?? "video")));
  const baseline = useRef<string>(JSON.stringify(detail ? editablePatch(draftFromDetail(detail)) : null));
  const [titleError, setTitleError] = useState<string | null>(null);
  const [itemsDirty, setItemsDirty] = useState(false);

  const stepParam = Number(params.get("step"));
  const defaultStep = detail || initialType ? 2 : 1;
  const step = Number.isInteger(stepParam) && stepParam >= 1 && stepParam <= 6 && (id || stepParam <= 2) ? stepParam : defaultStep;
  const [maxReached, setMaxReached] = useState(step);
  useEffect(() => { setMaxReached((m) => Math.max(m, step)); }, [step]);

  const goStep = useCallback((n: number) => {
    setParams((prev) => { const p = new URLSearchParams(prev); p.set("step", String(n)); p.delete("tab"); return p; }, { replace: true });
    window.scrollTo?.({ top: 0 });
  }, [setParams]);

  const set = useCallback((p: Partial<ContentDraft>) => { setDraft((d) => ({ ...d, ...p })); }, []);
  const dirty = JSON.stringify(editablePatch(draft)) !== baseline.current;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const busy = create.isPending || update.isPending || setStatus.isPending;
  const status = detail?.status ?? "draft";
  const readiness = usePublishReadiness(draft, id);
  const editing = canEdit && !busy;

  /** Saves the current draft (creating it the first time). Returns the item's id, or null when something is wrong. */
  const persist = async (): Promise<string | null> => {
    const tp = titleProblem(draft.title);
    if (tp) { setTitleError(tp); goStep(2); toast({ variant: "destructive", title: "Add a title first", description: tp }); return null; }
    if (draft.type === "link" && draft.external_url?.trim() && !isHttpUrl(draft.external_url)) {
      goStep(3); toast({ variant: "destructive", title: "Check the link", description: "The link must start with http:// or https://." }); return null;
    }
    setTitleError(null);
    try {
      let savedId = id;
      if (!savedId) savedId = await create.mutateAsync({ ...draft, ...editablePatch(draft) } as ContentDraft);
      else await update.mutateAsync({ id: savedId, patch: editablePatch(draft) });
      baseline.current = JSON.stringify(editablePatch(draft));
      return savedId ?? null;
    } catch { return null; /* the hooks already showed the reason */ }
  };

  const saveAndGo = async (target: number, quiet = false) => {
    const savedId = await persist();
    if (!savedId) return;
    if (!quiet) toast({ title: "Draft saved" });
    if (!id) navigate(`${studioEditPath(savedId)}?step=${target}`, { replace: true });
    else goStep(target);
  };

  const publish = async () => {
    const savedId = await persist();
    if (!savedId) return;
    try { await setStatus.mutateAsync({ id: savedId, status: "published" }); } catch { /* toasted */ }
  };
  const unpublish = async () => {
    if (!id) return;
    const savedId = await persist();
    if (!savedId) return;
    try { await setStatus.mutateAsync({ id: savedId, status: "unpublished" }); } catch { /* toasted */ }
  };

  const showSubmissions = !!id && isSubmissionType(draft.type) && status === "published";
  const tab = showSubmissions && params.get("tab") === "submissions" ? "submissions" : "edit";
  const setTab = (t: string) => setParams((prev) => { const p = new URLSearchParams(prev); if (t === "submissions") p.set("tab", "submissions"); else p.delete("tab"); return p; }, { replace: true });

  const info = STEP_INFO[step - 1];
  const moderated = !!detail && !!detail.moderation_status && detail.moderation_status !== "none";
  const renderStep = () => {
    const common = { draft, set, disabled: !editing };
    switch (step) {
      case 1: return <StepType value={draft.type} locked={!!id} onChange={(t) => setDraft((d) => newDraft(t, d))} />;
      case 2: return <StepDetails {...common} titleError={titleError} />;
      case 3: return <StepContent {...common} contentId={id} onItemsDirty={setItemsDirty} />;
      case 4: return <StepSettings {...common} />;
      case 5: return <StepPreview draft={draft} contentId={id} status={status} readiness={readiness} />;
      default: return (
        <StepPublish status={status} contentId={id ?? null} moderationStatus={detail?.moderation_status ?? null} moderationReason={detail?.moderation_reason ?? null} changesCompletedAt={detail?.changes_completed_at ?? null} readiness={readiness}
          dirty={dirty} itemsDirty={itemsDirty} canEdit={canEdit} busy={busy} onSave={() => saveAndGo(6)} onPublish={publish} onUnpublish={unpublish} />
      );
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <motion.header initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2"><Link to={STUDIO_ROOT}><ArrowLeft className="mr-1.5 h-4 w-4" />Learning Studio</Link></Button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-2xl font-bold sm:text-3xl">{draft.title.trim() || (id ? "Untitled" : `New ${typeLabel(draft.type).toLowerCase()}`)}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>{typeLabel(draft.type)}</span>{id && <StatusBadge status={status} />}
              {dirty && <span className="font-medium text-warning ">Unsaved changes</span>}
            </div>
          </div>
          {id && <Button asChild variant="outline" size="sm"><Link to={learningPath(id)} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />Preview<span className="sr-only"> (opens in a new tab)</span></Link></Button>}
        </div>
      </motion.header>

      {moderated && detail && <ModerationNotice item={detail} editHref={step === 6 ? undefined : `${studioEditPath(detail.id)}?step=6`} />}
      {!canEdit && (
        <Alert><AlertCircle className="h-4 w-4" /><AlertTitle>Read only</AlertTitle><AlertDescription>A moderator rejected this content, so it can no longer be edited or republished.</AlertDescription></Alert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        {showSubmissions && (
          <TabsList className="mb-4"><TabsTrigger value="edit">Edit</TabsTrigger><TabsTrigger value="submissions">Submissions</TabsTrigger></TabsList>
        )}
        <TabsContent value="edit" className="mt-0 space-y-5">
          <EditorStepper step={step} onGo={goStep} canGo={(n) => !!id || n <= 2} maxReached={maxReached} />
          <Card>
            <CardHeader>
              <CardDescription>Step {step} of {STEPS.length}</CardDescription>
              <CardTitle className="text-xl" id="step-title" tabIndex={-1}>{info.title}</CardTitle>
              <CardDescription>{info.blurb}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-8">
              {renderStep()}
              <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between">
                <Button type="button" variant="ghost" disabled={step === 1 || busy} onClick={() => goStep(step - 1)}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Button>
                {step < 6 && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    {(id || step > 1) && canEdit && (
                      <Button type="button" variant="outline" disabled={busy} onClick={() => saveAndGo(step)}>
                        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Save draft
                      </Button>
                    )}
                    {step === 1 && !id ? (
                      <Button type="button" onClick={() => goStep(2)}>Continue<ArrowRight className="ml-1.5 h-4 w-4" /></Button>
                    ) : canEdit ? (
                      <Button type="button" disabled={busy} onClick={() => saveAndGo(step + 1, true)}>Save and continue<ArrowRight className="ml-1.5 h-4 w-4" /></Button>
                    ) : (
                      <Button type="button" disabled={step === 6} onClick={() => goStep(step + 1)}>Next<ArrowRight className="ml-1.5 h-4 w-4" /></Button>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        {showSubmissions && id && <TabsContent value="submissions" className="mt-0"><Card><CardContent className="p-4 sm:p-6"><SubmissionsPanel contentId={id} /></CardContent></Card></TabsContent>}
      </Tabs>
    </div>
  );
}

/** /dashboard/learning/studio/new and /dashboard/learning/studio/:id */
export default function StudioEditor() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const { isCreator, isLoading: checking } = useLearningCreatorStatus();
  const item = useLearningItem(id);

  if (checking) return <div className="mx-auto max-w-5xl space-y-4" aria-busy="true"><Skeleton className="h-10 w-64" /><Skeleton className="h-96 w-full" /></div>;
  if (!isCreator) return <NotCreatorCard />;

  if (id) {
    if (item.isLoading) return <div className="mx-auto max-w-5xl space-y-4" aria-busy="true"><Skeleton className="h-10 w-64" /><Skeleton className="h-12 w-full" /><Skeleton className="h-96 w-full" /></div>;
    if (item.isError) {
      return (
        <div className="mx-auto max-w-2xl"><Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertTitle>Couldn't open this item</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-3">Check your connection and try again.<Button size="sm" variant="outline" onClick={() => item.refetch()}>Retry</Button></AlertDescription></Alert></div>
      );
    }
    const d = item.data;
    if (!d) {
      return (
        <Card className="mx-auto max-w-lg"><CardContent className="space-y-3 p-8 text-center"><h1 className="text-xl font-semibold">We couldn't find that item</h1>
          <p className="text-sm text-muted-foreground">It may have been deleted, or it belongs to someone else.</p><Button asChild><Link to={STUDIO_ROOT}>Back to Learning Studio</Link></Button></CardContent></Card>
      );
    }
    if (!d.is_owner) {
      return (
        <Card className="mx-auto max-w-lg"><CardContent className="space-y-3 p-8 text-center"><h1 className="text-xl font-semibold">You can only edit your own content</h1>
          <p className="text-sm text-muted-foreground">You can still view it as a learner.</p>
          <div className="flex justify-center gap-2"><Button asChild variant="outline"><Link to={STUDIO_ROOT}>Learning Studio</Link></Button><Button asChild><Link to={learningPath(d.id)}>View it</Link></Button></div></CardContent></Card>
      );
    }
    const removed = d.moderation_status === "rejected" || d.status === "deleted";
    return <EditorBody key={id} id={id} detail={d} canEdit={!removed} initialType={null} />;
  }

  const t = params.get("type");
  return <EditorBody key="new" id={undefined} detail={null} canEdit initialType={isLearningType(t) ? t : null} />;
}
