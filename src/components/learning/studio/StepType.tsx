import { Lock } from "lucide-react";
import { TypeIcon, typeGradient } from "@/components/learning/TypeIcon";
import { LEARNING_TYPES, type LearningType } from "@/lib/learning";
import { cn } from "@/lib/utils";

/** Step 1: what kind of content. The type is chosen once; the database does not allow changing it later. */
export function StepType({ value, onChange, locked }: { value: LearningType; onChange: (t: LearningType) => void; locked: boolean }) {
  return (
    <div className="space-y-4">
      {locked && (
        <p className="flex items-center gap-2 rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground"><Lock className="h-4 w-4 shrink-0" aria-hidden />The type is locked once the draft is saved. To use a different type, create a new item.</p>
      )}
      <div role="radiogroup" aria-label="Content type" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LEARNING_TYPES.map((t) => {
          const selected = t.value === value;
          return (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={locked && !selected}
              onClick={() => !locked && onChange(t.value)}
              className={cn(
                "relative flex items-start gap-3 overflow-hidden rounded-md border bg-card p-4 text-left transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
                selected ? "border-primary ring-2 ring-primary/30" : "border-border/60 hover:border-primary/40",
                locked && !selected && "cursor-not-allowed opacity-40",
              )}
            >
              <span className={cn("pointer-events-none absolute inset-0 ", typeGradient(t.value))} aria-hidden />
              <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-background/80"><TypeIcon type={t.value} className="h-5 w-5" /></span>
              <span className="relative min-w-0">
                <span className="block text-sm font-semibold">{t.label}</span>
                <span className="block text-xs text-muted-foreground">{t.blurb}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
