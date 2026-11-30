import { safeExternalUrl } from "@/lib/profileRules";

export interface AchievementInput { title: string; description: string; achieved_on: string; url: string }
export interface AchievementClean { title: string; description: string | null; achieved_on: string | null; url: string | null }
type FieldErrors = Partial<Record<keyof AchievementInput, string>>;
// Both shapes carry both fields so callers need no narrowing (this project compiles without strictNullChecks).
export type AchievementCheck = { ok: true; value: AchievementClean; errors?: undefined } | { ok: false; errors: FieldErrors; value?: undefined };

export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 500;
export const URL_MAX = 300;
export const MAX_ACHIEVEMENTS = 50;

const isoDate = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;

/** Mirrors the database rules (title, description, link, no future date) so the form can explain problems before saving. */
export function validateAchievement(input: AchievementInput, today: Date = new Date()): AchievementCheck {
  const errors: Partial<Record<keyof AchievementInput, string>> = {};
  const title = input.title.trim();
  const description = input.description.trim();
  const url = input.url.trim();
  const date = input.achieved_on.trim();

  if (!title) errors.title = "Give it a title.";
  else if (title.length > TITLE_MAX) errors.title = `Keep the title to ${TITLE_MAX} characters or fewer.`;
  if (description.length > DESCRIPTION_MAX) errors.description = `Keep the description to ${DESCRIPTION_MAX} characters or fewer.`;

  let normalizedUrl: string | null = null;
  if (url) {
    normalizedUrl = safeExternalUrl(url);
    if (!normalizedUrl || normalizedUrl.length > URL_MAX) errors.url = "Enter a valid web link (https://…).";
  }

  let achieved_on: string | null = null;
  if (date) {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || isoDate(parsed) !== date) errors.achieved_on = "Enter a valid date.";
    else if (date > isoDate(today)) errors.achieved_on = "Pick a date that isn't in the future.";
    else achieved_on = date;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { title, description: description || null, achieved_on, url: normalizedUrl } };
}

/** "2026-03-15" -> "March 2026" (UTC, so the day never shifts with the viewer's time zone). */
export function formatAchievementDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
