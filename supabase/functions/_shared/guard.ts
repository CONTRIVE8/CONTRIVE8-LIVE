// Server-side rate limiting + request telemetry for edge functions.
//
//   withTelemetry({ feature }, handler)   wrap a function: authenticate -> check the limit atomically in the database -> run -> record the outcome
//   beginRequest / finishRequest          the same steps, for functions that need finer control (ai-chat streams)
//   gatewayFetch(ctx, init)               the AI gateway call; records one provider call with the usage the PROVIDER reported
//
// Rules this file keeps:
//   * The database decides (rl_begin is one atomic statement per counter). Nothing here counts requests in memory.
//   * If the limiter or its policy cannot be reached the request is REFUSED (503), never let through: a broken limiter must not mean free AI.
//   * Telemetry is written here, on the server, after the work finishes. A failed telemetry write is logged loudly and never changes the response,
//     and never grants access (the limit check already happened before the work started).
//   * Prompts, answers, tokens-as-secrets, headers and addresses are never logged. A network address is hashed before it leaves this file.
//   * Token counts are stored exactly as the provider reported them. If the provider reported none they stay unknown (NULL), not 0.
import { devProject, generationAllowed, GEMINI_PROVIDER, geminiAdapter, geminiReady, type CallResult } from "./gemini.ts";
import { defaultWorkload, resolveCandidate, workloadPermitted, type Workload } from "./aiProvider.ts";
import { reserveAndClaimModelQuota, settleModelQuota, type VerifiedTokenBounds } from "./modelQuota.ts";
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import { withCors } from "./cors.ts";
import { captureEdgeError } from "./sentry.ts";
import { readUsage, statusCategory, type Usage } from "./usage.ts";
export { readUsage, statusCategory, type Usage };

export const GUARD_CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};
const J = { ...GUARD_CORS, "Content-Type": "application/json" };

export const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
export const GATEWAY_PROVIDER = "lovable-gateway";

export interface ReqCtx {
  provider?: string;
  resolvedModel?: string;
  requestId: string;
  feature: string;
  kind: "ai" | "api";
  userId: string | null;
  admin: SupabaseClient;
  startedAt: number;
  finished: boolean;
  /** set true by a handler that finishes the request itself (a streaming reply is only finished when the stream ends) */
  deferFinish: boolean;
  /** category of the most recent failed provider call, used as the request's error category */
  lastProviderError: string | null;
  /** per-request token caps in force for this person (the strictest across global, module, role and personal limits); null = no cap */
  caps: TokenCaps;
  // Intentionally unset in A2.3: later activation must measure the final provider
  // payload using a verified tokenizer/count strategy before setting these bounds.
  verifiedQuotaBounds?: VerifiedTokenBounds;
  /** set when a request was refused BEFORE the provider call because it exceeded a cap; the wrapper returns this friendly answer */
  capResponse: Response | null;
}
export interface TokenCaps { input: number | null; output: number | null; total: number | null }


export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
}

