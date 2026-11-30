import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import type { Participant } from "livekit-client";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Move, Pin, PinOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { gridClass } from "@/lib/meetingRules";
import { NEXT_CORNER, cornerClass, floatingIds, mainFocus, nearestCorner, remoteState, type Corner, type StageView } from "@/lib/meetingLayout";
import { cn } from "@/lib/utils";
import type { ConnState } from "@/lib/meetingRules";
import { EmptyStage, MeetingTile } from "./MeetingTile";

const PER_PAGE = 9;
const DRAG_THRESHOLD = 6;   // px: less than this is a click (swap focus), more is a drag (move the tile)

export interface StageProps {
  parts: Participant[]; nameOf: (p: Participant) => string; avatarOf?: (p: Participant) => string | null; hostIds: Set<string>;
  view?: StageView; conn?: ConnState; mirrorSelf?: boolean; hideSelf?: boolean;
  children?: ReactNode;
}

/**
 * The video stage.
 *  speaker (default, always for one-to-one): one person fills the whole area; everyone else is a small floating tile. The self view is a draggable,
 *  corner-snapping picture-in-picture; a click on any small tile swaps who is in front. A shared screen (from someone else) takes the main area.
 *  grid: the paged gallery (9 per page).
 * "Who is main" uses only what LiveKit reports (shared screen, isSpeaking); nothing is simulated.
 */
