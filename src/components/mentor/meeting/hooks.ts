import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Room } from "livekit-client";
import { REACTION_MIN_GAP_MS, REACTION_TOPIC, decodeReaction, encodeReaction, type Reaction } from "@/lib/meetingLayout";
import { clockNotice, sessionClock, type ClockPhase, type SessionClock } from "@/lib/meetingRules";

/** Re-reads the clock every second from the server's start / end (so refreshing the page never restarts it). Calls onNotice ONCE per cue phase. */
export function useSessionClock(startsAt: string, endsAt: string, onNotice?: (n: { title: string; description: string }, phase: ClockPhase) => void, enabled = true): SessionClock {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const t = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, []);
  const clock = sessionClock(startsAt, endsAt, now);
  const said = useRef<Set<ClockPhase>>(new Set());
  const cb = useRef(onNotice); cb.current = onNotice;
  useEffect(() => {
    if (!enabled) return;   // nothing is announced (or used up) before the person is actually in the room
    const n = clockNotice(clock.phase);
    // joining already inside the final minutes says only the cue for where the clock is now, not the earlier ones
    if (n && !said.current.has(clock.phase)) { said.current.add(clock.phase); cb.current?.(n, clock.phase); }
  }, [clock.phase, enabled]);
  return clock;
}

/** The browser Fullscreen API on one element. `supported` is false where the browser (e.g. iPhone Safari) offers none; `active` follows the REAL state, including Esc. */
export function useFullscreen(ref: RefObject<HTMLElement>) {
  const supported = typeof document !== "undefined" && !!document.fullscreenEnabled;
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!supported) return;
    const on = () => setActive(document.fullscreenElement != null && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, [supported, ref]);
  const toggle = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await ref.current?.requestFullscreen();
    } catch { /* refused (no user gesture, or blocked): the button state simply stays as the browser reports it */ }
  }, [ref]);
  return { supported, active, toggle };
}

/** True below Tailwind's md breakpoint. */
export function useNarrowScreen(): boolean {
  const q = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(() => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(q).matches : false));
  useEffect(() => {
    if (!window.matchMedia) return;
    const m = window.matchMedia(q); const on = () => setNarrow(m.matches);
    on(); m.addEventListener?.("change", on);
    return () => m.removeEventListener?.("change", on);
  }, []);
  return narrow;
}

export interface FloatingReaction { key: number; emoji: Reaction; who: string; mine: boolean }

/**
 * Reactions over the SAME LiveKit connection (its data channel, topic "reaction"); no second service. Only the fixed emoji list is accepted,
 * people are rate-limited to one per 0.8 s, and each reaction disappears after a few seconds. Clients that don't know the topic simply ignore it.
 */
export function useReactions(room: Room | null, nameOf: (identity: string) => string) {
  const [items, setItems] = useState<FloatingReaction[]>([]);
  const seq = useRef(0);
  const lastSent = useRef(0);
  const lastFrom = useRef(new Map<string, number>());
  const names = useRef(nameOf); names.current = nameOf;

  const push = useCallback((emoji: Reaction, who: string, mine: boolean) => {
    const key = ++seq.current;
    setItems((cur) => [...cur.slice(-11), { key, emoji, who, mine }]);
    setTimeout(() => setItems((cur) => cur.filter((x) => x.key !== key)), 3500);
  }, []);

  useEffect(() => {
    if (!room) return;
    let off = () => {};
    let dead = false;
    void import("livekit-client").then((lk) => {
      if (dead) return;
      const onData = (payload: Uint8Array, participant?: { identity: string; isLocal?: boolean }, _kind?: unknown, topic?: string) => {
        if (topic !== REACTION_TOPIC || !participant || participant.isLocal) return;
        const emoji = decodeReaction(payload);
        if (!emoji) return;
        const now = Date.now(); const prev = lastFrom.current.get(participant.identity) ?? 0;
        if (now - prev < REACTION_MIN_GAP_MS) return;
        lastFrom.current.set(participant.identity, now);
        push(emoji, names.current(participant.identity), false);
      };
      room.on(lk.RoomEvent.DataReceived, onData);
      off = () => { room.off(lk.RoomEvent.DataReceived, onData); };
    });
    return () => { dead = true; off(); };
  }, [room, push]);

  const send = useCallback(async (emoji: Reaction): Promise<boolean> => {
    const now = Date.now();
    if (!room || now - lastSent.current < REACTION_MIN_GAP_MS) return false;
    lastSent.current = now;
    push(emoji, "You", true);
    try { await room.localParticipant.publishData(encodeReaction(emoji), { reliable: true, topic: REACTION_TOPIC }); return true; }
    catch { return false; }   // the sender still sees their own; others just don't get this one
  }, [room, push]);

  return { items, send };
}
