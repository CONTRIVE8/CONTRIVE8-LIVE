/**
 * The organizer portal's rules in one place (pure functions, no network, no React) so they are unit-tested.
 * The database enforces the same rules again: nothing here is the only line of defence.
 */
export type SubmissionStatus = "draft" | "pending_review" | "under_review" | "changes_requested" | "approved" | "rejected" | "unpublished";
export type AppStatus = "submitted" | "shortlisted" | "waitlisted" | "accepted" | "rejected" | "withdrawn";
export type QuestionType = "text" | "long_text" | "choice" | "url";

export interface Question { id: string; label: string; type: QuestionType; required: boolean; options?: string[] }
export interface Prize { title: string; amount?: string; description?: string }
export interface Problem { title: string; description?: string }
export interface Faq { q: string; a: string }
export interface ScheduleItem { title: string; date?: string; description?: string }

/** What the form edits. Dates are `yyyy-MM-ddTHH:mm` strings (as <input type="datetime-local"> gives them). */
export interface SubmissionDraft {
  title: string; tagline: string; description: string; mode: "online" | "offline" | "hybrid"; venue: string; city: string;
  start_date: string; end_date: string; registration_deadline: string;
  themes: string[]; eligibility: string[]; eligibility_text: string; is_student_only: boolean; is_beginner_friendly: boolean;
  allows_solo: boolean; team_size_min: number; team_size_max: number; max_participants: string;
  prize_pool_text: string; prizes: Prize[]; rules: string; problem_statements: Problem[]; faqs: Faq[]; schedule: ScheduleItem[]; custom_questions: Question[];
  registration_mode: "platform" | "external"; external_url: string; contact_email: string;
  // added by the hosting-completion migration
  timezone: string; registration_start: string; results_date: string; country: string; state: string; online_instructions: string; accessibility: string; category: string;
  judging_criteria: string; submission_requirements: string; code_of_conduct: string; participation_fee: string; age_restrictions: string; prerequisites: string; prize_terms: string;
  benefits: string[]; benefits_note: string; event_website: string; social_links: string;
  banner_path: string | null; document_path: string | null; document_name: string | null;
}

export const emptyDraft = (): SubmissionDraft => ({
  title: "", tagline: "", description: "", mode: "online", venue: "", city: "", start_date: "", end_date: "", registration_deadline: "",
  themes: [], eligibility: [], eligibility_text: "", is_student_only: false, is_beginner_friendly: false, allows_solo: true, team_size_min: 1, team_size_max: 4, max_participants: "",
  prize_pool_text: "", prizes: [], rules: "", problem_statements: [], faqs: [], schedule: [], custom_questions: [],
  registration_mode: "platform", external_url: "", contact_email: "",
  timezone: "Asia/Kolkata", registration_start: "", results_date: "", country: "India", state: "", online_instructions: "", accessibility: "", category: "", judging_criteria: "", submission_requirements: "",
  code_of_conduct: "", participation_fee: "", age_restrictions: "", prerequisites: "", prize_terms: "", benefits: [], benefits_note: "", event_website: "", social_links: "", banner_path: null, document_path: null, document_name: null,
});

