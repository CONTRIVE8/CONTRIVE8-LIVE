// Rate limiting and AI usage: types, database calls (admin-only functions, checked again on the server) and display helpers.
// Nothing here calculates a statistic: every number shown comes from the aggregate functions in the database. "Unavailable" (null) is never turned into 0.
import { rpc } from "./adminApi";

export interface PersonRefLite { id: string; name: string | null }
export interface Range { from: string; to: string }

export interface RlOverview {
  from: string; to: string; bucket: "hour" | "day"; timezone: string; generated_at: string; telemetry_started_at: string | null;
  totals: { total: number; allowed: number; rate_limited: number; unique_users: number };
  active_policies: number; unfinished_requests: number;
  series: { bucket: string; total: number; allowed: number; rate_limited: number }[];
  by_feature: { feature: string; total: number; rate_limited: number }[];
  recent_violations: { id: string; at: string; feature: string; scope: string; retry_after_seconds: number | null; limit: number | null; user: PersonRefLite | null; network: string | null }[];
}
export interface AiTotals {
  recorded: number; succeeded: number; failed: number; rate_limited: number; cancelled: number; in_progress: number; success_rate: number | null; avg_latency_ms: number | null;
  provider_input_tokens: number | null; provider_output_tokens: number | null; provider_total_tokens: number | null; requests_with_provider_tokens: number;
  estimated_input_tokens: number | null; estimated_output_tokens: number | null; requests_with_estimated_tokens: number; requests_without_tokens: number;
  estimated_cost: number | null; requests_with_cost: number; requests_without_cost: number; requests_with_partial_cost: number; cost_currencies: string[];
}
export interface AiOverview {
  from: string; to: string; bucket: "hour" | "day"; timezone: string; generated_at: string; telemetry_started_at: string | null; totals: AiTotals;
  series: { bucket: string; recorded: number; succeeded: number; failed: number; rate_limited: number; input_tokens: number | null; output_tokens: number | null; cost: number | null }[];
  by_feature: { feature: string; requests: number; succeeded: number; failed: number; rate_limited: number; success_rate: number | null; input_tokens: number | null; output_tokens: number | null; tokens_estimated: number; avg_latency_ms: number | null; estimated_cost: number | null; cost_currency: string | null }[];
  recent_failures: { id: string; at: string; feature: string; provider: string | null; model: string | null; error_category: string | null; duration_ms: number | null }[];
}
export interface RequestRow {
  id: string; at: string; kind: "ai" | "api"; feature: string; operation: string | null; status: RequestStatus; rate_limited: boolean; provider: string | null; model: string | null;
  duration_ms: number | null; input_tokens: number | null; output_tokens: number | null; token_source: "provider" | "estimated" | null;
  estimated_cost: number | null; cost_currency: string | null; cost_partial: boolean; error_category: string | null; user: PersonRefLite | null; network: string | null;
}
export type RequestStatus = "started" | "succeeded" | "failed" | "rate_limited" | "cancelled";
export interface RequestPage { total: number; limit: number; offset: number; from: string; to: string; timezone: string; rows: RequestRow[] }
export interface ProviderCall { seq: number; provider: string; model: string; status: string; started_at: string; duration_ms: number | null; input_tokens: number | null; output_tokens: number | null; cached_input_tokens: number | null; token_source: string | null; provider_request_id: string | null; error_category: string | null; estimated_cost: number | null; cost_currency: string | null; pricing_id: string | null }
export interface RequestDetail extends Omit<RequestRow, "at" | "input_tokens" | "output_tokens"> {
  correlation_id: string | null; retry_after_seconds: number | null; limit: number | null; started_at: string; completed_at: string | null; provider_call_count: number;
  input_tokens: number | null; output_tokens: number | null; cached_input_tokens: number | null; total_tokens: number | null; metadata: Record<string, string | number | boolean>; provider_calls: ProviderCall[];
}
export interface RatePolicy {
  id: string; name: string; feature: string; scope: "user" | "ip"; role_scope: string | null; max_requests: number; window_seconds: number; burst_limit: number | null; burst_window_seconds: number;
  daily_quota: number | null; monthly_quota: number | null; enabled: boolean; created_at: string; updated_at: string; updated_by: PersonRefLite | null; builtin_max: number | null;
}
export interface PolicyHistoryItem { id: number; action: "create" | "update" | "seed"; at: string; reason: string | null; old: Partial<RatePolicy> | null; new: Partial<RatePolicy> | null; actor: PersonRefLite | null }
export interface ModelPrice { id: string; provider: string; model: string; currency: string; input_per_million: number; output_per_million: number; cached_input_per_million: number | null; effective_from: string; effective_to: string | null; source: string; verified_at: string }
export interface PolicyInput {
  id: string | null; feature: string; scope: "user" | "ip"; role_scope: string | null; max_requests: number; window_seconds: number; burst_limit: number | null;
  daily_quota: number | null; monthly_quota: number | null; enabled: boolean; reason: string; confirm?: boolean; name?: string | null;
}

export interface Filters { feature?: string | null; user?: string | null; provider?: string | null; model?: string | null; status?: RequestStatus | null; rateLimited?: boolean | null }

export const getRlOverview = (r: Range, f: Filters) => rpc<RlOverview>("admin_rl_overview", { _from: r.from, _to: r.to, _feature: f.feature || null, _user: f.user || null });
export const getAiOverview = (r: Range, f: Filters) => rpc<AiOverview>("admin_ai_overview", { _from: r.from, _to: r.to, _feature: f.feature || null });
export const getRequestLog = (r: Range, f: Filters, limit: number, offset: number) =>
  rpc<RequestPage>("admin_request_log", { _from: r.from, _to: r.to, _feature: f.feature || null, _provider: f.provider || null, _model: f.model || null, _status: f.status || null, _rate_limited: f.rateLimited ?? null, _user: f.user || null, _limit: limit, _offset: offset });
