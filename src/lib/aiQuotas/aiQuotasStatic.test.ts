/** Static checks: the quota layer extends the existing limiter, is admin-only, never touches Pitch Studio / CIOS, and every AI call goes through the caps. */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(__dirname, "../../..");
const mig = readFileSync(join(ROOT, "supabase/migrations/20261118100000_advanced_ai_quotas.sql"), "utf8");
const code = (s: string) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
const guard = readFileSync(join(ROOT, "supabase/functions/_shared/guard.ts"), "utf8");

describe("migration", () => {
  it("extends the existing tables and the existing gate; creates no second limiter or usage ledger", () => {
    expect(mig).toMatch(/ALTER TABLE public\.rate_limit_policies/); expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.rl_begin\(/);
    expect(code(mig)).not.toMatch(/CREATE TABLE IF NOT EXISTS public\.(quota_usage|usage_counters|ai_usage|token_usage)/i);
  });
  it("is non-destructive: nothing is dropped and no history is deleted", () => {
    expect(code(mig)).not.toMatch(/\bDROP TABLE\b|\bTRUNCATE\b|DELETE FROM public\.request_events|ALTER TABLE [\w.]+ DROP COLUMN/i);
  });
  it("keeps the existing admin_upsert_rate_policy signature untouched", () => { expect(code(mig)).not.toMatch(/admin_upsert_rate_policy/); });
  it("does not reference Pitch Studio, CIOS, benchmarks, criteria or weights", () => { expect(code(mig)).not.toMatch(/pitch_|cios|benchmark|criteria|weight/i); });
  it("new tables have RLS on and no direct access for members", () => {
    for (const t of ["rate_limit_user_overrides", "rate_limit_quota_audit"]) { expect(mig).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`); expect(mig).toMatch(new RegExp(`REVOKE ALL ON public\\.${t} FROM PUBLIC, anon, authenticated`)); }
  });
  it("every admin quota function checks admin in the database and records an audit row", () => {
    const fns = [...mig.matchAll(/CREATE OR REPLACE FUNCTION public\.(admin_quota_\w+)\([\s\S]*?END \$\$;/g)];
    expect(fns.length).toBeGreaterThanOrEqual(9);
    for (const f of fns) expect(f[0], f[1]).toMatch(/admin_i_require\(\)/);
    for (const n of ["admin_quota_limits_set", "admin_quota_override_set", "admin_quota_override_clear", "admin_quota_reset_user", "admin_quota_policy_save"]) expect(fns.find((f) => f[1] === n)![0], n).toMatch(/rate_limit_quota_audit/);
  });
  it("the internals are service-role only; members get only their own allowance", () => {
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.rl_effective\(text, text, uuid\)[\s\S]*?FROM PUBLIC, anon, authenticated/); expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION public\.my_ai_quota\(text\) TO authenticated/);
    expect(mig).toMatch(/auth\.uid\(\)/); expect(/CREATE OR REPLACE FUNCTION public\.my_ai_quota\(([^)]*)\)/.exec(mig)![1]).not.toMatch(/uuid/);
  });
  it("an override can never reach the global policy", () => { expect(mig).toMatch(/x\.feature IS NULL AND _feature <> 'all-ai'/); });
});

describe("edge gate", () => {
  it("counts every signed-in AI request against the global policy", () => { expect(guard).toMatch(/function alsoWithGlobal/); expect(guard).toMatch(/_also: alsoWithGlobal\(/); });
  it("refuses with a structured body: code, reason, limit, used, reset and retry-after", () => { for (const k of ["code", "reason", "limit:", "used:", "reset_at", "retry_after_seconds"]) expect(guard, k).toContain(k); });
  it("the refusal text never names the feature id, policy, role or admin setting", () => { const m = /export function quotaMessage[\s\S]*?\n}\n/.exec(guard)![0]; expect(m).not.toMatch(/\$\{d\.limited_feature\}|policy|role_scope|override/i); });
  it("per-request token caps apply to the normal gateway call and to the streamed ai-chat call", () => {
    expect(guard).toMatch(/gatewayFetch[\s\S]*?applyTokenCaps\(ctx/); expect(readFileSync(join(ROOT, "supabase/functions/ai-chat/index.ts"), "utf8")).toMatch(/geminiFetch\(ctx/);
    expect(guard).toMatch(/export async function geminiFetch[\s\S]*applyTokenCaps\(ctx[\s\S]*if \("refuse" in capped\) return[\s\S]*reserveAndClaimModelQuota[\s\S]*geminiAdapter.request/);
  });
  it("a refused-by-cap request makes no provider call", () => { expect(guard).toMatch(/if \("refuse" in capped\) return capped\.refuse/); });
  it("the wrapper returns the clear cap refusal instead of a generic error", () => { expect(guard).toMatch(/ctx\.capResponse && res\.status >= 400\) res = ctx\.capResponse/); });
});

describe("front end", () => {
  const files = (d: string): string[] => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]);
  const mine = [...files("src/lib/aiQuotas"), ...files("src/components/admin/quotas"), "src/components/admin/AdvancedQuotas.tsx", "src/components/ai-hub/AiQuotaNotice.tsx"].filter((f) => !/\.test\./.test(f));
  it("never uses the service-role key or a client-supplied user id for the member view", () => {
    for (const f of mine) { const s = readFileSync(join(ROOT, f), "utf8"); expect(s, f).not.toMatch(/service_role|SERVICE_ROLE/); }
    expect(readFileSync(join(ROOT, "src/lib/aiQuotas/index.ts"), "utf8")).toMatch(/"my_ai_quota", \{ _feature: feature \}/);
  });
  it("does not import or mention Pitch Studio benchmarks or the CIOS engine", () => { for (const f of mine) expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/PitchBenchmarks|pitchBenchmarks|CiosCore|ciosEngine/); });
  it("the member note never reads token or cost fields", () => { expect(readFileSync(join(ROOT, "src/components/ai-hub/AiQuotaNotice.tsx"), "utf8")).not.toMatch(/tokens_|estimated_cost|total_tokens/); });
});
