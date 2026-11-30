import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Eye, FileText, ImagePlus, Loader2, Plus, Save, Send, Trash2, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import EventPreview from "@/components/organizer/EventPreview";
import { SubmissionStatusBadge } from "@/components/organizer/StatusBadge";
import { bannerUrl, useOrganizerProfile, useSubmission, useSubmissionActions, useSubmissionHistory } from "@/hooks/useOrganizer";
import { BENEFIT_OPTIONS, CATEGORY_OPTIONS, ELIGIBILITY_OPTIONS, STATUS_META, THEME_OPTIONS, TIMEZONES, canDelete, canEdit, inReview, sectionLabel, completeness, draftProblems, emptyDraft, fileProblem, questionId, type Question, type QuestionType, type SubmissionDraft } from "@/lib/organizerRules";

const sel = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return <Card><CardHeader className="pb-3"><CardTitle className="text-lg">{title}</CardTitle>{hint && <p className="text-sm text-muted-foreground">{hint}</p>}</CardHeader><CardContent className="space-y-4">{children}</CardContent></Card>;
}
function Field({ id, label, children, hint }: { id: string; label: string; children: React.ReactNode; hint?: string }) {
  return <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}

/** /dashboard/organizer/new and /dashboard/organizer/:id/edit */
export default function SubmissionForm() {
  const { id } = useParams(); const navigate = useNavigate(); const { toast } = useToast();
  const { profile, isLoading: pLoading } = useOrganizerProfile();
  const sub = useSubmission(id);
  const history = useSubmissionHistory(id);
  const { saveDraft, submit, withdraw, remove, uploadBanner, uploadDocument } = useSubmissionActions();
  const [d, setD] = useState<SubmissionDraft>(emptyDraft());
  const [dirty, setDirty] = useState(false); const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [preview, setPreview] = useState(false); const [showProblems, setShowProblems] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<"banner" | "doc" | null>(null);
  const fileBanner = useRef<HTMLInputElement>(null); const fileDoc = useRef<HTMLInputElement>(null);

  useEffect(() => { if (sub.data && loadedFor !== sub.data.id) { setD(sub.data.draft); setLoadedFor(sub.data.id); setDirty(false); } }, [sub.data, loadedFor]);
  useEffect(() => { // do not lose unsaved work to an accidental tab close or reload
    if (!dirty) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h); return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  const status = sub.data?.status ?? "draft";
  const editable = !id || canEdit(status);
  const problems = useMemo(() => draftProblems(d), [d]);
  const set = <K extends keyof SubmissionDraft>(k: K, v: SubmissionDraft[K]) => { setD((x) => ({ ...x, [k]: v })); setDirty(true); };
  const text = (k: keyof SubmissionDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => set(k, e.target.value as never);
  const num = (k: "team_size_min" | "team_size_max") => (e: React.ChangeEvent<HTMLInputElement>) => set(k, Math.max(1, Math.min(10, Number(e.target.value) || 1)));
  const toggle = (k: "themes" | "eligibility", v: string, max: number) => set(k, d[k].includes(v) ? d[k].filter((x) => x !== v) : d[k].length >= max ? d[k] : [...d[k], v]);

  const persist = async (): Promise<string | null> => {
    try { const newId = await saveDraft.mutateAsync({ id, draft: d }); setDirty(false); return newId; } catch { return null; }
  };
  const onSave = async () => { const sid = await persist(); if (sid) { toast({ title: "Draft saved" }); if (!id) navigate(`/dashboard/organizer/${sid}/edit`, { replace: true }); } };
  const onSubmit = async () => {
    setShowProblems(true); if (problems.length) { toast({ variant: "destructive", title: "A few things need fixing first", description: problems[0] }); return; }
    const sid = await persist(); if (!sid) return;
    submit.mutate(sid, { onSuccess: () => navigate("/dashboard/organizer") });
  };
  const pick = async (kind: "banner" | "doc", file?: File) => {
    if (!file) return; const bad = fileProblem(file, kind === "banner" ? "banner" : "document");
    if (bad) { toast({ variant: "destructive", title: "That file can't be used", description: bad }); return; }
    setBusy(kind);
    try {
      if (kind === "banner") { set("banner_path", await uploadBanner(file)); }
      else { const sid = id ?? (await persist()); if (!sid) return; set("document_path", await uploadDocument(file, sid)); set("document_name", file.name.slice(0, 200)); if (!id) navigate(`/dashboard/organizer/${sid}/edit`, { replace: true }); }
    } catch (e) { toast({ variant: "destructive", title: "Upload failed", description: (e as Error).message }); } finally { setBusy(null); }
  };

  if (pLoading || (id && sub.isLoading)) return <div className="flex justify-center py-20" aria-busy="true"><Loader2 className="h-8 w-8 animate-spin text-muted-foreground" /></div>;
  if (!profile) return <div className="max-w-xl mx-auto text-center py-16 space-y-3"><p>Create your organizer profile before you submit a hackathon.</p><Button asChild><Link to="/dashboard/organizer">Create organizer profile</Link></Button></div>;
  if (id && sub.isError) return <div className="max-w-xl mx-auto text-center py-16 space-y-3"><AlertTriangle className="h-10 w-10 mx-auto text-muted-foreground" /><p>{(sub.error as Error).message}</p><Button asChild variant="outline"><Link to="/dashboard/organizer">Back to My Hackathons</Link></Button></div>;

  const pct = completeness(d);
  const banner = bannerUrl(d.banner_path);
  const qType = (i: number, t: QuestionType) => { const qs = [...d.custom_questions]; qs[i] = { ...qs[i], type: t, options: t === "choice" ? qs[i].options ?? ["", ""] : undefined }; set("custom_questions", qs); };
  const listEdit = <T,>(k: "prizes" | "problem_statements" | "faqs" | "schedule", i: number, patch: Partial<T>) => { const a = [...(d[k] as unknown as T[])]; a[i] = { ...a[i], ...patch }; set(k, a as never); };
  const listDel = (k: "prizes" | "problem_statements" | "faqs" | "schedule" | "custom_questions", i: number) => set(k, (d[k] as unknown[]).filter((_, j) => j !== i) as never);
  const rowBtn = (onClick: () => void, label: string) => <Button type="button" variant="ghost" size="icon" onClick={onClick} aria-label={label} className="shrink-0"><Trash2 className="h-4 w-4" /></Button>;

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-28">
      <Button variant="ghost" size="sm" asChild className="gap-2"><Link to="/dashboard/organizer"><ArrowLeft className="h-4 w-4" />My Hackathons</Link></Button>
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl sm:text-3xl font-bold">{id ? "Edit hackathon" : "New hackathon"}</h1>{id && <SubmissionStatusBadge status={status} />}</div>
      {id && <p className="text-sm text-muted-foreground">{STATUS_META[status].hint}</p>}
      {sub.data?.review_note && ["rejected", "changes_requested", "unpublished"].includes(status) && <div role="alert" className="rounded-md border border-warning/40 bg-warning/10 p-4 text-sm"><p className="font-medium">Message from the admins</p><p>{sub.data.review_note}</p>{sub.data.review_sections.length > 0 && <p className="mt-2 text-xs" data-testid="review-sections">Please look at: {sub.data.review_sections.map(sectionLabel).join(", ")}</p>}</div>}
      {status === "approved" && <p className="text-xs rounded-md border border-border p-2" data-testid="live-edit-note">This event is live. Changes you save here make a new version that an admin reviews; the live page stays as it is until then.</p>}
      <p className="text-xs text-muted-foreground">Fields marked <span className="text-destructive">*</span> are required before you can submit for review.</p>
      <div className="space-y-1"><div className="flex justify-between text-xs text-muted-foreground"><span>Completeness</span><span>{pct}%</span></div><Progress value={pct} className="h-1.5" /></div>

      <fieldset disabled={!editable} className="space-y-5 min-w-0">
        <Section title="Event details">
          <Field id="f-title" label="Title *"><Input id="f-title" value={d.title} onChange={text("title")} maxLength={120} placeholder="e.g. CodeStorm 2026" /></Field>
          <Field id="f-tag" label="Tagline *"><Input id="f-tag" value={d.tagline} onChange={text("tagline")} maxLength={160} placeholder="One line that makes people click" /></Field>
          <Field id="f-cat" label="Category *"><select id="f-cat" className={sel} value={d.category} onChange={text("category")}><option value="">Select…</option>{CATEGORY_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
          <Field id="f-desc" label="Description *" hint={`${d.description.length}/8000. What is it, who is it for, what will people build?`}><Textarea id="f-desc" rows={7} value={d.description} onChange={text("description")} maxLength={8000} /></Field>
          <div className="space-y-1.5"><Label>Banner *</Label>
            <div className="flex flex-wrap items-center gap-3">
              {banner ? <img src={banner} alt="Banner preview" className="h-24 w-44 object-cover rounded-lg border border-border" /> : <div className="h-24 w-44 rounded-lg border border-dashed border-border grid place-items-center text-xs text-muted-foreground">No banner</div>}
              <input ref={fileBanner} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label="Upload banner" onChange={(e) => { void pick("banner", e.target.files?.[0]); e.target.value = ""; }} />
              <Button type="button" variant="outline" size="sm" onClick={() => fileBanner.current?.click()} disabled={busy === "banner"} className="gap-2">{busy === "banner" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{banner ? "Replace" : "Upload banner"}</Button>
              {banner && <Button type="button" variant="ghost" size="sm" onClick={() => set("banner_path", null)}>Remove</Button>}
            </div><p className="text-xs text-muted-foreground">PNG, JPG or WebP, 5 MB at most. Wide images (3:1) look best.</p></div>
        </Section>

        <Section title="Mode, venue and schedule">
          <div className="grid gap-4 sm:grid-cols-3"><Field id="f-mode" label="Mode"><select id="f-mode" className={sel} value={d.mode} onChange={text("mode")}><option value="online">Online</option><option value="offline">Offline</option><option value="hybrid">Hybrid</option></select></Field>
            <Field id="f-venue" label={`Venue${d.mode === "online" ? " (optional)" : " *"}`}><Input id="f-venue" value={d.venue} onChange={text("venue")} maxLength={200} /></Field><Field id="f-city" label="City"><Input id="f-city" value={d.city} onChange={text("city")} maxLength={80} /></Field></div>
          <div className="grid gap-4 sm:grid-cols-3"><Field id="f-country" label="Country"><Input id="f-country" value={d.country} onChange={text("country")} maxLength={80} /></Field><Field id="f-state" label="State / region"><Input id="f-state" value={d.state} onChange={text("state")} maxLength={80} /></Field>
            <Field id="f-tz" label="Timezone *"><select id="f-tz" className={sel} value={d.timezone} onChange={text("timezone")}>{(TIMEZONES.includes(d.timezone) ? TIMEZONES : [d.timezone, ...TIMEZONES]).map((z) => <option key={z} value={z}>{z}</option>)}</select></Field></div>
          {d.mode !== "offline" && <Field id="f-online" label="How people take part online *" hint="Platform, link-sharing, check-in. Shown on the event page, so do not paste private meeting links here."><Textarea id="f-online" rows={3} value={d.online_instructions} onChange={text("online_instructions")} maxLength={2000} /></Field>}
          <Field id="f-access" label="Accessibility" hint="Wheelchair access, captions, quiet spaces, food options…"><Textarea id="f-access" rows={2} value={d.accessibility} onChange={text("accessibility")} maxLength={1000} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="f-start" label="Starts *"><Input id="f-start" type="datetime-local" value={d.start_date} onChange={text("start_date")} /></Field>
            <Field id="f-end" label="Ends *"><Input id="f-end" type="datetime-local" value={d.end_date} onChange={text("end_date")} /></Field>
            <Field id="f-reg" label={`Registration closes${d.registration_mode === "platform" ? " *" : ""}`}><Input id="f-reg" type="datetime-local" value={d.registration_deadline} onChange={text("registration_deadline")} /></Field>
            <Field id="f-regstart" label="Registration opens" hint="Optional. Empty = open as soon as it is live."><Input id="f-regstart" type="datetime-local" value={d.registration_start} onChange={text("registration_start")} /></Field>
            <Field id="f-results" label="Results announced" hint="Optional."><Input id="f-results" type="datetime-local" value={d.results_date} onChange={text("results_date")} /></Field></div>
          <p className="text-xs text-muted-foreground">Dates are in {d.timezone || "the chosen timezone"}.</p>
          <div className="space-y-2"><div className="flex items-center justify-between"><Label>Event timeline</Label><Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => set("schedule", [...d.schedule, { title: "" }])} disabled={d.schedule.length >= 30}><Plus className="h-3.5 w-3.5" />Add</Button></div>
            {d.schedule.map((s, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_11rem_1fr_auto] items-start"><Input aria-label={`Timeline ${i + 1} title`} placeholder="Round 1" value={s.title} maxLength={120} onChange={(e) => listEdit("schedule", i, { title: e.target.value })} /><Input aria-label={`Timeline ${i + 1} date`} type="date" value={s.date ?? ""} onChange={(e) => listEdit("schedule", i, { date: e.target.value })} /><Input aria-label={`Timeline ${i + 1} details`} placeholder="Details" value={s.description ?? ""} maxLength={300} onChange={(e) => listEdit("schedule", i, { description: e.target.value })} />{rowBtn(() => listDel("schedule", i), `Remove timeline item ${i + 1}`)}</div>)}</div>
        </Section>

        <Section title="Themes and eligibility">
          <div className="space-y-2"><Label>Themes * <span className="text-muted-foreground font-normal">(up to 12)</span></Label><div className="flex flex-wrap gap-2">{THEME_OPTIONS.map((t) => <button type="button" key={t} aria-pressed={d.themes.includes(t)} onClick={() => toggle("themes", t, 12)} className={`rounded-full border px-3 py-1 text-xs transition-colors ${d.themes.includes(t) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:border-primary/50"}`}>{t}</button>)}</div></div>
          <div className="space-y-2"><Label>Open to *</Label><div className="flex flex-wrap gap-2">{ELIGIBILITY_OPTIONS.map((t) => <button type="button" key={t} aria-pressed={d.eligibility.includes(t)} onClick={() => toggle("eligibility", t, 8)} className={`rounded-full border px-3 py-1 text-xs ${d.eligibility.includes(t) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{t}</button>)}</div></div>
          <div className="grid gap-4 sm:grid-cols-2"><Field id="f-fee" label="Participation fee" hint="Leave empty if it is free."><Input id="f-fee" value={d.participation_fee} onChange={text("participation_fee")} maxLength={200} placeholder="Free" /></Field><Field id="f-age" label="Age restrictions"><Input id="f-age" value={d.age_restrictions} onChange={text("age_restrictions")} maxLength={200} placeholder="e.g. 18+" /></Field></div>
          <Field id="f-pre" label="Prerequisites"><Textarea id="f-pre" rows={2} value={d.prerequisites} onChange={text("prerequisites")} maxLength={1000} placeholder="Tools, laptop, prior knowledge…" /></Field>
          <Field id="f-elig" label="Eligibility details"><Textarea id="f-elig" rows={3} value={d.eligibility_text} onChange={text("eligibility_text")} maxLength={2000} placeholder="Year of study, college, age, countries…" /></Field>
          <div className="grid gap-3 sm:grid-cols-2"><label className="flex items-center justify-between rounded-lg border border-border p-3 text-sm">Students only<Switch checked={d.is_student_only} onCheckedChange={(v) => set("is_student_only", v)} /></label><label className="flex items-center justify-between rounded-lg border border-border p-3 text-sm">Beginner friendly<Switch checked={d.is_beginner_friendly} onCheckedChange={(v) => set("is_beginner_friendly", v)} /></label></div>
        </Section>

        <Section title="Teams, prizes and problem statements">
          <div className="grid gap-4 sm:grid-cols-4"><Field id="f-tmin" label="Team size min"><Input id="f-tmin" type="number" min={1} max={10} value={d.team_size_min} onChange={num("team_size_min")} /></Field><Field id="f-tmax" label="Team size max"><Input id="f-tmax" type="number" min={1} max={10} value={d.team_size_max} onChange={num("team_size_max")} /></Field>
            <Field id="f-cap" label="Capacity (people)" hint="Leave empty for no limit"><Input id="f-cap" type="number" min={1} value={d.max_participants} onChange={text("max_participants")} /></Field>
            <label className="flex items-center justify-between rounded-lg border border-border p-3 text-sm self-end h-10">Solo allowed<Switch checked={d.allows_solo} onCheckedChange={(v) => set("allows_solo", v)} /></label></div>
          <Field id="f-pool" label="Prize pool (headline)"><Input id="f-pool" value={d.prize_pool_text} onChange={text("prize_pool_text")} maxLength={120} placeholder="₹1,00,000 in prizes" /></Field>
          <div className="space-y-2"><div className="flex items-center justify-between"><Label>Prizes * <span className="text-muted-foreground font-normal">(add a prize, or fill the prize pool above)</span></Label><Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => set("prizes", [...d.prizes, { title: "" }])} disabled={d.prizes.length >= 15}><Plus className="h-3.5 w-3.5" />Add</Button></div>
            {d.prizes.map((p, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_10rem_1fr_auto]"><Input aria-label={`Prize ${i + 1} title`} placeholder="Winner" value={p.title} maxLength={100} onChange={(e) => listEdit("prizes", i, { title: e.target.value })} /><Input aria-label={`Prize ${i + 1} amount`} placeholder="₹50,000" value={p.amount ?? ""} maxLength={60} onChange={(e) => listEdit("prizes", i, { amount: e.target.value })} /><Input aria-label={`Prize ${i + 1} details`} placeholder="Details" value={p.description ?? ""} maxLength={300} onChange={(e) => listEdit("prizes", i, { description: e.target.value })} />{rowBtn(() => listDel("prizes", i), `Remove prize ${i + 1}`)}</div>)}</div>
          <Field id="f-pterms" label="Prize terms" hint="Conditions, tax, how and when prizes are paid. Required if you state a pool without listing prizes."><Textarea id="f-pterms" rows={2} value={d.prize_terms} onChange={text("prize_terms")} maxLength={2000} /></Field>
          <div className="space-y-2"><Label>Also offered</Label><div className="flex flex-wrap gap-2">{BENEFIT_OPTIONS.map((b) => <button type="button" key={b.key} aria-pressed={d.benefits.includes(b.key)} onClick={() => set("benefits", d.benefits.includes(b.key) ? d.benefits.filter((x) => x !== b.key) : [...d.benefits, b.key])} className={`rounded-full border px-3 py-1 text-xs ${d.benefits.includes(b.key) ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{b.label}</button>)}</div>
            {(d.benefits.includes("internships") || d.benefits.includes("jobs")) && <Field id="f-bnote" label="Describe the internships or jobs *" hint="Who offers them, how many. Reviewers check these claims."><Textarea id="f-bnote" rows={2} value={d.benefits_note} onChange={text("benefits_note")} maxLength={1000} /></Field>}</div>
          <div className="space-y-2"><div className="flex items-center justify-between"><Label>Problem statements</Label><Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => set("problem_statements", [...d.problem_statements, { title: "" }])} disabled={d.problem_statements.length >= 30}><Plus className="h-3.5 w-3.5" />Add</Button></div>
            {d.problem_statements.map((p, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]"><Input aria-label={`Problem ${i + 1} title`} placeholder="Title" value={p.title} maxLength={150} onChange={(e) => listEdit("problem_statements", i, { title: e.target.value })} /><Textarea aria-label={`Problem ${i + 1} description`} rows={2} placeholder="Description" value={p.description ?? ""} maxLength={2000} onChange={(e) => listEdit("problem_statements", i, { description: e.target.value })} />{rowBtn(() => listDel("problem_statements", i), `Remove problem ${i + 1}`)}</div>)}</div>
        </Section>

        <Section title="Judging, submission and conduct">
          <Field id="f-judge" label="Judging criteria *" hint="How will projects be scored?"><Textarea id="f-judge" rows={4} value={d.judging_criteria} onChange={text("judging_criteria")} maxLength={4000} /></Field>
          <Field id="f-subreq" label="Submission requirements" hint="Repository, demo video, deck, deadline…"><Textarea id="f-subreq" rows={3} value={d.submission_requirements} onChange={text("submission_requirements")} maxLength={4000} /></Field>
          <Field id="f-coc" label="Code of conduct"><Textarea id="f-coc" rows={3} value={d.code_of_conduct} onChange={text("code_of_conduct")} maxLength={4000} /></Field>
        </Section>

        <Section title="Rules and FAQs">
          <Field id="f-rules" label="Rules *" hint={`${d.rules.length}/8000`}><Textarea id="f-rules" rows={6} value={d.rules} onChange={text("rules")} maxLength={8000} /></Field>
          <div className="space-y-1.5"><Label>Rules document (PDF)</Label><div className="flex flex-wrap items-center gap-3">
            <input ref={fileDoc} type="file" accept="application/pdf" className="sr-only" aria-label="Upload rules PDF" onChange={(e) => { void pick("doc", e.target.files?.[0]); e.target.value = ""; }} />
            <Button type="button" variant="outline" size="sm" onClick={() => fileDoc.current?.click()} disabled={busy === "doc"} className="gap-2">{busy === "doc" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}{d.document_path ? "Replace PDF" : "Upload PDF"}</Button>
            {d.document_name && <Badge variant="secondary" className="gap-1">{d.document_name}<button type="button" aria-label="Remove document" onClick={() => { set("document_path", null); set("document_name", null); }}><X className="h-3 w-3" /></button></Badge>}</div><p className="text-xs text-muted-foreground">PDF, 10 MB at most. Participants download it from the event page.</p></div>
          <div className="space-y-2"><div className="flex items-center justify-between"><Label>FAQs</Label><Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => set("faqs", [...d.faqs, { q: "", a: "" }])} disabled={d.faqs.length >= 30}><Plus className="h-3.5 w-3.5" />Add</Button></div>
            {d.faqs.map((q, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]"><Input aria-label={`FAQ ${i + 1} question`} placeholder="Question" value={q.q} maxLength={200} onChange={(e) => listEdit("faqs", i, { q: e.target.value })} /><Textarea aria-label={`FAQ ${i + 1} answer`} rows={2} placeholder="Answer" value={q.a} maxLength={1500} onChange={(e) => listEdit("faqs", i, { a: e.target.value })} />{rowBtn(() => listDel("faqs", i), `Remove FAQ ${i + 1}`)}</div>)}</div>
        </Section>

        <Section title="Registration" hint="Where do people sign up?">
          <div className="grid gap-2 sm:grid-cols-2">{([["platform", "On CONTRIVE8", "Collect registrations, teams and answers here. You review them from your dashboard."], ["external", "On my own site", "Send people to your registration link."]] as const).map(([v, t, h]) => (
            <button type="button" key={v} aria-pressed={d.registration_mode === v} onClick={() => set("registration_mode", v)} className={`rounded-lg border p-3 text-left text-sm ${d.registration_mode === v ? "border-primary bg-primary/5" : "border-border"}`}><span className="font-medium">{t}</span><span className="block text-xs text-muted-foreground mt-0.5">{h}</span></button>))}</div>
          {d.registration_mode === "external" && <Field id="f-ext" label="Registration link *"><Input id="f-ext" type="url" value={d.external_url} onChange={text("external_url")} placeholder="https://…" /></Field>}
          <div className="grid gap-4 sm:grid-cols-2"><Field id="f-site" label="Event website" hint="Optional. Shown only if it starts with http:// or https://."><Input id="f-site" type="url" value={d.event_website} onChange={text("event_website")} placeholder="https://…" /></Field></div>
          <Field id="f-social" label="Event social links" hint="One per line, up to 6."><Textarea id="f-social" rows={2} value={d.social_links} onChange={text("social_links")} /></Field>
          <Field id="f-mail" label="Contact email for participants *"><Input id="f-mail" type="email" value={d.contact_email} onChange={text("contact_email")} /></Field>
          {d.registration_mode === "platform" && (
            <div className="space-y-2"><div className="flex items-center justify-between"><Label>Application questions <span className="text-muted-foreground font-normal">(up to 10)</span></Label><Button type="button" size="sm" variant="outline" className="gap-1" disabled={d.custom_questions.length >= 10} onClick={() => set("custom_questions", [...d.custom_questions, { id: questionId("question", d.custom_questions.map((q) => q.id)), label: "", type: "text", required: false } as Question])}><Plus className="h-3.5 w-3.5" />Add question</Button></div>
              {d.custom_questions.map((q, i) => (
                <div key={q.id} className="rounded-lg border border-border p-3 space-y-2">
                  <div className="grid gap-2 sm:grid-cols-[1fr_10rem_auto]"><Input aria-label={`Question ${i + 1}`} placeholder="Question, e.g. Your college" value={q.label} maxLength={150} onChange={(e) => { const qs = [...d.custom_questions]; qs[i] = { ...q, label: e.target.value }; set("custom_questions", qs); }} />
                    <select aria-label={`Question ${i + 1} type`} className={sel} value={q.type} onChange={(e) => qType(i, e.target.value as QuestionType)}><option value="text">Short answer</option><option value="long_text">Long answer</option><option value="choice">Multiple choice</option><option value="url">Link</option></select>{rowBtn(() => listDel("custom_questions", i), `Remove question ${i + 1}`)}</div>
                  {q.type === "choice" && <Input aria-label={`Question ${i + 1} choices`} placeholder="Choices, separated by commas" value={(q.options ?? []).join(", ")} onChange={(e) => { const qs = [...d.custom_questions]; qs[i] = { ...q, options: e.target.value.split(",").map((s) => s.trimStart()) }; set("custom_questions", qs); }} />}
                  <label className="flex items-center gap-2 text-sm"><Switch checked={q.required} onCheckedChange={(v) => { const qs = [...d.custom_questions]; qs[i] = { ...q, required: v }; set("custom_questions", qs); }} />Required</label>
                </div>))}</div>)}
        </Section>
      </fieldset>

      {showProblems && problems.length > 0 && <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm"><p className="font-medium mb-1">Fix these before you submit:</p><ul className="list-disc pl-5 space-y-0.5">{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}

      {id && (history.data?.length ?? 0) > 0 && (
        <Section title="Review history" hint="Decisions and feedback on this event.">
          <ol className="space-y-2 text-sm" data-testid="review-history">{history.data!.map((h) => <li key={h.id} className="rounded-lg border border-border p-2"><span className="font-medium">{h.action.replace(/_/g, " ")}</span> <span className="text-xs text-muted-foreground">{new Date(h.created_at).toLocaleString()}{h.version ? ` · version ${h.version}` : ""}</span>{h.message && <p className="text-muted-foreground">{h.message}</p>}{h.sections.length > 0 && <p className="text-xs">Sections: {h.sections.map(sectionLabel).join(", ")}</p>}</li>)}</ol>
        </Section>)}

      <div className="fixed bottom-0 inset-x-0 z-30 border-t border-border bg-background supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto max-w-3xl px-4 py-3 flex flex-wrap items-center gap-2 justify-between">
          <span className="text-xs text-muted-foreground">{dirty ? "Unsaved changes" : id ? "All changes saved" : "Not saved yet"}</span>
          <div className="flex flex-wrap gap-2">
            {id && canDelete(status, !!sub.data?.published_hackathon_id, sub.data?.version ?? 0) && <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4 mr-1" />Delete</Button>}
            {id && status === "pending_review" && <Button type="button" variant="outline" disabled={withdraw.isPending} onClick={() => withdraw.mutate(id)} className="gap-1"><Undo2 className="h-4 w-4" />Withdraw submission</Button>}
            <Button type="button" variant="outline" onClick={() => setPreview(true)} className="gap-1"><Eye className="h-4 w-4" />Preview</Button>
            {editable && <><Button type="button" variant="secondary" onClick={() => void onSave()} disabled={saveDraft.isPending || !d.title.trim()} className="gap-1">{saveDraft.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Save draft</Button>
              <Button type="button" onClick={() => void onSubmit()} disabled={saveDraft.isPending || submit.isPending} className="gap-1" data-testid="submit-for-review">{submit.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}Submit for review</Button></>}
          </div>
        </div>
      </div>

      <Dialog open={preview} onOpenChange={setPreview}><DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto"><DialogHeader><DialogTitle>Preview</DialogTitle></DialogHeader><EventPreview d={d} organizer={profile.org_name} /></DialogContent></Dialog>
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this draft?</AlertDialogTitle><AlertDialogDescription>It is removed permanently.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => id && remove.mutate(id, { onSuccess: () => navigate("/dashboard/organizer") })}>Delete</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div>
  );
}