// ---- network key ----------------------------------------------------------------------------------------------------------
// Only a header the hosting layer sets itself is trusted (Cloudflare's, by default). X-Forwarded-For can be written by the caller, so it is NOT used.
// The address is hashed with a server-side salt: the database and the admin screens only ever see the hash.
export async function networkKey(req: Request): Promise<string> {
  const header = (Deno.env.get("RATE_LIMIT_IP_HEADER") || "cf-connecting-ip").toLowerCase();
  const raw = (req.headers.get(header) || req.headers.get("x-real-ip") || "").trim().slice(0, 64);
  const salt = Deno.env.get("RATE_LIMIT_IP_SALT") || "contriver-network-key";
  const data = new TextEncoder().encode(`${salt}|${raw || "unknown-network"}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

// ---- begin / finish -------------------------------------------------------------------------------------------------------
export type BeginResult = { ok: true; ctx: ReqCtx } | { ok: false; response: Response };

export interface LimitDecision {
  retry_after_seconds?: number | null; limit?: number | null; dimension?: string | null; used?: number | null; reset_at?: string | null; limited_feature?: string | null;
}

const DIM_WORDS: Record<string, string> = {
  minute: "per-minute", hour: "hourly", window: "short-term", burst: "short-term", day: "daily", month: "monthly",
  tokens_hour: "hourly usage", tokens_day: "daily usage", tokens_month: "monthly usage",
};

/** The sentence a person sees. It states how much of which allowance is used and when it comes back: never the feature id, the policy, the role or any admin setting. */
export function quotaMessage(d: LimitDecision): string {
  const dim = d.dimension ?? "window";
  const all = d.limited_feature === "all-ai";
  const reset = d.reset_at ? new Date(d.reset_at) : null;
  const when = reset && !Number.isNaN(reset.getTime()) ? ` Your quota resets at ${reset.toISOString().slice(11, 16)} UTC.` : "";
  const amount = d.limit != null && d.used != null ? ` (${Math.min(d.used, d.limit)}/${d.limit})` : "";
  if (dim === "suspended") return "AI access is paused on your account. Please contact support if you think this is a mistake.";
  if (dim === "concurrent" || dim === "concurrent_global") return dim === "concurrent"
    ? "You already have the maximum number of AI requests running. Please wait for one to finish and try again."
    : "The AI is handling a lot of requests right now. Please try again in a moment.";
  if (dim.startsWith("tokens_")) return `You have reached your ${DIM_WORDS[dim]} allowance${all ? " for AI" : " for this feature"}.${when}`;
  if (dim === "burst" || dim === "window") return "You're sending requests too quickly. Please wait a little and try again.";
  return `You have reached your ${DIM_WORDS[dim] ?? "AI"} AI request limit${all ? "" : " for this feature"}${amount}.${when}`;
}

export function limitedResponse(d: LimitDecision): Response {
  const retry = Math.max(1, Number(d.retry_after_seconds ?? 60));
  const dim = d.dimension ?? "window";
  const code = dim === "suspended" ? "ai_access_paused" : dim.startsWith("concurrent") ? "concurrency_limit" : (dim === "burst" || dim === "window" || dim === "hour") ? "rate_limited" : "quota_exceeded";
  return new Response(JSON.stringify({
    error: quotaMessage(d), code, reason: dim, scope: d.limited_feature === "all-ai" ? "all" : "feature",
    limit: d.limit ?? null, used: d.used ?? null, remaining: 0, retry_after_seconds: retry, reset_at: d.reset_at ?? null,
  }), { status: dim === "suspended" ? 403 : 429, headers: { ...J, "Retry-After": String(retry), "X-RateLimit-Remaining": "0", ...(d.limit ? { "X-RateLimit-Limit": String(d.limit) } : {}) } });
}

/** What the central AI capability registry answered. A refusal shows only a short, friendly message: never which switch, level or role blocked it. */
export function capabilityResponse(d: { code?: string; message?: string }): Response {
  const role = d.code === "capability_role";
  return new Response(JSON.stringify({ error: d.message || (role ? "Your account does not have access to this AI feature." : "This AI feature is currently unavailable."), code: role ? "capability_role" : "capability_disabled" }),
    { status: role ? 403 : 503, headers: J });
}

/** Asks the registry (platform -> module -> feature -> role) BEFORE the rate limiter and before any AI call. If the registry cannot answer, the request is refused (fail closed). */
export async function checkCapability(admin: SupabaseClient, o: { feature: string; also?: string[]; userId: string | null; kind: "ai" | "api" }): Promise<{ ok: true } | { ok: false; response: Response }> {
  try {
    const { data, error } = await admin.rpc("ai_capability_check", { _feature: o.feature, _also: o.also ?? [], _user: o.userId, _kind: o.kind });
    if (error || !data || typeof (data as { allowed?: unknown }).allowed !== "boolean") throw new Error(error?.message ?? "no decision");
    const d = data as { allowed: boolean; code?: string; message?: string };
    return d.allowed ? { ok: true } : { ok: false, response: capabilityResponse(d) };
  } catch (e) {
    console.error("ai_capability_registry_unavailable", { feature: o.feature, reason: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    return { ok: false, response: unavailableResponse() };
  }
}

/** The AI spending gate refused (a configured cap is reached, or an admin switched AI spending off). Never says how much or which limit. */
export function spendResponse(code: string): Response {
  return new Response(JSON.stringify({ error: "AI features are temporarily unavailable. Please try again later.", code: code === "spend_shutdown" ? "ai_spend_shutdown" : "ai_spend_cap" }), { status: 503, headers: { ...J, "Retry-After": "600" } });
}

/**
 * AI provider spending gate (migration 20261123100000). Runs AFTER the per-user limiter allowed the request and is independent of it.
 * Check-and-reserve is atomic in the database, so concurrent requests cannot jointly overshoot a cap. Fails closed if the database cannot answer;
 * the one exception is "the function does not exist yet" (migration not applied), which lets requests through with a warning so deploying the code first cannot take AI down.
 */
async function spendGate(admin: SupabaseClient, requestId: string, provider: string): Promise<{ ok: true } | { ok: false; code: string } | { ok: false; unavailable: true }> {
  try {
    const { data, error } = await admin.rpc("ai_spend_begin", { _request_id: requestId, _provider: provider });
    if (error) {
      if (provider !== GEMINI_PROVIDER && (error.code === "42883" || error.code === "PGRST202")) { console.warn("ai_spend_gate_not_installed"); return { ok: true }; }
      throw new Error(error.message);
    }
    const d = data as { allowed?: boolean; code?: string } | null;
    if (!d || typeof d.allowed !== "boolean") throw new Error("no decision");
    return d.allowed ? { ok: true } : { ok: false, code: d.code ?? "spend_cap" };
  } catch (e) {
    console.error("ai_spend_gate_unavailable", { reason: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    void captureEdgeError("ai-spend-gate", e, { kind: "database" });
    return { ok: false, unavailable: true };
  }
}

export function unavailableResponse(): Response {
  return new Response(JSON.stringify({ error: "This service is busy right now. Please try again in a moment.", code: "rate_limit_unavailable" }), { status: 503, headers: { ...J, "Retry-After": "30" } });
}

/** Every signed-in AI request is also counted against the platform-wide 'all-ai' policy. With no such policy configured it is a no-op in the database. */
function alsoWithGlobal(also: string[] | undefined, feature: string, kind: "ai" | "api", scope: string): string[] {
  const list = also ?? [];
  return kind === "ai" && scope === "user" && feature !== "all-ai" && !list.includes("all-ai") ? [...list, "all-ai"] : list;
}

function devGenerationBlocked() {
  const project = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  return !project || (project === devProject && !generationAllowed(project));
}

function budgetHold() {
  return new Response(JSON.stringify({ error: "AI generation is paused.", code: "generation_paused" }), { status: 503, headers: J });
}

export async function beginRequest(
  admin: SupabaseClient,
  o: { feature: string; userId: string | null; req?: Request; kind?: "ai" | "api"; provider?: typeof GEMINI_PROVIDER; operation?: string; also?: string[]; correlationId?: string },
): Promise<BeginResult> {
  if ((o.kind ?? "ai") === "ai") o = { ...o, provider: GEMINI_PROVIDER };
  if ((o.kind ?? "ai") === "ai" && !geminiReady()) {
    return { ok: false, response: budgetHold() };
  }
  const cap = await checkCapability(admin, { feature: o.feature, also: o.also, userId: o.userId, kind: o.kind ?? "ai" });
  if (!cap.ok) return { ok: false, response: cap.response };
  const scope = o.userId ? "user" : "ip";
  let key: string | null = null;
  if (!o.userId) key = o.req ? await networkKey(o.req) : null;
  try {
    const { data, error } = await admin.rpc("rl_begin", {
      _feature: o.feature, _scope: scope, _user: o.userId, _subject_hash: key, _operation: o.operation ?? null,
      _also: alsoWithGlobal(o.also, o.feature, o.kind ?? "ai", scope), _correlation: o.correlationId ?? null, _kind: o.kind ?? "ai",
    });
    if (error || !data) throw new Error(error?.message ?? "no decision");
    const d = data as LimitDecision & { allowed: boolean; request_id: string; max_input_tokens?: number | null; max_output_tokens?: number | null; max_total_tokens?: number | null };
    if (!d.allowed) return { ok: false, response: limitedResponse(d) };
    if ((o.kind ?? "ai") === "ai") {
      const g = await spendGate(admin, d.request_id, o.provider ?? GATEWAY_PROVIDER);
      if (!g.ok) {
        // the request row exists already: close it so it is not left "running"
        try { await admin.rpc("rl_finish", { _request_id: d.request_id, _status: "failed", _error_category: "spend_cap", _metadata: null }); } catch { /* best effort */ }
        return { ok: false, response: "unavailable" in g ? unavailableResponse() : spendResponse(g.code) };
      }
    }
    const caps: TokenCaps = { input: d.max_input_tokens ?? null, output: d.max_output_tokens ?? null, total: d.max_total_tokens ?? null };
    return { ok: true, ctx: { provider: o.provider, requestId: d.request_id, feature: o.feature, kind: o.kind ?? "ai", userId: o.userId, admin, startedAt: Date.now(), finished: false, deferFinish: false, lastProviderError: null, caps, capResponse: null } };
  } catch (e) {
    // fail closed: without a working limiter the request is not served
    console.error("rate_limiter_unavailable", { feature: o.feature, scope, reason: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    void captureEdgeError(o.feature, e, { kind: "database" });
    return { ok: false, response: unavailableResponse() };
  }
}

export async function finishRequest(ctx: ReqCtx, status: "succeeded" | "failed" | "cancelled", errorCategory?: string | null, metadata?: Record<string, unknown>): Promise<void> {
  if (ctx.finished) return;
  ctx.finished = true;
  try {
    const { error } = await ctx.admin.rpc("rl_finish", { _request_id: ctx.requestId, _status: status, _error_category: errorCategory ?? null, _metadata: metadata ?? null });
    if (error) throw new Error(error.message);
    if (ctx.kind === "ai") { try { await ctx.admin.rpc("ai_spend_release", { _request_id: ctx.requestId }); } catch { /* reservations also expire by themselves after 15 minutes */ } }
  } catch (e) {
    // the answer to the person is unaffected; the record is what is lost, so say so where operators will see it
    console.error("telemetry_write_failed", { stage: "finish", feature: ctx.feature, request: ctx.requestId, reason: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
  }
}

export async function recordProviderCall(ctx: ReqCtx, c: {
  provider?: string; model: string; status: "succeeded" | "failed" | "cancelled"; startedAt: number; usage?: Usage | null; usageSource?: "provider" | "estimated";
  providerRequestId?: string | null; errorCategory?: string | null;
}): Promise<void> {
  const u = c.usage ?? null;
  const has = u != null && (typeof u.input === "number" || typeof u.output === "number");
  if (c.status === "failed") ctx.lastProviderError = c.errorCategory ?? "provider_error";
  try {
    const { error } = await ctx.admin.rpc("rl_provider_call", {
      _request_id: ctx.requestId, _provider: c.provider ?? ctx.provider ?? GATEWAY_PROVIDER, _model: c.model.slice(0, 120), _status: c.status,
      _started_at: new Date(c.startedAt).toISOString(), _duration_ms: Math.max(0, Date.now() - c.startedAt),
      _input: has && Number.isFinite(u!.input) ? Math.max(0, Math.round(u!.input as number)) : null,
      _output: has && Number.isFinite(u!.output) ? Math.max(0, Math.round(u!.output as number)) : null,
      _cached: has && Number.isFinite(u!.cached) ? Math.max(0, Math.round(u!.cached as number)) : null,
      _token_source: has ? (c.usageSource ?? "provider") : null,
      _provider_request_id: c.providerRequestId ?? null, _error_category: c.errorCategory ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("telemetry_write_failed", { stage: "provider_call", feature: ctx.feature, request: ctx.requestId, reason: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
  }
}

/** Rough input size in tokens (about 4 characters each). It is only an ESTIMATE, used to refuse a request that is clearly over a cap before any provider call; real usage is always the provider's report. */
export function estimateInputTokens(body: unknown): number {
  const msgs = (body as { messages?: unknown })?.messages;
  let chars = 0;
  if (Array.isArray(msgs)) for (const m of msgs) { const c = (m as { content?: unknown })?.content; chars += typeof c === "string" ? c.length : JSON.stringify(c ?? "").length; }
  return Math.ceil(chars / 4);
}

/**
 * Applies the per-request token caps to a gateway request body (a JSON string). Refuses a request whose estimated input is over the input or total cap (no provider call is made),
 * and lowers max_tokens so the reply cannot exceed the output cap or the room left under the total cap. Returns the body to send, or a friendly refusal.
 */
export function applyTokenCaps(ctx: ReqCtx, rawBody: string): { body: string } | { refuse: Response } {
  const { input, output, total } = ctx.caps;
  if (input == null && output == null && total == null) return { body: rawBody };
  let b: Record<string, unknown>;
  try { b = JSON.parse(rawBody); } catch { return { body: rawBody }; }
  const est = estimateInputTokens(b);
  if ((input != null && est > input) || (total != null && est >= total)) {
    ctx.lastProviderError = "quota_request_too_large";
    const resp = new Response(JSON.stringify({ error: "This request is too large for your current AI allowance. Please shorten it and try again.", code: "quota_request_too_large", reason: input != null && est > input ? "max_input_tokens" : "max_total_tokens", estimated: true }), { status: 413, headers: J });
    ctx.capResponse = resp;
    return { refuse: resp };
  }
  let room: number | null = output;
  if (total != null) room = room == null ? total - est : Math.min(room, total - est);
  if (room != null) { const cur = typeof b.max_tokens === "number" ? b.max_tokens : null; b.max_tokens = Math.max(1, cur == null ? room : Math.min(cur, room)); }
  return { body: JSON.stringify(b) };
}

const bodyOf = (init: RequestInit): { model: string; stream: boolean } => {
  try { const b = JSON.parse(String(init.body ?? "{}")); return { model: typeof b.model === "string" ? b.model : "unknown", stream: b.stream === true }; }
  catch { return { model: "unknown", stream: false }; }
};

/**
 * Call the AI gateway and record the call. For a normal (non-streaming) call the usage in the reply is saved; the caller still gets the
 * untouched Response and keeps its own error handling. Streaming callers (ai-chat) record the call themselves when the stream ends.
 */
export async function gatewayFetch(ctx: ReqCtx, init: RequestInit): Promise<Response> {
  if (devGenerationBlocked()) return budgetHold();
  const { model, stream } = bodyOf(init);
  const started = Date.now();
  const capped = applyTokenCaps(ctx, String(init.body ?? "{}"));
  if ("refuse" in capped) return capped.refuse.clone();   // refused before the provider call: nothing is sent, nothing is billed
  init = { ...init, body: capped.body };
  let res: Response;
  try {
    res = await fetch(GATEWAY_URL, init);
  } catch (e) {
    await recordProviderCall(ctx, { model, status: "failed", startedAt: started, errorCategory: e instanceof Error && e.name === "TimeoutError" ? "provider_timeout" : "network_error" });
    await captureEdgeError(ctx.feature, e, { kind: "ai_provider", category: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "network" });
    throw e;
  }
  const reqId = res.headers.get("x-request-id");
  if (!res.ok) {
    await recordProviderCall(ctx, { model, status: "failed", startedAt: started, errorCategory: statusCategory(res.status), providerRequestId: reqId });
    if (res.status >= 500) await captureEdgeError(ctx.feature, new Error(`AI provider returned ${res.status}`), { kind: "ai_provider", status: res.status });
    return res;
  }
  if (stream) return res;
  let usage: Usage | null = null; let used = model;
  try { const j = await res.clone().json(); usage = readUsage(j); if (typeof j?.model === "string") used = j.model; } catch { /* usage unknown */ }
  await recordProviderCall(ctx, { model: used, status: "succeeded", startedAt: started, usage, providerRequestId: reqId });
  return res;
}

// ---- wrapper --------------------------------------------------------------------------------------------------------------
function categoryFor(status: number, ctx: ReqCtx): string {
  if (ctx.lastProviderError) return ctx.lastProviderError;
  if (status === 429) return "provider_rate_limited";
  if (status === 402) return "provider_credits_exhausted";
  if (status >= 500) return "server_error";
  return "invalid_request";
}

/**
 * Wrap an edge function. Order: authenticate -> limit (atomic, in the database) -> run the handler -> record the outcome.
 * auth "required" (default): no valid sign-in = 401, before anything is counted. auth "optional": a signed-out caller is limited per network address.
 */
export function withTelemetry(
  o: { feature: string; kind?: "ai" | "api"; auth?: "required" | "optional"; provider?: typeof GEMINI_PROVIDER; operation?: string },
  handler: (req: Request, ctx: ReqCtx) => Promise<Response>,
): (req: Request) => Promise<Response> {
  return withCors(async (req: Request) => {
    const admin = adminClient();
    let userId: string | null = null;
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (token) {
      try { const { data } = await admin.auth.getClaims(token); userId = (data?.claims?.sub as string | undefined) ?? null; } catch { userId = null; }
    }
    if (!userId && (o.auth ?? "required") === "required") return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: J });
    const b = await beginRequest(admin, { feature: o.feature, userId, req, provider: o.provider, kind: o.kind ?? "ai", operation: o.operation });
    if (!b.ok) return b.response;
    const ctx = b.ctx;
    try {
      let res = await handler(req, ctx);
      if (ctx.capResponse && res.status >= 400) res = ctx.capResponse;   // the handler may have turned the refusal into a generic error: the person gets the clear one
      if (!ctx.deferFinish) await finishRequest(ctx, res.status < 400 ? "succeeded" : "failed", res.status < 400 ? null : categoryFor(res.status, ctx));
      return res;
    } catch (e) {
      console.error(`${o.feature} unhandled error`, e instanceof Error ? e.message.slice(0, 300) : "unknown");
      await captureEdgeError(o.feature, e, { kind: "unhandled" });
      await finishRequest(ctx, "failed", ctx.lastProviderError ?? "unhandled_exception");
      return new Response(JSON.stringify({ error: "Something went wrong. Please try again." }), { status: 500, headers: J });
    }
  });
}

// Gemini callers must have passed the limiter and reserved the matching provider.
// No automatic retries: another request can consume another quota and budget.
export async function geminiFetch(
  ctx: ReqCtx, init: RequestInit, workload: Workload = defaultWorkload(ctx.feature),
  afterStream?: (result: CallResult) => Promise<void>,
): Promise<Response> {
  if (!ctx.userId || ctx.finished || ctx.kind !== "ai" || ctx.provider !== GEMINI_PROVIDER || !geminiReady() || !workloadPermitted(ctx.feature, workload)) {
    return unavailableResponse();
  }
  const route = await resolveCandidate(workload, async w => {
    const { data, error } = await ctx.admin.rpc("ai_control_resolve", { _workload: w });
    if (error) throw new Error("Configuration unavailable");
    return data;
  }).catch(() => null);
  if (!route || !route.generation_allowed || route.provider !== GEMINI_PROVIDER || !route.model) return unavailableResponse();
  const capped = applyTokenCaps(ctx, String(init.body ?? "{}"));
  if ("refuse" in capped) return capped.refuse.clone();
  const body = JSON.parse(capped.body);
  const bounds = ctx.verifiedQuotaBounds;
  if (!bounds || bounds.output !== body.max_tokens || bounds.input > route.input_limit! || bounds.output > route.output_limit!) return unavailableResponse();
  const identity = { requestId: ctx.requestId, userId: ctx.userId, workload };
  const rpc = async (name: string, args: Record<string, unknown>) => await ctx.admin.rpc(name, args);
  const reservation = await reserveAndClaimModelQuota(rpc, identity, bounds);
  // Even a future application flag cannot bypass the independent database claim.
  if (!reservation) return unavailableResponse();
  const startedAt = Date.now();
  let providerRequestId: string | null = null;
  const record = async (result: CallResult) => {
    if (!await settleModelQuota(rpc, identity, reservation, result)) {
      console.error("model_quota_settlement_failed", { feature: ctx.feature });
    }
    await recordProviderCall(ctx, { ...result, provider: GEMINI_PROVIDER, model: route.model!, startedAt, providerRequestId });
  };
  let usage: Usage | null = null;
  try {
    ctx.resolvedModel = route.model;
    const response = await geminiAdapter.request(route, body, init.signal ?? undefined);
    providerRequestId = response.headers.get("x-request-id");
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      await record({ status: "failed", usage, errorCategory: statusCategory(response.status) });
      return Response.json({ error: "Generation unavailable" }, { status: response.status === 429 ? 429 : 502 });
    }
    if (body.stream && response.body) {
      const stream = geminiAdapter.stream(response.body, async result => {
        await record({ status: result.status, usage: result.usage, errorCategory: result.errorCategory });
        try {
          if (afterStream) await afterStream(result);
        } finally {
          await finishRequest(ctx, result.status, result.errorCategory ?? null);
        }
      });
      ctx.deferFinish = true;
      return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
    }
    const chunk = await response.json();
    usage = geminiAdapter.usage(chunk);
    const result = geminiAdapter.decode(chunk, body.tools?.[0]?.function?.name);
    await record({ status: "succeeded", usage });
    return Response.json(result);
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const timeout = name === "TimeoutError";
    await record({ status: name === "AbortError" ? "cancelled" : "failed", usage,
      errorCategory: timeout ? "provider_timeout" : "provider_error" });
    return Response.json({ error: "Generation unavailable" }, { status: timeout ? 504 : 502 });
  }
}
