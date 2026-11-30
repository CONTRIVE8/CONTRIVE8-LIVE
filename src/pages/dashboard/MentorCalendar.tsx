import { WeeklyScheduleEditor } from "@/components/mentor/WeeklyScheduleEditor";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarClock, ChevronLeft, ChevronRight, Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  useAddOverride, useAvailability, useHostedSessions, useMentorLiveSync, useOverrides, useRemoveOverride, useSaveAvailability, useSaveMentorSettings, type MentorSettings,
} from "@/hooks/useMentorPlatform";
import { QueryState, SessionStatusBadge } from "@/components/mentor/MentorUi";
import { AvailabilityStatusCard } from "@/components/mentor/AvailabilityStatusCard";
import {
  WEEKDAYS, dayKey, defaultDuration, describeOverride, formatTimeOnly, sortRules, toDateInput, validateRules, type AvailabilityOverride, type AvailabilityRule, type MentorSession,
} from "@/lib/mentorPlatform";

const DURATIONS = [15, 30, 45, 60, 90, 120];

function zones(): string[] {
  try { const z = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone"); if (z?.length) return z; } catch { /* fall through */ }
  return ["UTC"];
}

/** Everything a mentor controls about WHEN they can be booked, and a calendar of what is booked. */
export default function MentorCalendar() {
  useMentorLiveSync();
  const q = useAvailability();
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">Availability &amp; Calendar</h1>
          <p className="text-muted-foreground">Set when students can book you. Changing hours never moves a session you already confirmed.</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm"><Link to="/dashboard/mentor/requests">Mentees requests</Link></Button>
          <Button asChild variant="outline" size="sm"><Link to="/dashboard/mentor/sessions">Sessions</Link></Button>
        </div>
      </div>
      <AvailabilityStatusCard />
      <QueryState query={q} skeletonRows={4}>
        {q.data && <Body settings={q.data.settings} rules={q.data.rules} />}
      </QueryState>
    </div>
  );
}

