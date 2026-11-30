// Advanced AI quotas (Admin → AI & Platform Usage → Rate Limiting → Advanced Quotas). The database decides and enforces; this file reads, validates input for friendlier
// errors, and words things. Nothing here counts usage or grants access, and every admin call is checked again by the database function it calls.
import { rpc } from "@/lib/adminApi";
import type { Range } from "@/lib/platformUsage";

export const GLOBAL_FEATURE = "all-ai";
export const QUOTA_ROLES = ["student", "innovator", "startup", "investor", "mentor", "admin"] as const;
export type QuotaRole = (typeof QUOTA_ROLES)[number];

export interface QuotaPolicy {
  id: string; name: string; feature: string; scope: "user" | "ip"; role_scope: QuotaRole | null; enabled: boolean;
  max_requests: number; window_seconds: number; burst_limit: number | null; daily_quota: number | null; monthly_quota: number | null;
  minute_quota: number | null; token_hour_quota: number | null; token_day_quota: number | null; token_month_quota: number | null;
  max_input_tokens: number | null; max_output_tokens: number | null; max_total_tokens: number | null; max_concurrent: number | null; global_concurrent: number | null;
  updated_at: string; updated_by_name: string | null;
}
/** The limits a policy or an override can carry. null = that limit is switched off (policy) / not overridden (override). */
export const LIMIT_KEYS = ["max_requests", "minute_quota", "daily_quota", "monthly_quota", "token_hour_quota", "token_day_quota", "token_month_quota", "max_input_tokens", "max_output_tokens", "max_total_tokens", "max_concurrent"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];
export const LIMIT_LABELS: Record<LimitKey, string> = {
  max_requests: "Requests per window", minute_quota: "Requests per minute", daily_quota: "Requests per day", monthly_quota: "Requests per month",
  token_hour_quota: "Tokens per hour", token_day_quota: "Tokens per day", token_month_quota: "Tokens per month",
  max_input_tokens: "Max input tokens per request", max_output_tokens: "Max output tokens per request", max_total_tokens: "Max total tokens per request", max_concurrent: "Concurrent requests per person",
};

export interface Override {
  id: string; user_id: string; feature: string | null; suspended: boolean; starts_at: string | null; expires_at: string | null; tokens_reset_at: string | null; reason: string | null; updated_at: string;
  max_requests: number | null; minute_quota: number | null; daily_quota: number | null; monthly_quota: number | null; token_hour_quota: number | null; token_day_quota: number | null; token_month_quota: number | null;
  max_input_tokens: number | null; max_output_tokens: number | null; max_total_tokens: number | null; max_concurrent: number | null;
}
export type Effective = { unlimited?: boolean; window_seconds?: number; source?: string; override_id?: string | null; global_concurrent?: number | null } & Partial<Record<LimitKey, number | null>> & Record<string, unknown>;
export interface PersonQuota {
  user: { id: string; name: string | null; username: string | null }; roles: string[]; requests_today: number; tokens_today: number; active_now: number;
  overrides: Override[]; effective_feature: string; effective: Effective;
}
export interface PersonHit { id: string; name: string | null; username: string | null; roles: string[] }
export interface QuotaOverview {
  day_start: string; requests_today: number; tokens_today: number; tokens_estimated_today: number; active_now: number; rejected_today: number; rejected_by_dimension: Record<string, number>;
  approaching_people: number; exhausted_people: number; utilization_pct: number | null; paused_people: number;
  top_users_tokens: { id: string; name: string | null; tokens: number; requests: number }[];
  recent_changes: { at: string; action: string; feature: string | null; actor: string | null; user: string | null; reason: string | null }[];
}
export interface QuotaUsage {
  from: string; to: string; bucket: "hour" | "day";
  series: { bucket: string; requests: number; rejected: number; tokens_provider: number | null; tokens_estimated: number | null }[];
  rejected_by_reason: { reason: string; count: number }[];
  by_feature: { feature: string; requests: number; rejected: number; tokens: number | null; tokens_estimated_requests: number }[];
}

export const listQuotaPolicies = () => rpc<QuotaPolicy[]>("admin_quota_policies");
export const getQuotaOverview = () => rpc<QuotaOverview>("admin_quota_overview");
export const getQuotaUsage = (r: Range, feature: string | null) => rpc<QuotaUsage>("admin_quota_usage", { _from: r.from, _to: r.to, _feature: feature });
export const findPeople = (q: string) => rpc<PersonHit[]>("admin_quota_find_users", { _q: q });
export const getPersonQuota = (user: string, feature: string) => rpc<PersonQuota>("admin_quota_user", { _user: user, _feature: feature });

