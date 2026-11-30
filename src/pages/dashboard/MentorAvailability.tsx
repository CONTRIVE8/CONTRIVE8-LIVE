import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import { Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useMentors } from "@/hooks/useMentors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAvailability, useBlocks, useSaveAvailability, useSaveMentorSettings, useUnblockUser, type MentorSettings } from "@/hooks/useMentorPlatform";
import { PersonChip, QueryState } from "@/components/mentor/MentorUi";
import { WeeklyScheduleEditor } from "@/components/mentor/WeeklyScheduleEditor";
import { AvailabilityStatusCard } from "@/components/mentor/AvailabilityStatusCard";
import { WEEKDAYS, defaultDuration, myTimeZone, sortRules, validateRules, type AvailabilityRule } from "@/lib/mentorPlatform";

const DURATIONS = [15, 30, 45, 60, 90, 120];

function zones(): string[] {
  try { const z = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone"); if (z?.length) return z; } catch { /* fall through */ }
  return ["UTC", myTimeZone()];
}

export default function MentorProfileEditor() {
  const q = useAvailability();
  const { myMentorProfile } = useMentors();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Profile</h1>
        <p className="text-muted-foreground">What students see on your mentor profile. Manage your bookable times, time off and calendar in <Link className="underline" to="/dashboard/mentor/availability">Availability &amp; Calendar</Link>.</p>
      </div>
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge className="border-0 bg-success/10 text-success"><ShieldCheck className="mr-1 h-3 w-3" />Approved mentor</Badge>
          <span className="text-muted-foreground">{myMentorProfile?.verified_at ? `Approved ${format(new Date(myMentorProfile.verified_at), "d MMM yyyy")}. ` : ""}Your approval is set by the CONTRIVE8 team. Editing your profile never changes it.</span>
        </div>
        <div className="flex gap-2">
          {myMentorProfile && <Button asChild size="sm" variant="outline"><Link to={`/dashboard/mentor/${myMentorProfile.id}`}>See public profile</Link></Button>}
          <Button asChild size="sm" variant="outline"><Link to="/dashboard/profile">Social profile</Link></Button>
        </div>
      </CardContent></Card>
      <QueryState query={q} skeletonRows={4}>{q.data && <Editor initial={q.data.settings} initialRules={q.data.rules} />}</QueryState>
      <BlockList />
    </div>
  );
}

