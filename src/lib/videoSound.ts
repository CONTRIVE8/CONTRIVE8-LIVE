import { useSyncExternalStore } from "react";

/**
 * One sound setting for every video in Home and SeedShorts. Videos start WITH sound, and what the person chooses (mute / unmute)
 * carries over to the next video, like Reels.
 *
 * Browsers refuse to play sound until the person has touched the page once (for example right after opening it from a link). When
 * that happens the video plays silently instead of staying black, and the sound is switched on at the person's first tap, click or
 * key press, unless they have already chosen mute themselves.
 */
let muted = false;
let chosenByPerson = false;
let waitingForGesture = false;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export const getMuted = () => muted;
export const subscribeMuted = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** `byPerson` is true for a tap on a mute button. */
export function setMuted(next: boolean, byPerson = true) {
  if (byPerson) { chosenByPerson = true; waitingForGesture = false; }
  if (muted === next) return;
  muted = next;
  emit();
}

const GESTURES = ["pointerdown", "keydown", "touchstart"] as const;
function onGesture() {
  for (const g of GESTURES) document.removeEventListener(g, onGesture, true);
  if (waitingForGesture && !chosenByPerson) { waitingForGesture = false; setMuted(false, false); }
}
function waitForGesture() {
  if (waitingForGesture || typeof document === "undefined") return;
  waitingForGesture = true;
  for (const g of GESTURES) document.addEventListener(g, onGesture, true);
}

/** Plays a video with the shared sound setting. If the browser refuses sound, it plays silently and unmutes at the first tap. Returns whether it is playing. */
export async function playWithPreferredSound(video: HTMLVideoElement): Promise<boolean> {
  video.muted = muted;
  try { await video.play(); return true; } catch { /* fall through */ }
  if (video.muted) return false;           // it was already silent: the refusal is not about sound
  video.muted = true;
  try {
    await video.play();
    muted = true; waitForGesture(); emit();  // show the muted state; the first tap turns the sound back on
    return true;
  } catch { video.muted = muted; return false; }
}

export function useMuted(): [boolean, (next: boolean) => void] {
  const value = useSyncExternalStore(subscribeMuted, getMuted, () => false);
  return [value, (next: boolean) => setMuted(next, true)];
}

/** For tests only. */
export function resetSoundForTests() { muted = false; chosenByPerson = false; waitingForGesture = false; listeners.clear(); }
