import { useCallback, useEffect, useRef, useState } from "react";
import { Captions, Maximize, Pause, PictureInPicture2, Play, Volume2, VolumeX, Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useMediaUrl, useRecordProgress, thumbnailUrl, type LearningDetail } from "@/hooks/useLearning";
import { formatClock } from "@/lib/learning";
import { cn } from "@/lib/utils";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const SAVE_EVERY_MS = 15_000;

/** The lesson player: resume where you left off, speed, captions, picture-in-picture, fullscreen. Progress is saved as you watch. */
export function VideoViewer({ item, onCompleted }: { item: LearningDetail; onCompleted?: () => void }) {
  const url = useMediaUrl(item.media_path);
  const captionsUrl = useMediaUrl(item.captions_path);
  const record = useRecordProgress(item.id);
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lastSaved = useRef(0);
  const resumed = useRef(false);
  const completedSent = useRef(item.my?.status === "completed");
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [muted, setMuted] = useState(false);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [buffering, setBuffering] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = useCallback((complete = false) => {
    const v = video.current;
    if (!v || !v.duration || !Number.isFinite(v.duration)) return;
    const percent = Math.min(100, Math.round((v.currentTime / v.duration) * 100));
    lastSaved.current = Date.now();
    if (complete && !completedSent.current && percent >= 90) {
      completedSent.current = true;
      record.mutate({ percent: 100, position: Math.floor(v.currentTime), complete: true }, { onSuccess: () => onCompleted?.() });
    } else {
      record.mutate({ percent, position: Math.floor(v.currentTime) });
    }
  }, [record, onCompleted]);

  // save when leaving the page or hiding the tab
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") save(); };
    document.addEventListener("visibilitychange", onHide);
    return () => { document.removeEventListener("visibilitychange", onHide); save(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onLoaded = () => {
    const v = video.current; if (!v) return;
    setDuration(v.duration || 0);
    const pos = item.my?.position ?? 0;
    if (!resumed.current && pos > 5 && v.duration && pos < v.duration - 5 && item.my?.status !== "completed") { v.currentTime = pos; }
    resumed.current = true;
  };
  const onTime = () => {
    const v = video.current; if (!v) return;
    setTime(v.currentTime);
    if (v.duration && v.currentTime / v.duration >= 0.9) save(true);
    else if (Date.now() - lastSaved.current > SAVE_EVERY_MS && !v.paused) save();
  };
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) void v.play(); else v.pause(); };
  const seek = (s: number) => { const v = video.current; if (v) { v.currentTime = s; setTime(s); } };
  const setRate = (r: number) => { setSpeed(r); if (video.current) video.current.playbackRate = r; };
  const fullscreen = () => { const el = wrap.current; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen?.(); };
  const pip = () => { const v = video.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null; if (!v) return; if (document.pictureInPictureElement) void document.exitPictureInPicture(); else void v.requestPictureInPicture?.(); };
  const canPip = typeof document !== "undefined" && "pictureInPictureEnabled" in document && document.pictureInPictureEnabled;

  useEffect(() => {
    const v = video.current; if (!v) return;
    for (const t of Array.from(v.textTracks)) t.mode = captionsOn ? "showing" : "hidden";
  }, [captionsOn, captionsUrl.data]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowRight") seek(Math.min(duration, time + 5));
    else if (e.key === "ArrowLeft") seek(Math.max(0, time - 5));
    else if (e.key === "f") fullscreen();
    else if (e.key === "m") setMuted((m) => !m);
  };

  if (url.isLoading) return <div className="flex aspect-video items-center justify-center rounded-md bg-muted"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (url.isError || !url.data || failed) return (
    <div role="alert" className="flex aspect-video flex-col items-center justify-center gap-2 rounded-md bg-muted p-4 text-center text-sm text-muted-foreground">
      <AlertCircle className="h-6 w-6" />The video couldn't be loaded.
      <Button size="sm" variant="outline" onClick={() => { setFailed(false); void url.refetch(); }}>Try again</Button>
    </div>
  );

  const resumeAt = item.my?.status !== "completed" && (item.my?.position ?? 0) > 5 ? item.my!.position : 0;
  return (
    <div ref={wrap} className="group relative overflow-hidden rounded-md bg-black outline-none focus-visible:ring-2 focus-visible:ring-primary" tabIndex={0} onKeyDown={onKey} aria-label={`Video player: ${item.title}`}>
      <video
        ref={video} src={url.data} poster={thumbnailUrl(item.thumbnail_path) ?? undefined} crossOrigin="anonymous" playsInline preload="metadata"
        className={cn("max-h-[70vh] w-full bg-black", item.type === "short_video" && "mx-auto aspect-[9/16] max-h-[75vh] w-auto max-w-full")}
        muted={muted} onClick={toggle} onLoadedMetadata={onLoaded} onTimeUpdate={onTime}
        onPlay={() => setPlaying(true)} onPause={() => { setPlaying(false); save(); }} onEnded={() => { setPlaying(false); save(true); }}
        onWaiting={() => setBuffering(true)} onPlaying={() => setBuffering(false)} onError={() => setFailed(true)}
      >
        {captionsUrl.data && <track kind="captions" src={captionsUrl.data} srcLang="en" label="Captions" default />}
      </video>
      {buffering && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-white" /></div>}
      {!playing && !buffering && (
        <button type="button" onClick={toggle} aria-label="Play" className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors hover:bg-black/30">
          <span className="rounded-full bg-primary p-4 text-primary-foreground shadow-lg"><Play className="h-7 w-7 fill-current" /></span>
          {resumeAt > 0 && <span className="absolute bottom-16 rounded-full bg-black/70 px-3 py-1 text-xs text-white">Continue from {formatClock(resumeAt)}</span>}
        </button>
      )}
      <div className="absolute inset-x-0 bottom-0 space-y-1 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-8 text-white">
        <input
          type="range" min={0} max={duration || 1} step={1} value={Math.min(time, duration || 1)} onChange={(e) => seek(Number(e.target.value))}
          aria-label="Seek" aria-valuetext={`${formatClock(time)} of ${formatClock(duration)}`} className="h-1 w-full cursor-pointer accent-primary"
        />
        <div className="flex items-center gap-1 text-xs">
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-white hover:bg-white/20 hover:text-white" onClick={toggle} aria-label={playing ? "Pause" : "Play"}>
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-white hover:bg-white/20 hover:text-white" onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"}>
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </Button>
          <span className="tabular-nums">{formatClock(time)} / {formatClock(duration)}</span>
          <span className="flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-white hover:bg-white/20 hover:text-white" aria-label="Playback speed">{speed}×</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">{SPEEDS.map((s) => <DropdownMenuItem key={s} onSelect={() => setRate(s)}>{s}×{s === speed ? " (current)" : ""}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
          {item.captions_path && (
            <Button type="button" size="icon" variant="ghost" className={cn("h-8 w-8 text-white hover:bg-white/20 hover:text-white", captionsOn && "bg-white/20")} onClick={() => setCaptionsOn((c) => !c)} aria-label="Captions" aria-pressed={captionsOn}><Captions className="h-4 w-4" /></Button>
          )}
          {canPip && <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-white hover:bg-white/20 hover:text-white" onClick={pip} aria-label="Picture in picture"><PictureInPicture2 className="h-4 w-4" /></Button>}
          <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-white hover:bg-white/20 hover:text-white" onClick={fullscreen} aria-label="Fullscreen"><Maximize className="h-4 w-4" /></Button>
        </div>
      </div>
    </div>
  );
}
