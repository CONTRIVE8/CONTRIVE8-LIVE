/**
 * Pure helpers for the Mentor platform (no network, no React) so they can be unit-tested.
 * The database is the source of truth for every rule; these only help the screens present it.
 */

// ------------------------------------------------------------------------------------------ shapes the RPCs return
export interface MentorPerson {
  id: string;
  name: string;
  username?: string | null;
  avatar_url?: string | null;
  headline?: string | null;
}

export interface MentorCard {
  id: string;            // mentors.id
  user_id: string;       // the mentor's profile id
  name: string;
  username: string | null;
  avatar_url: string | null;
  headline: string | null;
  location: string | null;
  bio: string | null;
  expertise: string[];
  specialization: string | null;
  skills?: string[];
  years_experience: number | null;
  /** null when there are no reviews yet. Never a made-up number. */
  rating: number | null;
  total_reviews: number;
  availability: string;
  accepts_guidance: boolean;
  accepts_mentees: boolean;
  bookable: boolean;
  session_formats: ("video" | "audio")[];
  session_durations: number[];
  /** the length pre-selected in the booking form (the mentor's choice, else the shortest offered) */
  default_duration?: number;
  timezone: string;
  verified: boolean;
  open_now?: boolean;
}

export type RequestKind = "guidance" | "mentorship";
export type RequestStatus = "pending" | "responded" | "accepted" | "declined" | "closed" | "withdrawn";
export type SessionStatus = "requested" | "confirmed" | "live" | "completed" | "declined" | "cancelled" | "no_show" | "failed";
export type MentorshipStatus = "active" | "ended";

export interface MentorSession {
  id: string;
  title: string;
  agenda: string | null;
  starts_at: string;
  ends_at: string;
  duration_minutes: number;
  timezone: string;
  format: "video" | "audio";
  status: SessionStatus;
  capacity: number;
  decision_note: string | null;
  cancel_reason: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_by: string;
  created_at?: string;
  mentor: MentorPerson & { mentor_id: string };
  participants: (MentorPerson & { role: "host" | "cohost" | "participant"; status: string; admitted: boolean; invited_by?: MentorPerson | null })[];
  participant_count: number;
  my_role: "host" | "cohost" | "participant" | null;
  my_invite: string | null;
  can_join: boolean;
  my_review: { id: string; rating: number; body: string | null } | null;
  can_review: boolean;
  feedback_given: boolean;
  // only on mentor_session_get
  allow_invites?: boolean;
  allow_invite_requests?: boolean;
  capacity_used?: number;
  waiting_room?: boolean;
  participants_can_share?: boolean;
  is_host?: boolean;
  history?: { event: string; at: string; by: string | null }[];
  // booking completion: another time suggested, overlapping requests, who decided what
  proposal?: SessionProposal | null;
  can_answer_proposal?: boolean;
  conflicts_with_confirmed?: boolean;
  competing_requests?: number;
  decided_at?: string | null;
  cancelled_by?: string | null;
}

export interface SessionProposal { starts_at: string; ends_at: string; by: string | null; note: string | null; at: string | null }

/** Why a mentor has no bookable time. The server says which one so the screen can explain instead of showing a dead button. */
export type SlotReason = "own" | "not_accepting" | "unavailable" | "no_hours" | "none_in_range" | null;
export interface SlotsAnswer {
  timezone: string; bookable: boolean; slots: string[]; reason: SlotReason; has_hours?: boolean; duration?: number;
  min_notice_hours?: number; booking_window_days?: number; buffer_minutes?: number; formats?: ("video" | "audio")[]; durations?: number[];
}
export const SLOT_REASON_TEXT: Record<Exclude<SlotReason, null>, { title: string; body: string }> = {
  own: { title: "This is your own profile", body: "You can't book a session with yourself." },
  not_accepting: { title: "Not taking bookings from you", body: "This mentor isn't accepting bookings from you right now." },
  unavailable: { title: "Currently unavailable", body: "This mentor isn't accepting new requests right now. Send a message and they can reply when they are back." },
  no_hours: { title: "No available times yet", body: "This mentor hasn't published their weekly hours. You can message them to ask for a time, or check back later." },
  none_in_range: { title: "No free times in this period", body: "Every time in these dates is taken or outside their notice period. Try another month, or message the mentor." },
};

