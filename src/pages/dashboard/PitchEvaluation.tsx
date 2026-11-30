// Pitch Studio (student): evaluate a pitch under one of five contexts. Criteria, weights, bands and scoring come ONLY from the backend: the administrator's active
// benchmark configuration for the context. A context without one is unavailable; there is no fallback score. The server calculates every score; this page
// collects the pitch, shows the benchmark, runs the evaluation, and shows, improves, re-evaluates and compares saved results.
import { Contrive8Logo } from "@/components/brand/Contrive8Logo";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, FileUp, GitCompare, History, Lightbulb, Loader2, RefreshCw, Trash2, BrainCircuit } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock } from "@/components/admin/AdminUI";
import { BenchmarkPanel, CiosStatusPanel, CompareView, ContextCard, PENDING_TEXT, ResultView, UnavailablePanel, UNAVAILABLE_TEXT } from "@/components/pitch/PitchParts";
import { ImprovePanel } from "@/components/pitch/ImprovePanel";
import { useActiveBenchmarks, useCiosEvidence, useCreatePitch, useDeleteEvaluation, useEvaluation, useEvaluations, useMyIdeas, useMyPitches, useRunEvaluation } from "@/hooks/usePitchStudio";
import { ciosRequirements, contextLabel, EvaluateError, fmtScore, getContext, PITCH_CONTEXTS, STAGES, stageLabel, type CiosMissing, type ContextId, type PitchEvaluationRow, type PitchInputRow, type Stage } from "@/lib/pitchStudio";
import { ACCEPT, AttachmentError, MAX_FILE_BYTES, readAttachment } from "@/lib/attachments";

