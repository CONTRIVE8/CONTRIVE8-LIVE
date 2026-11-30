/** AI capability registry: backend enforcement wiring, coverage of every AI function, and protection of Pitch Studio benchmarks / CIOS. Reads the real source files. */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const guard = read("supabase/functions/_shared/guard.ts");
const mig = read("supabase/migrations/20261117100000_ai_capability_registry.sql");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("--")).join("\n");
const fns = readdirSync(join(root, "supabase/functions")).filter((d) => d !== "_shared" && existsSync(join(root, "supabase/functions", d, "index.ts")));
// requests that are not AI and so are intentionally outside the AI registry (each is named here so a new one cannot slip in unnoticed)
const NOT_AI = new Set(["delete-account", "mentor-meeting", "lesson-verifier", "broadcast-send", "email-dispatch", "hackradar-ingest"]);

describe("the gate", () => {
  it("every request is checked against the registry BEFORE the rate limiter, and a registry that cannot answer refuses (fail closed)", () => {
    const begin = guard.slice(guard.indexOf("export async function beginRequest"));
    expect(begin.indexOf("checkCapability(")).toBeGreaterThan(0); expect(begin.indexOf("checkCapability(")).toBeLessThan(begin.indexOf('admin.rpc("rl_begin"'));
    const check = guard.slice(guard.indexOf("export async function checkCapability"), guard.indexOf("export function unavailableResponse"));
    expect(check).toContain('"ai_capability_check"'); expect(check).toMatch(/catch[\s\S]*unavailableResponse\(\)/); expect(check).not.toMatch(/allowed: true[\s\S]*catch/);
  });
  it("a refusal shows only a friendly message and code, never which switch or level blocked it", () => {
    const r = guard.slice(guard.indexOf("export function capabilityResponse"), guard.indexOf("export async function checkCapability"));
    expect(r).not.toMatch(/blocked_by|key:|capability_key/); expect(r).toMatch(/503/); expect(r).toMatch(/403/);
  });
  it("the resolver is callable by the service role only; the tables are not readable or writable by app users", () => {
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.ai_capability_check[^;]*FROM PUBLIC, anon, authenticated/); expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION public\.ai_capability_check[^;]*TO service_role/);
    expect(mig).toMatch(/REVOKE ALL ON public\.ai_capabilities FROM anon, authenticated/); expect(mig).toMatch(/REVOKE ALL ON public\.ai_capability_audit FROM anon, authenticated/); expect(mig).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(mig).not.toMatch(/DISABLE ROW LEVEL SECURITY/i);
  });
  it("every admin write checks for an admin inside the database", () => {
    for (const f of ["admin_ai_registry_list", "admin_ai_capability_set", "admin_ai_capability_history"]) expect(mig.slice(mig.indexOf(`FUNCTION public.${f}`), mig.indexOf(`FUNCTION public.${f}`) + 600)).toContain("admin_i_require()");
  });
  it("the frontend never holds a secret or a service key and decides nothing: it only calls the admin functions", () => {
    for (const f of ["src/lib/aiRegistry/index.ts", "src/hooks/useAiRegistry.ts", "src/components/admin/AICapabilityRegistry.tsx"]) expect(strip(read(f))).not.toMatch(/SERVICE_ROLE|service_role|ai_capability_check/);
    expect(read("src/lib/aiRegistry/index.ts")).toMatch(/admin_ai_capability_set/);
  });
});

describe("coverage: every AI function is registered", () => {
  const registered = new Set([...mig.matchAll(/'((?:[a-z0-9-]+)(?::[a-z_]+)?)',\s*\d+,\s*(?:false|true)\)/g)].map((m) => m[1]));
  const used = (f: string) => { const s = read(`supabase/functions/${f}/index.ts`); return [...s.matchAll(/(?:withTelemetry|beginRequest)\([^)]*?feature:\s*"([a-z0-9-]+)"/g)].map((m) => m[1]); };
  it("the registry lists real function names only (each is a function folder or a chat mode)", () => {
    const names = [...mig.matchAll(/'([a-z0-9:-]+)',\s*\d+,\s*(?:false|true)\)/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(20);
    for (const n of names) expect(fns.includes(n.split(":")[0]), n).toBe(true);
  });
  it("every function that makes AI or matching requests has a registry row", () => {
    const missing: string[] = [];
    for (const f of fns) if (!NOT_AI.has(f)) for (const feature of used(f)) if (!registered.has(feature)) missing.push(`${f}:${feature}`);
    expect(missing).toEqual([]);
  });
  it("every chat mode the server accepts has a registry row", () => {
    const modes = [...read("supabase/functions/ai-chat/index.ts").matchAll(/^\s{2}(mentor|explorer|strategy|market|pitch_feedback|ppt|ideas):/gm)].map((m) => m[1]);
    expect(modes.length).toBe(7); for (const m of modes) expect(registered.has(`ai-chat:${m}`), m).toBe(true);
  });
});

describe("what must stay untouched", () => {
  it("the registry migration never touches Pitch Studio benchmark tables, CIOS tables or any existing record", () => {
    const m = strip(mig);
    expect(m).not.toMatch(/pitch_benchmark|pitch_evaluations|pitch_inputs|pitch_context|cios_evaluations|rate_limit_policies/);
    expect(m).not.toMatch(/\bDROP TABLE\b(?! public\.ai_capab)|\bTRUNCATE\b|\bDELETE FROM\b/i);
  });
  it("the benchmark engine knows nothing about the registry, so availability can never change a score", () => {
    for (const f of ["supabase/functions/_shared/pitchEngine.ts", "supabase/functions/_shared/pitchCios.ts"]) expect(read(f)).not.toMatch(/capabilit|ai_capabilities/i);
    expect(read("src/lib/aiRegistry/index.ts")).not.toMatch(/pitchEngine|benchmark/i);
  });
  it("AI Control still renders the Pitch Studio benchmarks and the weights and module switches, and the CIOS core card stays read-only", () => {
    const p = read("src/pages/admin/AIControlPanel.tsx");
    expect(p).toContain("<PitchBenchmarks />"); expect(p).toContain("Validation weights"); expect(p).toContain("AI modules"); expect(p).toMatch(/defaultValue="settings"/);
    expect(read("src/components/admin/PitchBenchmarks.tsx")).toContain("<CiosCorePanel />");
    expect(read("src/components/admin/pitch/CiosCorePanel.tsx")).not.toMatch(/<(input|textarea|select)|<Switch|<Button/i);
  });
  it("the older ai_settings module switches still work (the legacy guard is unchanged)", () => {
    expect(read("supabase/functions/_shared/aiConfig.ts")).toContain("export async function guardModule");
    expect(mig).toContain("ai_settings_sync_registry");
  });
});
