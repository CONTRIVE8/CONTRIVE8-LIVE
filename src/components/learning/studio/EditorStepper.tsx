import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export const STEPS = ["Type", "Details", "Content", "Settings", "Preview", "Publish"] as const;

/** The six wizard steps. A step is clickable once the item exists (or for steps 1 and 2 before that). */
export function EditorStepper({ step, onGo, canGo, maxReached }: { step: number; onGo: (n: number) => void; canGo: (n: number) => boolean; maxReached: number }) {
  return (
    <nav aria-label="Editor steps">
      <ol className="flex gap-1 overflow-x-auto pb-1 sm:gap-2">
        {STEPS.map((label, i) => {
          const n = i + 1;
          const current = n === step;
          const done = n < maxReached && !current;
          const ok = canGo(n);
          return (
            <li key={label} className="min-w-0 flex-1">
              <button
                type="button"
                disabled={!ok}
                aria-current={current ? "step" : undefined}
                onClick={() => onGo(n)}
                className={cn(
                  "flex w-full min-w-[3.25rem] flex-col items-center gap-1 rounded-lg px-1 py-2 text-xs transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring sm:flex-row sm:justify-center sm:gap-2 sm:px-3 sm:text-sm",
                  current ? "bg-primary/10 font-semibold text-primary" : ok ? "text-muted-foreground hover:bg-muted" : "cursor-not-allowed text-muted-foreground/50",
                )}
              >
                <span className={cn("flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold", current ? "border-primary bg-primary text-primary-foreground" : done ? "border-success bg-success/10 text-success" : "border-border")}>
                  {done ? <Check className="h-3.5 w-3.5" aria-hidden /> : n}
                </span>
                <span className="truncate">{label}<span className="sr-only">{done ? " (visited)" : ""}</span></span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
