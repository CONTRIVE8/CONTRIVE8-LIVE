import { Info, Plus, Trash2 } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ACCEPT_BY_TYPE, isContainerType, isQuizType, isSubmissionType, isVideoType, needsFile, readingMinutes, validateMediaFile } from "@/lib/learning";
import { FileField } from "./FileField";
import { ItemsPicker } from "./ItemsPicker";
import { QuestionEditor } from "./QuestionEditor";
import type { StepProps } from "./StepDetails";
import { dataResources, dataString, isHttpUrl, parseWhole, validateCaptions, type ResourceLink } from "./studioModel";

type ContentProps = StepProps & { contentId: string | undefined; onItemsDirty: (dirty: boolean) => void };

const TYPE_HINT: Record<string, string> = {
  video: "MP4, WebM or MOV. Files can be at most 50 MB. For longer videos, upload to a video host and use an External link item.",
  short_video: "MP4, WebM or MOV, at most 50 MB.",
  pdf: "A PDF up to 50 MB.",
  image: "JPG, PNG, WebP or GIF up to 50 MB.",
};

function MediaContent({ draft, set, disabled }: StepProps) {
  const t = draft.type;
  return (
    <div className="space-y-6">
      <FileField label={t === "pdf" ? "PDF file" : t === "image" ? "Image file" : "Video file"} accept={ACCEPT_BY_TYPE[t]} value={draft.media_path} disabled={disabled}
        onChange={(media_path) => set({ media_path })} validate={(f) => validateMediaFile(t, f)} hint={TYPE_HINT[t]} />
      {isVideoType(t) && (
        <>
          <FileField label="Captions (optional)" accept=".vtt,text/vtt" value={draft.captions_path} disabled={disabled} forceType="text/vtt"
            onChange={(captions_path) => set({ captions_path })} validate={validateCaptions} hint="A WebVTT (.vtt) file. Captions make your lesson accessible." />
          <div className="space-y-2">
            <Label htmlFor="c-transcript">Transcript (optional)</Label>
            <Textarea id="c-transcript" rows={6} value={draft.transcript ?? ""} disabled={disabled} onChange={(e) => set({ transcript: e.target.value })} placeholder="Paste the transcript so learners can read along and search." />
          </div>
        </>
      )}
      {t === "pdf" && (
        <div className="space-y-2 sm:max-w-xs">
          <Label htmlFor="c-pages">Number of pages (optional)</Label>
          <Input id="c-pages" type="number" inputMode="numeric" min={1} max={10000} value={draft.page_count ?? ""} disabled={disabled} onChange={(e) => set({ page_count: parseWhole(e.target.value, 1, 10000) })} />
        </div>
      )}
    </div>
  );
}

