import { useCallback, useEffect, useRef, useState } from "react";
import Cropper, { Area, Point } from "react-easy-crop";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { ProfileImageKind } from "@/lib/profileImage";
import { CropArea, cropToBlob } from "@/lib/photoCrop";
import { cn } from "@/lib/utils";

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
export const ZOOM_STEP = 0.1;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

interface Props {
  /** object URL of the picked picture */
  src: string;
  kind: ProfileImageKind;
  disabled?: boolean;
  /** Called with the REAL cropped bytes - what is framed here is what is uploaded. */
  onSave: (blob: Blob) => void | Promise<void>;
  onCancel: () => void;
  onError?: (message: string) => void;
}

/**
 * Drag to move, pinch / wheel / buttons / slider to zoom, arrow keys on the crop area to nudge.
 * The circle (avatar) or banner (cover) shows exactly what will be kept; the small round preview is rendered from the same crop.
 */
export function PhotoEditor({ src, kind, disabled, onSave, onCancel, onError }: Props) {
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<CropArea | null>(null);
  const [working, setWorking] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout>>();
  const isAvatar = kind === "avatar";

  const onComplete = useCallback((_: Area, pixels: Area) => setArea({ x: pixels.x, y: pixels.y, width: pixels.width, height: pixels.height }), []);

  // keep the round preview in step with the framing (debounced; it is built from the same pixels that will be saved)
  useEffect(() => {
    if (!area) return;
    clearTimeout(previewTimer.current);
    let cancelled = false;
    previewTimer.current = setTimeout(async () => {
      try {
        const blob = await cropToBlob(src, area, kind);
        if (cancelled) return;
        setPreview((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
      } catch { /* the preview is a nicety; saving reports real errors */ }
    }, 120);
    return () => { cancelled = true; clearTimeout(previewTimer.current); };
  }, [area, src, kind]);
  useEffect(() => () => { setPreview((old) => { if (old) URL.revokeObjectURL(old); return null; }); }, []);

  const reset = () => { setCrop({ x: 0, y: 0 }); setZoom(1); };
  const nudge = (dx: number, dy: number) => setCrop((c) => ({ x: c.x + dx, y: c.y + dy }));

  const save = async () => {
    if (!area || working || disabled) return;
    setWorking(true);
    try { await onSave(await cropToBlob(src, area, kind)); }
    catch (e) { onError?.(e instanceof Error ? e.message : "Couldn't prepare that photo."); }
    finally { setWorking(false); }
  };

  const busy = working || !!disabled;
  return (
    <div className="space-y-4" data-testid="photo-editor">
      <div
        className={cn("relative w-full overflow-hidden rounded-md bg-black/60", isAvatar ? "h-64 sm:h-72" : "h-52 sm:h-60")}
        role="group"
        tabIndex={0}
        aria-label="Photo editor. Drag the picture to reposition it, or use the arrow keys. Use plus and minus to zoom."
        onKeyDown={(e) => {
          const step = e.shiftKey ? 20 : 6;
          if (e.key === "ArrowLeft") { e.preventDefault(); nudge(-step, 0); }
          else if (e.key === "ArrowRight") { e.preventDefault(); nudge(step, 0); }
          else if (e.key === "ArrowUp") { e.preventDefault(); nudge(0, -step); }
          else if (e.key === "ArrowDown") { e.preventDefault(); nudge(0, step); }
          else if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom((z) => clampZoom(z + ZOOM_STEP)); }
          else if (e.key === "-") { e.preventDefault(); setZoom((z) => clampZoom(z - ZOOM_STEP)); }
        }}
      >
        <Cropper
          image={src}
          crop={crop}
          zoom={zoom}
          aspect={isAvatar ? 1 : 3}
          cropShape={isAvatar ? "round" : "rect"}
          showGrid
          minZoom={ZOOM_MIN}
          maxZoom={ZOOM_MAX}
          zoomSpeed={0.5}
          restrictPosition
          onCropChange={setCrop}
          onZoomChange={(z) => setZoom(clampZoom(z))}
          onCropComplete={onComplete}
        />
      </div>

      <div className="flex items-center gap-3">
        <Button type="button" variant="outline" size="icon" aria-label="Zoom out" onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))} disabled={busy || zoom <= ZOOM_MIN}><Minus className="h-4 w-4" /></Button>
        <Slider aria-label="Zoom" value={[zoom]} min={ZOOM_MIN} max={ZOOM_MAX} step={0.01} onValueChange={([z]) => setZoom(clampZoom(z))} disabled={busy} className="flex-1" />
        <Button type="button" variant="outline" size="icon" aria-label="Zoom in" onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))} disabled={busy || zoom >= ZOOM_MAX}><Plus className="h-4 w-4" /></Button>
      </div>
      <p className="text-center text-xs tabular-nums text-muted-foreground" aria-live="polite" data-testid="zoom-readout">Zoom {Math.round(zoom * 100)}%</p>

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={cn("overflow-hidden bg-muted ring-2 ring-primary/40", isAvatar ? "h-14 w-14 rounded-full" : "h-12 w-36 rounded-md")} aria-label="Preview of how your photo will look" data-testid="photo-preview">
            {preview && <img src={preview} alt="" className="h-full w-full object-cover" />}
          </div>
          <span className="text-xs text-muted-foreground">Preview</span>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={reset} disabled={busy}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Reset</Button>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={working}>Cancel</Button>
        <Button type="button" onClick={save} disabled={busy || !area}>{working ? "Preparing…" : "Save Photo"}</Button>
      </div>
    </div>
  );
}
