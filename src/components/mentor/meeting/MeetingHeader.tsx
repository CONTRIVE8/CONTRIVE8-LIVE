import { BrandMark } from "@/components/brand/BrandMark";
import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy, Grid2x2, Info, Maximize2, Minimize2, MoreVertical, PictureInPicture2, Users, Video, Mic, Wifi, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StageView } from "@/lib/meetingLayout";
import { clockLabel, connectionLabel, participantLabel, type ConnState, type SessionClock } from "@/lib/meetingRules";

export interface HeaderProps {
  title: string; subtitle: string; people: string; format: "video" | "audio"; participants: number; conn: ConnState; clock: SessionClock;
  view: StageView; onView: (v: StageView) => void; onPeople: () => void; onDetails: () => void; sessionLink: string;
  fullscreen: { supported: boolean; active: boolean; toggle: () => void };
}

/** The compact top bar: CONTRIVER branding, the session in one line, the clock, the connection and the number of people, plus a "more" menu. One slim row, never over the video. */
export function MeetingHeader(h: HeaderProps) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  useEffect(() => { if (!copied) return; const t = setTimeout(() => setCopied(null), 2500); return () => clearTimeout(t); }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(h.sessionLink); setCopied("ok"); } catch { setCopied("fail"); }
    setOpen(false);
  };
  const clockTone = h.clock.phase === "final" || h.clock.phase === "over" || h.clock.phase === "closing" ? "bg-destructive/20 text-destructive border-destructive/40"
    : h.clock.phase === "reminder" ? "bg-warning/20 text-warning border-warning/40" : "bg-white/10 text-white/90 border-white/10";
  const connTone = h.conn === "connected" ? "text-success" : h.conn === "reconnecting" ? "text-warning" : "text-destructive";
  const FormatIcon = h.format === "audio" ? Mic : Video;
  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#0b0d12] px-2.5 md:px-4">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex shrink-0 items-center gap-1.5" aria-label="CONTRIVER">
          <BrandMark className="h-6" detail={false} onDark />
          <span className="hidden font-display text-sm font-bold tracking-tight lg:inline">CONTRIVE8</span>
        </span>
        <span className="hidden h-6 w-px bg-white/15 sm:block" aria-hidden />
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold leading-tight">{h.title}</h1>
          <p className="flex min-w-0 items-center gap-1.5 truncate text-[11px] leading-tight text-white/60">
            <span className="truncate">{h.subtitle}</span>
            <span className="hidden shrink-0 items-center gap-1 sm:flex" aria-label={h.format === "audio" ? "Audio meeting" : "Video meeting"}>· <FormatIcon className="h-3 w-3" aria-hidden />{h.format === "audio" ? "Audio" : "Video"}</span>
          </p>
          <p className="sr-only">{h.people}</p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-xs md:gap-2">
        <span className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium tabular-nums", clockTone)} role="timer" aria-label="Time remaining"><Clock className="h-3.5 w-3.5" aria-hidden />{clockLabel(h.clock)}</span>
        <span className={cn("hidden items-center gap-1 md:flex", connTone)} role="status">{h.conn === "connected" ? <Wifi className="h-4 w-4" aria-hidden /> : <WifiOff className="h-4 w-4" aria-hidden />}{connectionLabel(h.conn)}</span>
        <button type="button" onClick={h.onPeople} className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 outline-none hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-primary" aria-label={`${participantLabel(h.participants)} in the meeting. Open people list`}>
          <Users className="h-3.5 w-3.5" aria-hidden />{h.participants}
        </button>
        <div className="relative" ref={ref}>
          <button type="button" onClick={() => setOpen((o) => !o)} aria-label="Meeting options" aria-expanded={open} title="Meeting options"
            className="flex h-8 w-8 items-center justify-center rounded-full outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary"><MoreVertical className="h-4 w-4" aria-hidden /></button>
          {open && (
            <div role="menu" aria-label="Meeting options" className="absolute right-0 top-10 z-50 w-56 space-y-0.5 rounded-lg border border-white/10 bg-[#1a1d26] p-1.5 text-sm shadow-2xl">
              <Item icon={<Info className="h-4 w-4" />} onClick={() => { h.onDetails(); setOpen(false); }}>Meeting information</Item>
              <Item icon={h.view === "speaker" ? <Grid2x2 className="h-4 w-4" /> : <PictureInPicture2 className="h-4 w-4" />} onClick={() => { h.onView(h.view === "speaker" ? "grid" : "speaker"); setOpen(false); }}>{h.view === "speaker" ? "Switch to grid view" : "Switch to speaker view"}</Item>
              {h.fullscreen.supported && <Item icon={h.fullscreen.active ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />} onClick={() => { h.fullscreen.toggle(); setOpen(false); }}>{h.fullscreen.active ? "Exit full screen" : "Enter full screen"}</Item>}
              <Item icon={<Copy className="h-4 w-4" />} onClick={copy}>Copy session link</Item>
            </div>
          )}
        </div>
      </div>
      {copied && <p role="status" className="absolute right-3 top-12 z-50 flex items-center gap-1.5 rounded-lg bg-[#1a1d26] px-3 py-1.5 text-xs text-white shadow-xl">{copied === "ok" ? <><Check className="h-3.5 w-3.5 text-success" aria-hidden />Link copied</> : "Couldn't copy the link. Copy it from the address bar."}</p>}
    </header>
  );
}

function Item({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" role="menuitem" onClick={onClick} className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-white outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary">{icon}{children}</button>;
}
