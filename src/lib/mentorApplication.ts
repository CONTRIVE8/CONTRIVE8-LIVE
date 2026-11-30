// The mentor application: the shape of the form, its validation (mirrors submit_mentor_application in the database, which is the real
// gate), the payload sent to it, the browser-side draft, and document checks. Pure functions so every rule is testable.

export interface ExperienceEntry { company: string; role: string; start: string; end: string; description: string }
export interface EducationEntry { institution: string; degree: string; field: string; year: string }
export interface CertificationEntry { name: string; issuer: string; year: string }
export interface LinkEntry { label: string; url: string }
export interface DocRef { path: string; name: string; kind: string; size?: string; type?: string }

export interface ApplicationDraft {
  full_name: string; headline: string; organization: string; job_title: string; industry: string; location: string;
  professional_email: string; linkedin_url: string; links: LinkEntry[];
  years_experience: string; bio: string; expertise_areas: string[]; skills: string[]; industries: string[];
  experience: ExperienceEntry[]; education: EducationEntry[]; certifications: CertificationEntry[]; achievements: string;
  audiences: string[]; formats: string[]; languages: string[]; availability_notes: string; outcomes: string; approach: string; motivation: string;
  documents: DocRef[]; declaration: boolean;
}

export type Errors = Record<string, string>;

export const STEPS = [
  { id: "basic", title: "Basic information" },
  { id: "background", title: "Professional background" },
  { id: "mentoring", title: "Mentorship profile" },
  { id: "evidence", title: "Supporting evidence" },
  { id: "review", title: "Review & submit" },
] as const;

export const EXPERTISE_OPTIONS = ["AI/ML", "Fundraising", "Product Management", "Business Strategy", "Growth Marketing", "Go-to-Market", "System Design", "Leadership", "UX Strategy", "Venture Capital", "Technical Architecture", "Content Strategy"];
export const AUDIENCE_OPTIONS = ["Students", "Early founders", "Career switchers", "Early-career professionals", "Researchers", "Investors"];
export const FORMAT_OPTIONS = [{ value: "online", label: "Online" }, { value: "in_person", label: "In person" }];

export const emptyExperience = (): ExperienceEntry => ({ company: "", role: "", start: "", end: "", description: "" });
export const emptyEducation = (): EducationEntry => ({ institution: "", degree: "", field: "", year: "" });
export const emptyCertification = (): CertificationEntry => ({ name: "", issuer: "", year: "" });

export function emptyDraft(): ApplicationDraft {
  return {
    full_name: "", headline: "", organization: "", job_title: "", industry: "", location: "", professional_email: "", linkedin_url: "", links: [],
    years_experience: "", bio: "", expertise_areas: [], skills: [], industries: [],
    experience: [emptyExperience()], education: [emptyEducation()], certifications: [], achievements: "",
    audiences: [], formats: [], languages: ["English"], availability_notes: "", outcomes: "", approach: "", motivation: "",
    documents: [], declaration: false,
  };
}

/** Prefill from what the profile already knows. Never overwrites anything the person has typed (draft values win). */
export function prefillFromProfile(base: ApplicationDraft, p: { full_name?: string | null; headline?: string | null; location?: string | null; bio?: string | null; linkedin_url?: string | null; skills?: string[] | null; website?: string | null; github_url?: string | null; portfolio_url?: string | null } | null | undefined): ApplicationDraft {
  if (!p) return base;
  const links: LinkEntry[] = base.links.length ? base.links : [
    p.github_url ? { label: "GitHub", url: p.github_url } : null,
    p.portfolio_url ? { label: "Portfolio", url: p.portfolio_url } : p.website ? { label: "Website", url: p.website } : null,
  ].filter((x): x is LinkEntry => !!x);
  return {
    ...base,
    full_name: base.full_name || p.full_name || "",
    headline: base.headline || p.headline || "",
    location: base.location || p.location || "",
    bio: base.bio || p.bio || "",
    linkedin_url: base.linkedin_url || p.linkedin_url || "",
    skills: base.skills.length ? base.skills : (p.skills ?? []).slice(0, 20),
    links,
  };
}

/** Start a re-application from the answers of the declined one (the declaration must be given again). */
export function draftFromApplication(a: Partial<Record<string, unknown>> | null | undefined): ApplicationDraft {
  const d = emptyDraft();
  if (!a) return d;
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
  const arr = <T,>(k: string): T[] => (Array.isArray(a[k]) ? (a[k] as T[]) : []);
  const txt = (k: string) => arr<string>(k).filter((x) => typeof x === "string");
  const exp = arr<Partial<ExperienceEntry>>("experience").map((e) => ({ ...emptyExperience(), ...e }));
  const edu = arr<Partial<EducationEntry>>("education").map((e) => ({ ...emptyEducation(), ...e }));
  return {
    ...d,
    full_name: s("full_name"), headline: s("headline"), organization: s("organization"), job_title: s("job_title"), industry: s("industry"), location: s("location"),
    professional_email: s("professional_email"), linkedin_url: s("linkedin_url"), links: arr<LinkEntry>("links"),
    years_experience: a.years_experience == null ? "" : String(a.years_experience), bio: s("bio"), expertise_areas: txt("expertise_areas"),
    skills: txt("skills"), industries: txt("industries"),
    experience: exp.length ? exp : d.experience, education: edu.length ? edu : d.education, certifications: arr<CertificationEntry>("certifications").map((c) => ({ ...emptyCertification(), ...c })),
    achievements: s("achievements"), audiences: txt("audiences"), formats: txt("formats"), languages: txt("languages").length ? txt("languages") : d.languages,
    availability_notes: s("availability_notes"), outcomes: s("outcomes"), approach: s("approach"), motivation: s("motivation"),
    documents: [], declaration: false,
  };
}

