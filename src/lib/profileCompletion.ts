import { usernameSchema } from "@/lib/validations";
import { validSkills, validateFullName, validateHeadline, REQUIRED_SKILL_COUNT } from "@/lib/profileValidation";
import { storagePathFromPublicUrl } from "@/lib/profileImage";

/**
 * PROFILE COMPLETION GATE: the five things CONTRIVE8 needs to know who someone is.
 *
 * Required (and ONLY these count): full name, a unique @username, a headline / role, a real profile photo, and at least
 * 3 skills. Bio, education, experience, portfolio, social links, interests and location are optional and are never
 * looked at here. Each requirement is worth 20%, so the score is a plain percentage.
 *
 * This is the one place the rules live. The completion screen, the route guard and the tests all use it.
 * (The database has a twin, public.profile_completion(), for server-side use; a test runs the same cases through both.)
 */
export const COMPLETE_PROFILE_PATH = "/complete-profile";
export const REQUIRED_SKILLS = REQUIRED_SKILL_COUNT;
export const POINTS_EACH = 20;

export type CompletionKey = "full_name" | "username" | "headline" | "photo" | "skills";
export const COMPLETION_ORDER: readonly CompletionKey[] = ["full_name", "username", "headline", "photo", "skills"];
export const COMPLETION_LABELS: Record<CompletionKey, string> = { full_name: "Full Name", username: "@Username", headline: "Headline / Role", photo: "Profile Photo", skills: "Skills" };

export interface CompletionInput { full_name?: string | null; username?: string | null; headline?: string | null; avatar_url?: string | null; skills?: unknown }
export interface CompletionItem { key: CompletionKey; label: string; done: boolean; /** short status, e.g. "@algo" or "2 / 3 added" */ detail: string; /** what to do when it is not done */ hint: string; action: "Add" | "Complete" }
export interface ProfileCompletion { items: CompletionItem[]; percent: number; complete: boolean; missing: CompletionKey[]; doneCount: number; skillsCount: number }

const trim = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Real-name / real-headline checks: the same structural rules the database applies (see lib/profileValidation). */
export const isMeaningfulName = (v: unknown) => validateFullName(v).ok;
/** Exactly the existing username rule (3-30 chars: lowercase letters, numbers, . or _). Uniqueness is enforced by the database. */
export const isValidUsername = (v: unknown) => usernameSchema.safeParse(trim(v)).success;
export const isMeaningfulHeadline = (v: unknown) => validateHeadline(v).ok;

/** Pictures that are not a real photo: generators, defaults, blanks, placeholders, vector art. */
const NOT_A_PHOTO = /placeholder|ui-avatars\.com|dicebear|robohash|pravatar|randomuser\.me|identicon|boringavatars|multiavatar|\/(?:default|blank|no)[-_]?(?:avatar|profile|user|image|photo|pic)|(?:default|blank|no)[-_](?:avatar|profile|user|image|photo|pic)|avatar[-_](?:default|placeholder|blank)|gravatar\.com\/avatar\/[^?]*\?[^#]*\bd=(?:mp|mm|identicon|monsterid|wavatar|retro|robohash|blank)|\.svg(?:[?#]|$)/i;

/**
 * Is this a usable profile photo address? https only, a parseable URL, and not a default / generated / placeholder image.
 * (Whether the image still LOADS is checked separately in the browser: see lib/imageProbe.)
 */
export function isValidPhotoUrl(url: unknown): boolean {
  const t = trim(url);
  if (t.length < 12 || t.length > 2048) return false;
  let u: URL;
  try { u = new URL(t); } catch { return false; }
  if (u.protocol !== "https:" || !u.hostname.includes(".")) return false;
  return !NOT_A_PHOTO.test(t);
}
/** A photo uploaded through CONTRIVE8 itself (it lives in our avatars bucket). */
export const isOwnUpload = (url: unknown) => storagePathFromPublicUrl(typeof url === "string" ? url : null) !== null;

/** How many DISTINCT VALID skills are saved ("free", numbers-only, duplicates and the like do not count). */
export function distinctSkillCount(skills: unknown): number {
  return validSkills(skills).length;
}

export function computeProfileCompletion(p: CompletionInput | null | undefined, opts: { photoBroken?: boolean } = {}): ProfileCompletion {
  const skillsCount = distinctSkillCount(p?.skills);
  const photoFormat = isValidPhotoUrl(p?.avatar_url);
  const defs: Omit<CompletionItem, "label">[] = [
    { key: "full_name", done: isMeaningfulName(p?.full_name), detail: trim(p?.full_name) || "Not added yet", hint: "Add the name people will know you by", action: "Complete" },
    { key: "username", done: isValidUsername(p?.username), detail: trim(p?.username) ? `@${trim(p?.username)}` : "Not chosen yet", hint: "Choose a unique @username", action: "Complete" },
    { key: "headline", done: isMeaningfulHeadline(p?.headline), detail: trim(p?.headline) || "Not added yet", hint: "Tell people your role, e.g. Full Stack Developer", action: "Add" },
    { key: "photo", done: photoFormat && !opts.photoBroken, detail: photoFormat && !opts.photoBroken ? "Photo added" : opts.photoBroken && photoFormat ? "We couldn't load your current photo" : "No photo yet", hint: "Add a real photo of yourself", action: "Add" },
    { key: "skills", done: skillsCount >= REQUIRED_SKILLS, detail: skillsCount >= REQUIRED_SKILLS ? `${skillsCount} added` : `${skillsCount} / ${REQUIRED_SKILLS} added`, hint: `Add at least ${REQUIRED_SKILLS} skills`, action: "Add" },
  ];
  const items: CompletionItem[] = defs.map((d) => ({ ...d, label: COMPLETION_LABELS[d.key] }));
  const doneCount = items.filter((i) => i.done).length;
  return { items, percent: doneCount * POINTS_EACH, complete: doneCount === items.length, missing: items.filter((i) => !i.done).map((i) => i.key), doneCount, skillsCount };
}
