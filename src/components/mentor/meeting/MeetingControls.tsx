import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Room } from "livekit-client";
import { Grid2x2, Info, Maximize2, MessageSquare, Mic, MicOff, Minimize2, MonitorUp, MonitorX, MoreVertical, PhoneOff, PictureInPicture2, Settings2, Smile, UserPlus, Users, Video, VideoOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { REACTIONS, type Reaction, type StageView } from "@/lib/meetingLayout";
import { cn } from "@/lib/utils";
import type { PanelTab } from "./MeetingSidePanel";

function RoundButton({ label, on, danger, active, onClick, children, className, expanded }: { label: string; on?: boolean; danger?: boolean; active?: boolean; onClick: () => void; children: ReactNode; className?: string; expanded?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={on === undefined ? active : on} aria-expanded={expanded} onClick={onClick}
      className={cn("relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0d12] md:h-12 md:w-12",
        danger ? "bg-destructive text-white hover:bg-destructive" : on === false ? "bg-destructive/90 text-white hover:bg-destructive" : active ? "bg-primary text-primary-foreground" : "bg-white/10 text-white hover:bg-white/20", className)}>
      {children}
    </button>
  );
}

/** A small popover that closes on Escape and on a click outside it. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return { open, setOpen, ref };
}

export interface ControlsProps {
  micOn: boolean; camOn: boolean; sharing: boolean; audioOnly: boolean; canShare: boolean;
  onMic: () => void; onCam: () => void; onShare: () => void;
  room: Room | null; onInvite: () => void; /** false when the mentor has switched guest invitations off for attendees */ canInvite?: boolean; onLeave: () => void; onEnd?: () => void;
  panel: PanelTab | null; onPanel: (t: PanelTab) => void; unread: number;
  fullscreen: { supported: boolean; active: boolean; toggle: () => void };
  onReact?: (r: Reaction) => void; view?: StageView; onView?: (v: StageView) => void;
}

/**
 * The floating bottom bar. Every button does something real. Phones show the essentials (mic, camera, share, reactions, chat, more, Leave) and put the rest
 * in "More options"; wider screens show them all. The privileged "End for everyone" is a separate, host-only button, distinct from "Leave".
 */
