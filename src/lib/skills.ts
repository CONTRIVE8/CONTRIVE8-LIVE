import { validateSkill, addValidatedSkills } from "@/lib/profileValidation";

/** Skills on a profile: add, rename, remove. Pure functions (no I/O) so the rules are easy to test. */
export const MAX_SKILLS = 30;
export const MAX_SKILL_LENGTH = 40;

// Both shapes carry both fields so callers can read `.error` / `.skills` without narrowing (this project compiles
// without strictNullChecks, where checking `.ok` does not narrow a union).
export type SkillResult = { ok: true; skills: string[]; error?: undefined } | { ok: false; error: string; skills?: undefined };

export const normalizeSkill = (raw: string) => raw.replace(/\s+/g, " ").trim();
const key = (s: string) => s.toLocaleLowerCase();

/** "python, React ; AI/ML" -> ["python", "React", "AI/ML"] (pasting a list works). */
export function parseSkillInput(raw: string): string[] {
  return raw.split(/[,;\n]+/).map(normalizeSkill).filter(Boolean);
}

/** Tolerant read of whatever the database returned. */
export function cleanSkills(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").map(normalizeSkill).filter(Boolean) : [];
}

export function addSkills(current: string[], raw: string): SkillResult {
  const r = addValidatedSkills(current, raw);
  return r.ok ? { ok: true, skills: r.skills } : { ok: false, error: r.error ?? "That skill can't be added." };
}

export function renameSkill(current: string[], index: number, raw: string): SkillResult {
  if (index < 0 || index >= current.length) return { ok: false, error: "That skill no longer exists." };
  const next = normalizeSkill(raw);
  if (!next) return { ok: false, error: "A skill can't be empty. Remove it instead." };
  const checked = validateSkill(next);
  if (!checked.ok) return { ok: false, error: checked.error ?? "That skill can't be used." };
  if (current.some((s, i) => i !== index && key(s) === key(next))) return { ok: false, error: "That skill is already on your list." };
  if (next === current[index]) return { ok: true, skills: current };
  return { ok: true, skills: current.map((s, i) => (i === index ? next : s)) };
}

export const removeSkill = (current: string[], index: number): string[] => current.filter((_, i) => i !== index);
