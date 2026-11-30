import { useEffect, useState } from "react";
import { CalendarCheck, Copy, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { WEEKDAYS, sortRules, validateRules, type AvailabilityRule } from "@/lib/mentorPlatform";
import { MAX_RANGES_PER_DAY, WEEK_ORDER, WORKDAYS, addRange, copyDay, removeRange, rulesForDay, sameHours, sameRules, setDayOn, updateRange } from "@/lib/weeklySchedule";

/**
 * Plan the whole week once. Every day has its own switch and its own time ranges, and the schedule repeats every week
 * until the mentor changes it. This only edits the weekly hours; the Available/Unavailable status is a separate setting.
 */
export function WeeklyScheduleEditor({ initial, saving, onSave, timeZone }: {
  initial: AvailabilityRule[]; saving: boolean; onSave: (rules: AvailabilityRule[]) => void; timeZone: string;
}) {
  const [rules, setRules] = useState<AvailabilityRule[]>(sortRules(initial));
  useEffect(() => setRules(sortRules(initial)), [initial]);
  const error = validateRules(rules);
  const dirty = !sameRules(rules, initial);
  const openDays = WEEK_ORDER.filter((d) => rulesForDay(rules, d).length > 0).length;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Set your hours for the whole week once. They repeat every week in {timeZone} until you change them, so there is nothing to reset each day.
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick schedules">
        <Button type="button" size="sm" variant="outline" onClick={() => setRules(sameHours(WORKDAYS))}>Weekdays 09:00–17:00</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setRules(sameHours(WEEK_ORDER))}>Every day 09:00–17:00</Button>
        <Button type="button" size="sm" variant="ghost" disabled={rules.length === 0} onClick={() => setRules([])}>Clear week</Button>
      </div>

      <ul className="divide-y rounded-lg border" aria-label="Weekly schedule">
        {WEEK_ORDER.map((day) => {
          const mine = rulesForDay(rules, day);
          const on = mine.length > 0;
          return (
            <li key={day} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:gap-4" data-testid={`day-${day}`}>
              <div className="flex w-full items-center gap-3 sm:w-44 sm:pt-2">
                <Switch checked={on} onCheckedChange={(c) => setRules((x) => setDayOn(x, day, c))} aria-label={`${WEEKDAYS[day]} available`} />
                <span className={on ? "font-medium" : "text-muted-foreground"}>{WEEKDAYS[day]}</span>
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                {!on && <p className="text-sm text-muted-foreground sm:pt-2">Not taking bookings</p>}
                {mine.map((r, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2">
                    <Input type="time" className="w-32" value={r.start} aria-label={`${WEEKDAYS[day]} range ${i + 1} from`} onChange={(e) => setRules((x) => updateRange(x, day, i, { start: e.target.value }))} />
                    <span className="text-muted-foreground">to</span>
                    <Input type="time" className="w-32" value={r.end === "24:00" ? "23:59" : r.end} aria-label={`${WEEKDAYS[day]} range ${i + 1} to`} onChange={(e) => setRules((x) => updateRange(x, day, i, { end: e.target.value }))} />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${WEEKDAYS[day]} range ${i + 1}`} onClick={() => setRules((x) => removeRange(x, day, i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                ))}
              </div>
              {on && (
                <div className="flex flex-wrap gap-1 sm:pt-1">
                  <Button type="button" size="sm" variant="ghost" disabled={mine.length >= MAX_RANGES_PER_DAY || rules.length >= 28} aria-label={`Add a time range on ${WEEKDAYS[day]}`} onClick={() => setRules((x) => addRange(x, day))}><Plus className="mr-1 h-3.5 w-3.5" />Add range</Button>
                  <Button type="button" size="sm" variant="ghost" aria-label={`Copy ${WEEKDAYS[day]} hours to every other day`} onClick={() => setRules((x) => copyDay(x, day, WEEK_ORDER))}><Copy className="mr-1 h-3.5 w-3.5" />Copy to all days</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {rules.length === 0 && <p className="text-sm text-muted-foreground">No hours set, so nobody can book you directly.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!!error || saving || !dirty} onClick={() => onSave(sortRules(rules))}>
          {saving ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CalendarCheck className="mr-1 h-4 w-4" />}Save week
        </Button>
        <span className="text-xs text-muted-foreground" aria-live="polite">{dirty ? "You have unsaved changes." : `${openDays} of 7 days open.`}</span>
      </div>
    </div>
  );
}