export interface AvailabilityOverride { id: string; kind: "extra" | "block"; from_date: string; to_date: string; note: string | null; start: string | null; end: string | null }

export function describeOverride(o: Pick<AvailabilityOverride, "kind" | "from_date" | "to_date" | "start" | "end">): string {
  const day = o.from_date === o.to_date ? o.from_date : `${o.from_date} to ${o.to_date}`;
  const hours = o.start && o.end ? ` ${o.start}-${o.end}` : o.kind === "block" ? " (all day)" : "";
  return `${o.kind === "extra" ? "Extra hours" : "Time off"} · ${day}${hours}`;
}

/** The weeks of a month for a calendar grid (Sunday first). Days outside the month are null. */
export function monthGrid(year: number, month: number): (Date | null)[][] {
  const first = new Date(year, month, 1);
  const total = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: first.getDay() }, () => null);
  for (let d = 1; d <= total; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7) cells.push(null);
  const weeks: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** First and last day (YYYY-MM-DD) to ask the server for when showing a month: a day of padding each side for time zone shifts, never more than the server's 31-day limit. */
export function monthRange(year: number, month: number): { from: string; to: string } {
  const from = new Date(year, month, 0);
  let to = new Date(year, month + 1, 1);
  if ((to.getTime() - from.getTime()) / 86400000 > 31) to = new Date(year, month + 1, 0);
  return { from: toDateInput(from), to: toDateInput(to) };
}

// ------------------------------------------------------------------------------------------ errors
/** The database writes its refusals in plain English; hide anything technical. */
export function friendlyError(e: unknown, fallback = "Something went wrong. Please try again."): string {
  const msg = typeof e === "string" ? e : (e as { message?: string } | null)?.message;
  if (!msg) return fallback;
  if (/permission denied|violates row-level|jwt|not authenticated/i.test(msg)) return "You don't have permission to do that.";
  if (/failed to fetch|networkerror|load failed/i.test(msg)) return "Can't reach the server. Check your connection and retry.";
  if (/duplicate key|unique constraint/i.test(msg)) return "That already exists.";
  if (/exclusion constraint|mentor_sessions_no_overlap/i.test(msg)) return "That time was just taken. Pick another slot.";
  if (/^(error|pgrst|\d{5})/i.test(msg) || /\bpg_|relation "|column "|function public\./i.test(msg)) return fallback;
  return msg;
}

// ------------------------------------------------------------------------------------------ status presentation
type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export const REQUEST_STATUS: Record<RequestStatus, { label: string; tone: Tone; hint: string }> = {
  pending: { label: "Waiting for reply", tone: "warning", hint: "The mentor has not answered yet." },
  responded: { label: "Answered", tone: "info", hint: "The mentor replied. This is not an ongoing mentorship." },
  accepted: { label: "Accepted", tone: "success", hint: "You are now in an ongoing mentorship." },
  declined: { label: "Declined", tone: "danger", hint: "The mentor can't take this on right now." },
  closed: { label: "Closed", tone: "neutral", hint: "The mentor closed this request." },
  withdrawn: { label: "Withdrawn", tone: "neutral", hint: "You withdrew this request." },
};

export const SESSION_STATUS: Record<SessionStatus, { label: string; tone: Tone }> = {
  requested: { label: "Pending", tone: "warning" },
  confirmed: { label: "Confirmed", tone: "success" },
  live: { label: "Live now", tone: "info" },
  completed: { label: "Completed", tone: "neutral" },
  declined: { label: "Rejected", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  no_show: { label: "No-show", tone: "danger" },
  failed: { label: "Did not take place", tone: "neutral" },
};

export const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
  danger: "bg-destructive/10 text-destructive",
};

export const KIND_LABEL: Record<RequestKind, string> = { guidance: "Guidance request", mentorship: "Mentorship request" };
export const INTENT_LABEL: Record<string, string> = { brief: "Brief guidance", ongoing: "Ongoing mentorship", session: "A scheduled session" };

// ------------------------------------------------------------------------------------------ dates
export function formatWhen(iso: string, timeZone?: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  try { return new Intl.DateTimeFormat(undefined, opts).format(d); }
  catch { return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: undefined }).format(d); }
}

export function formatTimeOnly(iso: string, timeZone?: string): string {
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(new Date(iso)); }
  catch { return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(iso)); }
}