export function MeetingControls(c: ControlsProps) {
  const reactions = usePopover();
  const more = usePopover();
  const view = c.view ?? "speaker";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex justify-center px-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-1">
      <div role="toolbar" aria-label="Meeting controls" className="pointer-events-auto flex max-w-full items-center justify-center gap-1.5 rounded-full border border-white/10 bg-[#1a1d26]/90 px-2.5 py-2 shadow-2xl md:gap-2.5 md:px-4">
        <RoundButton label={c.micOn ? "Mute microphone" : "Unmute microphone"} on={c.micOn} onClick={c.onMic}>{c.micOn ? <Mic className="h-5 w-5" /> : <MicOff className="h-5 w-5" />}</RoundButton>
        {!c.audioOnly && <RoundButton label={c.camOn ? "Turn camera off" : "Turn camera on"} on={c.camOn} onClick={c.onCam}>{c.camOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}</RoundButton>}
        {!c.audioOnly && c.canShare && <RoundButton label={c.sharing ? "Stop sharing screen" : "Share screen"} active={c.sharing} onClick={c.onShare} className="hidden sm:flex">{c.sharing ? <MonitorX className="h-5 w-5" /> : <MonitorUp className="h-5 w-5" />}</RoundButton>}
        {c.onReact && (
          <div className="relative" ref={reactions.ref}>
            <RoundButton label="Reactions" active={reactions.open} expanded={reactions.open} onClick={() => { reactions.setOpen((o) => !o); more.setOpen(false); }}><Smile className="h-5 w-5" /></RoundButton>
            {reactions.open && (
              <div role="menu" aria-label="Send a reaction" className="absolute bottom-14 left-1/2 z-40 flex -translate-x-1/2 gap-1 rounded-full border border-white/10 bg-[#1a1d26] p-1.5 shadow-2xl">
                {REACTIONS.map((r) => (
                  <button key={r} type="button" role="menuitem" aria-label={`Send ${r} reaction`} onClick={() => { c.onReact?.(r); reactions.setOpen(false); }}
                    className="flex h-10 w-10 items-center justify-center rounded-full text-2xl outline-none transition-transform hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary">{r}</button>
                ))}
              </div>
            )}
          </div>
        )}
        <span className="mx-0.5 hidden h-7 w-px bg-white/15 sm:block" aria-hidden />
        <RoundButton label="People" active={c.panel === "people"} onClick={() => c.onPanel("people")} className="hidden sm:flex"><Users className="h-5 w-5" /></RoundButton>
        <RoundButton label="Chat" active={c.panel === "chat"} onClick={() => c.onPanel("chat")}>
          <MessageSquare className="h-5 w-5" />{c.unread > 0 && c.panel !== "chat" && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground" aria-label={`${c.unread} unread messages`}>{c.unread > 9 ? "9+" : c.unread}</span>}
        </RoundButton>
        <RoundButton label="Meeting details" active={c.panel === "details"} onClick={() => c.onPanel("details")} className="hidden md:flex"><Info className="h-5 w-5" /></RoundButton>
        {c.canInvite !== false && <RoundButton label="Add member" onClick={c.onInvite} className="hidden md:flex"><UserPlus className="h-5 w-5" /></RoundButton>}
        <RoundButton label="Device settings" active={c.panel === "settings"} onClick={() => c.onPanel("settings")} className="hidden md:flex"><Settings2 className="h-5 w-5" /></RoundButton>
        <div className="relative" ref={more.ref}>
          <RoundButton label="More options" active={more.open} expanded={more.open} onClick={() => { more.setOpen((o) => !o); reactions.setOpen(false); }}><MoreVertical className="h-5 w-5" /></RoundButton>
          {more.open && (
            <div role="menu" aria-label="More options" className="absolute bottom-14 right-0 z-40 w-60 space-y-0.5 rounded-lg border border-white/10 bg-[#1a1d26] p-1.5 text-sm text-white shadow-2xl">
              {!c.audioOnly && c.canShare && <MenuItem icon={c.sharing ? <MonitorX className="h-4 w-4" /> : <MonitorUp className="h-4 w-4" />} className="sm:hidden" onClick={() => { c.onShare(); more.setOpen(false); }}>{c.sharing ? "Stop sharing screen" : "Share screen"}</MenuItem>}
              <MenuItem icon={<Users className="h-4 w-4" />} className="sm:hidden" onClick={() => { c.onPanel("people"); more.setOpen(false); }}>Participants</MenuItem>
              <MenuItem icon={<Info className="h-4 w-4" />} className="md:hidden" onClick={() => { c.onPanel("details"); more.setOpen(false); }}>Meeting information</MenuItem>
              {c.canInvite !== false && <MenuItem icon={<UserPlus className="h-4 w-4" />} className="md:hidden" onClick={() => { c.onInvite(); more.setOpen(false); }}>Invite participant</MenuItem>}
              <MenuItem icon={<Settings2 className="h-4 w-4" />} className="md:hidden" onClick={() => { c.onPanel("settings"); more.setOpen(false); }}>Audio and video settings</MenuItem>
              {c.onView && <MenuItem icon={view === "speaker" ? <Grid2x2 className="h-4 w-4" /> : <PictureInPicture2 className="h-4 w-4" />} onClick={() => { c.onView?.(view === "speaker" ? "grid" : "speaker"); more.setOpen(false); }}>{view === "speaker" ? "Switch to grid view" : "Switch to speaker view"}</MenuItem>}
              {c.fullscreen.supported && <MenuItem icon={c.fullscreen.active ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />} onClick={() => { c.fullscreen.toggle(); more.setOpen(false); }}>{c.fullscreen.active ? "Exit full screen" : "Enter full screen"}</MenuItem>}
            </div>
          )}
        </div>
        <span className="mx-0.5 hidden h-7 w-px bg-white/15 sm:block" aria-hidden />
        <button type="button" onClick={c.onLeave} aria-label="Leave meeting" title="Leave meeting (the meeting continues for others)"
          className="flex h-11 items-center gap-2 rounded-full bg-destructive px-3.5 text-sm font-medium text-white outline-none hover:bg-destructive focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0d12] md:h-12 md:px-4">
          <PhoneOff className="h-5 w-5" /><span className="hidden sm:inline">Leave</span>
        </button>
        {c.onEnd && <Button type="button" variant="outline" onClick={c.onEnd} aria-label="End for everyone" title="End the meeting for everyone (host only)" className="h-11 rounded-full border-destructive/60 bg-transparent px-3 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive sm:px-4 sm:text-sm md:h-12"><span className="sm:hidden" aria-hidden>End</span><span className="hidden sm:inline" aria-hidden>End for everyone</span></Button>}
      </div>
    </div>
  );
}

function MenuItem({ icon, onClick, children, className }: { icon: ReactNode; onClick: () => void; children: ReactNode; className?: string }) {
  return <button type="button" role="menuitem" onClick={onClick} className={cn("flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary", className)}>{icon}{children}</button>;
}
