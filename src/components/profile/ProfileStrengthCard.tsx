import { Camera, Pencil, Trophy, UserPlus } from "lucide-react";
import { Link } from "react-router-dom";
import type { Strength, StrengthAction, StrengthItem } from "@/lib/profileStrength";

const ICON: Record<StrengthAction, typeof Camera> = { photo: Camera, edit: Pencil, about: Trophy, people: UserPlus };
const ROW = "flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Owner-only completeness checklist. Shows the next few steps; the page hides this card once everything is done. */
export function ProfileStrengthCard({ strength, onAction }: { strength: Strength; onAction: (action: StrengthAction, target?: string) => void }) {
  const row = (step: StrengthItem) => {
    const Icon = ICON[step.action];
    const inner = (<><Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1">{step.label}</span>{" "}<span className="shrink-0 text-xs text-muted-foreground">+{step.weight}%</span></>);
    return step.action === "people"
      ? <Link to="/dashboard/search" className={ROW}>{inner}</Link>
      : <button type="button" className={ROW} onClick={() => onAction(step.action, step.target)}>{inner}</button>;
  };
  return (
    <section aria-labelledby="profile-strength-title" className="rounded-lg border border-border/60 bg-card/60 p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="profile-strength-title" className="text-sm font-semibold">Profile strength</h2>
        <span className="text-xs text-muted-foreground">{strength.level}</span>
      </div>
      <div role="progressbar" aria-labelledby="profile-strength-title" aria-valuemin={0} aria-valuemax={100} aria-valuenow={strength.score} aria-valuetext={`${strength.score}% complete, ${strength.level}`}
        className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${strength.score}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">{strength.score}% complete</p>
      {strength.complete && <p className="mt-3 rounded-lg bg-muted/60 p-3 text-sm">Your profile is complete. Nothing left to improve.</p>}
      {strength.next.length > 0 && (
        <>
          <p className="mt-3 text-xs font-medium text-muted-foreground">Next steps</p>
          <ul className="mt-1 space-y-0.5">{strength.next.map((s) => <li key={s.key}>{row(s)}</li>)}</ul>
        </>
      )}
      <p className="mt-3 text-xs text-muted-foreground">This checklist is private to you.</p>
    </section>
  );
}
