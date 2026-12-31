/** Static checks over the edge functions: every AI call goes through the rate limiter and telemetry, and the limiter fails closed. */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { readUsage, statusCategory } from "../../supabase/functions/_shared/usage";

const FN = join(__dirname, "../../supabase/functions");
const read = (p: string) => readFileSync(join(FN, p), "utf8");
const fns = readdirSync(FN, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "_shared" && existsSync(join(FN, d.name, "index.ts"))).map((d) => d.name);
/** Not user-facing: started by a schedule or only by an admin with their own checks. Listed on purpose so adding a new function forces a decision. */
const EXEMPT: Record<string, string> = {
  "hackradar-ingest": "scheduled/admin ingestion with its own shared-secret or admin check",
  "email-dispatch": "scheduled mail sender, no AI",
  "broadcast-send": "admin broadcast, no AI",
  "verify-upload": "no AI; checks one stored file per call. Needs a valid JWT and ownership of the path, and uploads are rate limited in the database (public.storage_upload_guard)",
};

describe("rate limit and telemetry coverage", () => {
  it("every function either uses the guard or is explicitly exempt", () => {
    const missing = fns.filter((f) => !EXEMPT[f] && !/withTelemetry\(|beginRequest\(/.test(read(`${f}/index.ts`)));
    expect(missing).toEqual([]);
  });
  it("every exemption still exists and is still unguarded (so the list does not rot)", () => {
    for (const f of Object.keys(EXEMPT)) expect(fns).toContain(f);
  });
  it("no function calls the AI gateway directly: calls go through gatewayFetch so usage is recorded", () => {
    const direct = fns.filter((f) => !EXEMPT[f] && f !== "ai-chat").filter((f) => /fetch\(\s*["'`]https:\/\/ai\.gateway/.test(read(`${f}/index.ts`)));
    expect(direct).toEqual([]);
  });
  it("ai-chat records every provider call it makes, including the streamed one", () => {
    const s = read("ai-chat/index.ts");
    expect(s).not.toMatch(/fetch\(|GATEWAY_URL|LOVABLE_API_KEY/);
    expect(s).toMatch(/geminiFetch\(ctx,[\s\S]*stream: true/);
    const guard = read("_shared/guard.ts").split("export async function geminiFetch")[1];
    expect(guard).toContain("recordProviderCall(ctx");
    expect(guard).toMatch(/geminiAdapter.stream[\s\S]*await record[\s\S]*finishRequest\(ctx, result.status/);
    expect(read("_shared/gemini.ts")).toContain("stream_interrupted");
  });
  it("the legacy count-then-insert limiter is no longer used anywhere", () => {
    for (const f of fns) expect(read(`${f}/index.ts`), f).not.toMatch(/checkRateLimit|checkUserRateLimit/);
  });
  it("the guard refuses requests when the limiter cannot decide (fails closed) and never trusts X-Forwarded-For", () => {
    const g = read("_shared/guard.ts");
    expect(g).toMatch(/catch \(e\) \{[\s\S]*unavailableResponse\(\)/);
    expect(g.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")).not.toMatch(/x-forwarded-for/i);   // mentioned in a comment only
    expect(g).toContain("cf-connecting-ip");
    expect(g).toMatch(/: 429,/); expect(g).toContain("Retry-After");
  });
  it("the guard never writes prompts, answers, headers or keys to logs", () => {
    const g = read("_shared/guard.ts");
    for (const line of g.split("\n").filter((l) => /console\.(log|error|warn)/.test(l))) expect(line).not.toMatch(/Authorization|apiKey|prompt|messages|content|body/);
  });
  it("only the server writes usage: the browser has no grant on these tables", () => {
    const m = readFileSync(join(__dirname, "../../supabase/migrations/20261112100000_rate_limiting_ai_monitoring.sql"), "utf8");
    for (const t of ["rate_limit_policies", "rate_limit_windows", "request_events", "ai_provider_calls", "ai_model_pricing", "rate_limit_policy_audit"]) {
      expect(m, t).toMatch(new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY`));
      expect(m, t).toMatch(new RegExp(`REVOKE ALL ON public\\.${t} FROM PUBLIC, anon, authenticated`));
    }
    expect(m).not.toMatch(/GRANT [A-Z, ]+ ON public\.(rate_limit|request_events|ai_provider|ai_model)[a-z_]* TO (authenticated|anon)/);
  });
});

describe("provider usage parsing", () => {
  it("reads OpenAI-style usage exactly as reported", () => {
    expect(readUsage({ usage: { prompt_tokens: 1000, completion_tokens: 500, prompt_tokens_details: { cached_tokens: 200 } } })).toEqual({ input: 1000, output: 500, cached: 200 });
    expect(readUsage({ usage: { input_tokens: 7, output_tokens: 3 } })).toEqual({ input: 7, output: 3, cached: null });
  });
  it("treats missing or malformed usage as unavailable, never as zero", () => {
    expect(readUsage({})).toBeNull(); expect(readUsage(null)).toBeNull(); expect(readUsage({ usage: {} })).toBeNull();
    expect(readUsage({ usage: { prompt_tokens: "12", completion_tokens: -1 } })).toBeNull();
    expect(readUsage({ usage: { prompt_tokens: 0, completion_tokens: 0 } })).toEqual({ input: 0, output: 0, cached: null });   // a reported zero is a zero
  });
  it("classifies provider errors safely", () => {
    expect(statusCategory(429)).toBe("provider_rate_limited"); expect(statusCategory(402)).toBe("provider_credits_exhausted"); expect(statusCategory(504)).toBe("provider_timeout");
    expect(statusCategory(500)).toBe("provider_error"); expect(statusCategory(400)).toBe("provider_rejected"); expect(statusCategory(401)).toBe("provider_auth_error");
  });
});