export function MeetingStage({ parts, nameOf, avatarOf, hostIds, view = "speaker", conn = "connected", mirrorSelf = true, hideSelf = false, children }: StageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [corner, setCorner] = useState<Corner>("br");
  const [big, setBig] = useState(false);
  const everRemote = useRef(false);
  const lastRemoteName = useRef<string>("");

  const tiles = parts.map((p) => ({ id: p.identity, isLocal: p.isLocal, sharingScreen: p.isScreenShareEnabled, speaking: p.isSpeaking }));
  const remotes = parts.filter((p) => !p.isLocal);
  if (remotes.length > 0) { everRemote.current = true; lastRemoteName.current = nameOf(remotes[0]); }
  const mainId = mainFocus(tiles, chosen);
  // a person you chose who has since left is forgotten, so they are not main again if they rejoin
  useEffect(() => { if (chosen && !parts.some((p) => p.identity === chosen)) setChosen(null); }, [chosen, parts]);
  const byId = (id: string | null) => parts.find((p) => p.identity === id);
  const props = (p: Participant) => ({ p, name: nameOf(p), avatarUrl: avatarOf?.(p) ?? null, isHost: hostIds.has(p.identity), mirror: mirrorSelf });
  const link = (p: Participant) => (String(p.connectionQuality) === "lost" || (conn !== "connected" && !p.isLocal) ? ("reconnecting" as const) : null);

  if (parts.length === 0) return <div className="flex flex-1 items-center justify-center text-sm text-white/60">Connecting…</div>;

  // ---------------------------------------------------------------- grid view
  if (view === "grid") {
    const visible = parts.filter((p) => !(hideSelf && p.isLocal) || parts.length === 1);
    const pages = Math.max(1, Math.ceil(visible.length / PER_PAGE));
    const cur = Math.min(page, pages - 1);
    const shownParts = visible.slice(cur * PER_PAGE, cur * PER_PAGE + PER_PAGE);
    return (
      <div ref={stageRef} className="relative flex min-h-0 flex-1 flex-col bg-black p-2 pb-24 md:p-3 md:pb-24" data-view="grid">
        <div className={`grid min-h-0 flex-1 auto-rows-fr gap-2 md:gap-3 ${gridClass(shownParts.length)} ${shownParts.length === 1 ? "mx-auto w-full max-w-5xl" : ""}`}>
          {shownParts.map((p) => <div key={p.identity} className="aspect-video min-h-0 min-w-0 md:aspect-auto"><MeetingTile {...props(p)} state={link(p)} /></div>)}
        </div>
        {pages > 1 && (
          <div className="flex items-center justify-center gap-2 pt-2 text-xs text-white/70">
            <Button size="icon" variant="ghost" className="h-7 w-7 text-white" aria-label="Previous page" disabled={cur === 0} onClick={() => setPage(cur - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <span>Page {cur + 1} of {pages}</span>
            <Button size="icon" variant="ghost" className="h-7 w-7 text-white" aria-label="Next page" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        )}
        {children}
      </div>
    );
  }

  // ---------------------------------------------------------------- speaker view
  const main = byId(mainId);
  const floating = floatingIds(tiles, mainId, hideSelf).map(byId).filter((p): p is Participant => !!p);
  const self = floating.find((p) => p.isLocal);
  const strip = floating.filter((p) => !p.isLocal);            // other people, small, along the top
  // when somebody you swapped to the front is yourself, the person you swapped away is the small tile
  const pipPerson = main && !main.isLocal ? self : floating[0];
  const stripPeople = main && !main.isLocal ? strip : floating.filter((p) => p !== pipPerson);
  const rs = main ? remoteState({ present: true, everPresent: true, cameraOn: main.isCameraEnabled, sharing: main.isScreenShareEnabled, linkLost: String(main.connectionQuality) === "lost" }) : null;
  const reconnecting = conn !== "connected" || rs === "reconnecting";

  return (
    <div ref={stageRef} className="relative min-h-0 flex-1 overflow-hidden bg-black" data-view="speaker">
      <div className="absolute inset-0" aria-label="Main video">
        {main ? <MeetingTile {...props(main)} variant="main" state={reconnecting ? "reconnecting" : null} />
          : everRemote.current
            ? <EmptyStage icon="left" title={`${lastRemoteName.current || "The other person"} left the meeting`} body="They may have lost their connection. They can come back in with the same link; you will see them here as soon as they do." />
            : <EmptyStage icon="waiting" title="Waiting for others to join" body="You're the only one here so far. Your video stays on your self view until someone arrives." />}
      </div>

      {stripPeople.length > 0 && (
        <div className="absolute inset-x-3 top-3 z-10 flex justify-center gap-2 overflow-x-auto md:inset-x-4 md:top-4" aria-label="Other participants">
          {stripPeople.map((p) => (
            <div key={p.identity} className="h-24 w-36 shrink-0"><MeetingTile {...props(p)} variant="thumb" state={link(p)} onPick={() => setChosen(p.identity)} /></div>
          ))}
        </div>
      )}

      {pipPerson && (
        <FloatingTile stageRef={stageRef} corner={corner} onCorner={setCorner} big={big} onBig={() => setBig((b) => !b)} below={stripPeople.length > 0}
          name={nameOf(pipPerson)} onSwap={() => setChosen(chosen === pipPerson.identity ? null : pipPerson.identity)}>
          <MeetingTile {...props(pipPerson)} variant="pip" state={link(pipPerson)} />
        </FloatingTile>
      )}

      {chosen && main && (
        <button type="button" onClick={() => setChosen(null)} aria-label="Unpin and go back to automatic focus"
          className="absolute bottom-24 left-3 z-10 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-xs text-white outline-none hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-primary md:bottom-28 md:left-4">
          <PinOff className="h-3.5 w-3.5" aria-hidden />Unpin
        </button>
      )}
      {children}
    </div>
  );
}

/**
 * The floating small tile: drag it anywhere and it snaps to the nearest corner; click it (or its Pin button) to put that person in front; the Expand button
 * makes it bigger; the Move button steps it to the next corner for keyboard users. It never sits under the toolbar (bottom corners are above it).
 */
function FloatingTile({ stageRef, corner, onCorner, big, onBig, below, name, onSwap, children }: {
  stageRef: React.RefObject<HTMLDivElement>; corner: Corner; onCorner: (c: Corner) => void; big: boolean; onBig: () => void; below: boolean; name: string; onSwap: () => void; children: ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-pip-control]")) return;   // its own buttons are not a drag handle
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    d.moved = true; setOffset({ x: dx, y: dy });
  };
  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    const d = drag.current; drag.current = null;
    if (!d) return;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    if (!d.moved) { onSwap(); return; }
    const stage = stageRef.current?.getBoundingClientRect(); const me = el.current?.getBoundingClientRect();
    setOffset(null);
    if (stage && me && stage.width > 0 && stage.height > 0) onCorner(nearestCorner(me.left + me.width / 2 - stage.left, me.top + me.height / 2 - stage.top, stage.width, stage.height));
  };
  const cancel = useCallback(() => { drag.current = null; setOffset(null); }, []);

  return (
    <div ref={el} role="group" aria-label={`${name} small video. Drag to move, click to show larger`}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={cancel}
      style={offset ? { transform: `translate(${offset.x}px, ${offset.y}px)`, transition: "none" } : undefined}
      className={cn("group absolute z-20 aspect-video cursor-grab touch-none select-none transition-[top,bottom,left,right,width] duration-200 active:cursor-grabbing",
        big ? "w-48 sm:w-64 md:w-80 lg:w-[22rem]" : "w-28 sm:w-40 md:w-56 lg:w-64", cornerClass(corner, below))}>
      {children}
      <div className="pointer-events-none absolute inset-x-0 top-0 hidden justify-end gap-1 p-1 opacity-100 transition-opacity sm:flex md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        <PipButton label={`Pin ${name} as main video`} onClick={onSwap}><Pin className="h-3.5 w-3.5" /></PipButton>
        <PipButton label={big ? "Make small video smaller" : "Make small video bigger"} onClick={onBig}>{big ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}</PipButton>
        <PipButton label="Move small video to the next corner" onClick={() => onCorner(NEXT_CORNER[corner])}><Move className="h-3.5 w-3.5" /></PipButton>
      </div>
    </div>
  );
}

function PipButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" data-pip-control aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-md bg-black/65 text-white outline-none hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-primary">{children}</button>
  );
}