export const THEME_OPTIONS = ["AI", "Machine Learning", "Web Development", "Cybersecurity", "Blockchain", "Open Innovation", "AR/VR", "Mobile Development", "Design", "FinTech", "HealthTech", "ClimateTech", "Cloud", "IoT", "Robotics", "Data Science", "EdTech", "Gaming"];
export const ELIGIBILITY_OPTIONS = ["Students", "Working professionals", "Startups", "Anyone"];
export const ORG_TYPES: { key: string; label: string }[] = [
  { key: "college", label: "College / university" }, { key: "club", label: "Club / society" }, { key: "company", label: "Company" },
  { key: "startup", label: "Startup" }, { key: "community", label: "Community" }, { key: "individual", label: "Individual" },
  { key: "ngo", label: "NGO" }, { key: "nonprofit", label: "Nonprofit" }, { key: "other", label: "Other" },
];
export const CATEGORY_OPTIONS = ["Software", "Hardware", "AI / ML", "Web3", "Social impact", "Design", "Open innovation", "Cybersecurity", "Data", "Other"];
export const BENEFIT_OPTIONS: { key: string; label: string }[] = [
  { key: "certificates", label: "Certificates" }, { key: "mentorship", label: "Mentorship" }, { key: "internships", label: "Internships" }, { key: "jobs", label: "Job opportunities" },
  { key: "swag", label: "Swag / goodies" }, { key: "credits", label: "Cloud / tool credits" },
];
/** The form sections an admin can send back to the organizer (the keys the database accepts). */
export const REVIEW_SECTIONS: { key: string; label: string }[] = [
  { key: "organizer", label: "Organizer profile" }, { key: "basics", label: "Basics" }, { key: "format", label: "Format & venue" }, { key: "dates", label: "Dates" },
  { key: "eligibility", label: "Eligibility" }, { key: "tracks", label: "Tracks, judging & rules" }, { key: "prizes", label: "Prizes & benefits" },
  { key: "registration", label: "Registration & links" }, { key: "media", label: "Banner & documents" }, { key: "rules", label: "Code of conduct" },
];
export const sectionLabel = (k: string) => REVIEW_SECTIONS.find((x) => x.key === k)?.label ?? k;
export const TIMEZONES = ["Asia/Kolkata", "UTC", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney"];

export const STATUS_META: Record<SubmissionStatus, { label: string; tone: "muted" | "warning" | "success" | "danger" | "info"; hint: string }> = {
  draft: { label: "Draft", tone: "muted", hint: "Only you can see this. Submit it when it is ready." },
  pending_review: { label: "Pending review", tone: "warning", hint: "Waiting for an admin. It is not public yet." },
  under_review: { label: "Under review", tone: "info", hint: "An admin is reviewing it now. It is not public yet." },
  changes_requested: { label: "Changes requested", tone: "warning", hint: "An admin asked for corrections. Fix them and submit again." },
  approved: { label: "Live", tone: "success", hint: "Approved and visible on HackRadar." },
  rejected: { label: "Not approved", tone: "danger", hint: "Read the reason, edit, and submit again." },
  unpublished: { label: "Suspended", tone: "danger", hint: "An admin took it off HackRadar. See the reason. It can be restored." },
};
export const APP_STATUS_META: Record<AppStatus, { label: string; tone: "muted" | "warning" | "success" | "danger" | "info" }> = {
  submitted: { label: "Submitted", tone: "info" }, shortlisted: { label: "Shortlisted", tone: "success" }, waitlisted: { label: "Waitlisted", tone: "warning" },
  accepted: { label: "Accepted", tone: "success" }, rejected: { label: "Not selected", tone: "danger" }, withdrawn: { label: "Withdrawn", tone: "muted" },
};

/** The owner can edit unless the event is waiting for review. (Editing an approved event creates a new draft; the live page stays as approved.) */
export const inReview = (s: SubmissionStatus) => s === "pending_review" || s === "under_review";
export const canEdit = (s: SubmissionStatus) => !inReview(s);
export const canSubmit = (s: SubmissionStatus) => !inReview(s);
/** Only a draft that never went to review can be deleted; anything that was submitted keeps its history. `version` is the number of times it was submitted. */
export const canDelete = (s: SubmissionStatus, hasListing: boolean, version = 0) => !hasListing && s === "draft" && version === 0;

const URL_RE = /^https?:\/\/[^\s]+$/i;
const TIMEZONE_RE = /^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$/;
/** "₹30,000" / "$500" / "1,00,000" -> a number; anything with words in it -> null (not comparable, so never an error). */
export function moneyAmount(t: string): number | null {
  const m = /^\s*(?:₹|rs\.?|inr|\$|usd)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*$/i.exec(t ?? ""); return m ? Number(m[1].replace(/,/g, "")) : null;
}
export const splitLinks = (v: string) => v.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const isHttpUrl = (v: string) => URL_RE.test(v.trim());

/** What is wrong with this draft, in the order the form shows it. Empty = ready to submit. Mirrors hackathon_submission_problems() in the database. */
export function draftProblems(d: SubmissionDraft, now = new Date()): string[] {
  const p: string[] = [];
  if (d.title.trim().length < 5) p.push("Give the hackathon a title (at least 5 characters)");
  if (d.description.trim().length < 50) p.push("Describe the hackathon (at least 50 characters)");
  const s = d.start_date ? new Date(d.start_date) : null; const e = d.end_date ? new Date(d.end_date) : null; const r = d.registration_deadline ? new Date(d.registration_deadline) : null;
  if (!s || !e || isNaN(+s) || isNaN(+e)) p.push("Set the start and end dates");
  else { if (e <= s) p.push("The end date must be after the start date"); if (e <= now) p.push("The end date is already in the past"); }
  if (!TIMEZONE_RE.test(d.timezone.trim())) p.push("Choose the event's timezone");
  if (d.category.trim().length < 2) p.push("Choose the category or domain of the hackathon");
  if (d.registration_mode === "platform" && !r) p.push("Set a registration deadline");
  const rs = d.registration_start ? new Date(d.registration_start) : null; const res = d.results_date ? new Date(d.results_date) : null;
  if (rs && r && rs >= r) p.push("Registration must open before it closes");
  if (rs && e && rs >= e) p.push("Registration must open before the event ends");
  if (res && e && res < e) p.push("Results cannot be announced before the event ends");
  if (d.mode !== "offline" && d.online_instructions.trim().length < 10) p.push("Explain how people take part online (at least 10 characters)");
  if (d.judging_criteria.trim().length < 20) p.push("Explain how projects will be judged (at least 20 characters)");
  if (d.event_website.trim() && !isHttpUrl(d.event_website)) p.push("The event website must start with http:// or https://");
  if (splitLinks(d.social_links).some((u) => !isHttpUrl(u))) p.push("Every social link must start with http:// or https://");
  if (d.prize_pool_text.trim() && d.prizes.filter((x) => x.title.trim()).length < 1 && d.prize_terms.trim().length < 10) p.push("You stated a prize pool: list the individual prizes, or explain how it is awarded in the prize terms");
  const pool = moneyAmount(d.prize_pool_text);
  if (pool != null) { const total = d.prizes.reduce((n, x) => n + (moneyAmount(x.amount ?? "") ?? 0), 0); if (total > pool) p.push("The listed prizes add up to more than the stated prize pool. Check the amounts"); }
  if ((d.benefits.includes("internships") || d.benefits.includes("jobs")) && d.benefits_note.trim().length < 10) p.push("You offer internships or jobs: describe them (who offers them, how many)");
  if (r && e && !isNaN(+r) && !isNaN(+e) && r > e) p.push("Registration must close on or before the end date");
  if (d.mode !== "online" && (d.venue.trim() + d.city.trim()).length < 2) p.push("Add the venue or city for an in-person or hybrid event");
  if (d.themes.length < 1) p.push("Choose at least one theme");
  if (d.team_size_max < d.team_size_min) p.push("The largest team size cannot be smaller than the smallest");
  if (d.allows_solo && d.team_size_min > 1) p.push("Solo entries need a smallest team size of 1");
  if (d.registration_mode === "external" && !isHttpUrl(d.external_url)) p.push("Add the link where people register (starting with http:// or https://)");
  if (d.contact_email.trim() && !EMAIL_RE.test(d.contact_email.trim())) p.push("The contact email does not look right");
  if (d.max_participants.trim() && !(Number.isInteger(+d.max_participants) && +d.max_participants >= 1 && +d.max_participants <= 100000)) p.push("Capacity must be a whole number from 1 to 100000");
  if (d.tagline.trim().length < 10) p.push("Add a tagline (at least 10 characters)");
  if (!d.banner_path) p.push("Upload a banner image");
  if (d.eligibility.length < 1) p.push("Say who the hackathon is open to");
  if (d.rules.trim().length < 20) p.push("Write the rules (at least 20 characters)");
  if (!d.contact_email.trim()) p.push("Add a contact email for participants");
  if (d.prizes.filter((x) => x.title.trim()).length < 1 && !d.prize_pool_text.trim()) p.push("Add the prizes (or a prize pool)");
  if (d.registration_mode === "platform") {
    const ids = new Set<string>();
    for (const q of d.custom_questions) {
      if (q.label.trim().length < 2) { p.push("Every application question needs a label"); break; }
      if (q.type === "choice" && (q.options?.filter((o) => o.trim()).length ?? 0) < 2) p.push(`Question "${q.label.slice(0, 40)}" needs at least 2 choices`);
      if (ids.has(q.id)) p.push("Two application questions share the same id");
      ids.add(q.id);
    }
  }
  return p;
}

/** The organizer profile. Saving a draft only needs a name and a type; "complete" (needed to submit a hackathon) is checked by profileProblems and again by the database. */
export interface ProfileInput { org_name: string; org_type: string; contact_name: string; description: string; website: string; social_links: string; contact_email: string; contact_phone: string; city: string; previous_events: string }
type ProfileErrors = Partial<Record<keyof ProfileInput | "proof", string>>;
const PHONE_RE = /^\+?[0-9][0-9 ()-]{6,18}$/;
/** Problems that stop a profile being SAVED (format only). */
export function profileSaveProblems(v: ProfileInput): ProfileErrors {
  const e: ProfileErrors = {};
  if (v.org_name.trim().length < 2) e.org_name = "Enter your organization's name (at least 2 characters)";
  if (!v.org_type) e.org_type = "Choose the type of organizer";
  if (v.website.trim() && !isHttpUrl(v.website)) e.website = "Start the link with http:// or https://";
  if (splitLinks(v.social_links).length > 6) e.social_links = "Add at most 6 links";
  else if (splitLinks(v.social_links).some((u) => !isHttpUrl(u))) e.social_links = "Every link must start with http:// or https://";
  if (v.contact_email.trim() && !EMAIL_RE.test(v.contact_email.trim())) e.contact_email = "That email does not look right";
  if (v.contact_phone.trim() && !PHONE_RE.test(v.contact_phone.trim())) e.contact_phone = "Enter a valid phone number (digits, spaces, + or -)";
  return e;
}
/** Everything a reviewer needs before the profile counts as complete. `hasDocument` = a supporting document was uploaded. Empty = complete. */
export function profileProblems(v: ProfileInput, hasDocument = false): ProfileErrors {
  const e = profileSaveProblems(v);
  if (v.description.trim().length < 20) e.description = "Tell us about your organization (at least 20 characters)";
  if (v.contact_name.trim().length < 2) e.contact_name = "Enter the name of the contact person";
  if (!v.contact_email.trim()) e.contact_email = "Enter an official contact email";
  if (v.city.trim().length < 2) e.city = "Enter your city";
  const strong = ["company", "startup", "college", "ngo", "nonprofit"].includes(v.org_type);
  if (strong) { if (!v.website.trim() && !hasDocument) e.proof = "Add the organization's website or upload a supporting document"; }
  else if (!v.website.trim() && splitLinks(v.social_links).length === 0 && v.previous_events.trim().length < 10) e.proof = "Add a website, a social page, or describe events you ran before, so a reviewer can check who you are";
  return e;
}
/** incomplete / complete / verified, for the badge. */
export const profileState = (v: ProfileInput, verified: boolean, hasDocument = false): "incomplete" | "complete" | "verified" =>
  verified ? "verified" : Object.keys(profileProblems(v, hasDocument)).length === 0 ? "complete" : "incomplete";

/** How much of the form is done, 0..100 (a progress hint, not a gate). */
export function completeness(d: SubmissionDraft): number {
  const checks = [d.title.trim().length >= 5, d.description.trim().length >= 50, !!d.start_date && !!d.end_date, d.registration_mode === "external" ? isHttpUrl(d.external_url) : !!d.registration_deadline,
    d.themes.length > 0, d.mode === "online" || (d.venue + d.city).trim().length >= 2, !!d.banner_path, d.prizes.length > 0 || !!d.prize_pool_text.trim(), d.rules.trim().length >= 20, d.tagline.trim().length >= 10, d.eligibility.length > 0, !!d.contact_email.trim()];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

/** A stable machine id for a question from its label ("College name" -> "college_name"), unique among the others. */
export function questionId(label: string, taken: string[]): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "question";
  let id = base; let n = 2;
  while (taken.includes(id)) id = `${base.slice(0, 36)}_${n++}`;
  return id;
}

const iso = (local: string) => (local ? new Date(local).toISOString() : null);
const local = (isoStr: string | null | undefined) => {
  if (!isoStr) return "";
  const d = new Date(isoStr); if (isNaN(+d)) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Form -> the columns the browser is allowed to write. */
export function toRow(d: SubmissionDraft) {
  const clean = <T extends object>(a: T[], keep: (x: T) => boolean) => a.filter(keep);
  return {
    title: d.title.trim(), tagline: d.tagline.trim() || null, description: d.description.trim(), mode: d.mode, venue: d.venue.trim() || null, city: d.city.trim() || null,
    start_date: iso(d.start_date), end_date: iso(d.end_date), registration_deadline: iso(d.registration_deadline),
    themes: d.themes, eligibility: d.eligibility, eligibility_text: d.eligibility_text.trim() || null, is_student_only: d.is_student_only, is_beginner_friendly: d.is_beginner_friendly,
    allows_solo: d.allows_solo, team_size_min: d.team_size_min, team_size_max: d.team_size_max, max_participants: d.max_participants.trim() ? Number(d.max_participants) : null,
    prize_pool_text: d.prize_pool_text.trim() || null, prizes: clean(d.prizes, (p) => !!p.title.trim()), rules: d.rules.trim() || null,
    problem_statements: clean(d.problem_statements, (p) => !!p.title.trim()), faqs: clean(d.faqs, (f) => !!f.q.trim() && !!f.a.trim()), schedule: clean(d.schedule, (s) => !!s.title.trim()),
    custom_questions: d.registration_mode === "platform" ? d.custom_questions.map((q) => ({ ...q, options: q.type === "choice" ? (q.options ?? []).map((o) => o.trim()).filter(Boolean) : undefined })) : [],
    registration_mode: d.registration_mode, external_url: d.registration_mode === "external" ? d.external_url.trim() || null : null, contact_email: d.contact_email.trim() || null,
    timezone: d.timezone.trim() || null, registration_start: iso(d.registration_start), results_date: iso(d.results_date), country: d.country.trim() || null, state: d.state.trim() || null,
    online_instructions: d.online_instructions.trim() || null, accessibility: d.accessibility.trim() || null, category: d.category.trim() || null, judging_criteria: d.judging_criteria.trim() || null,
    submission_requirements: d.submission_requirements.trim() || null, code_of_conduct: d.code_of_conduct.trim() || null, participation_fee: d.participation_fee.trim() || null,
    age_restrictions: d.age_restrictions.trim() || null, prerequisites: d.prerequisites.trim() || null, prize_terms: d.prize_terms.trim() || null, benefits: d.benefits,
    benefits_note: d.benefits_note.trim() || null, event_website: d.event_website.trim() || null, social_links: splitLinks(d.social_links),
    banner_path: d.banner_path, document_path: d.document_path, document_name: d.document_name,
  };
}

/** Database row -> the form. */
export function fromRow(r: Record<string, unknown>): SubmissionDraft {
  const e = emptyDraft();
  const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const arr = <T,>(k: string): T[] => (Array.isArray(r[k]) ? (r[k] as T[]) : []);
  return {
    ...e, title: s("title"), tagline: s("tagline"), description: s("description"), mode: (s("mode") || "online") as SubmissionDraft["mode"], venue: s("venue"), city: s("city"),
    start_date: local(r.start_date as string), end_date: local(r.end_date as string), registration_deadline: local(r.registration_deadline as string),
    themes: arr<string>("themes"), eligibility: arr<string>("eligibility"), eligibility_text: s("eligibility_text"), is_student_only: !!r.is_student_only, is_beginner_friendly: !!r.is_beginner_friendly,
    allows_solo: r.allows_solo !== false, team_size_min: Number(r.team_size_min ?? 1), team_size_max: Number(r.team_size_max ?? 4), max_participants: r.max_participants == null ? "" : String(r.max_participants),
    prize_pool_text: s("prize_pool_text"), prizes: arr<Prize>("prizes"), rules: s("rules"), problem_statements: arr<Problem>("problem_statements"), faqs: arr<Faq>("faqs"), schedule: arr<ScheduleItem>("schedule"),
    custom_questions: arr<Question>("custom_questions"), registration_mode: (s("registration_mode") || "platform") as SubmissionDraft["registration_mode"], external_url: s("external_url"), contact_email: s("contact_email"),
    timezone: s("timezone") || e.timezone, registration_start: local(r.registration_start as string), results_date: local(r.results_date as string), country: s("country") || e.country, state: s("state"),
    online_instructions: s("online_instructions"), accessibility: s("accessibility"), category: s("category"), judging_criteria: s("judging_criteria"), submission_requirements: s("submission_requirements"),
    code_of_conduct: s("code_of_conduct"), participation_fee: s("participation_fee"), age_restrictions: s("age_restrictions"), prerequisites: s("prerequisites"), prize_terms: s("prize_terms"),
    benefits: arr<string>("benefits"), benefits_note: s("benefits_note"), event_website: s("event_website"), social_links: arr<string>("social_links").join("\n"),
    banner_path: (r.banner_path as string) ?? null, document_path: (r.document_path as string) ?? null, document_name: (r.document_name as string) ?? null,
  };
}

// ---- uploads --------------------------------------------------------------------------------------------------------------------
export const BANNER_TYPES = ["image/png", "image/jpeg", "image/webp"]; export const BANNER_MAX = 5 * 1024 * 1024;
export const DOC_TYPES = ["application/pdf"]; export const DOC_MAX = 10 * 1024 * 1024;
export function fileProblem(f: { type: string; size: number }, kind: "banner" | "document"): string | null {
  const types = kind === "banner" ? BANNER_TYPES : DOC_TYPES; const max = kind === "banner" ? BANNER_MAX : DOC_MAX;
  if (!types.includes(f.type)) return kind === "banner" ? "Use a PNG, JPG or WebP image." : "Use a PDF.";
  if (f.size > max) return `That file is too large (${Math.round(max / 1048576)} MB at most).`;
  return null;
}
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" };
/** `<your id>/<name>`: the storage rules only let you write inside your own folder. */
export const bannerPath = (userId: string, type: string, rand: string) => `${userId}/${rand}.${EXT[type] ?? "bin"}`;
/** The organizer's private supporting document (owner and admins only; never part of a public event). */
export const orgDocumentPath = (userId: string, rand: string) => `${userId}/organizer/${rand}.pdf`;
export const documentPath = (userId: string, submissionId: string, rand: string) => `${userId}/${submissionId}/${rand}.pdf`;

// ---- participants ---------------------------------------------------------------------------------------------------------------
export type RegState = "open" | "closed" | "deadline" | "full" | "ended" | "student_only" | "team_needed" | "registered" | "organizer";
export function registrationState(a: {
  ended: boolean; registrationOpen: boolean; deadline: string | null; capacity: number | null; participants: number; studentOnly: boolean; isStudent: boolean;
  teamMin: number; allowsSolo: boolean; hasApplication: boolean; isOrganizer: boolean; now?: Date;
}): RegState {
  const now = a.now ?? new Date();
  if (a.isOrganizer) return "organizer";
  if (a.hasApplication) return "registered";
  if (a.ended) return "ended";
  if (!a.registrationOpen) return "closed";
  if (a.deadline && new Date(a.deadline) <= now) return "deadline";
  if (a.capacity != null && a.participants >= a.capacity) return "full";
  if (a.studentOnly && !a.isStudent) return "student_only";
  return "open";
}
export const REG_STATE_TEXT: Record<RegState, string> = {
  open: "Register now", closed: "Registration is closed", deadline: "The registration deadline has passed", full: "This hackathon is full", ended: "This hackathon has ended",
  student_only: "This hackathon is for students only", team_needed: "You need a team to register", registered: "You are registered", organizer: "You organize this hackathon",
};

/** Answers for the questions the organizer asked; returns the first thing wrong, or null. */
export function answerProblem(questions: Question[], answers: Record<string, string>): string | null {
  for (const q of questions) {
    const v = (answers[q.id] ?? "").trim();
    if (!v) { if (q.required) return `Please answer: ${q.label}`; continue; }
    if (v.length > (q.type === "long_text" ? 2000 : 300)) return `Your answer to "${q.label}" is too long`;
    if (q.type === "choice" && !(q.options ?? []).includes(v)) return `Pick one of the choices for "${q.label}"`;
    if (q.type === "url" && !isHttpUrl(v)) return `"${q.label}" needs a link starting with http:// or https://`;
  }
  return null;
}

// ---- CSV export -----------------------------------------------------------------------------------------------------------------
/** A cell that starts with = + - @ would run as a formula in Excel / Sheets; a leading apostrophe makes it plain text. Quotes are doubled. */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : String(v).replace(/\r?\n/g, " ");
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}
export interface ApplicationRow {
  id: string; status: AppStatus; created_at: string; reviewer_note: string | null; participants: number; team_id: string | null; team_name: string | null; contact: string | null;
  answers: Record<string, string>;
  applicant: { id: string; full_name: string | null; username: string | null; headline: string | null; college: string | null; avatar_url: string | null };
  members: { id: string; full_name: string | null; username: string | null; role: string | null }[];
}
export function applicationsCsv(rows: ApplicationRow[], questions: Question[]): string {
  const head = ["Applied on", "Status", "Name", "Username", "College", "Type", "Team", "Team members", "Participants", "Contact", "Reviewer note", ...questions.map((q) => q.label)];
  const lines = rows.map((r) => [
    r.created_at.slice(0, 10), APP_STATUS_META[r.status]?.label ?? r.status, r.applicant.full_name, r.applicant.username ? `@${r.applicant.username}` : "", r.applicant.college,
    r.team_id ? "Team" : "Solo", r.team_name, r.members.map((m) => m.full_name ?? m.username ?? "").join("; "), r.participants, r.contact, r.reviewer_note, ...questions.map((q) => r.answers?.[q.id] ?? ""),
  ].map(csvCell).join(","));
  return [head.map(csvCell).join(","), ...lines].join("\r\n");
}
export function filterApplications(rows: ApplicationRow[], f: { status: AppStatus | "all"; q: string }): ApplicationRow[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((r) => (f.status === "all" || r.status === f.status)
    && (!q || [r.applicant.full_name, r.applicant.username, r.team_name, r.applicant.college].some((x) => (x ?? "").toLowerCase().includes(q))));
}
