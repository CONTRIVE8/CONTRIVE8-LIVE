import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, FileText, GraduationCap, Loader2, Plus, Trash2, Upload, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useMentors } from "@/hooks/useMentors";
import { useApplicationUploads } from "@/hooks/useMentorApplicationDocs";
import { ApplicationDetails, type ApplicationView } from "@/components/mentor/ApplicationDetails";
import {
  AUDIENCE_OPTIONS, DOC_KINDS, DOC_MAX_COUNT, EXPERTISE_OPTIONS, FORMAT_OPTIONS, STEPS, type ApplicationDraft, type Errors,
  allErrors, clearDraft, draftFromApplication, emptyCertification, emptyDraft, emptyEducation, emptyExperience, firstInvalidStep,
  loadDraft, prefillFromProfile, saveDraft, toPayload, validateStep,
} from "@/lib/mentorApplication";

function Field({ id, label, error, hint, required, children }: { id: string; label: string; error?: string; hint?: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}{required && <span aria-hidden="true"> *</span>}</Label>
      {children}
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Free-text chips: type, press Enter or comma. */
function ChipInput({ id, values, onChange, placeholder, max }: { id: string; values: string[]; onChange: (v: string[]) => void; placeholder?: string; max: number }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const v = raw.trim();
    if (!v || values.some((x) => x.toLowerCase() === v.toLowerCase()) || values.length >= max) { setText(""); return; }
    onChange([...values, v]); setText("");
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {values.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full border bg-secondary px-2.5 py-1 text-xs">
            {v}<button type="button" aria-label={`Remove ${v}`} className="rounded-full hover:text-destructive" onClick={() => onChange(values.filter((x) => x !== v))}><X className="h-3 w-3" /></button>
          </span>
        ))}
      </div>
      <Input id={id} value={text} placeholder={values.length >= max ? `Up to ${max}` : placeholder} disabled={values.length >= max} maxLength={60}
        onChange={(e) => { if (e.target.value.endsWith(",")) add(e.target.value.slice(0, -1)); else setText(e.target.value); }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(text); } }} onBlur={() => add(text)} />
    </div>
  );
}

