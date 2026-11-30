// Small pure helpers for the admin screens (kept free of React so they can be unit tested).
import type { AppRoleName } from "./adminApi";

export const BASE_ROLES = ["student", "innovator", "startup", "investor"] as const;
export const ALL_ROLES: AppRoleName[] = ["student", "innovator", "startup", "investor", "mentor", "admin"];
/** Roles an audience can be picked from. These are the real values of the database enum; there is no "founder". */
export const AUDIENCE_ROLES = ["all", "student", "innovator", "startup", "investor", "mentor", "admin"] as const;
/** A broadcast to at least this many people needs an extra confirmation. */
export const LARGE_AUDIENCE = 50;
export const PAGE_SIZE = 20;

/** The role to show in a table when someone has several: admin > mentor > the everyday role. */
export function primaryRole(roles: string[] | null | undefined): string {
  const r = roles ?? [];
  if (r.includes("admin")) return "admin";
  if (r.includes("mentor")) return "mentor";
  return r.find((x) => (BASE_ROLES as readonly string[]).includes(x)) ?? "student";
}

export function baseRoleOf(roles: string[] | null | undefined): string {
  return (roles ?? []).find((x) => (BASE_ROLES as readonly string[]).includes(x)) ?? "student";
}

export function pageCount(total: number, size = PAGE_SIZE): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, size)));
}

/** "Showing 21-40 of 133" (or "No results"). */
export function rangeLabel(total: number, offset: number, shown: number): string {
  if (total <= 0 || shown <= 0) return "No results";
  return `Showing ${offset + 1}-${offset + shown} of ${total}`;
}

export function reasonOk(reason: string | null | undefined, min = 3): boolean {
  return (reason ?? "").trim().length >= min;
}

export interface WeightCheck { ok: boolean; total: number; error?: string }
/** Weights are whole numbers 0-100 and at least one must be above 0 (the score divides by their total). */
export function checkWeights(w: Record<string, number | string>): WeightCheck {
  let total = 0;
  for (const [k, raw] of Object.entries(w)) {
    const v = typeof raw === "string" ? (raw.trim() === "" ? NaN : Number(raw)) : raw;
    if (!Number.isFinite(v)) return { ok: false, total, error: `${k} must be a number` };
    if (v < 0 || v > 100) return { ok: false, total, error: `${k} must be between 0 and 100` };
    if (!Number.isInteger(v)) return { ok: false, total, error: `${k} must be a whole number` };
    total += v;
  }
  if (total <= 0) return { ok: false, total, error: "At least one weight must be above 0" };
  return { ok: true, total };
}

/** What share of the score a weight really carries (weights are divided by their total). */
export function weightShare(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

export const ACTION_LABELS: Record<string, string> = {
  "role.changed": "Role changed", "role.admin_granted": "Admin granted", "role.admin_removed": "Admin removed",
  "user.banned": "Account suspended", "user.unbanned": "Account restored",
  "report.reviewed": "Report reviewed", "report.resolved": "Report resolved", "report.dismissed": "Report dismissed",
  "startup.verified": "Startup verified", "startup.unverified": "Startup unverified", "startup.featured": "Startup featured", "startup.unfeatured": "Startup unfeatured",
  "job.activated": "Job activated", "job.deactivated": "Job deactivated", "job.deleted": "Job deleted",
  "talent.featured": "Talent featured", "talent.unfeatured": "Talent unfeatured", "talent.deleted": "Talent deleted",
  "hackathon.verified": "Hackathon verified", "hackathon.unverified": "Hackathon unverified",
  "ai.settings_changed": "AI settings changed", "broadcast.sent": "Broadcast sent",
  "mentor.application_approved": "Mentor application approved", "mentor.application_rejected": "Mentor application declined",
  "mentor.review_hidden": "Mentor review hidden", "mentor.review_restored": "Mentor review restored",
};

export function actionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  if (action.startsWith("learning.")) return `Learning: ${action.slice(9).replace(/_/g, " ")}`;
  if (action.startsWith("settings.")) return `Setting changed: ${action.slice(9).replace(/_/g, " ")}`;
  return action.replace(/[._]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Filter choices for the activity log. Entries written by the retired startup / job tools keep their labels (ACTION_LABELS) but are no longer offered as a filter. */
export const ACTION_GROUPS = ["role", "user", "report", "talent", "hackathon", "settings", "ai", "broadcast", "mentor", "learning"] as const;

/** Local date (YYYY-MM-DD) n days before today, for the default analytics range. */
export function isoDaysAgo(n: number, now = new Date()): string {
  const d = new Date(now.getTime() - n * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The end of a chosen day as an exclusive upper bound (the next midnight) for the activity log filter. */
export function endOfDayExclusive(date: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}
export function startOfDay(date: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  return new Date(`${date}T00:00:00`).toISOString();
}

/** A new random key for one send of a broadcast (re-using it makes a retry safe: the server delivers only once). */
export function newSendKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Keeps characters that would break a PostgREST filter string (commas, brackets, wildcards) out of a search box value. */
export function sanitizeSearch(input: string): string {
  return input.replace(/[,()%*\\"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export interface VersionRow { workspace_id: string; version: number; score: number | null }
export interface Evolution { id: string; versions: number; first: number; last: number; delta: number }
/**
 * Score change per workspace: first version's score -> latest version's score. Only workspaces with at least two
 * scored versions count (a single version has nothing to compare). Versions with no score are ignored.
 */
export function computeEvolution(rows: VersionRow[]): Evolution[] {
  const by = new Map<string, VersionRow[]>();
  for (const r of rows) {
    if (r.score == null || !Number.isFinite(r.score)) continue;
    const list = by.get(r.workspace_id) ?? [];
    list.push(r);
    by.set(r.workspace_id, list);
  }
  const out: Evolution[] = [];
  for (const [id, list] of by) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.version - b.version);
    const first = list[0].score as number, last = list[list.length - 1].score as number;
    out.push({ id, versions: list.length, first, last, delta: last - first });
  }
  return out.sort((a, b) => b.delta - a.delta);
}
