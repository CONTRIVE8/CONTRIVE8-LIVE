// Pure rules for the speaker-focused meeting layout. No React, no LiveKit: easy to test, and the room only wires them to real participants.

export type Corner = "br" | "bl" | "tr" | "tl";
export type StageView = "speaker" | "grid";

/** The corner of the stage a dropped self-view tile snaps to: the one nearest the tile's centre. */
export function nearestCorner(centerX: number, centerY: number, width: number, height: number): Corner {
  const right = centerX >= width / 2;
  const bottom = centerY >= height / 2;
  return bottom ? (right ? "br" : "bl") : (right ? "tr" : "tl");
}

/** Tailwind classes that pin the tile to a corner. The bottom corners sit above the floating toolbar so it never covers the tile; with a strip of other people along the top, the top corners sit below it. */
export function cornerClass(c: Corner, stripBelowHeader = false): string {
  const top = stripBelowHeader ? "top-28" : "top-3";
  switch (c) {
    case "br": return "bottom-24 right-3 md:bottom-28 md:right-4";
    case "bl": return "bottom-24 left-3 md:bottom-28 md:left-4";
    case "tr": return `${top} right-3 md:right-4`;
    default: return `${top} left-3 md:left-4`;
  }
}

export interface FocusTile { id: string; isLocal: boolean; sharingScreen: boolean; speaking: boolean }

/**
 * Who fills the screen. A person you chose (swap / pin) always wins while they are still here; otherwise a shared screen, then whoever LiveKit
 * reports as speaking (never yourself when someone else is here), then the first other person. Alone, the main area is a waiting state (null).
 */
export function mainFocus(tiles: FocusTile[], chosen: string | null): string | null {
  if (chosen && tiles.some((t) => t.id === chosen)) return chosen;
  const sharer = tiles.find((t) => t.sharingScreen && !t.isLocal);   // your own shared screen is not shown back to you (that would mirror itself)
  if (sharer) return sharer.id;
  const others = tiles.filter((t) => !t.isLocal);
  if (others.length === 0) return null;
  return (others.find((t) => t.speaking) ?? others[0]).id;
}

/** The people shown as small floating tiles: everyone except the main one. Yourself is always one of them (the self view), unless hidden. */
export function floatingIds(tiles: FocusTile[], main: string | null, hideSelf: boolean): string[] {
  return tiles.filter((t) => t.id !== main && !(hideSelf && t.isLocal)).map((t) => t.id);
}

// ------------------------------------------------------------------------------------------------ reactions
export const REACTIONS = ["👍", "👏", "❤️", "😂", "🎉", "🙌"] as const;
export type Reaction = (typeof REACTIONS)[number];
export const REACTION_TOPIC = "reaction";
export const REACTION_MIN_GAP_MS = 800;           // one reaction per person per 0.8 s: a held-down button cannot flood the room
export const isReaction = (x: unknown): x is Reaction => typeof x === "string" && (REACTIONS as readonly string[]).includes(x);

export function encodeReaction(r: Reaction): Uint8Array { return new TextEncoder().encode(JSON.stringify({ r })); }
/** Only the fixed emoji list is accepted from the network; anything else (wrong shape, other text, huge payload) is ignored. */
export function decodeReaction(data: Uint8Array): Reaction | null {
  if (data.byteLength > 64) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(data)) as { r?: unknown };
    return isReaction(v?.r) ? v.r : null;
  } catch { return null; }
}

// ------------------------------------------------------------------------------------------------ remote state
export type RemoteState = "waiting" | "live" | "camera_off" | "left" | "reconnecting";
/**
 * What the main area should say about the person in it. "reconnecting" is only claimed when LiveKit itself reports the link to that person (or to us) as lost.
 * "left" means somebody who was here has gone. Never a guess about their network.
 */
export function remoteState(o: { present: boolean; everPresent: boolean; cameraOn: boolean; sharing: boolean; linkLost: boolean }): RemoteState {
  if (!o.present) return o.everPresent ? "left" : "waiting";
  if (o.linkLost) return "reconnecting";
  return o.cameraOn || o.sharing ? "live" : "camera_off";
}

/** The next corner when the self view is moved with its button instead of by dragging (keyboard and screen-reader users). */
export const NEXT_CORNER: Record<Corner, Corner> = { br: "bl", bl: "tl", tl: "tr", tr: "br" };