function Toggle({ on, children, onClick }: { on: boolean; children: React.ReactNode; onClick: () => void }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={`rounded-full border px-3 py-1.5 text-sm transition-colors ${on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>{children}</button>;
}

export function MentorApplicationForm({ previous }: { previous?: Record<string, unknown> | null }) {
  const { user, profile } = useAuth();
  const { toast } = useToast();
  const { applyAsMentor } = useMentors();
  const uploads = useApplicationUploads();
  const [draft, setDraft] = useState<ApplicationDraft>(emptyDraft);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [ready, setReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState<"idle" | "saved" | "unavailable">("idle");
  const [docKind, setDocKind] = useState("resume");
  const [serverError, setServerError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const submittedOnce = useRef(false);

  // start from (1) a draft kept in this browser, (2) the declined application, then (3) whatever the profile already knows
  useEffect(() => {
    if (!user || ready) return;
    const stored = loadDraft(user.id);
    if (stored) { setDraft(stored.draft); setStep(stored.step); }
    else setDraft(prefillFromProfile(previous ? draftFromApplication(previous) : emptyDraft(), profile));
    setReady(true);
  }, [user, profile, previous, ready]);

  // keep the draft in this browser while typing (a failure to store it never blocks the form)
  useEffect(() => {
    if (!ready || !user || submittedOnce.current) return;
    const t = setTimeout(() => { if (!submittedOnce.current) setSaved(saveDraft(user.id, draft, step) ? "saved" : "unavailable"); }, 600);
    return () => clearTimeout(t);
  }, [draft, step, ready, user]);

  const set = <K extends keyof ApplicationDraft>(k: K, v: ApplicationDraft[K]) => { setDraft((d) => ({ ...d, [k]: v })); setErrors((e) => { const n = { ...e }; delete n[k as string]; return n; }); };
  const setRow = <T,>(k: "experience" | "education" | "certifications" | "links", i: number, patch: Partial<T>) =>
    setDraft((d) => ({ ...d, [k]: (d[k] as unknown as T[]).map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  const toggle = (k: "expertise_areas" | "audiences" | "formats", v: string) => set(k, draft[k].includes(v) ? draft[k].filter((x) => x !== v) : [...draft[k], v]);

  const goTo = (n: number) => { setStep(n); setServerError(null); requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start", behavior: "smooth" })); };
  const next = () => {
    const e = validateStep(draft, step);
    setErrors(e);
    if (Object.keys(e).length) { toast({ title: "Please fix the highlighted fields", variant: "destructive" }); return; }
    goTo(step + 1);
  };

  const review = useMemo(() => toPayload(draft), [draft]);

  const submit = async () => {
    setConfirming(false);
    const bad = firstInvalidStep(draft);
    if (bad !== -1) { setErrors(allErrors(draft)); goTo(bad); return; }
    setServerError(null);
    try {
      await applyAsMentor.mutateAsync(toPayload(draft));
      submittedOnce.current = true;
      if (user) clearDraft(user.id);       // only after the database confirmed
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "The application was not submitted. Please try again.");   // the toast from the hook shows the friendly text
    }
  };

  const onFiles = async (files: FileList | null) => {
    if (!files) return;
    let count = draft.documents.length;
    for (const f of Array.from(files)) {
      try { const ref = await uploads.upload(f, docKind, count); count += 1; setDraft((d) => ({ ...d, documents: [...d.documents, ref] })); }
      catch (e) { toast({ title: "Could not attach the file", description: e instanceof Error ? e.message : "Try again.", variant: "destructive" }); }
    }
    if (fileRef.current) fileRef.current.value = "";
  };
  const removeDoc = async (path: string) => {
    setDraft((d) => ({ ...d, documents: d.documents.filter((x) => x.path !== path) }));
    try { await uploads.remove(path); } catch { /* an unused upload that cannot be removed is harmless; it is never attached */ }
  };

  if (!ready) return <div className="py-16 text-center text-sm text-muted-foreground"><Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading your application…</div>;
  const e = errors; const busy = applyAsMentor.isPending;
  const err = (k: string) => e[k];
  const inv = (k: string) => !!e[k];

  return (
    <div className="mx-auto max-w-3xl space-y-4" ref={top}>
      <Card>
        <CardHeader className="space-y-3">
          <CardTitle className="flex items-center gap-2"><GraduationCap className="h-6 w-6 text-primary" />Become a Mentor</CardTitle>
          <CardDescription>Share what you know with students and innovators. The CONTRIVE8 team reviews every application, and you keep your student account while you wait.</CardDescription>
          <div className="space-y-2" aria-label="Application progress">
            <Progress value={((step + 1) / STEPS.length) * 100} className="h-1.5" />
            <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {STEPS.map((s, i) => (
                <li key={s.id} className={i === step ? "font-semibold text-foreground" : i < step ? "text-primary" : "text-muted-foreground"} aria-current={i === step ? "step" : undefined}>
                  {i < step ? <Check className="mr-0.5 inline h-3 w-3" /> : `${i + 1}. `}{s.title}
                </li>
              ))}
            </ol>
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {step === 0 && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-3">
                <Avatar className="h-14 w-14"><AvatarImage src={profile?.avatar_url ?? undefined} alt="" /><AvatarFallback>{(draft.full_name || "?").slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
                <div className="text-sm"><p className="font-medium">Profile photo</p><p className="text-muted-foreground">Your CONTRIVE8 profile photo is shown to students. {profile?.avatar_url ? "" : "You have none yet. "}<Link className="underline" to="/dashboard/settings" target="_blank">Change it in your profile</Link>.</p></div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="ap-name" label="Full name" required error={err("full_name")}><Input id="ap-name" value={draft.full_name} maxLength={120} aria-invalid={inv("full_name")} onChange={(x) => set("full_name", x.target.value)} /></Field>
                <Field id="ap-head" label="Professional headline" required error={err("headline")} hint="For example: Staff engineer at Acme"><Input id="ap-head" value={draft.headline} maxLength={160} aria-invalid={inv("headline")} onChange={(x) => set("headline", x.target.value)} /></Field>
                <Field id="ap-org" label="Current organization"><Input id="ap-org" value={draft.organization} maxLength={160} onChange={(x) => set("organization", x.target.value)} /></Field>
                <Field id="ap-title" label="Current role / job title"><Input id="ap-title" value={draft.job_title} maxLength={120} onChange={(x) => set("job_title", x.target.value)} /></Field>
                <Field id="ap-ind" label="Industry / domain"><Input id="ap-ind" value={draft.industry} maxLength={120} onChange={(x) => set("industry", x.target.value)} /></Field>
                <Field id="ap-loc" label="Location"><Input id="ap-loc" value={draft.location} maxLength={120} onChange={(x) => set("location", x.target.value)} /></Field>
                <Field id="ap-mail" label="Professional email" error={err("professional_email")} hint="Only if different from your sign-in email. Only the review team sees it."><Input id="ap-mail" type="email" value={draft.professional_email} maxLength={200} aria-invalid={inv("professional_email")} onChange={(x) => set("professional_email", x.target.value)} /></Field>
                <Field id="ap-li" label="LinkedIn profile" required error={err("linkedin_url")}><Input id="ap-li" inputMode="url" placeholder="https://linkedin.com/in/…" value={draft.linkedin_url} maxLength={300} aria-invalid={inv("linkedin_url")} onChange={(x) => set("linkedin_url", x.target.value)} /></Field>
              </div>
              <div className="space-y-2">
                <Label>Portfolio, website, GitHub or other links (optional)</Label>
                {draft.links.map((l, i) => (
                  <div key={i} className="flex flex-col gap-2 sm:flex-row">
                    <Input aria-label={`Link ${i + 1} label`} className="sm:w-40" placeholder="Label (GitHub…)" value={l.label} maxLength={60} onChange={(x) => setRow("links", i, { label: x.target.value })} />
                    <Input aria-label={`Link ${i + 1} address`} aria-invalid={inv(`links.${i}`)} className="flex-1" placeholder="https://…" value={l.url} maxLength={300} onChange={(x) => setRow("links", i, { url: x.target.value })} />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove link ${i + 1}`} onClick={() => set("links", draft.links.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                    {err(`links.${i}`) && <p role="alert" className="text-xs text-destructive sm:basis-full">{err(`links.${i}`)}</p>}
                  </div>
                ))}
                {draft.links.length < 6 && <Button type="button" variant="outline" size="sm" onClick={() => set("links", [...draft.links, { label: "", url: "" }])}><Plus className="mr-1 h-4 w-4" />Add a link</Button>}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field id="ap-years" label="Years of experience" required error={err("years_experience")}><Input id="ap-years" type="number" inputMode="numeric" min={0} max={60} value={draft.years_experience} aria-invalid={inv("years_experience")} onChange={(x) => set("years_experience", x.target.value)} /></Field>
              </div>
              <Field id="ap-bio" label="Professional summary" required error={err("bio")} hint="Your background and what you have built or led."><Textarea id="ap-bio" rows={5} value={draft.bio} maxLength={3000} aria-invalid={inv("bio")} onChange={(x) => set("bio", x.target.value)} /></Field>
              <fieldset className="space-y-2"><legend className="text-sm font-medium">Areas of expertise <span aria-hidden="true">*</span></legend>
                <div className="flex flex-wrap gap-2">{EXPERTISE_OPTIONS.map((o) => <Toggle key={o} on={draft.expertise_areas.includes(o)} onClick={() => toggle("expertise_areas", o)}>{o}</Toggle>)}</div>
                {err("expertise_areas") && <p role="alert" className="text-xs text-destructive">{err("expertise_areas")}</p>}
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="ap-skills" label="Skills" hint="Press Enter after each one"><ChipInput id="ap-skills" values={draft.skills} onChange={(v) => set("skills", v)} max={20} placeholder="Go, Kubernetes…" /></Field>
                <Field id="ap-inds" label="Industry experience"><ChipInput id="ap-inds" values={draft.industries} onChange={(v) => set("industries", v)} max={10} placeholder="Fintech, Health…" /></Field>
              </div>

              <div className="space-y-3">
                <Label>Work experience <span aria-hidden="true">*</span></Label>
                {draft.experience.map((x, i) => (
                  <div key={i} className="space-y-3 rounded-lg border p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input aria-label={`Experience ${i + 1} company`} placeholder="Company / organization" value={x.company} maxLength={200} onChange={(v) => setRow("experience", i, { company: v.target.value })} />
                      <Input aria-label={`Experience ${i + 1} role`} placeholder="Role" value={x.role} maxLength={200} onChange={(v) => setRow("experience", i, { role: v.target.value })} />
                      <Input aria-label={`Experience ${i + 1} start`} placeholder="Start (e.g. 2019)" value={x.start} maxLength={40} onChange={(v) => setRow("experience", i, { start: v.target.value })} />
                      <Input aria-label={`Experience ${i + 1} end`} placeholder="End (blank = present)" value={x.end} maxLength={40} onChange={(v) => setRow("experience", i, { end: v.target.value })} />
                    </div>
                    <Textarea aria-label={`Experience ${i + 1} responsibilities and achievements`} rows={3} placeholder="Responsibilities and achievements" value={x.description} maxLength={1500} onChange={(v) => setRow("experience", i, { description: v.target.value })} />
                    <div className="flex items-center justify-between">
                      <p role="alert" className="text-xs text-destructive">{err(`experience.${i}`)}</p>
                      {draft.experience.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => set("experience", draft.experience.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-4 w-4" />Remove</Button>}
                    </div>
                  </div>
                ))}
                {err("experience") && <p role="alert" className="text-xs text-destructive">{err("experience")}</p>}
                {draft.experience.length < 10 && <Button type="button" variant="outline" size="sm" onClick={() => set("experience", [...draft.experience, emptyExperience()])}><Plus className="mr-1 h-4 w-4" />Add experience</Button>}
              </div>

              <div className="space-y-3">
                <Label>Education and qualifications <span aria-hidden="true">*</span></Label>
                {draft.education.map((x, i) => (
                  <div key={i} className="space-y-3 rounded-lg border p-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Input aria-label={`Education ${i + 1} institution`} placeholder="Institution" value={x.institution} maxLength={200} onChange={(v) => setRow("education", i, { institution: v.target.value })} />
                      <Input aria-label={`Education ${i + 1} degree`} placeholder="Degree / qualification" value={x.degree} maxLength={200} onChange={(v) => setRow("education", i, { degree: v.target.value })} />
                      <Input aria-label={`Education ${i + 1} field`} placeholder="Field of study" value={x.field} maxLength={200} onChange={(v) => setRow("education", i, { field: v.target.value })} />
                      <Input aria-label={`Education ${i + 1} year`} placeholder="Year" value={x.year} maxLength={40} onChange={(v) => setRow("education", i, { year: v.target.value })} />
                    </div>
                    <div className="flex items-center justify-between">
                      <p role="alert" className="text-xs text-destructive">{err(`education.${i}`)}</p>
                      {draft.education.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => set("education", draft.education.filter((_, j) => j !== i))}><Trash2 className="mr-1 h-4 w-4" />Remove</Button>}
                    </div>
                  </div>
                ))}
                {err("education") && <p role="alert" className="text-xs text-destructive">{err("education")}</p>}
                {draft.education.length < 6 && <Button type="button" variant="outline" size="sm" onClick={() => set("education", [...draft.education, emptyEducation()])}><Plus className="mr-1 h-4 w-4" />Add education</Button>}
              </div>

              <div className="space-y-3">
                <Label>Certifications (optional)</Label>
                {draft.certifications.map((x, i) => (
                  <div key={i} className="flex flex-col gap-2 sm:flex-row">
                    <Input aria-label={`Certification ${i + 1} name`} className="flex-1" placeholder="Name" value={x.name} maxLength={200} onChange={(v) => setRow("certifications", i, { name: v.target.value })} />
                    <Input aria-label={`Certification ${i + 1} issuer`} className="sm:w-48" placeholder="Issuer" value={x.issuer} maxLength={200} onChange={(v) => setRow("certifications", i, { issuer: v.target.value })} />
                    <Input aria-label={`Certification ${i + 1} year`} className="sm:w-24" placeholder="Year" value={x.year} maxLength={40} onChange={(v) => setRow("certifications", i, { year: v.target.value })} />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove certification ${i + 1}`} onClick={() => set("certifications", draft.certifications.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                    {err(`certifications.${i}`) && <p role="alert" className="text-xs text-destructive sm:basis-full">{err(`certifications.${i}`)}</p>}
                  </div>
                ))}
                {draft.certifications.length < 10 && <Button type="button" variant="outline" size="sm" onClick={() => set("certifications", [...draft.certifications, emptyCertification()])}><Plus className="mr-1 h-4 w-4" />Add certification</Button>}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <fieldset className="space-y-2"><legend className="text-sm font-medium">Who can you support?</legend>
                <div className="flex flex-wrap gap-2">{AUDIENCE_OPTIONS.map((o) => <Toggle key={o} on={draft.audiences.includes(o)} onClick={() => toggle("audiences", o)}>{o}</Toggle>)}</div>
              </fieldset>
              <fieldset className="space-y-2"><legend className="text-sm font-medium">Preferred mentorship format <span aria-hidden="true">*</span></legend>
                <div className="flex flex-wrap gap-2">{FORMAT_OPTIONS.map((o) => <Toggle key={o.value} on={draft.formats.includes(o.value)} onClick={() => toggle("formats", o.value)}>{o.label}</Toggle>)}</div>
                {err("formats") && <p role="alert" className="text-xs text-destructive">{err("formats")}</p>}
              </fieldset>
              <Field id="ap-lang" label="Session languages" required error={err("languages")} hint="Press Enter after each language"><ChipInput id="ap-lang" values={draft.languages} onChange={(v) => set("languages", v)} max={8} placeholder="English, Hindi…" /></Field>
              <Field id="ap-avail" label="Availability and preferred days / times" error={err("availability_notes")} hint="You will set exact bookable slots after approval."><Textarea id="ap-avail" rows={2} value={draft.availability_notes} maxLength={500} onChange={(x) => set("availability_notes", x.target.value)} /></Field>
              <Field id="ap-out" label="What can you help mentees achieve?" error={err("outcomes")}><Textarea id="ap-out" rows={3} value={draft.outcomes} maxLength={1500} onChange={(x) => set("outcomes", x.target.value)} /></Field>
              <Field id="ap-appr" label="Your mentoring approach and experience" error={err("approach")}><Textarea id="ap-appr" rows={3} value={draft.approach} maxLength={2000} onChange={(x) => set("approach", x.target.value)} /></Field>
              <Field id="ap-mot" label="Why do you want to mentor on CONTRIVE8?" required error={err("motivation")}><Textarea id="ap-mot" rows={4} value={draft.motivation} maxLength={3000} aria-invalid={inv("motivation")} onChange={(x) => set("motivation", x.target.value)} /></Field>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-5">
              <Field id="ap-ach" label="Projects, publications, achievements or case studies (optional)" error={err("achievements")}><Textarea id="ap-ach" rows={5} value={draft.achievements} maxLength={2000} onChange={(x) => set("achievements", x.target.value)} /></Field>
              <div className="space-y-3">
                <div><Label>Resume / CV, portfolio and certificates (optional)</Label><p className="text-xs text-muted-foreground">PDF, PNG, JPEG, WebP, Word or PowerPoint, up to 10 MB each, {DOC_MAX_COUNT} files at most. Only you and the review team can open them.</p></div>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <select aria-label="Document type" className="h-10 rounded-md border bg-background px-3 text-sm" value={docKind} onChange={(x) => setDocKind(x.target.value)}>
                    {DOC_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                  </select>
                  <input ref={fileRef} id="ap-files" type="file" multiple className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.pptx" onChange={(x) => void onFiles(x.target.files)} />
                  <Button type="button" variant="outline" disabled={uploads.busy || draft.documents.length >= DOC_MAX_COUNT} onClick={() => fileRef.current?.click()}>
                    {uploads.busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}{uploads.busy ? "Uploading…" : "Choose files"}
                  </Button>
                </div>
                <ul className="space-y-2">
                  {draft.documents.map((d) => (
                    <li key={d.path} className="flex items-center justify-between gap-2 rounded-md border p-2.5 text-sm">
                      <span className="flex min-w-0 items-center gap-2"><FileText className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="truncate">{d.name}</span><span className="shrink-0 text-xs capitalize text-muted-foreground">{d.kind}</span></span>
                      <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${d.name}`} onClick={() => void removeDoc(d.path)}><Trash2 className="h-4 w-4" /></Button>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-5">
              <p className="text-sm text-muted-foreground">Check everything below. Use <span className="font-medium">Edit</span> to change a section. Nothing is sent until you confirm.</p>
              <div className="flex flex-wrap gap-2">{STEPS.slice(0, 4).map((s, i) => <Button key={s.id} type="button" size="sm" variant="outline" onClick={() => goTo(i)}>Edit: {s.title}</Button>)}</div>
              <ApplicationDetails a={review as unknown as ApplicationView} canOpenDocuments={false} />
              <div className="space-y-2 rounded-lg border p-4">
                <div className="flex items-start gap-3">
                  <Checkbox id="ap-decl" checked={draft.declaration} aria-invalid={inv("declaration")} onCheckedChange={(c) => set("declaration", c === true)} />
                  <Label htmlFor="ap-decl" className="text-sm font-normal leading-relaxed">I confirm that the information in this application is accurate and complete, and I consent to the CONTRIVE8 team reviewing it, including any documents I attached, to decide whether to approve me as a mentor.</Label>
                </div>
                {err("declaration") && <p role="alert" className="text-xs text-destructive">{err("declaration")}</p>}
              </div>
              {serverError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{serverError}</p>}
            </div>
          )}

          <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground" aria-live="polite">{saved === "saved" ? "Draft saved in this browser" : saved === "unavailable" ? "Draft could not be saved in this browser" : " "}</p>
            <div className="flex gap-3">
              {step > 0 && <Button type="button" variant="outline" disabled={busy} onClick={() => goTo(step - 1)}>Back</Button>}
              {step < STEPS.length - 1
                ? <Button type="button" onClick={next}>Continue</Button>
                : <Button type="button" disabled={busy} onClick={() => { const er = validateStep(draft, 4); setErrors(er); if (!Object.keys(er).length) setConfirming(true); }}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit application</Button>}
            </div>
          </div>
        </CardContent>
      </Card>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit your mentor application?</AlertDialogTitle>
            <AlertDialogDescription>The CONTRIVE8 team will review it and you will be notified of the decision. You will not be able to change the application while it is being reviewed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={() => void submit()}>Yes, submit</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
