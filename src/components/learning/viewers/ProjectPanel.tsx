import { useState } from "react";
import { CheckCircle2, ExternalLink, FileUp, Loader2, Plus, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import ReactMarkdown from "react-markdown";
import { useAuth } from "@/contexts/AuthContext";
import { useSubmitProject, useUploadLearningFile, type LearningDetail } from "@/hooks/useLearning";
import { MAX_MEDIA_BYTES } from "@/lib/learning";
import { useToast } from "@/hooks/use-toast";

const FIELDS: [string, string][] = [
  ["problem", "The problem"], ["objective", "Objective"], ["prerequisites", "Prerequisites"], ["steps", "Steps"], ["expected_output", "Expected output"], ["evaluation", "How it's evaluated"],
];
const STATUS: Record<string, { label: string; tone: "default" | "secondary" | "destructive" | "outline" }> = {
  submitted: { label: "Submitted · waiting for review", tone: "secondary" }, accepted: { label: "Accepted", tone: "default" }, needs_changes: { label: "Changes requested", tone: "destructive" },
};

export function ProjectPanel({ item }: { item: LearningDetail }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const submit = useSubmitProject(item.id);
  const upload = useUploadLearningFile();
  const sub = item.submission;
  const [body, setBody] = useState(sub?.body ?? "");
  const [links, setLinks] = useState<string[]>(sub?.links?.length ? sub.links : [""]);
  const [filePath, setFilePath] = useState<string | null>(sub?.file_path ?? null);
  const [fileName, setFileName] = useState<string | null>(sub?.file_path ? "Uploaded file" : null);
  const data = item.data as Record<string, unknown>;
  const fields = FIELDS.filter(([k]) => String(data[k] ?? "").trim());
  const resources = Array.isArray(data.resources) ? (data.resources as { title?: string; url?: string }[]).filter((r) => r.url) : [];
  const cleanLinks = links.map((l) => l.trim()).filter(Boolean);
  const badLink = cleanLinks.find((l) => !/^https?:\/\/\S+$/i.test(l));

  const pick = (f: File | undefined) => {
    if (!f || !user) return;
    if (f.size > MAX_MEDIA_BYTES) { toast({ variant: "destructive", title: "File too large", description: "Files can be at most 50 MB. Share a link instead." }); return; }
    upload.mutate({ file: f, folder: `submissions/${user.id}` }, {
      onSuccess: (p) => { setFilePath(p); setFileName(f.name); },
      onError: () => toast({ variant: "destructive", title: "Upload failed", description: "Try again, or share a link to your work." }),
    });
  };

  return (
    <div className="space-y-4">
      {(item.body || fields.length > 0) && (
        <Card><CardHeader><CardTitle className="text-base">Brief</CardTitle></CardHeader>
          <CardContent className="space-y-4 text-sm">
            {item.body && <div className="prose prose-sm prose-neutral max-w-none dark:prose-invert"><ReactMarkdown>{item.body}</ReactMarkdown></div>}
            {fields.map(([k, label]) => <div key={k}><p className="font-medium">{label}</p><div className="prose prose-sm prose-neutral max-w-none dark:prose-invert"><ReactMarkdown>{String(data[k])}</ReactMarkdown></div></div>)}
            {item.skills.length > 0 && <div><p className="mb-1 font-medium">Skills you'll practise</p><div className="flex flex-wrap gap-1.5">{item.skills.map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}</div></div>}
            {resources.length > 0 && <div><p className="mb-1 font-medium">Resources</p><ul className="space-y-1">{resources.map((r, i) => <li key={i}><a className="inline-flex items-center gap-1 text-primary hover:underline" href={r.url} target="_blank" rel="noopener noreferrer">{r.title || r.url}<ExternalLink className="h-3 w-3" /></a></li>)}</ul></div>}
          </CardContent></Card>
      )}
      {user && !item.is_owner && item.status === "published" && (
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">{sub ? "Your submission" : "Submit your work"}</CardTitle>
            {sub && <Badge variant={STATUS[sub.status]?.tone ?? "secondary"}>{STATUS[sub.status]?.label ?? sub.status}</Badge>}
          </CardHeader>
          <CardContent className="space-y-4">
            {sub?.feedback && <div className="rounded-lg border bg-muted/40 p-3 text-sm"><p className="mb-1 font-medium">Mentor feedback</p><p className="whitespace-pre-wrap">{sub.feedback}</p></div>}
            <Textarea value={body} onChange={(e) => setBody(e.target.value.slice(0, 10000))} rows={5} placeholder="Describe what you built, what you learned, and anything the reviewer should know." aria-label="Description of your work" />
            <div className="space-y-2">
              <p className="text-sm font-medium">Links (repository, demo, document)</p>
              {links.map((l, i) => (
                <div key={i} className="flex gap-2">
                  <Input value={l} onChange={(e) => setLinks((ls) => ls.map((x, j) => (j === i ? e.target.value : x)))} placeholder="https://…" aria-label={`Link ${i + 1}`} />
                  {links.length > 1 && <Button type="button" variant="ghost" size="icon" onClick={() => setLinks((ls) => ls.filter((_, j) => j !== i))} aria-label="Remove link"><X className="h-4 w-4" /></Button>}
                </div>))}
              {links.length < 10 && <Button type="button" variant="ghost" size="sm" onClick={() => setLinks((ls) => [...ls, ""])}><Plus className="mr-1 h-4 w-4" />Add link</Button>}
              {badLink && <p className="text-xs text-destructive">Links must start with http:// or https://</p>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm hover:bg-muted">
                {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}Attach a file (max 50 MB)
                <input type="file" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
              </label>
              {fileName && <span className="flex items-center gap-1 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-success" />{fileName}</span>}
            </div>
            <Button disabled={submit.isPending || upload.isPending || !!badLink || (!body.trim() && !cleanLinks.length && !filePath)} onClick={() => submit.mutate({ body, links: cleanLinks, filePath })}>
              {submit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{sub ? "Resubmit" : "Submit"}
            </Button>
          </CardContent>
        </Card>
      )}
      {!user && <p className="text-sm text-muted-foreground">Sign in to submit your work.</p>}
    </div>
  );
}
