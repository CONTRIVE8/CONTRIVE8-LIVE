import { useEffect, useRef } from "react";

interface Options {
  /** the scrolling element the items live in */
  root: React.RefObject<HTMLElement | null>;
  /** how much of an item must be inside the list before it counts as seen (0-1) */
  threshold?: number;
  /** how long it must stay that visible, so fast scrolling past an item does not read it */
  dwellMs?: number;
  /** several seen items are reported together */
  batchMs?: number;
  /** a change here means the set of items may have changed */
  version: unknown;
  onSeen: (ids: string[]) => void;
}

/**
 * Reports which items (elements with data-seen-id) the person has actually looked at: at least `threshold` of the item inside the
 * scrolling list, for `dwellMs`, while the tab is visible. Nothing is reported just because the list opened. Items that scroll out of
 * view before the dwell time are forgotten; unmounting cancels everything.
 */
export function useSeenTracker({ root, threshold = 0.75, dwellMs = 1200, batchMs = 300, version, onSeen }: Options) {
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  const observerRef = useRef<IntersectionObserver | null>(null);
  const watched = useRef(new Set<Element>());
  const dwell = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const reported = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const flushTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const flush = () => {
      flushTimer.current = undefined;
      const ids = [...pending.current];
      pending.current.clear();
      if (ids.length) onSeenRef.current(ids);
    };
    observerRef.current = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.seenId;
        if (!id) continue;
        if (e.isIntersecting && e.intersectionRatio >= threshold) {
          if (reported.current.has(id) || dwell.current.has(id)) continue;
          dwell.current.set(id, setTimeout(() => {
            dwell.current.delete(id);
            if (document.visibilityState !== "visible") return;
            reported.current.add(id);
            pending.current.add(id);
            if (!flushTimer.current) flushTimer.current = setTimeout(flush, batchMs);
          }, dwellMs));
        } else {
          const t = dwell.current.get(id);
          if (t) { clearTimeout(t); dwell.current.delete(id); }
        }
      }
    }, { root: el, threshold: [0, threshold, 1] });
    const obs = observerRef.current;
    const w = watched.current;
    const d = dwell.current;
    const queue = pending.current;
    return () => {
      obs.disconnect();
      w.clear();
      d.forEach((t) => clearTimeout(t));
      d.clear();
      if (flushTimer.current) clearTimeout(flushTimer.current);
      flushTimer.current = undefined;
      queue.clear(); // anything not yet reported stays unread
    };
  }, [root, threshold, dwellMs, batchMs]);

  // keep the observed set in step with what is on screen
  useEffect(() => {
    const el = root.current; const obs = observerRef.current;
    if (!el || !obs) return;
    const now = new Set(Array.from(el.querySelectorAll("[data-seen-id]")));
    now.forEach((n) => { if (!watched.current.has(n)) { obs.observe(n); watched.current.add(n); } });
    watched.current.forEach((n) => { if (!now.has(n)) { obs.unobserve(n); watched.current.delete(n); const id = (n as HTMLElement).dataset.seenId; const t = id ? dwell.current.get(id) : undefined; if (t) { clearTimeout(t); dwell.current.delete(id!); } } });
  }, [root, version]);
}