export interface PolicyDraft {
  id: string | null; feature: string; role: QuotaRole | null; enabled: boolean; window_minutes: number; reason: string;
  max_requests: number | null; daily_quota: number | null; monthly_quota: number | null; minute_quota: number | null;
  token_hour_quota: number | null; token_day_quota: number | null; token_month_quota: number | null;
  max_input_tokens: number | null; max_output_tokens: number | null; max_total_tokens: number | null; max_concurrent: number | null; global_concurrent: number | null;
}
export const saveQuotaPolicy = (d: PolicyDraft) => rpc<QuotaPolicy>("admin_quota_policy_save", {
  _id: d.id, _feature: d.feature, _role: d.role, _max_requests: d.max_requests, _window_seconds: Math.round(d.window_minutes * 60), _daily: d.daily_quota, _monthly: d.monthly_quota,
  _minute: d.minute_quota, _tok_hour: d.token_hour_quota, _tok_day: d.token_day_quota, _tok_month: d.token_month_quota, _max_in: d.max_input_tokens, _max_out: d.max_output_tokens,
  _max_total: d.max_total_tokens, _max_conc: d.max_concurrent, _global_conc: d.global_concurrent, _enabled: d.enabled, _reason: d.reason,
});
export interface OverrideDraft { user: string; feature: string | null; values: Partial<Record<LimitKey, number | null>>; suspended: boolean; starts: string | null; expires: string | null; reason: string }
export const saveOverride = (o: OverrideDraft) => rpc<Override>("admin_quota_override_set", { _user: o.user, _feature: o.feature, _values: o.values, _suspended: o.suspended, _starts: o.starts, _expires: o.expires, _reason: o.reason });
export const clearOverride = (user: string, feature: string | null, reason: string) => rpc<boolean>("admin_quota_override_clear", { _user: user, _feature: feature, _reason: reason });
export const resetPersonCounters = (user: string, reason: string) => rpc<boolean>("admin_quota_reset_user", { _user: user, _reason: reason });

// ---- input checks (the database re-checks all of these; this only gives a clearer message before sending) -----------------------------------
export const REASON_MIN = 3;
export function positiveOrNull(raw: string): number | null | "bad" {
  const t = raw.trim().replace(/,/g, "");
  if (t === "") return null;
  if (!/^\d+$/.test(t)) return "bad";
  const n = Number(t);
  return Number.isSafeInteger(n) && n >= 1 ? n : "bad";
}
export function validateDraft(d: Pick<PolicyDraft, "max_requests" | "window_minutes" | "daily_quota" | "monthly_quota" | "minute_quota" | "token_hour_quota" | "token_day_quota" | "token_month_quota" | "max_input_tokens" | "max_output_tokens" | "max_total_tokens" | "max_concurrent" | "global_concurrent" | "reason">): string[] {
  const e: string[] = [];
  if (d.max_requests == null || d.max_requests < 1 || d.max_requests > 100000) e.push("Requests per window must be between 1 and 100,000.");
  if (!(d.window_minutes >= 1 / 6 && d.window_minutes <= 1440)) e.push("The window must be between 10 seconds and 24 hours.");
  if (d.minute_quota != null && d.minute_quota > 10000) e.push("Requests per minute cannot exceed 10,000.");
  if (d.daily_quota != null && d.monthly_quota != null && d.monthly_quota < d.daily_quota) e.push("The monthly limit cannot be lower than the daily limit.");
  const th = d.token_hour_quota, td = d.token_day_quota, tm = d.token_month_quota;
  if ((th != null && td != null && th > td) || (td != null && tm != null && td > tm) || (th != null && tm != null && th > tm)) e.push("Token limits must grow with the period: hour ≤ day ≤ month.");
  if (d.max_total_tokens != null && ((d.max_input_tokens != null && d.max_input_tokens > d.max_total_tokens) || (d.max_output_tokens != null && d.max_output_tokens > d.max_total_tokens))) e.push("The input and output caps cannot be larger than the total cap.");
  if (d.max_concurrent != null && d.max_concurrent > 1000) e.push("Concurrent requests per person cannot exceed 1,000.");
  if (d.reason.trim().length < REASON_MIN) e.push("Please give a reason (at least 3 characters).");
  return e;
}

