import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Participant } from "livekit-client";
import { Loader2, Mic, MicOff, MonitorUp, ShieldCheck, VideoOff, WifiOff } from "lucide-react";
import { initials } from "@/lib/mentorPlatform";
import { cn } from "@/lib/utils";

export type TileVariant = "grid" | "main" | "pip" | "thumb";

/**
 * One participant: live video (or the shared screen), an avatar when the camera is off, the name, the microphone / camera state and (grid only) a speaking ring.
 *   main  - fills the stage edge to edge, video covers the area
 *   pip   - the small floating self view / swapped-out person
 *   thumb - a small tile in the strip of other people
 *   grid  - one cell of the gallery
 * The "speaking" ring is LiveKit's own isSpeaking flag; nothing is guessed.
 */
export function MeetingTile({ p, name, avatarUrl, isHost, compact, onPick, variant = "grid", mirror = true, state, children }: {
  p: Participant; name: string; avatarUrl?: string | null; isHost?: boolean; compact?: boolean; onPick?: () => void; variant?: TileVariant; mirror?: boolean;
  /** shown over the video: the link to this person is lost, or we are reconnecting */
  state?: "reconnecting" | null; children?: ReactNode;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [lk, setLk] = useState<typeof import("livekit-client") | null>(null);
  useEffect(() => {
    let active = true;
    void import("livekit-client").then((client) => {
      if (active) setLk(client);
    });
    return () => { active = false; };
  }, []);
  const screenPub = lk ? p.getTrackPublication(lk.Track.Source.ScreenShare) : undefined;
  const camPub = lk ? p.getTrackPublication(lk.Track.Source.Camera) : undefined;
  const mic = lk ? p.getTrackPublication(lk.Track.Source.Microphone)?.track : undefined;
  const screen = screenPub?.track;
  // A camera that was switched off keeps its track subscribed (muted): that would show a frozen or black frame, so only an ENABLED camera is shown.
  const cam = p.isCameraEnabled ? camPub?.track : undefined;
  const shown = screen ?? cam;
  const isMe = p.isLocal;
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !shown) return;
    shown.attach(el);
    return () => { shown.detach(el); };
  }, [shown]);
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !mic || isMe) return;   // never play your own microphone back to yourself
    mic.attach(el);
    return () => { mic.detach(el); };
  }, [mic, isMe]);
  const micOn = p.isMicrophoneEnabled;
  const v: TileVariant = compact && variant === "grid" ? "thumb" : variant;
  const big = v === "main" || v === "grid";
  const Tag = onPick && v !== "pip" ? "button" : "div";
  const avatarSize = v === "main" ? "h-28 w-28 text-4xl md:h-36 md:w-36 md:text-5xl" : v === "grid" ? "h-20 w-20 text-2xl md:h-24 md:w-24" : v === "pip" ? "h-12 w-12 text-lg md:h-16 md:w-16 md:text-xl" : "h-10 w-10 text-sm";

  return (
    <Tag type={Tag === "button" ? "button" : undefined} onClick={Tag === "button" ? onPick : undefined} aria-label={Tag === "button" ? `Show ${name} larger` : undefined}
      data-variant={v}
      className={cn("relative flex h-full min-h-0 w-full items-center justify-center overflow-hidden bg-[#1a1d26] text-left",
        v === "main" ? "rounded-none" : "rounded-lg border", v === "pip" && "rounded-md border-white/20 bg-[#141720] shadow-2xl ring-1 ring-black/40",
        v !== "main" && (p.isSpeaking && v !== "pip" ? "border-primary shadow-[0_0_0_2px_hsl(var(--primary))]" : v === "pip" ? "" : "border-white/10"),
        Tag === "button" && "focus-visible:ring-2 focus-visible:ring-primary")}>
      {shown
        ? <video ref={videoRef} autoPlay playsInline muted={isMe} className={cn("h-full w-full", screen ? "bg-black object-contain" : "object-cover", isMe && !screen && mirror && "-scale-x-100")} />
        : (
          <div className="flex flex-col items-center justify-center gap-3" data-testid="avatar">
            {avatarUrl
              ? <img src={avatarUrl} alt="" className={cn("rounded-full object-cover", avatarSize)} />
              : <div className={cn("flex items-center justify-center rounded-full bg-primary/20 font-semibold text-primary", avatarSize)} aria-hidden>{initials(name)}</div>}
            {v === "main" && <p className="flex items-center gap-1.5 text-sm text-white/70"><VideoOff className="h-4 w-4" aria-hidden />{isMe ? "Your camera is off" : `${name}'s camera is off`}</p>}
          </div>
        )}
      <audio ref={audioRef} autoPlay />
      {state === "reconnecting" && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/55 text-sm text-white">
          <Loader2 className="h-6 w-6 animate-spin" aria-hidden />{v === "pip" || v === "thumb" ? null : <span>Reconnecting…</span>}
        </div>
      )}
      <span className={cn("absolute flex max-w-[85%] items-center gap-1.5 rounded-md bg-black/65 px-2 py-1 text-xs text-white", v === "main" ? "left-3 top-3 md:left-4 md:top-4" : "bottom-1.5 left-1.5 md:bottom-2 md:left-2")}>
        {micOn ? <Mic className="h-3.5 w-3.5 shrink-0" aria-label="Microphone on" /> : <MicOff className="h-3.5 w-3.5 shrink-0 text-destructive" aria-label="Muted" />}
        <span className="truncate">{name}{isMe && " (you)"}</span>
        {isHost && <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-label="Host" />}
        {screen && <MonitorUp className="h-3.5 w-3.5 shrink-0" aria-label="Sharing screen" />}
        {big && !p.isCameraEnabled && !screen && <VideoOff className="h-3.5 w-3.5 shrink-0 text-white/60" aria-label="Camera off" />}
      </span>
      {children}
    </Tag>
  );
}

/** Shown in place of the main video when nobody else is here (yet, or any more). Plain words about what is known, no guessing about why. */
export function EmptyStage({ title, body, icon }: { title: string; body: string; icon: "waiting" | "left" }) {
  return (
    <div role="status" className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-white/5 text-white/70">{icon === "left" ? <WifiOff className="h-9 w-9" aria-hidden /> : <Loader2 className="h-9 w-9 animate-spin" aria-hidden />}</div>
      <p className="text-lg font-semibold">{title}</p>
      <p className="max-w-sm text-sm text-white/60">{body}</p>
    </div>
  );
}
