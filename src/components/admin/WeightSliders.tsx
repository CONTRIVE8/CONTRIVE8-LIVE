import { Slider } from "@/components/ui/slider";
import { checkWeights, weightShare } from "@/lib/adminUtils";

/** Sliders for a set of 0-100 weights. Shows the total and the share each weight really carries (scores divide by the total). */
export function WeightSliders({ weights, onChange, disabled }: { weights: Record<string, number>; onChange: (w: Record<string, number>) => void; disabled?: boolean }) {
  const check = checkWeights(weights);
  return (
    <div className="space-y-5">
      {Object.keys(weights).map((k) => (
        <div key={k} className="space-y-2">
          <div className="flex justify-between text-sm">
            <label htmlFor={`w-${k}`} className="capitalize text-foreground">{k}</label>
            <span className="text-muted-foreground tabular-nums">{weights[k]}{check.ok ? ` · ${weightShare(weights[k], check.total)}% of the score` : ""}</span>
          </div>
          <Slider id={`w-${k}`} aria-label={`${k} weight`} value={[weights[k]]} disabled={disabled} onValueChange={([v]) => onChange({ ...weights, [k]: v })} max={100} step={5} />
        </div>
      ))}
      <p className={`text-xs ${check.ok ? "text-muted-foreground" : "text-destructive"}`} role={check.ok ? undefined : "alert"}>
        {check.ok ? `Total ${check.total}. The weights are divided by their total, so they do not need to add up to 100.` : check.error}
      </p>
    </div>
  );
}