export const getRequestDetail = (id: string) => rpc<RequestDetail>("admin_request_detail", { _id: id });
export const listPolicies = () => rpc<RatePolicy[]>("admin_list_rate_policies");
export const savePolicy = (p: PolicyInput) => rpc<RatePolicy>("admin_upsert_rate_policy", {
  _id: p.id, _feature: p.feature, _scope: p.scope, _role_scope: p.role_scope, _max_requests: p.max_requests, _window_seconds: p.window_seconds, _burst_limit: p.burst_limit,
  _daily_quota: p.daily_quota, _monthly_quota: p.monthly_quota, _enabled: p.enabled, _reason: p.reason, _confirm: !!p.confirm, _name: p.name ?? null,
});
export const getPolicyHistory = (id: string) => rpc<PolicyHistoryItem[]>("admin_policy_history", { _policy_id: id });
export const listPricing = () => rpc<ModelPrice[]>("admin_list_model_pricing");
export const savePricing = (p: { provider: string; model: string; currency: string; input: number; output: number; cached: number | null; effectiveFrom: string; source: string; verifiedAt: string; reason: string }) =>
  rpc<ModelPrice>("admin_upsert_model_pricing", { _provider: p.provider, _model: p.model, _currency: p.currency, _input_per_million: p.input, _output_per_million: p.output, _cached_per_million: p.cached, _effective_from: p.effectiveFrom, _source: p.source, _verified_at: p.verifiedAt, _reason: p.reason });
export const purgeRequests = (days: number, reason: string) => rpc<{ deleted: number }>("admin_purge_request_events", { _older_than_days: days, _reason: reason });

// ---- display helpers (pure) ---------------------------------------------------------------------------------------------------
export const CONFIRM_PREFIX = "confirmation_required:";
/** The database asks for confirmation by raising this message; returns the explanation, or null for any other error. */
export function confirmationNeeded(e: unknown): string | null {
  const m = e instanceof Error ? e.message : "";
  return m.startsWith(CONFIRM_PREFIX) ? m.slice(CONFIRM_PREFIX.length).trim() : null;
}

export type RangePreset = "24h" | "7d" | "30d" | "custom";
export const PRESET_MS: Record<Exclude<RangePreset, "custom">, number> = { "24h": 24 * 3600e3, "7d": 7 * 24 * 3600e3, "30d": 30 * 24 * 3600e3 };
export function presetRange(p: Exclude<RangePreset, "custom">, anchorMs: number): Range { return { from: new Date(anchorMs - PRESET_MS[p]).toISOString(), to: new Date(anchorMs).toISOString() }; }
/** A custom range is whole UTC days: from 00:00 UTC of the first day to 00:00 UTC after the last day. Returns an error text when it cannot be used. */
export function customRange(fromDay: string, toDay: string): { range: Range | null; error: string | null } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDay) || !/^\d{4}-\d{2}-\d{2}$/.test(toDay)) return { range: null, error: "Choose both dates." };
  const f = Date.parse(`${fromDay}T00:00:00Z`); const t = Date.parse(`${toDay}T00:00:00Z`) + 86400e3;
  if (!(t > f)) return { range: null, error: "The end date is before the start date." };
  if (t - f > 92 * 86400e3) return { range: null, error: "Choose a range of 92 days or less." };
  return { range: { from: new Date(f).toISOString(), to: new Date(t).toISOString() }, error: null };
}

const nf = new Intl.NumberFormat("en-US");
/** null/undefined is "—" (unavailable), never "0". */
export const fmtNum = (n: number | null | undefined) => (n == null ? "—" : nf.format(n));
export const fmtPct = (n: number | null | undefined) => (n == null ? "—" : `${n}%`);
export const fmtMs = (n: number | null | undefined) => (n == null ? "—" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
export function fmtMoney(n: number | null | undefined, currency: string | null | undefined): string {
  if (n == null || !currency) return "—";
  const digits = n !== 0 && Math.abs(n) < 0.01 ? 6 : 4;
  return `${currency} ${n.toFixed(digits).replace(/0+$/, "").replace(/\.$/, ".00")}`;
}
export const fmtBucket = (iso: string, bucket: "hour" | "day") => (bucket === "hour" ? `${iso.slice(5, 10)} ${iso.slice(11, 13)}:00` : iso.slice(5, 10));
export const fmtUtc = (iso: string | null | undefined) => (iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "—");
export const fmtPeriod = (from: string, to: string) => `${fmtUtc(from)} to ${fmtUtc(to)}`;
export function fmtWindow(s: number): string { return s % 3600 === 0 ? `${s / 3600} h` : s % 60 === 0 ? `${s / 60} min` : `${s} s`; }
export const sourceLabel = (s: "provider" | "estimated" | null) => (s === "provider" ? "Provider-reported" : s === "estimated" ? "Estimated" : "Unavailable");
/** The cost to show for a set of totals: only when exactly one currency is involved (a sum across currencies would be meaningless). */
export function costOf(t: Pick<AiTotals, "estimated_cost" | "cost_currencies">): { value: number | null; currency: string | null; note: string | null } {
  if (t.estimated_cost == null) return { value: null, currency: null, note: "Unavailable: no priced, provider-reported usage in this period." };
  if (t.cost_currencies.length !== 1) return { value: null, currency: null, note: "Unavailable: the period mixes currencies, so a single total would be misleading." };
  return { value: t.estimated_cost, currency: t.cost_currencies[0], note: null };
}
/** A chart data series: keep null as null so the chart shows a gap, not a zero. */
export const gap = (n: number | null | undefined): number | null => (n == null ? null : n);
