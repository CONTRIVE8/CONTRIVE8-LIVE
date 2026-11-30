// Admin → AI & Platform Usage → Rate Limiting → AI Spending. The database decides and enforces (supabase/functions/_shared/guard.ts → ai_spend_begin);
// this file reads and writes the settings through audited admin functions. Figures are ESTIMATES (recorded price x provider-reported tokens), never verified billing.
import { rpc } from "@/lib/adminApi";

export interface SpendScope {
  scope: string; daily_limit: number | null; monthly_limit: number | null; warn_percent: number;
  day_spent: number; day_fallback: number; day_unpriced_calls: number; month_spent: number; month_fallback: number; month_unpriced_calls: number; reserved: number;
}
export interface SpendAlert { id: string; created_at: string; scope: string; period: "day" | "month"; level: "warning" | "cap_reached"; spent: number; limit_value: number }
export interface SpendOverview {
  shutdown: boolean; shutdown_reason: string | null; shutdown_at: string | null; currency: string; basis: "estimated";
  per_request_reserve: number; fallback_input_per_million: number | null; fallback_output_per_million: number | null;
  scopes: SpendScope[]; alerts: SpendAlert[]; recent_changes: { at: string; action: string; scope: string | null; reason: string | null }[];
}

export const getSpendOverview = () => rpc<SpendOverview>("admin_ai_spend_overview");
export const setSpendLimit = (a: { scope: string; daily: number | null; monthly: number | null; warn: number; reason: string }) =>
  rpc("admin_ai_spend_limit_set", { _scope: a.scope, _daily: a.daily, _monthly: a.monthly, _warn: a.warn, _reason: a.reason });
export const clearSpendLimit = (scope: string, reason: string) => rpc("admin_ai_spend_limit_clear", { _scope: scope, _reason: reason });
export const setSpendSettings = (a: { reserve: number; fallbackIn: number | null; fallbackOut: number | null; reason: string }) =>
  rpc("admin_ai_spend_settings_set", { _reserve: a.reserve, _fallback_in: a.fallbackIn, _fallback_out: a.fallbackOut, _reason: a.reason });
export const setSpendShutdown = (on: boolean, reason: string) => rpc("admin_ai_spend_shutdown_set", { _on: on, _reason: reason });
export const ackSpendAlert = (id: string) => rpc("admin_ai_spend_alert_ack", { _id: id });

/** "" -> null (no limit); otherwise a non-negative number, or undefined when the text is not a valid amount. */
export function parseAmount(text: string): number | null | undefined {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}
export const money = (n: number | null | undefined, cur = "USD") => (n == null ? "—" : new Intl.NumberFormat(undefined, { style: "currency", currency: cur, maximumFractionDigits: 4 }).format(n));
export const pctUsed = (spent: number, limit: number | null) => (limit == null || limit <= 0 ? null : Math.min(999, Math.round((spent / limit) * 100)));