function Body({ settings, rules }: { settings: MentorSettings; rules: AvailabilityRule[] }) {
  const overrides = useOverrides();
  return (
    <>
      {rules.length === 0 && (
        <div role="status" className="rounded-md border border-warning/40 bg-warning/5 p-4 text-sm">
          <p className="font-medium">Students can't book you yet</p>
          <p className="text-muted-foreground">You haven't added any weekly hours. Add them below. Until then your Book button explains this and offers a message instead.</p>
        </div>
      )}
      <WeekCalendar settings={settings} rules={rules} overrides={overrides.data ?? []} />
      <HoursCard settings={settings} rules={rules} />
      <SettingsCard settings={settings} />
      <ExceptionsCard overrides={overrides} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------- calendar
function WeekCalendar({ settings, rules, overrides }: { settings: MentorSettings; rules: AvailabilityRule[]; overrides: AvailabilityOverride[] }) {
  const tz = settings.timezone;
  const upcoming = useHostedSessions("upcoming");
  const pending = useHostedSessions("pending");
  const [offset, setOffset] = useState(0);
  const days = useMemo(() => {
    const d = new Date(); const dow = (d.getDay() + 6) % 7;     // Monday first
    d.setDate(d.getDate() - dow + offset * 7);
    return Array.from({ length: 7 }, (_, i) => { const x = new Date(d); x.setDate(d.getDate() + i); return x; });
  }, [offset]);
  const sessions = useMemo(() => {
    const all = [...(upcoming.data ?? []), ...(pending.data ?? [])] as MentorSession[];
    return all.filter((s) => s.status === "requested" || s.status === "confirmed" || s.status === "live");
  }, [upcoming.data, pending.data]);
  const todayKey = toDateInput(new Date());
  const label = `${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(days[0])} – ${new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(days[6])}`;

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <div><CardTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5" />Calendar</CardTitle><CardDescription>Your hours, time off, pending requests and confirmed sessions. Shown in {tz}.</CardDescription></div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon" className="h-8 w-8" onClick={() => setOffset((o) => o - 1)} aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setOffset(0)} disabled={offset === 0}>Today</Button>
          <Button type="button" variant="outline" size="icon" className="h-8 w-8" onClick={() => setOffset((o) => o + 1)} aria-label="Next week"><ChevronRight className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent>
        <p className="mb-3 text-sm font-medium" aria-live="polite">{label}</p>
        <div className="grid gap-2 md:grid-cols-7" data-testid="week-calendar">
          {days.map((d) => {
            const k = toDateInput(d);
            const dayRules = rules.filter((r) => r.weekday === d.getDay());
            const extras = overrides.filter((o) => o.kind === "extra" && o.from_date === k);
            const blocks = overrides.filter((o) => o.kind === "block" && o.from_date <= k && o.to_date >= k);
            const dayAll = blocks.some((b) => !b.start);
            const todays = sessions.filter((s) => dayKey(s.starts_at, tz) === k).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
            return (
              <div key={k} className={`min-h-28 rounded-lg border p-2 text-xs ${k === todayKey ? "border-primary/60 bg-primary/5" : ""}`} aria-label={`${new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(d)}`}>
                <p className="mb-1 font-semibold">{new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric" }).format(d)}</p>
                {dayAll && <Badge variant="outline" className="mb-1 border-destructive/40 text-destructive">Time off</Badge>}
                {!dayAll && dayRules.map((r, i) => <p key={i} className="text-muted-foreground">{r.start}–{r.end}</p>)}
                {!dayAll && extras.map((o) => <p key={o.id} className="text-success">+ {o.start}–{o.end}</p>)}
                {blocks.filter((b) => b.start).map((b) => <p key={b.id} className="text-destructive">Off {b.start}–{b.end}</p>)}
                {!dayAll && dayRules.length === 0 && extras.length === 0 && <p className="text-muted-foreground/60">No hours</p>}
                <div className="mt-1 space-y-1">
                  {todays.map((s) => (
                    <Link key={s.id} to={`/dashboard/session/${s.id}`} className={`block rounded-md border p-1.5 hover:bg-muted ${s.status === "requested" ? "border-warning/50 bg-warning/5" : "border-success/40 bg-success/5"}`}>
                      <span className="block font-medium">{formatTimeOnly(s.starts_at, tz)}</span>
                      <span className="block truncate">{s.participants.find((p) => p.role === "participant")?.name ?? "Session"}</span>
                      <SessionStatusBadge status={s.status} />
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        {(upcoming.isError || pending.isError) && <p role="alert" className="mt-3 text-sm text-destructive">Couldn't load your sessions. <button type="button" className="underline" onClick={() => { upcoming.refetch(); pending.refetch(); }}>Retry</button></p>}
        <p className="mt-3 text-xs text-muted-foreground">Pending requests are shown in amber and do not block the time until you accept one.</p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- weekly hours
function HoursCard({ settings, rules }: { settings: MentorSettings; rules: AvailabilityRule[] }) {
  const save = useSaveAvailability();
  return (
    <Card>
      <CardHeader><CardTitle>Weekly hours</CardTitle><CardDescription>Repeats every week, in your time zone ({settings.timezone}). Students see them converted to their own time zone.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <WeeklyScheduleEditor initial={rules} saving={save.isPending} timeZone={settings.timezone} onSave={(r) => save.mutate(r)} />
        <p className="text-xs text-muted-foreground">Sessions already confirmed stay exactly where they are, even if they fall outside your new hours.</p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- session settings
function SettingsCard({ settings }: { settings: MentorSettings }) {
  const [s, setS] = useState(settings);
  const save = useSaveMentorSettings();
  useEffect(() => setS(settings), [settings]);
  const tzList = useMemo(zones, []);
  const set = <K extends keyof MentorSettings>(k: K, v: MentorSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const bad = s.session_durations.length === 0 || s.session_formats.length === 0;
  return (
    <Card>
      <CardHeader><CardTitle>Session settings</CardTitle><CardDescription>Lengths, formats, notice and breaks between sessions.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1"><Label>Your time zone</Label>
            <Select value={s.timezone} onValueChange={(v) => set("timezone", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent className="max-h-72">{tzList.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent></Select></div>
        </div>
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Lengths you offer</legend>
          <div className="flex flex-wrap gap-4">{DURATIONS.map((d) => <label key={d} className="flex items-center gap-2 text-sm"><Checkbox checked={s.session_durations.includes(d)} onCheckedChange={(c) => set("session_durations", toggle(s.session_durations, d, c === true))} />{d} min</label>)}</div></fieldset>
        <div className="space-y-1 sm:max-w-xs"><Label htmlFor="dd2">Default length (pre-selected for students)</Label>
          <Select value={String(defaultDuration(s.session_durations, s.default_duration))} onValueChange={(v) => set("default_duration", Number(v))} disabled={s.session_durations.length === 0}>
            <SelectTrigger id="dd2"><SelectValue /></SelectTrigger>
            <SelectContent>{[...s.session_durations].sort((a, b) => a - b).map((d) => <SelectItem key={d} value={String(d)}>{d} min</SelectItem>)}</SelectContent></Select>
          <p className="text-xs text-muted-foreground">The longest length on offer is also your maximum: students can only pick from the lengths you tick.</p></div>
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Formats</legend>
          <div className="flex gap-4">{(["video", "audio"] as const).map((f) => <label key={f} className="flex items-center gap-2 text-sm capitalize"><Checkbox checked={s.session_formats.includes(f)} onCheckedChange={(c) => set("session_formats", toggle(s.session_formats, f, c === true))} />{f === "video" ? "Video call" : "Audio only"}</label>)}</div></fieldset>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-1"><Label htmlFor="cw">Book up to (days ahead)</Label><Input id="cw" type="number" min={1} max={180} value={s.booking_window_days} onChange={(e) => set("booking_window_days", num(e.target.value))} /></div>
          <div className="space-y-1"><Label htmlFor="cn">Minimum notice (hours)</Label><Input id="cn" type="number" min={0} max={168} value={s.min_notice_hours} onChange={(e) => set("min_notice_hours", num(e.target.value))} /></div>
          <div className="space-y-1"><Label htmlFor="cb">Buffer between sessions (min)</Label><Input id="cb" type="number" min={0} max={120} value={s.buffer_minutes} onChange={(e) => set("buffer_minutes", num(e.target.value))} /></div>
        </div>
        {bad && <p role="alert" className="text-sm text-destructive">Offer at least one length and one format.</p>}
        <Button type="button" disabled={bad || save.isPending}
          onClick={() => save.mutate({ timezone: s.timezone, session_formats: s.session_formats, session_durations: [...s.session_durations].sort((a, b) => a - b), default_duration: defaultDuration(s.session_durations, s.default_duration), booking_window_days: s.booking_window_days, min_notice_hours: s.min_notice_hours, buffer_minutes: s.buffer_minutes })}>
          {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save settings
        </Button>
        <p className="text-xs text-muted-foreground">After changing your time zone, review your weekly hours: they are read in the zone you save.</p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- time off / extra hours
function ExceptionsCard({ overrides }: { overrides: ReturnType<typeof useOverrides> }) {
  const add = useAddOverride();
  const remove = useRemoveOverride();
  const today = toDateInput(new Date());
  const [kind, setKind] = useState<"block" | "extra">("block");
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [note, setNote] = useState("");
  const extra = kind === "extra";
  const timesGiven = start !== "" && end !== "";
  const problem =
    !from ? "Choose a date." :
    from < today ? "That date has already passed." :
    !extra && to && to < from ? "The end date is before the start date." :
    (start === "") !== (end === "") ? "Give both a start and an end time, or neither." :
    timesGiven && end <= start ? "The end time must be after the start time." :
    extra && !timesGiven ? "Extra hours need a start and an end time." : null;

  const submit = () => add.mutate({ kind, from, to: extra ? null : to || null, start: timesGiven ? start : null, end: timesGiven ? end : null, note: note.trim() || undefined },
    { onSuccess: () => { setTo(""); setStart(""); setEnd(""); setNote(""); } });

  return (
    <Card>
      <CardHeader><CardTitle>Time off &amp; extra hours</CardTitle><CardDescription>Block a holiday, a break or a single hour, or open one-off extra hours on a specific date. These apply on top of your weekly hours.</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="space-y-1 lg:col-span-1"><Label>Type</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as "block" | "extra")}><SelectTrigger aria-label="Type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="block">Time off</SelectItem><SelectItem value="extra">Extra hours</SelectItem></SelectContent></Select></div>
          <div className="space-y-1"><Label htmlFor="ov-from">{extra ? "Date" : "From date"}</Label><Input id="ov-from" type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          {!extra && <div className="space-y-1"><Label htmlFor="ov-to">To date (optional)</Label><Input id="ov-to" type="date" min={from || today} value={to} onChange={(e) => setTo(e.target.value)} /></div>}
          <div className="space-y-1"><Label htmlFor="ov-s">{extra ? "From" : "From (optional)"}</Label><Input id="ov-s" type="time" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="ov-e">{extra ? "To" : "To (optional)"}</Label><Input id="ov-e" type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></div>
          <div className="space-y-1 sm:col-span-2 lg:col-span-6"><Label htmlFor="ov-n">Note (only you see it)</Label><Input id="ov-n" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Conference, public holiday" /></div>
        </div>
        {!extra && <p className="text-xs text-muted-foreground">Leave the times empty to block whole days.</p>}
        {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
        <Button type="button" disabled={!!problem || add.isPending} onClick={submit}>{add.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{extra ? "Add extra hours" : "Block this time"}</Button>

        <QueryState query={overrides} empty={(overrides.data ?? []).length === 0} emptyTitle="Nothing added" emptyHint="Your upcoming time off and extra hours appear here." skeletonRows={1}>
          <ul className="space-y-2">
            {(overrides.data ?? []).map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="min-w-0"><p className="font-medium">{describeOverride(o)}</p>{o.note && <p className="truncate text-xs text-muted-foreground">{o.note}</p>}</div>
                <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending} onClick={() => remove.mutate(o.id)} aria-label={`Remove ${describeOverride(o)}`}><Trash2 className="mr-1 h-4 w-4" />Remove</Button>
              </li>
            ))}
          </ul>
        </QueryState>
      </CardContent>
    </Card>
  );
}
