import { useState } from "react";
import { Star } from "lucide-react";
import { RATING_LABELS } from "@/lib/platformFeedback";
import { cn } from "@/lib/utils";

/** An accessible 1-5 star control: a radio group with arrow-key support and a spoken label for every value. */
export function StarRating({ value, onChange, disabled, labelledBy }: { value: number; onChange: (n: number) => void; disabled?: boolean; labelledBy?: string }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const move = (e: React.KeyboardEvent, n: number) => {
    if (disabled) return;
    let next = n;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(5, n + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(1, n - 1);
    else return;
    e.preventDefault();
    onChange(next);
    (e.currentTarget.parentElement?.querySelector(`[data-star="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div>
      <div role="radiogroup" aria-labelledby={labelledBy} className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n} type="button" role="radio" data-star={n} aria-checked={value === n} aria-label={`${n}: ${RATING_LABELS[n]}`} disabled={disabled}
            tabIndex={value === n || (value === 0 && n === 1) ? 0 : -1}
            onClick={() => onChange(n)} onMouseEnter={() => setHover(n)} onFocus={() => setHover(0)} onKeyDown={(e) => move(e, n)}
            className="rounded-md p-1 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <Star className={cn("h-9 w-9 transition-colors", n <= shown ? "fill-warning text-warning" : "text-muted-foreground/40")} aria-hidden />
          </button>
        ))}
      </div>
      <p className="mt-1 h-5 text-sm text-muted-foreground" aria-live="polite">{shown ? `${shown}: ${RATING_LABELS[shown]}` : "Select a rating"}</p>
    </div>
  );
}