function Editor({ initial, initialRules }: { initial: MentorSettings; initialRules: AvailabilityRule[] }) {
  const [s, setS] = useState<MentorSettings>(initial);
  const saveSettings = useSaveMentorSettings();
  const saveRules = useSaveAvailability();
  useEffect(() => setS(initial), [initial]);
  const set = <K extends keyof MentorSettings>(k: K, v: MentorSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const tzList = useMemo(zones, []);
  const [expertiseText, setExpertiseText] = useState(initial.expertise.join(", "));
  const toggleIn = <T,>(list: T[], v: T, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));
  const num = (v: string) => (v === "" ? 0 : Number(v));

  const submitSettings = () => {
    const expertise = expertiseText.split(",").map((t) => t.trim()).filter(Boolean);
    saveSettings.mutate({
      bio: s.bio, specialization: s.specialization || null, years_experience: s.years_experience, linkedin_url: s.linkedin_url || null, website_url: s.website_url || null, expertise,
      session_formats: s.session_formats, session_durations: [...s.session_durations].sort((a, b) => a - b), default_duration: defaultDuration(s.session_durations, s.default_duration),
      timezone: s.timezone, max_group_size: Math.min(12, Math.max(1, s.max_group_size || 1)), allow_mentee_invites: s.allow_mentee_invites, booking_window_days: s.booking_window_days, min_notice_hours: s.min_notice_hours, buffer_minutes: s.buffer_minutes,
    });
  };

  return (
    <>
      <Card>
        <CardHeader><CardTitle>Public profile</CardTitle><CardDescription>What students see before they contact you.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1"><Label htmlFor="bio">About you</Label><Textarea id="bio" rows={4} maxLength={3000} value={s.bio ?? ""} onChange={(e) => set("bio", e.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor="sp">Specialization</Label><Input id="sp" maxLength={120} value={s.specialization ?? ""} onChange={(e) => set("specialization", e.target.value)} placeholder="e.g. Seed-stage fundraising" /></div>
            <NumField id="ye" label="Years of experience" min={0} max={80} value={s.years_experience ?? 0} onChange={(v) => set("years_experience", num(v))} />
            <div className="space-y-1"><Label htmlFor="li">LinkedIn</Label><Input id="li" inputMode="url" value={s.linkedin_url ?? ""} onChange={(e) => set("linkedin_url", e.target.value)} placeholder="https://" /></div>
            <div className="space-y-1"><Label htmlFor="we">Website</Label><Input id="we" inputMode="url" value={s.website_url ?? ""} onChange={(e) => set("website_url", e.target.value)} placeholder="https://" /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="ex">Expertise (comma separated)</Label><Input id="ex" value={expertiseText} onChange={(e) => setExpertiseText(e.target.value)} placeholder="Fundraising, Product, AI" /></div>
        </CardContent>
      </Card>

      <AvailabilityStatusCard />

      <Card>
        <CardHeader><CardTitle>Weekly hours</CardTitle><CardDescription>In your time zone, {s.timezone}. Students see these converted to their own time zone, including daylight-saving changes.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-1"><Label>Your time zone</Label>
            <Select value={s.timezone} onValueChange={(v) => set("timezone", v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent className="max-h-72">{tzList.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent></Select>
            <p className="text-xs text-muted-foreground">Save settings below after changing your time zone, then save your hours.</p></div>
          <WeeklyScheduleEditor initial={initialRules} saving={saveRules.isPending} timeZone={s.timezone} onSave={(r) => saveRules.mutate(r)} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Sessions</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <fieldset className="space-y-2"><legend className="text-sm font-medium">Lengths you offer</legend>
            <div className="flex flex-wrap gap-4">{DURATIONS.map((d) => <label key={d} className="flex items-center gap-2 text-sm"><Checkbox checked={s.session_durations.includes(d)} onCheckedChange={(c) => set("session_durations", toggleIn(s.session_durations, d, c === true))} />{d} min</label>)}</div></fieldset>
          <div className="space-y-1 sm:max-w-xs"><Label htmlFor="dd1">Default length (pre-selected for students)</Label>
            <Select value={String(defaultDuration(s.session_durations, s.default_duration))} onValueChange={(v) => set("default_duration", Number(v))} disabled={s.session_durations.length === 0}>
              <SelectTrigger id="dd1"><SelectValue /></SelectTrigger>
              <SelectContent>{[...s.session_durations].sort((a, b) => a - b).map((d) => <SelectItem key={d} value={String(d)}>{d} min</SelectItem>)}</SelectContent></Select>
            <p className="text-xs text-muted-foreground">The longest length on offer is also your maximum: students can only pick from the lengths you tick.</p></div>
          <fieldset className="space-y-2"><legend className="text-sm font-medium">Formats</legend>
            <div className="flex gap-4">{(["video", "audio"] as const).map((f) => <label key={f} className="flex items-center gap-2 text-sm capitalize"><Checkbox checked={s.session_formats.includes(f)} onCheckedChange={(c) => set("session_formats", toggleIn(s.session_formats, f, c === true))} />{f}</label>)}</div></fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <NumField id="mg" label="Attendees per session (besides you)" min={1} max={12} value={s.max_group_size} onChange={(v) => set("max_group_size", num(v))} />
            <label className="flex items-start gap-2 self-end rounded-lg border p-3 text-sm"><Checkbox checked={s.allow_mentee_invites} onCheckedChange={(c) => set("allow_mentee_invites", c === true)} />
              <span>Let attendees invite guests directly<span className="block text-xs text-muted-foreground">Off: attendees ask you to approve each guest. You can change this for any meeting from its People panel. Up to 12 attendees.</span></span></label>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <NumField id="bw" label="Book up to (days ahead)" min={1} max={180} value={s.booking_window_days} onChange={(v) => set("booking_window_days", num(v))} />
            <NumField id="mn" label="Minimum notice (hours)" min={0} max={168} value={s.min_notice_hours} onChange={(v) => set("min_notice_hours", num(v))} />
            <NumField id="bf" label="Buffer between sessions (min)" min={0} max={120} value={s.buffer_minutes} onChange={(v) => set("buffer_minutes", num(v))} />
          </div>
        </CardContent>
      </Card>

      <div className="sticky bottom-4 flex justify-end">
        <Button size="lg" className="shadow-lg" disabled={saveSettings.isPending || s.session_durations.length === 0 || s.session_formats.length === 0} onClick={submitSettings}>
          {saveSettings.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Save profile
        </Button>
      </div>
    </>
  );
}

function NumField({ id, label, value, onChange, min, max }: { id: string; label: string; value: number; onChange: (v: string) => void; min: number; max: number }) {
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label><Input id={id} type="number" min={min} max={max} value={value} onChange={(e) => onChange(e.target.value)} /></div>;
}

function BlockList() {
  const q = useBlocks();
  const unblock = useUnblockUser();
  return (
    <Card>
      <CardHeader><CardTitle>Blocked people</CardTitle><CardDescription>They can't send you requests or book you. Block someone from their request or from My mentees.</CardDescription></CardHeader>
      <CardContent>
        <QueryState query={q} empty={(q.data ?? []).length === 0} emptyTitle="You haven't blocked anyone" skeletonRows={1}>
          <div className="space-y-2">
            {(q.data ?? []).map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <PersonChip person={p} sub={p.reason ?? undefined} />
                <Button size="sm" variant="outline" disabled={unblock.isPending} onClick={() => unblock.mutate(p.id)}>Unblock</Button>
              </div>
            ))}
          </div>
        </QueryState>
      </CardContent>
    </Card>
  );
}
