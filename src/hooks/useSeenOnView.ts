import { useEffect, useRef } from "react";
import { SEEN_MS } from "@/lib/feedRules";

/** Calls `onSeen` once an element has been at least half visible for a second (not merely scrolled past). */
export function useSeenOnView<T extends HTMLElement>(onSeen: () => void, enabled = true) {
  const ref = useRef<T>(null);
  const cb = useRef(onSeen); cb.current = onSeen;
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null; let fired = false;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting && e.intersectionRatio >= 0.5) { if (!timer && !fired) timer = setTimeout(() => { fired = true; cb.current(); }, SEEN_MS); }
        else if (timer) { clearTimeout(timer); timer = null; }
      }
    }, { threshold: [0, 0.5, 1] });
    io.observe(el);
    return () => { io.disconnect(); if (timer) clearTimeout(timer); };
  }, [enabled]);
  return ref;
}
