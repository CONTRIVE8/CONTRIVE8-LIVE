import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useProfileImage } from "@/hooks/useProfilePage";
import { PROFILE_IMAGE_MAX_MB, ProfileImageKind } from "@/lib/profileImage";
import { croppedFile, inspectImage } from "@/lib/photoCrop";
import { PhotoEditor } from "@/components/profile/PhotoEditor";
import { cn } from "@/lib/utils";

const errText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

/**
 * Choose -> check the picture is real -> frame it (drag, zoom, reset) -> Save Photo uploads the CROPPED image.
 * The existing photo is only replaced after the new one is stored and saved on the profile (see uploadProfileImage),
 * so a failed upload never costs the person their current photo. Used for both the profile photo and the cover.
 */
export function ImageUploadDialog({
  kind, open, onOpenChange,
}: { kind: ProfileImageKind; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast();
  const image = useProfileImage(kind);
  const input = useRef<HTMLInputElement>(null);
  const abortRef = useRef<(() => void) | null>(null);
  // A ref (not state): two taps in the same instant must still start only one upload.
  const inFlight = useRef(false);
  const lastBlob = useRef<File | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState<null | "checking" | "uploading" | "removing">(null);
  const [error, setError] = useState<string | null>(null);

  const label = kind === "cover" ? "cover photo" : "profile photo";

  useEffect(() => {
    if (open) return;
    setFile(null); setProgress(0); setBusy(null); setError(null); lastBlob.current = null;
  }, [open]);
  useEffect(() => {
    if (!file) { setSrc(null); return; }
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const choose = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked) return;
    setBusy("checking"); setError(null); setFile(null); setProgress(0); lastBlob.current = null;
    const result = await inspectImage(picked, kind);
    setBusy(null);
    if (result.error) { setError(result.error); return; }
    setFile(picked);
  };

  const upload = async (cropped: File) => {
    if (inFlight.current) return; // ignores repeated taps while uploading
    inFlight.current = true;
    lastBlob.current = cropped;
    setBusy("uploading"); setError(null); setProgress(0);
    try {
      const run = image.start(cropped, setProgress);
      abortRef.current = run.abort;
      await run.promise;
      toast({ title: kind === "cover" ? "Cover photo updated" : "Profile photo updated" });
      onOpenChange(false);
    } catch (e) {
      if (/cancelled|aborted/i.test(errText(e))) return; // the person cancelled; not an error
      setError(errText(e)); // the old photo is untouched
    } finally {
      abortRef.current = null;
      inFlight.current = false;
      setBusy((b) => (b === "uploading" ? null : b));
    }
  };

  const remove = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy("removing"); setError(null);
    try {
      await image.clear();
      toast({ title: kind === "cover" ? "Cover photo removed" : "Profile photo removed" });
      onOpenChange(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const close = (next: boolean) => {
    if (!next && busy === "uploading") abortRef.current?.(); // closing cancels an upload in progress
    onOpenChange(next);
  };

  const pct = Math.round(progress * 100);
  const editing = !!file && !!src;
  const shown = image.currentUrl;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{kind === "cover" ? "Change cover photo" : "Change profile photo"}</DialogTitle>
          <DialogDescription>
            {editing ? "Drag to move, zoom to fit, then save." : `JPG, PNG or WebP, up to ${PROFILE_IMAGE_MAX_MB[kind]} MB and at least 200×200 pixels.`}
          </DialogDescription>
        </DialogHeader>

        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={choose} aria-label={`Choose a ${label}`} />

        {editing ? (
          <PhotoEditor
            src={src!}
            kind={kind}
            disabled={busy === "uploading"}
            onSave={(blob) => upload(croppedFile(blob, kind))}
            onCancel={() => close(false)}
            onError={setError}
          />
        ) : (
          <div
            className={cn(
              "relative mx-auto flex items-center justify-center overflow-hidden bg-primary/40",
              kind === "cover" ? "aspect-[3/1] w-full rounded-md" : "h-44 w-44 rounded-full",
            )}
            aria-label={`Your current ${label}`}
          >
            {shown ? <img src={shown} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-8 w-8 text-muted-foreground" />}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="outline" onClick={() => input.current?.click()} disabled={!!busy}>
            {busy === "checking" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-2 h-4 w-4" />}
            {editing ? "Choose a different image" : shown ? "Replace image" : "Choose an image"}
          </Button>
          {image.hasImage && !editing && (
            <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={remove} disabled={!!busy}>
              {busy === "removing" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}Remove
            </Button>
          )}
        </div>

        {busy === "uploading" && (
          <div className="space-y-1.5" role="status">
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Upload progress">
              <div className="h-full rounded-full bg-primary transition-[width] duration-150" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-center text-xs text-muted-foreground">Uploading… {pct}%</p>
          </div>
        )}
        {error && (
          <div role="alert" className="space-y-2 text-center text-sm text-destructive">
            <p>{error}</p>
            {lastBlob.current && !busy && <Button size="sm" variant="outline" onClick={() => lastBlob.current && upload(lastBlob.current)}>Try again</Button>}
          </div>
        )}

        {!editing && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
          </DialogFooter>
        )}
        {editing && busy === "uploading" && (
          <DialogFooter><Button variant="ghost" onClick={() => close(false)}>Cancel upload</Button></DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
