import type { FloatingReaction } from "./hooks";

/** Emoji that float up from the bottom-left for a few seconds, with the sender's name. Decorative: announced politely once for screen readers. */
export function ReactionLayer({ items }: { items: FloatingReaction[] }) {
  return (
    <div className="pointer-events-none absolute bottom-24 left-3 z-30 flex w-44 flex-col-reverse gap-1.5 md:bottom-28 md:left-4" aria-live="polite" aria-label="Reaction feed">
      {items.map((r) => (
        <div key={r.key} className="meeting-reaction flex items-center gap-2 self-start rounded-full bg-black/70 py-1 pl-2 pr-3 text-xs text-white shadow-lg animate-in fade-in slide-in-from-bottom-2">
          <span className="text-2xl leading-none" aria-hidden>{r.emoji}</span>
          <span className="truncate"><span className="sr-only">Reaction {r.emoji} from </span>{r.mine ? "You" : r.who}</span>
        </div>
      ))}
    </div>
  );
}
