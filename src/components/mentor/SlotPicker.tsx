import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, MessageSquare, CalendarOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAvailableSlots } from "@/hooks/useMentorPlatform";
import { SLOT_REASON_TEXT, friendlyError, WEEKDAYS, dayKey, formatTimeOnly, groupSlotsByDay, monthGrid, monthRange, myTimeZone, toDateInput } from "@/lib/mentorPlatform";

const MONTH = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

/**
 * Real, bookable times from the server (already minus the mentor's other sessions, notice period, breaks and buffers).
 * A month calendar where only days that have a free time can be chosen, then that day's times in YOUR time zone.
 * When there is nothing to pick, it says why (the server names the reason) and offers a message instead of a dead control.
 */
export function SlotPicker({ mentorId, duration, value, onChange, onMessageMentor }: {
  mentorId: string; duration: number; value: string | null; onChange: (iso: string | null) => void; onMessageMentor?: () => void;
}) {
  const tz = myTimeZone();
  const today = new Date();
  const [cursor, setCursor] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const [day, setDay] = useState<string | null>(null);
  const { from, to } = useMemo(() => monthRange(cursor.y, cursor.m), [cursor]);
  const q = useAvailableSlots(mentorId, from, to, duration);
  const byDay = useMemo(() => new Map(groupSlotsByDay(q.data?.slots ?? [], tz).map((d) => [d.day, d.slots])), [q.data, tz]);
  const todayKey = toDateInput(today);
  const weeks = useMemo(() => monthGrid(cursor.y, cursor.m), [cursor]);
  const horizon = q.data?.booking_window_days ?? 60;
  const lastBookable = useMemo(() => { const d = new Date(); d.setDate(d.getDate() + horizon + 1); return d; }, [horizon]);
  const atEnd = new Date(cursor.y, cursor.m + 1, 1) > lastBookable;
  const atStart = cursor.y === today.getFullYear() && cursor.m === today.getMonth();

  // open on the first day that has a free time, and drop a selection the server no longer offers (taken, or the length changed)
  useEffect(() => {
    if (!q.data) return;
    if (day && !byDay.has(day)) setDay(null);
    if (!day) { const first = [...byDay.keys()].sort().find((k) => k >= todayKey); if (first) setDay(first); }
    if (value && !q.data.slots.includes(value)) onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.data]);

  const daySlots = day ? byDay.get(day) ?? [] : [];
  const reason = q.data && !q.data.bookable ? q.data.reason : q.data?.reason === "no_hours" ? "no_hours" : null;
  const blocked = reason && reason !== "none_in_range";
  const mentorTz = q.data?.timezone;

  return (
    <div className="space-y-3" data-testid="slot-picker">
      <p className="text-xs text-muted-foreground">Times are shown in your time zone ({tz}).{mentorTz && mentorTz !== tz ? ` The mentor works in ${mentorTz}.` : ""}</p>
      {q.isLoading && <Skeleton className="h-56 w-full" />}
      {q.isError && <p role="alert" className="text-sm text-destructive">Couldn't load times{q.error ? `: ${friendlyError(q.error)}` : "."} <button type="button" className="underline" onClick={() => q.refetch()}>Retry</button></p>}

      {blocked && (
        <div role="status" className="rounded-lg border border-border bg-muted/30 p-4 text-sm">
          <p className="flex items-center gap-2 font-medium"><CalendarOff className="h-4 w-4" />{SLOT_REASON_TEXT[reason].title}</p>
          <p className="mt-1 text-muted-foreground">{SLOT_REASON_TEXT[reason].body}</p>
          {onMessageMentor && reason !== "own" && <Button type="button" size="sm" variant="outline" className="mt-3" onClick={onMessageMentor}><MessageSquare className="mr-1 h-4 w-4" />Message mentor</Button>}
        </div>
      )}

      {q.data && !blocked && (
        <>
          <div className="rounded-lg border border-border p-3">
            <div className="mb-2 flex items-center justify-between">
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={atStart} onClick={() => setCursor((c) => (c.m === 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m: c.m - 1 }))} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
              <span className="text-sm font-medium" aria-live="polite">{MONTH.format(new Date(cursor.y, cursor.m, 1))}</span>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8" disabled={atEnd} onClick={() => setCursor((c) => (c.m === 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m: c.m + 1 }))} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted-foreground">{WEEKDAYS.map((w) => <span key={w}>{w.slice(0, 2)}</span>)}</div>
            <div className="mt-1 grid grid-cols-7 gap-1" role="grid" aria-label="Choose a date">
              {weeks.flat().map((d, i) => {
                if (!d) return <span key={`e${i}`} />;
                const k = toDateInput(d);
                const n = byDay.get(k)?.length ?? 0;
                const past = k < todayKey;
                const selected = day === k;
                return (
                  <button key={k} type="button" disabled={n === 0}
                    aria-label={`${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(d)}${n ? `, ${n} time${n === 1 ? "" : "s"} available` : past ? ", past" : ", no times"}`}
                    aria-pressed={selected}
                    onClick={() => { setDay(k); if (value && dayKey(value, tz) !== k) onChange(null); }}
                    className={`relative flex h-9 items-center justify-center rounded-md text-sm transition-colors ${selected ? "bg-primary text-primary-foreground" : n ? "bg-primary/10 font-medium text-foreground hover:bg-primary/20" : "text-muted-foreground/40"} disabled:cursor-not-allowed`}>
                    {d.getDate()}
                    {n > 0 && !selected && <span className="absolute bottom-1 h-1 w-1 rounded-full bg-primary" />}
                  </button>
                );
              })}
            </div>
          </div>

          {byDay.size === 0 && (
            <div role="status" className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
              {SLOT_REASON_TEXT.none_in_range.body}
              {onMessageMentor && <Button type="button" size="sm" variant="outline" className="ml-2" onClick={onMessageMentor}><MessageSquare className="mr-1 h-4 w-4" />Message mentor</Button>}
            </div>
          )}

          {day && daySlots.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium">{new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: tz }).format(new Date(daySlots[0]))}</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Available times">
                {daySlots.map((s) => (
                  <Button key={s} type="button" size="sm" variant={value === s ? "default" : "outline"} onClick={() => onChange(s)} aria-pressed={value === s}
                    title={mentorTz && mentorTz !== tz ? `${formatTimeOnly(s, mentorTz)} ${mentorTz}` : undefined}>{formatTimeOnly(s, tz)}</Button>
                ))}
              </div>
            </div>
          )}
          {!day && byDay.size > 0 && <p className="text-sm text-muted-foreground">Choose a highlighted date to see its times.</p>}
        </>
      )}
    </div>
  );
}
