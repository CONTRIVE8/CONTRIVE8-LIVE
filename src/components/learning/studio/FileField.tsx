import { useId, useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { MEDIA_BUCKET, thumbnailUrl, useUploadLearningFile } from "@/hooks/useLearning";
import { cn } from "@/lib/utils";

const sizeLabel = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** One uploaded file: pick, validate, upload, show what is stored, replace or remove. */
export function FileField({ label, accept, value, onChange, validate, bucket = MEDIA_BUCKET, hint, disabled, preview = false, forceType }: {
  label: string; accept: string; value: string | null; onChange: (path: string | null) => void;
  validate: (f: File) => string | null; bucket?: string; hint?: string; disabled?: boolean;
  /** Show a small picture of the stored file (public thumbnails only). */
  preview?: boolean;
  /** Some browsers report no type for .vtt; the bucket needs one. */
  forceType?: string;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadLearningFile();
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState<{ path: string; label: string } | null>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (input.current) input.current.value = "";
    const f = forceType && !file.type ? new File([file], file.name, { type: forceType }) : file;
    const problem = validate(f);
    if (problem) { setError(problem); return; }
    setError(null);
    try {
      const path = await upload.mutateAsync({ file: f, bucket });
      setName({ path, label: `${f.name} (${sizeLabel(f.size)})` });
      onChange(path);
    } catch (e) {
      setError((e as { message?: string })?.message?.trim() || "The upload didn't finish. Check your connection and try again.");
    }
  };

  const shown = value ? (name?.path === value ? name.label : "File uploaded") : null;
  const thumb = preview && bucket !== MEDIA_BUCKET ? thumbnailUrl(value) : null;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className={cn("rounded-md border border-dashed p-3 sm:p-4", error && "border-destructive/60")}>
        <input id={id} ref={input} type="file" accept={accept} className="sr-only" disabled={disabled || upload.isPending}
          aria-describedby={`${id}-status`} onChange={(e) => pick(e.target.files?.[0])} />
        <div className="flex flex-wrap items-center gap-3">
          {thumb && <img src={thumb} alt="Current thumbnail" className="h-14 w-24 rounded-md border object-cover" />}
          <div id={`${id}-status`} className="min-w-0 flex-1 text-sm" aria-live="polite">
            {upload.isPending ? (
              <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Uploading… keep this page open</span>
            ) : shown ? (
              <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden /><span className="truncate">{shown}</span></span>
            ) : (
              <span className="text-muted-foreground">No file yet</span>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" disabled={disabled || upload.isPending} onClick={() => input.current?.click()}>
              <FileUp className="mr-1.5 h-4 w-4" />{value ? "Replace" : "Choose file"}
            </Button>
            {value && (
              <Button type="button" variant="ghost" size="sm" disabled={disabled || upload.isPending} onClick={() => { onChange(null); setName(null); }} aria-label={`Remove ${label.toLowerCase()}`}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>
        {upload.isPending && <div className="mt-3 h-1 overflow-hidden rounded bg-muted" aria-hidden><div className="h-full w-1/3 animate-pulse rounded bg-primary" /></div>}
      </div>
      {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}
