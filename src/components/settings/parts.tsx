import { Check, Loader2 } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** One labelled on/off row. Saves the moment it is flipped. */
export function SettingSwitch({ id, label, hint, checked, onChange, disabled }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 p-4 rounded-md bg-secondary/30 hover:bg-secondary/50 transition-colors">
      <div className="space-y-0.5 min-w-0">
        <Label htmlFor={id} className="text-base font-medium">{label}</Label>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

/** "Saving…" / "Saved" next to a section title, announced politely to screen readers. */
export function SaveIndicator({ saving, saved }: { saving: boolean; saved: boolean }) {
  return (
    <span role="status" aria-live="polite" className="text-xs text-muted-foreground inline-flex items-center gap-1 min-h-4">
      {saving ? <><Loader2 className="h-3 w-3 animate-spin" />Saving…</> : saved ? <><Check className="h-3 w-3 text-success" />Saved</> : null}
    </span>
  );
}

/** Shown when settings couldn't be loaded, instead of silently showing defaults that aren't really saved. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm">
      We couldn't load your settings. <button className="underline font-medium" onClick={onRetry}>Try again</button>
    </div>
  );
}