const isUrl = (v: string) => /^https?:\/\/\S+$/i.test(v.trim());
const isEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
const blank = (v: string) => v.trim() === "";

export function validateStep(d: ApplicationDraft, step: number): Errors {
  const e: Errors = {};
  if (step === 0) {
    if (d.full_name.trim().length < 2) e.full_name = "Enter your full name.";
    if (d.headline.trim().length < 3) e.headline = "Add a professional headline, for example \"Staff engineer at Acme\".";
    else if (d.headline.trim().length > 160) e.headline = "Keep the headline under 160 characters.";
    if (blank(d.linkedin_url)) e.linkedin_url = "Add your LinkedIn profile link.";
    else if (!isUrl(d.linkedin_url)) e.linkedin_url = "The link should start with https://";
    if (!blank(d.professional_email) && !isEmail(d.professional_email)) e.professional_email = "That email address does not look right.";
    d.links.forEach((l, i) => { if (!blank(l.url) && !isUrl(l.url)) e[`links.${i}`] = "The link should start with https://"; });
  }
  if (step === 1) {
    const y = Number(d.years_experience);
    if (blank(d.years_experience) || !Number.isInteger(y) || y < 0 || y > 60) e.years_experience = "Enter your years of experience as a whole number from 0 to 60.";
    if (d.bio.trim().length < 20) e.bio = "Tell us a bit more (at least 20 characters).";
    else if (d.bio.trim().length > 3000) e.bio = "Keep this under 3000 characters.";
    if (d.expertise_areas.length === 0) e.expertise_areas = "Choose at least one area you can mentor in.";
    const exp = d.experience.filter((x) => !(blank(x.company) && blank(x.role) && blank(x.description) && blank(x.start) && blank(x.end)));
    if (exp.length === 0) e.experience = "Add at least one work experience entry.";
    exp.forEach((x, i) => { if (blank(x.company) || blank(x.role)) e[`experience.${i}`] = "Each entry needs a company and a role."; });
    const edu = d.education.filter((x) => !(blank(x.institution) && blank(x.degree) && blank(x.field) && blank(x.year)));
    if (edu.length === 0) e.education = "Add at least one education or qualification entry.";
    edu.forEach((x, i) => { if (blank(x.institution)) e[`education.${i}`] = "Each entry needs an institution."; });
    d.certifications.forEach((c, i) => { if (!blank(c.issuer) && blank(c.name)) e[`certifications.${i}`] = "Give the certification a name."; });
  }
  if (step === 2) {
    if (d.formats.length === 0) e.formats = "Choose online, in person, or both.";
    if (d.languages.length === 0) e.languages = "Add at least one language.";
    if (d.motivation.trim().length < 20) e.motivation = "Tell us why you want to mentor (at least 20 characters).";
    else if (d.motivation.trim().length > 3000) e.motivation = "Keep this under 3000 characters.";
    if (d.approach.length > 2000) e.approach = "Keep this under 2000 characters.";
    if (d.outcomes.length > 1500) e.outcomes = "Keep this under 1500 characters.";
    if (d.availability_notes.length > 500) e.availability_notes = "Keep this under 500 characters.";
  }
  if (step === 3) {
    if (d.achievements.length > 2000) e.achievements = "Keep this under 2000 characters.";
  }
  if (step === 4) {
    if (!d.declaration) e.declaration = "Please confirm the declaration to submit.";
  }
  return e;
}

/** First step that has an error (so "Submit" can send the person to the part they have to fix), or -1. */
export function firstInvalidStep(d: ApplicationDraft): number {
  for (let s = 0; s < STEPS.length; s++) if (Object.keys(validateStep(d, s)).length) return s;
  return -1;
}

export function allErrors(d: ApplicationDraft): Errors {
  return STEPS.reduce<Errors>((acc, _s, i) => ({ ...acc, ...validateStep(d, i) }), {});
}