/** The viewer's own time zone, e.g. "Asia/Kolkata". */
/** The length a booking form starts on: the mentor's default if they still offer it, else the shortest length they offer. */
export function defaultDuration(durations: number[] | undefined, preferred?: number | null): number {
  const list = durations?.length ? durations : [30];
  return preferred != null && list.includes(preferred) ? preferred : Math.min(...list);
}

/** End of a session as a clock time in the given zone ("10:30 AM"). */
export function endTimeLabel(startIso: string, minutes: number, timeZone?: string): string {
  const d = new Date(new Date(startIso).getTime() + minutes * 60000);
  if (Number.isNaN(d.getTime())) return "";
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) }).format(d); }
  catch { return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(d); }
}

export function myTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

/** "in 3 days", "in 20 min", "starts now" — used for the next-session line. */
export function relativeStart(iso: string, now: Date = new Date()): string {
  const mins = Math.round((new Date(iso).getTime() - now.getTime()) / 60000);
  if (mins <= 0 && mins > -60) return "starting now";
  if (mins <= -60) return "started";
  if (mins < 60) return `in ${mins} min`;
  if (mins < 24 * 60) return `in ${Math.round(mins / 60)} h`;
  const days = Math.round(mins / 1440);
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

/** Local calendar day key (YYYY-MM-DD) of an instant, in a time zone. */
export function dayKey(iso: string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

/** Groups bookable slots (ISO instants) by the viewer's calendar day. */
export function groupSlotsByDay(slots: string[], timeZone: string): { day: string; slots: string[] }[] {
  const map = new Map<string, string[]>();
  for (const s of [...slots].sort()) {
    const k = dayKey(s, timeZone);
    map.set(k, [...(map.get(k) ?? []), s]);
  }
  return [...map.entries()].map(([day, list]) => ({ day, slots: list }));
}

export function toDateInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ------------------------------------------------------------------------------------------ availability editor
export interface AvailabilityRule { weekday: number; start: string; end: string }
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const toMinutes = (hhmm: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (mi > 59 || h > 24 || (h === 24 && mi !== 0)) return null;
  return h * 60 + mi;
};

/** Mirrors the server's checks so the editor can explain a problem before saving. Returns a message or null. */
export function validateRules(rules: AvailabilityRule[]): string | null {
  if (rules.length > 28) return "Up to 28 time ranges are allowed.";
  const byDay = new Map<number, [number, number][]>();
  for (const r of rules) {
    const s = toMinutes(r.start); const e = toMinutes(r.end);
    if (s == null || e == null) return "Times must look like 09:30.";
    if (e <= s) return `${WEEKDAYS[r.weekday]}: the end time must be after the start time.`;
    const list = byDay.get(r.weekday) ?? [];
    if (list.some(([a, b]) => s < b && a < e)) return `${WEEKDAYS[r.weekday]}: time ranges can't overlap.`;
    byDay.set(r.weekday, [...list, [s, e]]);
  }
  return null;
}

export function sortRules(rules: AvailabilityRule[]): AvailabilityRule[] {
  return [...rules].sort((a, b) => a.weekday - b.weekday || (toMinutes(a.start) ?? 0) - (toMinutes(b.start) ?? 0));
}

// ------------------------------------------------------------------------------------------ resource uploads
export const RESOURCE_MAX_BYTES = 20 * 1024 * 1024;
export const RESOURCE_MIME_TYPES = [
  "application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", "text/markdown", "text/csv", "application/zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "video/mp4", "audio/mpeg",
] as const;
export const RESOURCE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.zip,.docx,.pptx,.xlsx,.mp4,.mp3";

export function checkResourceFile(file: { size: number; type: string; name: string }): string | null {
  if (file.size <= 0) return "That file is empty.";
  if (file.size > RESOURCE_MAX_BYTES) return `Files can be up to ${RESOURCE_MAX_BYTES / 1024 / 1024} MB.`;
  if (!(RESOURCE_MIME_TYPES as readonly string[]).includes(file.type)) return "That file type isn't supported. Use PDF, images, text, Office documents, ZIP, MP4 or MP3.";
  return null;
}

/** Storage keys must start with the owner's id (the storage policy checks that folder). */
export function resourceStoragePath(ownerId: string, fileName: string, nonce: string): string {
  const clean = fileName.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/^\.+/, "").slice(-80) || "file";
  return `${ownerId}/${nonce}-${clean}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ------------------------------------------------------------------------------------------ misc
export function initials(name?: string | null): string {
  return (name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

/** "4.8 (12 reviews)" or "No reviews yet" — a rating is only ever shown when reviews exist. */
export function ratingText(rating: number | null | undefined, count: number): string {
  if (!count || rating == null) return "No reviews yet";
  return `${rating.toFixed(1)} (${count} review${count === 1 ? "" : "s"})`;
}

/** Why the mentor can (or can't) be approached. Used for the profile and the directory card. */
export function openStatus(m: Pick<MentorCard, "accepts_guidance" | "accepts_mentees" | "bookable" | "availability">): { label: string; open: boolean } {
  if (m.availability === "unavailable") return { label: "Not available right now", open: false };
  const parts: string[] = [];
  if (m.accepts_guidance) parts.push("guidance");
  if (m.accepts_mentees) parts.push("new mentees");
  if (m.bookable) parts.push("bookings");
  if (parts.length === 0) return { label: "Not accepting new requests", open: false };
  return { label: `Open for ${parts.join(", ")}`, open: true };
}

/** Parses "a, b, c" link text into at most five http(s) links; returns the bad ones too. */
export function parseLinks(text: string): { links: string[]; invalid: string[] } {
  const items = text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  const links: string[] = []; const invalid: string[] = [];
  for (const it of items) (/^https?:\/\/[^\s]+$/i.test(it) && it.length <= 500 ? links : invalid).push(it);
  return { links: links.slice(0, 5), invalid: [...invalid, ...links.slice(5)] };
}

// ------------------------------------------------------------------------------------------ Find Mentor / sessions / approvals
export const DOMAINS = ["all", "AI/ML", "Fundraising", "Product Management", "Business Strategy", "Growth Marketing", "Go-to-Market", "System Design", "Leadership", "UX Strategy", "Venture Capital", "Technical Architecture", "Content Strategy"];
export const EXPERIENCE = [{ value: "0", label: "Any experience" }, { value: "2", label: "2+ years" }, { value: "5", label: "5+ years" }, { value: "10", label: "10+ years" }];

/** A session is "in progress" while it is live, or while the join window is open for a confirmed one. */
export function isInProgress(s: Pick<MentorSession, "status" | "can_join">): boolean {
  return s.status === "live" || (s.status === "confirmed" && s.can_join);
}

/** The student who asked for a booking: the one participant who isn't the mentor. */
export function requesterOf(s: MentorSession) {
  return s.participants.find((p) => p.role === "participant") ?? null;
}

export function applicationProblem(a: { bio: string; motivation: string; expertise: string[]; years: string; linkedin: string }): string | null {
  if (a.expertise.length === 0) return "Pick at least one area of expertise.";
  if (a.expertise.length > 12) return "Pick at most 12 areas.";
  if (a.bio.trim().length < 20) return "Tell us a bit more about your background (at least 20 characters).";
  if (a.motivation.trim().length < 20) return "Tell us why you want to mentor (at least 20 characters).";
  const y = Number(a.years || 0);
  if (!Number.isFinite(y) || y < 0 || y > 60) return "Years of experience should be between 0 and 60.";
  if (a.linkedin.trim() && !/^https?:\/\//i.test(a.linkedin.trim())) return "The LinkedIn link should start with https://";
  return null;
}

export interface ApplicationRow {
  id: string; user_id: string; expertise_areas: string[]; years_experience: number; linkedin_url: string | null; bio: string; motivation: string;
  status: string; admin_feedback: string | null; created_at: string; reviewed_at: string | null;
  profile?: { full_name: string | null; username?: string | null; avatar_url: string | null; headline?: string | null };
}

/** Admin filter for mentor applications: text matches name, username, expertise and the applicant's own words; the date range is on the submission day. */
export function filterApplications(apps: ApplicationRow[], f: { q: string; status: string; domain: string; from: string; to: string }): ApplicationRow[] {
  const q = f.q.trim().toLowerCase();
  return apps.filter((a) => {
    if (f.status !== "all" && a.status !== f.status) return false;
    if (f.domain !== "all" && !(a.expertise_areas ?? []).includes(f.domain)) return false;
    const day = a.created_at.slice(0, 10);
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    if (!q) return true;
    const hay = [a.profile?.full_name, a.profile?.username, ...(a.expertise_areas ?? []), a.bio, a.motivation].filter(Boolean).join(" ").toLowerCase();
    return hay.includes(q);
  });
}
