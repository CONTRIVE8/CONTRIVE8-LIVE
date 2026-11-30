import { useRef, useState } from "react";
import { CheckCircle2, FileText, Loader2, Trash2, Upload, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useResume } from "@/hooks/useResume";
import { ResumeButton } from "@/components/talent/ResumeButton";
import { RESUME_MAX_BYTES, formatBytes, validateResumeFile } from "@/lib/resume";

export interface CurrentResume { name: string | null; size: number | null }

/**
 * The "Resume (PDF)" field of the Talent profile form.
 *  - Existing profile: choosing a file uploads it straight away (like an avatar), so View / Replace / Remove always act on what is stored.
 *  - New profile (nothing to attach it to yet): the file is held, and the form uploads it right after the profile is saved.
 */
export function ResumeField({ userId, hasProfile, current, staged, onStage }: {
  userId: string | undefined; hasProfile: boolean; current: CurrentResume | null;
  staged: File | null; onStage: (file: File | null) => void;
}) {
  const { status, error, clearError, upload, remove } = useResume(userId);
  const input = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const shownError = localError ?? error;
  const busy = status !== "idle";

  const choose = async (file: File | undefined) => {
    if (input.current) input.current.value = "";   // so choosing the same file again still fires
    if (!file) return;
    clearError(); setLocalError(null);
    const problem = validateResumeFile(file);
    if (problem) { setLocalError(problem); return; }
    if (!hasProfile) { onStage(file); return; }
    try { await upload(file, !!current); } catch { /* the hook already put the reason in `error` */ }
  };
  const onRemove = async () => {
    clearError(); setLocalError(null);
    if (staged && !current) { onStage(null); return; }
    try { await remove(); } catch { /* shown via `error` */ }
  };

  const label = status === "uploading" ? "Uploading..." : status === "replacing" ? "Replacing..." : status === "removing" ? "Removing..." : null;
  const hasFile = !!current || !!staged;

  return (
    <div className="space-y-2">
      <Label htmlFor="resume-file">Resume (PDF)</Label>
      <input id="resume-file" ref={input} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1}
        onChange={(e) => void choose(e.target.files?.[0])} />

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border/60 bg-secondary/20 p-3" aria-live="polite">
        {label ? (
          <span className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{label}</span>
        ) : current ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
            <div className="min-w-0"><p className="font-medium">Resume uploaded</p>
              <p className="truncate text-xs text-muted-foreground">{[current.name, current.size ? formatBytes(current.size) : null].filter(Boolean).join(" · ")}</p></div>
          </div>
        ) : staged ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
            <FileText className="h-4 w-4 shrink-0 text-primary" />
            <div className="min-w-0"><p className="truncate font-medium">{staged.name}</p><p className="text-xs text-muted-foreground">Uploads when you save your profile</p></div>
          </div>
        ) : (
          <span className="flex-1 text-sm text-muted-foreground">No resume uploaded</span>
        )}

        <div className="flex flex-wrap gap-2">
          {current && userId && <ResumeButton ownerId={userId} fileName={current.name} />}
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()} className="gap-2">
            <Upload className="h-4 w-4" />{hasFile ? "Replace" : "Upload Resume"}
          </Button>
          {hasFile && (
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void onRemove()} className="gap-2 text-destructive hover:text-destructive">
              <Trash2 className="h-4 w-4" />Remove
            </Button>
          )}
        </div>
      </div>

      {shownError ? (
        <p role="alert" className="flex items-center gap-1.5 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{shownError}</p>
      ) : (
        <p className="text-xs text-muted-foreground">PDF only, up to {formatBytes(RESUME_MAX_BYTES)}. Only people who can see your Talent profile can open it.</p>
      )}
    </div>
  );
}