/** What is sent to submit_mentor_application. Blank entries are dropped; the database validates everything again. */
export function toPayload(d: ApplicationDraft) {
  const t = (v: string) => v.trim();
  const keep = (rows: object[]): Record<string, string>[] => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, t(String(v ?? ""))]))).filter((r) => Object.values(r).some(Boolean));
  const uniq = (xs: string[]) => xs.map(t).filter((x, i, all) => x && all.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);   // case-insensitive, like the database
  return {
    full_name: t(d.full_name), headline: t(d.headline), organization: t(d.organization), job_title: t(d.job_title), industry: t(d.industry), location: t(d.location),
    professional_email: t(d.professional_email), linkedin_url: t(d.linkedin_url), links: keep(d.links).filter((l) => l.url),
    years_experience: Number(d.years_experience), bio: t(d.bio), expertise_areas: uniq(d.expertise_areas), skills: uniq(d.skills), industries: uniq(d.industries),
    experience: keep(d.experience), education: keep(d.education), certifications: keep(d.certifications), achievements: t(d.achievements),
    audiences: uniq(d.audiences), formats: uniq(d.formats), languages: uniq(d.languages), availability_notes: t(d.availability_notes),
    outcomes: t(d.outcomes), approach: t(d.approach), motivation: t(d.motivation),
    documents: d.documents.map((x) => ({ path: x.path, name: x.name, kind: x.kind, size: x.size ?? "", type: x.type ?? "" })),
    declaration: d.declaration === true,
  };
}

// ---- documents -------------------------------------------------------------------------------------------------------------------------

export const DOC_MAX_BYTES = 10 * 1024 * 1024;
export const DOC_MAX_COUNT = 6;
export const DOC_TYPES: Record<string, string> = {
  "application/pdf": "PDF", "image/png": "PNG image", "image/jpeg": "JPEG image", "image/webp": "WebP image",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint",
};
export const DOC_KINDS = [{ value: "resume", label: "Resume / CV" }, { value: "portfolio", label: "Portfolio" }, { value: "certificate", label: "Certificate" }, { value: "other", label: "Other" }];

/** Returns a message when the file cannot be accepted, otherwise null. The bucket enforces the same limits. */
export function documentProblem(file: { name: string; size: number; type: string }, existingCount: number): string | null {
  if (existingCount >= DOC_MAX_COUNT) return `You can attach at most ${DOC_MAX_COUNT} documents.`;
  if (file.size <= 0) return `${file.name} is empty.`;
  if (file.size > DOC_MAX_BYTES) return `${file.name} is larger than 10 MB.`;
  if (!DOC_TYPES[file.type]) return `${file.name}: only PDF, PNG, JPEG, WebP, Word and PowerPoint files are accepted.`;
  return null;
}

/** A storage-safe object name inside the person's own folder. */
export function documentPath(userId: string, fileName: string, uid: string): string {
  const safe = fileName.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_").slice(-80) || "file";
  return `${userId}/${uid}-${safe}`;
}

// ---- draft kept in this browser ---------------------------------------------------------------------------------------------------------

const draftKey = (userId: string) => `contrive8:mentor-apply-draft:${userId}`;

export function loadDraft(userId: string): { draft: ApplicationDraft; step: number } | null {
  try {
    const raw = window.localStorage.getItem(draftKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { draft?: Partial<ApplicationDraft>; step?: number };
    if (!parsed || typeof parsed !== "object" || !parsed.draft) return null;
    // anything missing from an older draft falls back to its empty value, and the declaration is never restored: it is given at submit time
    return { draft: { ...emptyDraft(), ...parsed.draft, declaration: false }, step: Math.min(Math.max(Number(parsed.step) || 0, 0), STEPS.length - 1) };
  } catch { return null; }
}
export function saveDraft(userId: string, draft: ApplicationDraft, step: number): boolean {
  try { window.localStorage.setItem(draftKey(userId), JSON.stringify({ draft: { ...draft, declaration: false }, step })); return true; } catch { return false; }
}
export function clearDraft(userId: string) {
  try { window.localStorage.removeItem(draftKey(userId)); } catch { /* storage unavailable: nothing to clear */ }
}

// ---- messages --------------------------------------------------------------------------------------------------------------------------

/** Turns a database error into words the applicant can act on. */
export function applicationError(err: unknown): string {
  const msg = (err && typeof err === "object" && "message" in err ? String((err as { message: unknown }).message) : String(err ?? "")).trim();
  if (/jwt|not authenticated|sign in/i.test(msg)) return "Your session expired. Please sign in again and your draft will still be here.";
  if (/failed to fetch|network|load failed/i.test(msg)) return "We could not reach the server. Check your connection and try again; nothing was submitted.";
  if (/closed right now/i.test(msg)) return "Mentor applications are closed right now. Please try again later.";
  return msg || "Something went wrong and the application was not submitted. Please try again.";
}

export const APPLICATION_STATUS_LABEL: Record<string, string> = { pending: "Pending review", approved: "Approved", rejected: "Not approved", suspended: "Suspended" };

export const STATUS_COLORS: Record<string, string> = {
  pending: "bg-warning/10 text-warning",
  approved: "bg-success/10 text-success",
  rejected: "bg-destructive/10 text-destructive",
  suspended: "bg-muted text-muted-foreground",
};