// ---- wording ----------------------------------------------------------------------------------------------------------------------------
export const originLabel = (o: unknown): string => (typeof o === "string" ? ({ override: "Personal override", "role policy": "Role limit", "module policy": "Module limit", "global policy": "Global limit", "built-in": "Built-in default", off: "Not limited" } as Record<string, string>)[o] ?? o : "—");
export const REASON_LABELS: Record<string, string> = {
  minute: "Per-minute limit", hour: "Hourly limit", window: "Short-term limit", burst: "Burst limit", day: "Daily limit", month: "Monthly limit", tokens_hour: "Hourly tokens", tokens_day: "Daily tokens", tokens_month: "Monthly tokens",
  concurrent: "Too many at once (person)", concurrent_global: "Too many at once (everyone)", suspended: "AI access paused", rate: "Rate limit",
};
export const reasonLabel = (r: string) => REASON_LABELS[r] ?? r;
export function summarizePolicy(p: Pick<QuotaPolicy, LimitKey | "window_seconds" | "global_concurrent">): string {
  const parts: string[] = [];
  const w = p.window_seconds % 3600 === 0 ? `${p.window_seconds / 3600} h` : p.window_seconds % 60 === 0 ? `${p.window_seconds / 60} min` : `${p.window_seconds} s`;
  if (p.max_requests != null) parts.push(`${p.max_requests}/${w}`);
  if (p.minute_quota != null) parts.push(`${p.minute_quota}/min`);
  if (p.daily_quota != null) parts.push(`${p.daily_quota}/day`);
  if (p.monthly_quota != null) parts.push(`${p.monthly_quota}/month`);
  const tk = [p.token_hour_quota && `${p.token_hour_quota.toLocaleString("en-US")}/h`, p.token_day_quota && `${p.token_day_quota.toLocaleString("en-US")}/day`, p.token_month_quota && `${p.token_month_quota.toLocaleString("en-US")}/month`].filter(Boolean);
  if (tk.length) parts.push(`tokens ${tk.join(", ")}`);
  if (p.max_total_tokens != null || p.max_input_tokens != null || p.max_output_tokens != null) parts.push(`per request ≤ ${[p.max_input_tokens && `${p.max_input_tokens} in`, p.max_output_tokens && `${p.max_output_tokens} out`, p.max_total_tokens && `${p.max_total_tokens} total`].filter(Boolean).join(" / ")}`);
  if (p.max_concurrent != null) parts.push(`${p.max_concurrent} at once`);
  if (p.global_concurrent != null) parts.push(`${p.global_concurrent} at once overall`);
  return parts.join(" · ") || "No limits";
}
/** Local date-time input value ("2026-11-02T14:30") to an ISO instant, or null for empty/invalid. */
export function localToIso(v: string): string | null { if (!v) return null; const t = Date.parse(v); return Number.isNaN(t) ? null : new Date(t).toISOString(); }
export function isoToLocal(iso: string | null): string { if (!iso) return ""; const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
export const overrideActive = (o: Pick<Override, "starts_at" | "expires_at">, now = Date.now()) => (!o.starts_at || Date.parse(o.starts_at) <= now) && (!o.expires_at || Date.parse(o.expires_at) > now);

// ---- person-facing (signed-in member): their own allowance, nothing about settings, tokens or cost ------------------------------------------
export interface MyAllowance { scope: "feature" | "all"; period: "hour" | "day" | "month"; used: number; limit: number; resets_at: string }
export interface MyQuota { suspended: boolean; limits: MyAllowance[] }
export async function fetchMyQuota(feature: string): Promise<MyQuota> { return rpc<MyQuota>("my_ai_quota", { _feature: feature }); }
export const WARN_AT = 0.8;
/** The allowance closest to its limit, if it is close enough to mention. */
export function nearestLimit(q: MyQuota | undefined | null): MyAllowance | null {
  if (!q) return null;
  const hot = q.limits.filter((l) => l.limit > 0 && l.used / l.limit >= WARN_AT).sort((a, b) => b.used / b.limit - a.used / a.limit);
  return hot[0] ?? null;
}
const PERIOD_WORD = { hour: "hourly", day: "daily", month: "monthly" } as const;
export function allowanceNotice(l: MyAllowance, tz?: string): { text: string; atLimit: boolean } {
  const at = l.used >= l.limit;
  const when = new Date(l.resets_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", ...(tz ? { timeZone: tz } : {}) });
  return at
    ? { atLimit: true, text: `You have reached your ${PERIOD_WORD[l.period]} AI request limit (${l.limit}/${l.limit}). Your quota resets at ${when}.` }
    : { atLimit: false, text: `${l.used} of ${l.limit} ${PERIOD_WORD[l.period]} AI requests used.` };
}

export function draftFrom(p: QuotaPolicy | null, feature: string, role: QuotaRole | null): PolicyDraft {
  return {
    id: p?.id ?? null, feature, role, enabled: p?.enabled ?? true, window_minutes: p ? p.window_seconds / 60 : 60, reason: "",
    max_requests: p?.max_requests ?? 60, daily_quota: p?.daily_quota ?? null, monthly_quota: p?.monthly_quota ?? null, minute_quota: p?.minute_quota ?? null,
    token_hour_quota: p?.token_hour_quota ?? null, token_day_quota: p?.token_day_quota ?? null, token_month_quota: p?.token_month_quota ?? null,
    max_input_tokens: p?.max_input_tokens ?? null, max_output_tokens: p?.max_output_tokens ?? null, max_total_tokens: p?.max_total_tokens ?? null,
    max_concurrent: p?.max_concurrent ?? null, global_concurrent: p?.global_concurrent ?? null,
  };
}

