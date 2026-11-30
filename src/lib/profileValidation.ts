/**
 * What counts as a real name, headline and skill on a CONTRIVE8 profile.
 *
 * These rules are STRUCTURAL (they look at what was typed, not at a fixed vocabulary), so international names and new or
 * specialised skills pass. The database has an identical twin (public.profile_name_ok / profile_headline_ok /
 * profile_skill_ok in migration 20261101100000) that refuses the same input from direct API calls; the test-suites run
 * the same cases through both. Change one, change the other.
 *
 * "letter-like" below means: not a digit, not whitespace and not ASCII punctuation (so every script counts, English or not).
 */

export const NAME_MIN = 2;
export const NAME_MAX = 80;
export const HEADLINE_MIN = 3;
export const HEADLINE_MAX = 120;
export const SKILL_MIN = 2;
export const SKILL_MAX = 40;
export const MAX_PROFILE_SKILLS = 30;
export const REQUIRED_SKILL_COUNT = 3;

/** Collapse runs of whitespace to one space and trim the ends. Nothing else about the text is changed. */
export const squish = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

const NON_LETTER = /[ -/:-@[-`{-~0-9\s]/g;
const letterCount = (s: string) => Array.from(s.replace(NON_LETTER, "")).length;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const allSame = (s: string) => { const cs = Array.from(s.toLowerCase().replace(/[\s\-'’.]/g, "")); return cs.length > 1 && cs.every((c) => c === cs[0]); };

export interface Checked { ok: boolean; value: string; error?: string }
const bad = (value: string, error: string): Checked => ({ ok: false, value, error });
const good = (value: string): Checked => ({ ok: true, value });

// ---- full name -------------------------------------------------------------------------------------------------------------------------
const NAME_PLACEHOLDERS = new Set(["test", "testing", "asdf", "asdfgh", "qwerty", "user", "username", "name", "fullname", "full name", "your name", "my name", "admin", "na", "n/a", "none", "null", "undefined", "unknown", "anonymous", "abc", "xyz", "xxx", "firstname lastname", "first last"]);
const NAME_FORBIDDEN = /[0-9_@#$%^&*()+=<>{}|\\/~`!?:;,"\[\]]/;

export function validateFullName(raw: unknown): Checked {
  const v = squish(raw);
  if (!v) return bad(v, "Enter your full name.");
  if (Array.from(v).length < NAME_MIN) return bad(v, "Your name needs at least 2 letters.");
  if (Array.from(v).length > NAME_MAX) return bad(v, `Keep your name to ${NAME_MAX} characters or fewer.`);
  if (CONTROL.test(v)) return bad(v, "Your name contains characters that aren't allowed.");
  if (/^[0-9\s]+$/.test(v)) return bad(v, "A name can't be only numbers.");
  if (NAME_FORBIDDEN.test(v)) return bad(v, "Use letters only - spaces, hyphens, apostrophes and full stops are fine. Numbers and symbols aren't allowed.");
  if (/^[\-'’.]/.test(v) || /[\-'’.]{2,}/.test(v)) return bad(v, "That doesn't look like a real name.");
  if (letterCount(v) < NAME_MIN) return bad(v, "Your name needs at least 2 letters.");
  if (/(.)\1{2,}/u.test(v.toLowerCase()) || allSame(v)) return bad(v, "That doesn't look like a real name.");
  if (NAME_PLACEHOLDERS.has(v.toLowerCase())) return bad(v, "Enter your real name, not a placeholder.");
  return good(v);
}

// ---- headline / role -------------------------------------------------------------------------------------------------------------------
const HEADLINE_PLACEHOLDERS = new Set(["n/a", "na", "none", "null", "undefined", "test", "testing", "asdf", "asdfgh", "qwerty", "abc", "xxx", "headline", "role", "title", "student role", "your headline"]);

export function validateHeadline(raw: unknown): Checked {
  const v = squish(raw);
  if (!v) return bad(v, "Tell people what you do, e.g. Computer Science Student | Aspiring Entrepreneur.");
  if (Array.from(v).length < HEADLINE_MIN) return bad(v, "Your headline needs at least 3 letters.");
  if (Array.from(v).length > HEADLINE_MAX) return bad(v, `Keep your headline to ${HEADLINE_MAX} characters or fewer.`);
  if (CONTROL.test(v)) return bad(v, "Your headline contains characters that aren't allowed.");
  if (/^[0-9\s]+$/.test(v)) return bad(v, "A headline can't be only numbers.");
  if (letterCount(v) < HEADLINE_MIN) return bad(v, "Use words to describe your role - symbols and numbers alone aren't enough.");
  if (/(.)\1{4,}/u.test(v.toLowerCase()) || allSame(v)) return bad(v, "That doesn't look like a real headline.");
  if (new Set(Array.from(v.replace(NON_LETTER, "").toLowerCase())).size < 2) return bad(v, "That doesn't look like a real headline.");
  if (HEADLINE_PLACEHOLDERS.has(v.toLowerCase())) return bad(v, "Describe your actual role or what you're studying.");
  return good(v);
}

// ---- skills ----------------------------------------------------------------------------------------------------------------------------
/** Single-letter / symbol skills that are real (languages). Everything else needs at least two letters. */
const SHORT_SKILLS = new Set(["c", "r", "c#", "c++", "f#", "d3", "go"]);
/** Words people type that describe nothing they can do. Exact whole-entry matches only - "machine learning" is fine, "learning" is not. */
export const SKILL_FILLER = new Set([
  "free", "living", "finding", "good", "nice", "great", "best", "very", "none", "na", "n/a", "null", "undefined", "test", "testing", "asdf", "asdfgh", "qwerty", "qwe", "zxcv", "abc", "abcd", "xyz", "xxx",
  "hello", "hi", "yes", "no", "ok", "okay", "etc", "skill", "skills", "anything", "everything", "nothing", "something", "lol", "random", "stuff", "things", "thing", "work", "working", "life", "love", "happy",
  "me", "myself", "yeah", "idk", "dunno", "whatever", "many", "more", "some", "other", "others", "lorem", "ipsum", "learning", "looking", "doing", "being", "going", "making", "trying", "just", "like",
]);
const SKILL_FORBIDDEN = /[@$%^*=<>{}|\\~`!?:;"\[\]]/;

export function validateSkill(raw: unknown): Checked {
  const v = squish(raw);
  const key = v.toLowerCase();
  if (!v) return bad(v, "Type a skill first.");
  if (Array.from(v).length > SKILL_MAX) return bad(v, `Keep each skill to ${SKILL_MAX} characters or fewer.`);
  if (CONTROL.test(v)) return bad(v, `“${v}” contains characters that aren't allowed.`);
  if (/^[0-9\s.\-+/]+$/.test(v) && !SHORT_SKILLS.has(key)) return bad(v, `“${v}” isn't a skill - numbers alone don't count.`);
  if (SKILL_FORBIDDEN.test(v)) return bad(v, `“${v}” contains symbols that aren't used in skill names.`);
  if (SHORT_SKILLS.has(key)) return good(v);
  if (Array.from(v).length < SKILL_MIN || letterCount(v) < 2) return bad(v, `“${v}” is too short to be a skill.`);
  if (/(.)\1{3,}/u.test(key) || allSame(v)) return bad(v, `“${v}” doesn't look like a real skill.`);
  if (/^(https?:|www\.)/.test(key)) return bad(v, "Add the skill itself, not a link.");
  if (SKILL_FILLER.has(key)) return bad(v, `“${v}” isn't a specific skill. Try something like “React”, “Public Speaking” or “Data Analysis”.`);
  return good(v);
}

/** Split "React, Python ; UI Design" into entries (commas, semicolons and new lines separate them). */
export const splitSkills = (raw: string): string[] => raw.split(/[,;\n]+/).map(squish).filter(Boolean);

/** Case-insensitive identity of a skill. */
export const skillKey = (s: string) => squish(s).toLocaleLowerCase();

export interface SkillsCheck { ok: boolean; skills: string[]; error?: string }

/** Add one or several comma-separated skills to the current list. Refuses the whole entry if any part is invalid, and names the culprit. */
export function addValidatedSkills(current: string[], raw: string): SkillsCheck {
  const parts = splitSkills(raw);
  if (parts.length === 0) return { ok: false, skills: current, error: "Type a skill first." };
  const seen = new Set(current.map(skillKey));
  const added: string[] = [];
  for (const p of parts) {
    const c = validateSkill(p);
    if (!c.ok) return { ok: false, skills: current, error: c.error };
    if (seen.has(skillKey(c.value))) return { ok: false, skills: current, error: `“${c.value}” is already on your list.` };
    seen.add(skillKey(c.value));
    added.push(c.value);
  }
  if (current.length + added.length > MAX_PROFILE_SKILLS) return { ok: false, skills: current, error: `You can list up to ${MAX_PROFILE_SKILLS} skills.` };
  return { ok: true, skills: [...current, ...added] };
}

/** The distinct valid skills in a stored list (what completion counts). */
export function validSkills(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    if (typeof s !== "string") continue;
    const c = validateSkill(s);
    if (c.ok && !seen.has(skillKey(c.value))) { seen.add(skillKey(c.value)); out.push(c.value); }
  }
  return out;
}

/** "2 of 3 skills added" */
export const skillProgressLabel = (n: number) => (n >= REQUIRED_SKILL_COUNT ? `${n} skills added` : `${n} of ${REQUIRED_SKILL_COUNT} skills added`);

// ---- turning a database refusal into "which field, what to say" -------------------------------------------------------------------------
export type ProfileField = "full_name" | "username" | "headline" | "skills";
export interface FieldProblem { field: ProfileField | null; message: string }

/** The database refuses bad input with a readable message (and 23505 for a taken username). Show it beside the right field. */
export function mapProfileSaveError(err: { message?: string; code?: string } | null | undefined): FieldProblem {
  const message = err?.message || "Couldn't save your profile. Please try again.";
  if (err?.code === "23505" || /duplicate key|unique constraint|profiles_username_lower_unique/i.test(message)) return { field: "username", message: "That username is already taken. Please choose another." };
  if (/username/i.test(message)) return { field: "username", message };
  if (/full name/i.test(message)) return { field: "full_name", message };
  if (/headline/i.test(message)) return { field: "headline", message };
  if (/skill/i.test(message)) return { field: "skills", message };
  return { field: null, message };
}