function ArticleContent({ draft, set, disabled }: StepProps) {
  const body = draft.body ?? "";
  return (
    <div className="space-y-2">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="c-body">Article (Markdown)</Label>
          <Textarea id="c-body" rows={18} className="font-mono text-sm" value={body} disabled={disabled} onChange={(e) => set({ body: e.target.value })} placeholder={"# A heading\n\nWrite your lesson. Use **bold**, lists and [links](https://example.com)."} />
          <p className="text-xs text-muted-foreground">{body.trim() ? `About ${readingMinutes(body)} min read` : "Write at least a few sentences to publish."}</p>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium" id="c-preview-label">Live preview</p>
          <div role="region" aria-labelledby="c-preview-label" className="prose prose-sm max-h-[28rem] min-h-[8rem] max-w-none overflow-y-auto rounded-lg border bg-card p-4 dark:prose-invert">
            {body.trim() ? <ReactMarkdown>{body}</ReactMarkdown> : <p className="text-muted-foreground">Your formatted article appears here.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

function LinkContent({ draft, set, disabled }: StepProps) {
  const url = draft.external_url ?? "";
  const bad = url.trim() !== "" && !isHttpUrl(url);
  return (
    <div className="space-y-2">
      <Label htmlFor="c-url">Link address</Label>
      <Input id="c-url" type="url" inputMode="url" value={url} disabled={disabled} aria-invalid={bad} aria-describedby="c-url-hint" placeholder="https://example.com/great-resource" onChange={(e) => set({ external_url: e.target.value })} />
      <p id="c-url-hint" className={bad ? "text-sm font-medium text-destructive" : "text-xs text-muted-foreground"} role={bad ? "alert" : undefined}>
        {bad ? "The link must start with http:// or https://." : "Learners open this in a new tab."}
      </p>
    </div>
  );
}

function QuizContent({ draft, set, disabled, contentId }: ContentProps) {
  const isTest = draft.type === "test";
  return (
    <div className="space-y-8">
      <fieldset className="space-y-4">
        <legend className="mb-2 text-base font-semibold">{isTest ? "Test settings" : "Quiz settings"}</legend>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="q-pass">Passing score (%)</Label>
            <Input id="q-pass" type="number" inputMode="numeric" min={0} max={100} disabled={disabled} value={draft.passing_percent} onChange={(e) => set({ passing_percent: parseWhole(e.target.value, 0, 100) ?? 0 })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="q-att">Max attempts</Label>
            <Input id="q-att" type="number" inputMode="numeric" min={1} max={100} placeholder="Unlimited" disabled={disabled} value={draft.max_attempts ?? ""} onChange={(e) => set({ max_attempts: parseWhole(e.target.value, 1, 100) })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="q-time">Time limit (minutes)</Label>
            <Input id="q-time" type="number" inputMode="numeric" min={1} max={600} placeholder={isTest ? "No limit" : "Optional"} disabled={disabled} value={draft.time_limit_minutes ?? ""} onChange={(e) => set({ time_limit_minutes: parseWhole(e.target.value, 1, 600) })} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{isTest ? "Learners who pass a test receive a certificate." : "Leave attempts and time empty for an untimed quiz with unlimited retries."}</p>
      </fieldset>
      {contentId ? <QuestionEditor contentId={contentId} isTest={isTest} disabled={disabled} /> : <SaveFirst what="questions" />}
    </div>
  );
}

function ResourcesEditor({ value, onChange, disabled }: { value: ResourceLink[]; onChange: (r: ResourceLink[]) => void; disabled: boolean }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-sm font-medium">Resources (optional)</legend>
      {value.map((r, i) => {
        const bad = r.url.trim() !== "" && !isHttpUrl(r.url);
        return (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto]">
            <Input aria-label={`Resource ${i + 1} title`} placeholder="Title" value={r.title} disabled={disabled} maxLength={120} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
            <div>
              <Input aria-label={`Resource ${i + 1} link`} aria-invalid={bad} type="url" inputMode="url" placeholder="https://…" value={r.url} disabled={disabled} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
              {bad && <p role="alert" className="mt-1 text-xs text-destructive">Links must start with http:// or https://; this one will be skipped.</p>}
            </div>
            <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={`Remove resource ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" disabled={disabled || value.length >= 10} onClick={() => onChange([...value, { title: "", url: "" }])}><Plus className="mr-1.5 h-4 w-4" />Add resource</Button>
    </fieldset>
  );
}

const TASK_FIELDS: { key: string; label: string; hint: string }[] = [
  { key: "problem", label: "Problem statement", hint: "What problem is the learner solving?" },
  { key: "objective", label: "Objective", hint: "What should they achieve?" },
  { key: "prerequisites", label: "Prerequisites", hint: "What should they know or have installed first?" },
  { key: "steps", label: "Steps", hint: "A suggested path, one step per line." },
  { key: "expected_output", label: "Expected output", hint: "What should the finished work look like?" },
  { key: "evaluation", label: "How it will be evaluated", hint: "The criteria you will review against." },
];

function TaskContent({ draft, set, disabled }: StepProps) {
  const setData = (key: string, value: unknown) => set({ data: { ...draft.data, [key]: value } });
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="t-body">Description / instructions</Label>
        <Textarea id="t-body" rows={5} value={draft.body ?? ""} disabled={disabled} onChange={(e) => set({ body: e.target.value })} placeholder="Introduce the task in a few sentences." />
        <p className="text-xs text-muted-foreground">To publish, add a description or an objective.</p>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {TASK_FIELDS.map((f) => (
          <div key={f.key} className="space-y-2">
            <Label htmlFor={`t-${f.key}`}>{f.label}</Label>
            <Textarea id={`t-${f.key}`} rows={4} value={dataString(draft.data, f.key)} disabled={disabled} onChange={(e) => setData(f.key, e.target.value)} />
            <p className="text-xs text-muted-foreground">{f.hint}</p>
          </div>
        ))}
      </div>
      <ResourcesEditor value={dataResources(draft.data)} disabled={disabled} onChange={(r) => setData("resources", r)} />
    </div>
  );
}

function SaveFirst({ what }: { what: string }) {
  return (
    <Alert><Info className="h-4 w-4" /><AlertDescription>Save the draft first (use “Save draft” below), then you can add {what}.</AlertDescription></Alert>
  );
}

/** Step 3: the content itself. What shows depends on the type. */
export function StepContent(props: ContentProps) {
  const { draft, contentId, disabled, onItemsDirty } = props;
  const t = draft.type;
  if (needsFile(t)) return <MediaContent {...props} />;
  if (t === "article") return <ArticleContent {...props} />;
  if (t === "link") return <LinkContent {...props} />;
  if (isQuizType(t)) return <QuizContent {...props} />;
  if (isSubmissionType(t)) return <TaskContent {...props} />;
  if (isContainerType(t)) {
    return contentId ? <ItemsPicker parentId={contentId} kind={t === "path" ? "path" : "course"} disabled={disabled} onDirtyChange={onItemsDirty} /> : <SaveFirst what="items" />;
  }
  return null;
}