const MIN = 50; const MAX = 40_000;
const STEPS = ["Context", "Pitch", "Criteria", "Evaluate", "Results"];
const newKey = () => (globalThis.crypto?.randomUUID?.() ?? "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)));

interface Draft { title: string; content: string; workspaceId: string | null; source: "text" | "file" | "idea"; fileName: string | null }
const blank: Draft = { title: "", content: "", workspaceId: null, source: "text", fileName: null };
const isStage = (s: string | null | undefined): s is Stage => STAGES.some((x) => x.id === s);

export default function PitchEvaluation() {
  const { user } = useAuth();
  const { toast } = useToast();
  const configs = useActiveBenchmarks(); const ideas = useMyIdeas(); const pitches = useMyPitches(); const history = useEvaluations();
  const create = useCreatePitch(); const run = useRunEvaluation(); const del = useDeleteEvaluation();

  const [tab, setTab] = useState("evaluate");
  const [step, setStep] = useState(1);
  const [context, setContext] = useState<ContextId | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [saved, setSaved] = useState<PitchInputRow | null>(null);          // the stored pitch the draft currently matches (so it is not saved twice)
  const [previousEval, setPreviousEval] = useState<string | null>(null);
  const [evalId, setEvalId] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "saving" | "evaluating">("idle");
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [ciosMissing, setCiosMissing] = useState<CiosMissing[]>([]);
  const [showImprove, setShowImprove] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [toDelete, setToDelete] = useState<PitchEvaluationRow | null>(null);
  const keyRef = useRef<string | null>(null);                              // one key per click-through, so a double submit cannot run twice
  const fileRef = useRef<HTMLInputElement>(null);

  const evaluation = useEvaluation(evalId);
  const prevEvaluation = useEvaluation(evaluation.data?.previous_evaluation_id ?? null);
  const info = context ? getContext(context) : null;
  const config = context ? configs.data?.[context] : undefined;
  // Layer 1: the startup's saved CIOS evaluation. Only read here; the server re-checks it and calculates everything.
  const cios = useCiosEvidence(draft.workspaceId);
  const need = config ? ciosRequirements(config, cios.data ?? null) : null;
  const ciosBlocked = !!need && need.required && (!need.ok || cios.isLoading);
  const anyActive = !!configs.data && PITCH_CONTEXTS.some((c) => !!configs.data![c.id]);
  const matches = !!saved && saved.title === draft.title.trim() && saved.content === draft.content && saved.workspace_id === draft.workspaceId;
  const idea = ideas.data?.find((i) => i.id === draft.workspaceId);
  const draftProblem = useMemo(() => {
    if (draft.title.trim().length < 1) return "Give the pitch a title.";
    if (!stage) return "Choose your startup stage so the right benchmarks are used.";
    if (draft.content.trim().length < MIN) return `Write at least ${MIN} characters of pitch so there is something to evaluate (${draft.content.trim().length} so far).`;
    if (draft.content.length > MAX) return `The pitch is longer than ${MAX.toLocaleString()} characters. Shorten it or split it.`;
    return null;
  }, [draft, stage]);

  const refetchHistory = history.refetch;
  useEffect(() => { if (evaluation.data?.status === "completed" || evaluation.data?.status === "failed") refetchHistory(); }, [evaluation.data?.status, refetchHistory]);

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try { const a = await readAttachment(f); setDraft((d) => ({ ...d, content: a.text.slice(0, MAX), title: d.title || f.name.replace(/\.[^.]+$/, ""), source: "file", fileName: f.name })); setSaved(null); if (a.truncated || a.text.length > MAX) toast({ title: "Long file trimmed", description: "Only the first part of the file was loaded." }); }
    catch (e) { toast({ title: "Couldn't read that file", description: e instanceof AttachmentError ? e.message : "Try another file or paste the text.", variant: "destructive" }); }
    if (fileRef.current) fileRef.current.value = "";
  };
  const loadSavedPitch = (p: PitchInputRow) => { setDraft({ title: p.title, content: p.content, workspaceId: p.workspace_id, source: p.source as Draft["source"], fileName: p.file_name }); setSaved(p); };
  /** Starts the pitch from the idea's own details. Nothing is added: only what is already saved on the idea. */
  const fromIdea = () => {
    if (!idea) return;
    const text = [`Idea: ${idea.idea_name}`, idea.one_liner ? `One-liner: ${idea.one_liner}` : null, `Domain: ${idea.domain}`].filter(Boolean).join("\n");
    setDraft((d) => ({ ...d, title: d.title || idea.idea_name, content: d.content ? d.content : text, source: d.content ? d.source : "idea" })); setSaved(null);
  };

  /** Runs one evaluation for a stored pitch. The key makes a double submit harmless. */
  const execute = async (input: PitchInputRow, ctxId: ContextId, stg: Stage | null, prev: string | null) => {
    setPhase("evaluating"); keyRef.current ??= newKey();
    const r = await run.mutateAsync({ pitchInputId: input.id, context: ctxId, stage: stg, requestKey: keyRef.current, previousEvaluationId: prev });
    keyRef.current = null; setEvalId(r.evaluationId); setStep(5); setPhase("idle"); setShowImprove(false);
  };
  const handleError = (e: unknown) => {
    // a stored (failed) result for this key means a retry needs a fresh key; a network problem keeps the key so a retry cannot double-run
    if (e instanceof EvaluateError && (e.evaluationId || (e.status && e.status < 500 && e.status !== 429))) keyRef.current = null;
    if (e instanceof EvaluateError && e.status === 429) keyRef.current = null;
    if (e instanceof EvaluateError && e.code === "benchmark_pending") setUnavailable(true);
    setCiosMissing(e instanceof EvaluateError && e.code === "cios_pending" ? e.missing ?? [] : []);
    if (e instanceof EvaluateError && e.code === "cios_pending") setUnavailable(true);
    setError(e instanceof Error ? e.message : "The evaluation could not be completed."); setPhase("idle");
  };
  const start = async () => {
    if (!user || !context || draftProblem || !config || ciosBlocked) return;
    setError(null); setUnavailable(false); setCiosMissing([]); setPhase("saving"); setStep(4);
    try {
      let input = saved && matches ? saved : null;
      if (!input) { input = await create.mutateAsync({ userId: user.id, title: draft.title, content: draft.content, source: draft.source, fileName: draft.fileName, workspaceId: draft.workspaceId, parentId: saved?.id ?? null }); setSaved(input); }
      await execute(input, context, stage, previousEval);
    } catch (e) { handleError(e); }
  };
  /** Re-evaluate an improved version in the SAME context (and stage), linked to the evaluation it answers. */
  const reevaluate = async (input: PitchInputRow) => {
    const base = evaluation.data; if (!base || !isContext(base.context)) return;
    setError(null); setUnavailable(false); setContext(base.context); setStage(base.stage); setSaved(input); setPreviousEval(base.id);
    setDraft({ title: input.title, content: input.content, workspaceId: input.workspace_id, source: "text", fileName: null });
    setPhase("evaluating"); setStep(4);
    try { await execute(input, base.context, base.stage, base.id); } catch (e) { handleError(e); }
  };
  const openEval = (e: PitchEvaluationRow) => { setEvalId(e.id); if (isContext(e.context)) setContext(e.context); setStage(e.stage); setStep(5); setTab("evaluate"); setError(null); setShowImprove(false); };
  const reviseManually = () => { if (!evaluation.data) return; setPreviousEval(evaluation.data.id); setStep(2); keyRef.current = null; setError(null); };
  const evaluateElsewhere = () => { setPreviousEval(null); setContext(null); setEvalId(null); setStep(1); keyRef.current = null; setError(null); };
  const startOver = () => { setDraft(blank); setSaved(null); setContext(null); setStage(null); setEvalId(null); setPreviousEval(null); setStep(1); keyRef.current = null; setError(null); setShowImprove(false); };

  const picks = picked.map((id) => history.data?.find((e) => e.id === id)).filter(Boolean) as PitchEvaluationRow[];
  const ordered = picks.slice().sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
  const e5 = evaluation.data;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div><div className="flex items-center gap-3"><Contrive8Logo variant="workspace" width={48} decorative /><h1 className="text-2xl font-bold">Pitch Studio</h1></div>
        <p className="text-sm text-muted-foreground">Choose who is judging, add your pitch, and get an evidence-based evaluation against the benchmarks the administrator has approved. If an evaluation type is not configured yet it shows “{UNAVAILABLE_TEXT}” and no score is produced.</p></div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList><TabsTrigger value="evaluate">Evaluate</TabsTrigger><TabsTrigger value="history" className="gap-1"><History className="h-4 w-4" />History{history.data?.length ? <Badge variant="secondary">{history.data.length}</Badge> : null}</TabsTrigger></TabsList>

        <TabsContent value="evaluate" className="space-y-4">
          <ol className="flex flex-wrap gap-2 text-xs" aria-label="Steps">{STEPS.map((s, i) => <li key={s} className={`rounded-full border px-3 py-1 ${step === i + 1 ? "border-primary bg-primary/10 font-semibold" : step > i + 1 ? "text-muted-foreground" : "text-muted-foreground/70"}`}>{i + 1}. {s}</li>)}</ol>

          {step === 1 && (
            <Card><CardHeader><CardTitle className="text-base">Step 1 · Who is evaluating?</CardTitle><CardDescription>Each context uses its own benchmarks. Scores from different contexts are not comparable.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                {configs.isError ? <ErrorBlock error={configs.error} onRetry={() => configs.refetch()} /> : configs.isLoading ? <LoadingBlock rows={2} /> : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{PITCH_CONTEXTS.map((c) => <ContextCard key={c.id} info={c} config={configs.data?.[c.id]} selected={context === c.id} onSelect={() => setContext(c.id)} />)}</div>
                    {!anyActive && <UnavailablePanel />}
                  </>)}
                <div className="flex justify-end"><Button disabled={!context || !config} onClick={() => setStep(draft.content && !draftProblem ? 3 : 2)}>Continue <ArrowRight className="ml-1 h-4 w-4" /></Button></div>
              </CardContent></Card>
          )}

          {step === 2 && (
            <Card><CardHeader><CardTitle className="text-base">Step 2 · Your pitch</CardTitle><CardDescription>Type or paste it, upload a document, or start from one of your ideas. Evaluate the same pitch under another context any time without re-entering it.</CardDescription></CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1"><Label htmlFor="pitch-title">Title</Label><Input id="pitch-title" value={draft.title} maxLength={160} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. ClinicPulse seed pitch" /></div>
                  <div className="space-y-1"><Label htmlFor="pitch-stage">Startup stage</Label>
                    <Select value={stage ?? ""} onValueChange={(v) => setStage(isStage(v) ? v : null)}><SelectTrigger id="pitch-stage" aria-label="Startup stage"><SelectValue placeholder="Choose your stage" /></SelectTrigger>
                      <SelectContent>{STAGES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent></Select>
                    <p className="text-xs text-muted-foreground">The benchmarks can differ by stage, so a pre-seed pitch is judged as pre-seed.</p></div>
                  <div className="space-y-1 sm:col-span-2"><Label>Link to one of your ideas (optional)</Label>
                    <div className="flex flex-wrap gap-2">
                      <Select value={draft.workspaceId ?? "none"} onValueChange={(v) => setDraft({ ...draft, workspaceId: v === "none" ? null : v, title: draft.title || ideas.data?.find((i) => i.id === v)?.idea_name || "" })}>
                        <SelectTrigger className="min-w-[14rem] flex-1"><SelectValue placeholder="No idea linked" /></SelectTrigger>
                        <SelectContent><SelectItem value="none">No idea linked</SelectItem>{ideas.data?.map((i) => <SelectItem key={i.id} value={i.id}>{i.idea_name}</SelectItem>)}</SelectContent></Select>
                      <Button type="button" variant="outline" size="sm" disabled={!idea} onClick={fromIdea}><Lightbulb className="mr-1 h-4 w-4" />Start from this idea</Button></div>
                    <p className="text-xs text-muted-foreground">Linking lets the evaluator use your idea's basics as context, and lets CIOS-scored criteria use your saved CIOS evaluation for it. Only your own ideas are available.</p></div>
                </div>
                {pitches.data && pitches.data.length > 0 && (
                  <div className="space-y-1"><Label>Or reuse a pitch you saved earlier</Label>
                    <Select onValueChange={(v) => { const p = pitches.data!.find((x) => x.id === v); if (p) loadSavedPitch(p); }}><SelectTrigger><SelectValue placeholder="Choose a saved pitch" /></SelectTrigger>
                      <SelectContent>{pitches.data.map((p) => <SelectItem key={p.id} value={p.id}>{p.title} · {new Date(p.created_at).toLocaleDateString()}</SelectItem>)}</SelectContent></Select></div>)}
                <div className="space-y-1"><div className="flex items-center justify-between"><Label htmlFor="pitch-text">Pitch</Label>
                  <div><input ref={fileRef} type="file" accept={ACCEPT} className="sr-only" id="pitch-file" onChange={(e) => onFile(e.target.files?.[0])} />
                    <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}><FileUp className="mr-1 h-4 w-4" />Upload a file</Button></div></div>
                  <Textarea id="pitch-text" rows={12} value={draft.content} onChange={(e) => { setDraft({ ...draft, content: e.target.value, source: draft.source === "file" ? "text" : draft.source }); }} placeholder="Problem, solution, market, traction, team, business model, ask…" />
                  <p className="text-xs text-muted-foreground">{draft.content.length.toLocaleString()} / {MAX.toLocaleString()} characters · files up to {MAX_FILE_BYTES / 1024 / 1024} MB (txt, md, pdf, docx…)</p></div>
                {draftProblem && draft.content.length > 0 && <p className="text-sm text-warning ">{draftProblem}</p>}
                <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(1)}><ArrowLeft className="mr-1 h-4 w-4" />Back</Button><Button disabled={!!draftProblem || !context} onClick={() => setStep(3)}>Continue <ArrowRight className="ml-1 h-4 w-4" /></Button></div>
              </CardContent></Card>
          )}

          {step === 3 && info && (
            <div className="space-y-3"><Card><CardHeader className="pb-2"><CardTitle className="text-base">Step 3 · Evaluation criteria for {info.label}</CardTitle></CardHeader></Card>
              {config ? <BenchmarkPanel config={config} stage={stage} /> : <UnavailablePanel label={info.label} />}
              {config && <CiosStatusPanel config={config} evidence={cios.data ?? null} loading={!!draft.workspaceId && cios.isLoading} linked={!!draft.workspaceId} />}
              {previousEval && <Alert><AlertTitle>Re-evaluation</AlertTitle><AlertDescription>This run will be linked to your previous evaluation so you can compare them.</AlertDescription></Alert>}
              <div className="flex justify-between"><Button variant="ghost" onClick={() => setStep(2)}><ArrowLeft className="mr-1 h-4 w-4" />Back</Button>
                <Button onClick={start} disabled={!!draftProblem || !config || ciosBlocked}>Run evaluation</Button></div></div>
          )}

          {step === 4 && (
            <Card><CardHeader><CardTitle className="text-base">Step 4 · Evaluating</CardTitle></CardHeader><CardContent className="space-y-3">
              {error ? (
                <><Alert variant="destructive"><AlertTitle>{unavailable ? "Evaluation unavailable" : "The evaluation didn't complete"}</AlertTitle><AlertDescription>{error}{ciosMissing.length > 0 && <ul className="mt-1 list-disc pl-5">{ciosMissing.map((m) => <li key={m.id}><b>{m.name}</b>: {m.reason}</li>)}</ul>}</AlertDescription></Alert>
                  <p className="text-sm text-muted-foreground">{unavailable ? "No score was produced and nothing was saved as a result." : "Your pitch is kept. Nothing was saved as a result."}</p>
                  <div className="flex gap-2">{!unavailable && <Button onClick={() => (saved ? execute(saved, context!, stage, previousEval).catch(handleError) : start())}><RefreshCw className="mr-1 h-4 w-4" />Try again</Button>}<Button variant="ghost" onClick={() => setStep(unavailable ? 1 : 3)}>Back</Button></div></>
              ) : (
                <><Progress value={phase === "saving" ? 25 : 65} aria-label="Progress" /><p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />{phase === "saving" ? "Saving your pitch…" : `Reading your pitch as a ${info?.label ?? ""} evaluator would. This can take up to a minute.`}</p></>)}
            </CardContent></Card>
          )}

          {step === 5 && (
            <div className="space-y-3">
              {evaluation.isLoading ? <LoadingBlock rows={3} label="Loading the evaluation" /> : evaluation.isError ? <ErrorBlock error={evaluation.error} onRetry={() => evaluation.refetch()} />
                : !e5 ? <EmptyBlock title="Evaluation not found" hint="It may have been deleted." />
                : e5.status === "running" ? <Card><CardContent className="space-y-2 p-6"><Progress value={70} aria-label="Progress" /><p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Still evaluating… this page updates by itself.</p></CardContent></Card>
                : e5.status === "failed" ? <Alert variant="destructive"><AlertTitle>This evaluation failed</AlertTitle><AlertDescription>{e5.error_category === "interrupted" ? "It was interrupted before finishing." : "The AI service could not complete it."} No score was produced.</AlertDescription></Alert>
                : <>
                  <ResultView e={e5} />
                  {prevEvaluation.data && prevEvaluation.data.status === "completed" && <CompareView a={prevEvaluation.data} b={e5} reevaluation />}
                </>}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setShowImprove((s) => !s)} disabled={!e5 || e5.status !== "completed"} aria-expanded={showImprove}><BrainCircuit className="mr-1 h-4 w-4" />Improve &amp; Regenerate Pitch</Button>
                <Button variant="outline" onClick={reviseManually} disabled={!e5 || e5.status === "running"}><RefreshCw className="mr-1 h-4 w-4" />Edit my pitch and re-evaluate</Button>
                <Button variant="outline" onClick={evaluateElsewhere}>Evaluate this pitch under another context</Button>
                <Button variant="ghost" onClick={startOver}>New pitch</Button>
              </div>
              {showImprove && e5 && e5.status === "completed" && user && <ImprovePanel userId={user.id} evaluation={e5} pitches={pitches.data ?? []} reevaluating={phase === "evaluating"} onReevaluate={reevaluate} />}
            </div>
          )}
        </TabsContent>

        <TabsContent value="history" className="space-y-4">
          {history.isLoading ? <LoadingBlock rows={3} /> : history.isError ? <ErrorBlock error={history.error} onRetry={() => history.refetch()} />
            : !history.data?.length ? <EmptyBlock title="No evaluations yet" hint="Your finished evaluations appear here and can be reopened without running the AI again." /> : (
              <>
                <div className="flex items-center justify-between gap-2"><p className="text-sm text-muted-foreground">Select two to compare. Each result keeps the exact benchmark version it was scored with; later changes by an administrator never alter it. A change of benchmark version is flagged in the comparison.</p></div>
                <ul className="space-y-2">{history.data.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                    <Checkbox aria-label={`Select ${e.pitch_title ?? "evaluation"} for comparison`} checked={picked.includes(e.id)} disabled={!picked.includes(e.id) && picked.length >= 2} onCheckedChange={(v) => setPicked((p) => v ? [...p, e.id] : p.filter((x) => x !== e.id))} />
                    <div className="min-w-0 flex-1"><p className="truncate font-medium">{e.pitch_title ?? "Untitled pitch"}</p>
                      <p className="text-xs text-muted-foreground">{contextLabel(e.context)}{e.stage ? ` · ${stageLabel(e.stage)}` : ""} · {new Date(e.created_at).toLocaleString()}{e.benchmark_version ? ` · benchmark ${e.benchmark_version}` : ""}</p></div>
                    {e.status === "failed" ? <Badge variant="destructive">Failed</Badge> : e.status === "running" ? <Badge variant="outline">Running</Badge>
                      : e.score_status === "scored" ? <Badge>{fmtScore(e.final_score)}</Badge> : e.score_status === "rubric_pending" || e.score_status === "benchmark_pending" ? <Badge variant="outline" className="border-warning/60">{PENDING_TEXT}</Badge> : <Badge variant="outline">Score withheld</Badge>}
                    <Button size="sm" variant="outline" onClick={() => openEval(e)}>Open</Button>
                    <Button size="icon" variant="ghost" aria-label="Delete evaluation" onClick={() => setToDelete(e)}><Trash2 className="h-4 w-4" /></Button>
                  </li>))}</ul>
                {ordered.length === 2 ? <CompareView a={ordered[0]} b={ordered[1]} /> : picked.length ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><GitCompare className="h-4 w-4" />Select one more to compare.</p> : null}
              </>)}
        </TabsContent>
      </Tabs>
      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title="Delete this evaluation?" description="It is removed from your history. Your saved pitch is not deleted." confirmLabel="Delete" destructive busy={del.isPending}
        onConfirm={() => toDelete && del.mutate(toDelete.id, { onSuccess: () => { setPicked((p) => p.filter((x) => x !== toDelete.id)); if (evalId === toDelete.id) { setEvalId(null); setStep(1); } setToDelete(null); }, onError: (e) => toast({ title: "Couldn't delete", description: (e as Error).message, variant: "destructive" }) })} />
    </div>
  );
}

const isContext = (c: string): c is ContextId => PITCH_CONTEXTS.some((x) => x.id === c);
