/**
 * Pure rules for the live meeting room: the session clock (from the server's start / end), the participant grid, which tile gets the spotlight.
 * Nothing here talks to the network. The server stays the authority: it decides who may join and when a session is closed.
 */

export const ROOM_OPENS_BEFORE_MS = 10 * 60_000;   // mirrors mentor_meeting_join
export const GRACE_MS = 15 * 60_000;               // mirrors mentor_meeting_join / the token lifetime: the room can still be entered this long after the scheduled end
export const REMINDER_MS = 5 * 60_000;
export const FINAL_MS = 60_000;

export type ClockPhase = "early" | "running" | "reminder" | "final" | "over" | "closing";

export interface SessionClock {
  phase: ClockPhase;
  /** ms until the scheduled end (negative once it has passed) */
  remainingMs: number;
  /** ms until the scheduled start (negative once it has started) */
  untilStartMs: number;
  /** ms past the scheduled end, 0 before it */
  overByMs: number;
  /** 0..1 of the scheduled length that has elapsed */
  progress: number;
}

/** Where "now" is relative to the scheduled window. Uses the stored timestamps, so a page refresh never restarts it. */
export function sessionClock(startsAtIso: string, endsAtIso: string, nowMs: number): SessionClock {
  const start = new Date(startsAtIso).getTime();
  const end = new Date(endsAtIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return { phase: "running", remainingMs: 0, untilStartMs: 0, overByMs: 0, progress: 0 };
  const remainingMs = end - nowMs;
  const untilStartMs = start - nowMs;
  const overByMs = Math.max(0, nowMs - end);
  const progress = Math.min(1, Math.max(0, (nowMs - start) / (end - start)));
  let phase: ClockPhase;
  if (untilStartMs > 0) phase = "early";
  else if (remainingMs > REMINDER_MS) phase = "running";
  else if (remainingMs > FINAL_MS) phase = "reminder";
  else if (remainingMs > 0) phase = "final";
  else if (overByMs <= GRACE_MS) phase = "over";
  else phase = "closing";
  return { phase, remainingMs, untilStartMs, overByMs, progress };
}

/** 65 -> "1:05", 3725 -> "1:02:05". Never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** The one-line status shown in the top bar. */
export function clockLabel(c: SessionClock): string {
  switch (c.phase) {
    case "early": return `Starts in ${formatCountdown(c.untilStartMs)}`;
    case "running": return `${formatCountdown(c.remainingMs)} left`;
    case "reminder": return `${formatCountdown(c.remainingMs)} left`;
    case "final": return `${formatCountdown(c.remainingMs)} left`;
    case "over": return `Time is up · ${formatCountdown(GRACE_MS - c.overByMs)} grace left`;
    default: return "Scheduled time is over";
  }
}

/** The notice shown once as the end approaches (null = nothing to say). */
export function clockNotice(phase: ClockPhase): { title: string; description: string } | null {
  switch (phase) {
    case "reminder": return { title: "5 minutes left", description: "Start wrapping up. The session is scheduled to end soon." };
    case "final": return { title: "1 minute left", description: "The scheduled time is almost over." };
    case "over": return { title: "Scheduled time is over", description: "You can finish your thought. The host closes the meeting; the room stays open for a short grace period." };
    default: return null;
  }
}

// ------------------------------------------------------------------------------------------------ layout
/** Tailwind classes for the participant grid (literal strings so Tailwind can see them). */
export function gridClass(count: number): string {
  if (count <= 1) return "grid-cols-1";
  if (count === 2) return "grid-cols-1 md:grid-cols-2";
  if (count <= 4) return "grid-cols-1 sm:grid-cols-2";
  if (count <= 6) return "grid-cols-2 lg:grid-cols-3";
  if (count <= 9) return "grid-cols-2 md:grid-cols-3";
  return "grid-cols-2 md:grid-cols-3 xl:grid-cols-4";
}

export interface TileLike { id: string; isLocal: boolean; sharingScreen: boolean; speaking: boolean }

/**
 * Which tile is the main one when the room is in "spotlight" mode (a screen is being shared, or a narrow phone screen):
 * the shared screen first, then whoever is speaking (never yourself if someone else is here), then the first other person, then you.
 */
export function spotlightId(tiles: TileLike[]): string | null {
  if (tiles.length === 0) return null;
  const sharer = tiles.find((t) => t.sharingScreen);
  if (sharer) return sharer.id;
  const speaker = tiles.find((t) => t.speaking && !t.isLocal);
  if (speaker) return speaker.id;
  const other = tiles.find((t) => !t.isLocal);
  return (other ?? tiles[0]).id;
}

/** Titles for the participant-count chip. */
export function participantLabel(n: number): string { return n === 1 ? "1 person" : `${n} people`; }

export type ConnState = "connected" | "reconnecting" | "disconnected";
export function connectionLabel(s: ConnState): string {
  return s === "connected" ? "Connected" : s === "reconnecting" ? "Reconnecting…" : "Disconnected";
}
