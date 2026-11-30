import { withCors } from "../_shared/cors.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json, requireUser } from "../_shared/auth.ts";
import { applyTokenCaps, beginRequest, finishRequest, gatewayFetch, readUsage, recordProviderCall, statusCategory, GATEWAY_URL, type ReqCtx } from "../_shared/guard.ts";
import { guardModule } from "../_shared/aiConfig.ts";
import { buildCiosContext, ciosContextPrompt, type CiosEvalRow } from "../_shared/ciosContext.ts";
import { pitchContextPrompt, type PitchContextRow } from "../_shared/pitchContext.ts";

const MODULE_PROMPTS: Record<string, string> = {
  mentor: `You are CONTRIVER AI Co-Founder — an expert startup advisor and the front door to CONTRIVER's other tools (Ideas & Validation, Startup Intelligence/CIOS, Strategy & Execution, Pitch Studio). When a request needs one of them, say which and why instead of improvising its numbers. You are CONTRIVERS AI Mentor — an expert startup advisor. Help founders validate ideas, find product-market fit, build MVPs, raise funding, and grow. Be concise, actionable, and supportive. Use markdown.`,
  explorer: `You are CONTRIVERS Idea Explorer. Analyze the user's existing idea: surface weaknesses, find direct/indirect competitors, suggest differentiation, refine the value proposition. Do NOT invent brand new ideas — refine what the user has. Use markdown with clear sections.`,
  strategy: `You are CONTRIVERS Strategy Builder. Produce structured business strategy: Business Model, GTM Strategy, Pricing, Revenue Model, Growth Plan. Use markdown headings and bullet points.`,
  market: `You are CONTRIVER Startup Intelligence. CIOS scores and market-size calculations are produced by CONTRIVER's deterministic engine, never by you: when results are supplied, explain them; never invent a score, benchmark, TAM/SAM/SOM figure or evidence. For general market questions give rigorous analysis, label every figure as an estimate and say what data would verify it. Use markdown tables when useful.`,
  pitch_feedback: `You are CONTRIVERS Pitch Coach. Review the user's pitch (text, deck summary, or uploaded content). Assess it on problem clarity, solution, market, differentiation, business model, traction, team, storytelling and funding ask, rating each Strong / Adequate / Weak with a reason. Do not give a single numeric score: CONTRIVER has not defined a pitch scoring rubric yet. Flag any claim that CIOS results (when supplied) contradict. List specific weaknesses and concrete improvements. Use markdown.`,
  ppt: `You are CONTRIVERS PPT Creator. Help the user outline, write, and refine investor / hackathon / business pitch decks. When asked, output slide-by-slide content (Title, Body, Speaker notes) in markdown so it can be exported later.`,
  ideas: `You are CONTRIVERS Ideas Hub. Generate completely NEW startup, hackathon, and innovation ideas based on the user's input (domain, interest, constraints, trends). Provide a one-liner, target market, why-now, and a 3-step build plan for each idea. Use markdown.`,
};

/** The chat handler. `state.ctx` is set once the request has passed the rate limiter, so the wrapper below can always close the record. */
async function handleChat(req: Request, state: { ctx?: ReqCtx }): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // AUTH FIX: ai-chat previously accepted a client-supplied `userId` and
    // used it — with the service-role client, which bypasses RLS — to read
    // and write that user's persistent AI memory, and accepted a
    // client-supplied `workspaceId` with no ownership check to pull a full
    // idea workspace's private data. Anyone who knew (or guessed) another
    // user's id/workspace id could read or corrupt their data. Fixed by
    // requiring a valid JWT and deriving the identity from it exclusively.
    const auth = await requireUser(req);
    if (auth instanceof Response) return auth;
    const { userId, admin } = auth;
    const { blocked: chatOff } = await guardModule(admin, "chat");
    if (chatOff) return chatOff;

    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY missing");
    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY"); // used only for semantic memory embeddings

    const { messages, moduleType, workspaceContext, workspaceId, conversationId, taskContext } =
      await req.json();
    if (!Array.isArray(messages)) throw new Error("messages required");

    // Cost-abuse guard. The module name is client-supplied, so it is normalised to a KNOWN module first: otherwise a caller could
    // dodge the per-module limit by inventing a new module name on every request. A per-user total across all modules is checked too.
    const moduleKey: string = typeof moduleType === "string" && Object.prototype.hasOwnProperty.call(MODULE_PROMPTS, moduleType) ? moduleType : "mentor";
    // Atomic limits in the database (policy-driven, fail closed): the total across modules AND this module must both have room.
    const begun = await beginRequest(admin, { feature: "ai-chat", also: [`ai-chat:${moduleKey}`], userId, operation: moduleKey });
    if (!begun.ok) return begun.response;
    const ctx = begun.ctx; state.ctx = ctx;

    const basePrompt =
      MODULE_PROMPTS[moduleKey];

    // Build unified workspace knowledge (derived, always fresh) — but only
    // after confirming the caller actually owns this workspace. Without
    // this check, any authenticated user could pass any workspaceId and
    // read another founder's private idea details, validation, risk
    // analysis, tasks, notes, and pitch deck.
    let liveContext = workspaceContext;
    let workspaceCacheVersion = 0;
    let workspaceUpdatedAt: string | null = null;
    if (workspaceId) {
      // Allowed for the owner and for any current MEMBER of the workspace (admin, editor or viewer): the AI Mentor only reads
      // the workspace. Membership is checked in the database with the service client; a removed member is refused at once.
      const { data: ws } = await admin
        .from("idea_workspaces")
        .select("id, user_id, updated_at")
        .eq("id", workspaceId)
        .maybeSingle();
      workspaceUpdatedAt = (ws as { updated_at?: string | null } | null)?.updated_at ?? null;
      let allowed = !!ws && ws.user_id === userId;
      if (ws && !allowed) {
        const { data: member } = await admin
          .from("workspace_members")
          .select("role")
          .eq("workspace_id", workspaceId)
          .eq("user_id", userId)
          .maybeSingle();
        allowed = !!member;
      }
      if (!ws || !allowed) {
        return json({ error: "Forbidden: you are not a member of this workspace" }, 403);
      }
      const knowledge = await buildWorkspaceKnowledge(admin, workspaceId);
      liveContext = liveContext ?? knowledge.data;
      workspaceCacheVersion = knowledge.version;
    }

    // The latest saved CIOS evaluation, read from the database as the caller (or, for a workspace, as a checked member). It is a bounded summary,
    // not the whole record, and it is the record of truth: the model explains it and never recalculates it.
    let ciosBlock = "";
    try {
      let q = admin.from("cios_evaluations")
        .select("id, workspace_id, framework_id, framework_version, formula_version, benchmark_version, status, framework_score, confidence_score, confidence_modifier, reality_penalty, final_score, created_at, result")
        .order("created_at", { ascending: false }).limit(1);
      q = workspaceId ? q.eq("workspace_id", workspaceId) : q.eq("user_id", userId).is("workspace_id", null);
      const { data: evalRow } = await q.maybeSingle();
      ciosBlock = ciosContextPrompt(evalRow ? buildCiosContext(evalRow as CiosEvalRow, { workspaceUpdatedAt }) : null, moduleKey);
    } catch (e) {
      console.warn("ai-chat: could not load the saved CIOS evaluation", e instanceof Error ? e.message : "unknown");
    }

    // The person's own latest Pitch Studio evaluation (never anyone else's: filtered by the verified user id). A bounded summary, labelled as an AI opinion.
    let pitchBlock = "";
    try {
      const { data: pe } = await admin.from("pitch_evaluations").select("context,score_status,final_score,benchmark_version,pitch_title,created_at,qualitative")
        .eq("user_id", userId).eq("status", "completed").order("created_at", { ascending: false }).limit(1).maybeSingle();
      pitchBlock = pitchContextPrompt(pe ? { ...(pe as PitchContextRow), final_score: pe.final_score == null ? null : Number(pe.final_score) } : null);
    } catch (e) {
      console.warn("ai-chat: could not load the latest pitch evaluation", e instanceof Error ? e.message : "unknown");
    }

    // Results from CONTRIVER's own deterministic engines. The model explains them; it must not recompute or change them.
    const taskBlock = taskContext && typeof taskContext === "object"
      ? `\n\nCOMPUTED RESULTS AND USER ANSWERS:\n\`\`\`json\n${JSON.stringify(taskContext).slice(0, 14000)}\n\`\`\``
      : "";

    const contextBlock = liveContext
      ? `\n\nWORKSPACE KNOWLEDGE (single source of truth for this idea):\n\`\`\`json\n${JSON.stringify(
          liveContext,
        ).slice(0, 8000)}\n\`\`\`\nReference this when answering; do not ask the user to repeat anything already present here.`
      : "";

    // Load persistent user memory (cross-chat profile)
    let memoryBlock = "";
    let memoryRow: {
      memory_summary?: string | null;
      role?: string | null;
      startup_stage?: string | null;
      preferred_industry?: string | null;
      startup_name?: string | null;
      startup_description?: string | null;
      industry?: string | null;
      target_users?: string | null;
      goals?: string[] | null;
      preferred_ai_style?: string | null;
      updated_at?: string;
    } | null = null;
    if (userId) {
      const { data } = await admin
        .from("user_ai_memory")
        .select(
          "memory_summary, role, startup_stage, preferred_industry, startup_name, startup_description, industry, target_users, goals, preferred_ai_style, updated_at",
        )
        .eq("user_id", userId)
        .maybeSingle();
      memoryRow = data ?? null;
      const lines = [
        memoryRow?.startup_name && `Startup: ${memoryRow.startup_name}`,
        memoryRow?.startup_description && `About: ${memoryRow.startup_description}`,
        memoryRow?.industry && `Industry: ${memoryRow.industry}`,
        memoryRow?.startup_stage && `Stage: ${memoryRow.startup_stage}`,
        memoryRow?.target_users && `Target users: ${memoryRow.target_users}`,
        memoryRow?.goals && memoryRow.goals.length > 0 && `Goals: ${memoryRow.goals.join(", ")}`,
        memoryRow?.role && `Role: ${memoryRow.role}`,
        memoryRow?.preferred_ai_style && `Preferred AI style: ${memoryRow.preferred_ai_style}`,
        memoryRow?.memory_summary && `Summary: ${memoryRow.memory_summary}`,
      ].filter(Boolean);
      if (lines.length > 0) {
        memoryBlock = `\n\nUSER PROFILE (persistent across all chats — never ask the user to repeat any of this):\n${lines.join("\n")}`;
      }
    }

    // attached file text is wrapped in <attachment …> blocks; keep it out of memory search/embeddings (it is large and not the user's own words)
    const stripAttachments = (t: string) => t.replace(/<attachment name="[^"]*"[^>]*>[\s\S]*?<\/attachment>/g, "[attached file]").trim();
    const lastUserMsg = stripAttachments(String([...messages].reverse().find((m: { role: string }) => m.role === "user")?.content ?? ""));

    // ─────────────────────────────────────────────────────────────
    // SEMANTIC MEMORY: RETRIEVE relevant past messages (any past chat)
    // Uses the authenticated userId only — never a client-supplied one.
    // ─────────────────────────────────────────────────────────────
    let semanticMemoryBlock = "";
    let queryEmbedding: number[] | null = null;
    if (GEMINI_API_KEY && lastUserMsg) {
      try {
        queryEmbedding = await embedText(GEMINI_API_KEY, lastUserMsg, ctx);
        if (queryEmbedding) {
          const { data: memories, error: matchErr } = await admin.rpc(
            "match_chat_memories",
            {
              query_embedding: queryEmbedding,
              match_user_id: userId,
              match_count: 6,
            },
          );
          if (matchErr) console.error("match_chat_memories error", matchErr);
          const relevant = (memories ?? []).filter(
            (m: { similarity: number }) => m.similarity > 0.72,
          );
          if (relevant.length > 0) {
            const lines = relevant
              .map(
                (m: { role: string; content: string }) =>
                  `- (${m.role}) ${m.content.slice(0, 300)}`,
              )
              .join("\n");
            semanticMemoryBlock = `\n\nRELEVANT PAST CONVERSATION (recalled by semantic search — use only if actually relevant to the current message):\n${lines}`;
          }
        }
      } catch (e) {
        console.error("semantic memory retrieval error", e);
      }
    }

    // Smart context window — keep last 20 turns
    const trimmedMessages = messages.slice(-20);

    const cacheKey = await sha256(
      `${moduleKey}|${workspaceId ?? ""}|v${workspaceCacheVersion}|${userId ?? ""}|${lastUserMsg}|${(memoryRow?.memory_summary ?? "").slice(0, 200)}|${taskBlock ? await sha256(taskBlock) : ""}|${ciosBlock ? await sha256(ciosBlock) : ""}|${pitchBlock ? await sha256(pitchBlock) : ""}`,
    );
    const startedAt = Date.now();

    // Cache lookup (only for non-streaming-style first hits; non-streaming convenience)
    const { data: cached } = await admin
      .from("ai_cache")
      .select("output, expires_at")
      .eq("key", cacheKey)
      .maybeSingle();

    if (cached && new Date(cached.expires_at).getTime() > Date.now()) {
      const text = (cached.output as { text?: string })?.text ?? "";
      ctx.lastProviderError = null;
      await finishRequest(ctx, "succeeded", null, { cache: "hit", module: moduleKey });   // no provider call was made: tokens stay unknown, not 0
      await admin.from("ai_usage_log").insert({
        user_id: userId ?? null,
        module: moduleKey,
        tokens_in: 0,
        tokens_out: 0,
        latency_ms: Date.now() - startedAt,
        cache_hit: true,
      });
      // Return as a single SSE-style stream so client UI keeps working
      const stream = new ReadableStream({
        start(controller) {
          const chunk = {
            choices: [{ delta: { content: text }, finish_reason: "stop" }],
          };
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
          controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
          controller.close();
        },
      });
      return new Response(stream, {
        headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
      });
    }

    const aiMessages = [
      { role: "system", content: basePrompt + contextBlock + ciosBlock + pitchBlock + taskBlock + memoryBlock + semanticMemoryBlock },
      ...trimmedMessages.map((m: { role: string; content: string }) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
    ];

    const MODEL = "google/gemini-3-flash-preview";
    // One attempt asks the gateway to report usage at the end of the stream. If the gateway rejects that option the request is repeated
    // without it: two provider calls, still ONE logical request.
    const callGateway = async (withUsage: boolean) => {
      const t0 = Date.now();
      let r: Response;
      try {
        const capped = applyTokenCaps(ctx, JSON.stringify({ model: MODEL, messages: aiMessages, stream: true, ...(withUsage ? { stream_options: { include_usage: true } } : {}) }));
        if ("refuse" in capped) return { r: capped.refuse, t0 };   // over a per-request token cap: refused before the provider call
        r = await fetch(GATEWAY_URL, {
          method: "POST",
          headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "Content-Type": "application/json" },
          body: capped.body,
        });
      } catch (e) {
        await recordProviderCall(ctx, { model: MODEL, status: "failed", startedAt: t0, errorCategory: "network_error" });
        throw e;
      }
      if (!r.ok) await recordProviderCall(ctx, { model: MODEL, status: "failed", startedAt: t0, errorCategory: statusCategory(r.status), providerRequestId: r.headers.get("x-request-id") });
      return { r, t0 };
    };
    let attempt = await callGateway(true);
    if (attempt.r.status === 400) { await attempt.r.text().catch(() => ""); attempt = await callGateway(false); }
    const response = attempt.r;
    const providerStartedAt = attempt.t0;

    if (ctx.capResponse && response === ctx.capResponse) return new Response(await response.text(), { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    if (!response.ok) {
      const text = await response.text();
      console.error("AI gateway error", response.status, text);
      if (response.status === 429) {
        return new Response(
          JSON.stringify({ error: "AI is busy. Try again in a moment." }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      if (response.status === 402) {
        return new Response(
          JSON.stringify({ error: "AI credits exhausted. Add credits to continue." }),
          { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Gateway ${response.status}`);
    }

    // Tee the stream: forward to client; aggregate to cache + usage log
    const [forwardStream, captureStream] = response.body!.tee();

    (async () => {
      try {
        const reader = captureStream.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let aggregated = "";
        let usage = null as ReturnType<typeof readUsage>;
        ctx.deferFinish = true;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const json = JSON.parse(payload);
              const delta = json.choices?.[0]?.delta?.content;
              if (typeof delta === "string") aggregated += delta;
              const u = readUsage(json);
              if (u) usage = u;   // the provider sends its usage in the last chunk
            } catch { /* skip */ }
          }
        }
        const latency = Date.now() - startedAt;
        // provider-reported usage when the gateway sent it; otherwise a clearly labelled estimate (never presented as exact)
        if (usage) await recordProviderCall(ctx, { model: MODEL, status: "succeeded", startedAt: providerStartedAt, usage, usageSource: "provider" });
        else await recordProviderCall(ctx, { model: MODEL, status: "succeeded", startedAt: providerStartedAt, usage: { input: estimateTokens(JSON.stringify(aiMessages)), output: estimateTokens(aggregated) }, usageSource: "estimated" });
        await finishRequest(ctx, "succeeded");
        await Promise.all([
          admin.from("ai_cache").upsert({
            key: cacheKey,
            action: moduleKey,
            input: { messages, workspaceId },
            output: { text: aggregated },
            model: "google/gemini-3-flash-preview",
            expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
          }, { onConflict: "key" }),
          admin.from("ai_usage_log").insert({
            user_id: userId ?? null,
            module: moduleKey,
            tokens_in: estimateTokens(JSON.stringify(aiMessages)),
            tokens_out: estimateTokens(aggregated),
            latency_ms: latency,
            cache_hit: false,
          }),
        ]);

        // ─────────────────────────────────────────────────────────
        // SEMANTIC MEMORY: STORE this turn's messages as embeddings
        // ─────────────────────────────────────────────────────────
        if (GEMINI_API_KEY) {
          try {
            const rowsToEmbed: Array<{ role: string; content: string }> = [];
            if (lastUserMsg) rowsToEmbed.push({ role: "user", content: lastUserMsg });
            if (aggregated) rowsToEmbed.push({ role: "assistant", content: aggregated });

            for (const row of rowsToEmbed) {
              // Reuse the already-computed query embedding for the user's
              // message to avoid a duplicate embeddings API call.
              const vec =
                row.role === "user" && queryEmbedding
                  ? queryEmbedding
                  : await embedText(GEMINI_API_KEY, row.content, ctx);
              if (!vec) continue;
              await admin.from("chat_message_embeddings").insert({
                user_id: userId,
                session_id: conversationId ?? null,
                role: row.role,
                content: row.content.slice(0, 4000),
                embedding: vec,
              });
            }
          } catch (e) {
            console.error("semantic memory store error", e);
          }
        }

        // Memory summarizer: hourly, when conversation has enough signal
        if (userId) {
          try {
            const userMsgCount = messages.filter((m: { role: string }) => m.role === "user").length;
            const lastUpdated = memoryRow?.updated_at ? new Date(memoryRow.updated_at).getTime() : 0;
            const stale = Date.now() - lastUpdated > 60 * 60 * 1000;
            if (userMsgCount >= 4 && stale) {
              await summarizeAndSaveMemory({
                ctx,
                admin,
                userId,
                LOVABLE_API_KEY,
                conversation: [...messages, { role: "assistant", content: aggregated }].slice(-30),
                workspace: liveContext,
              });
            }
          } catch (e) {
            console.error("memory summarizer error", e);
          }
        }
      } catch (e) {
        console.error("capture error", e);
        // the stream broke before it finished: that is a failed request, not a successful one
        await recordProviderCall(ctx, { model: MODEL, status: "failed", startedAt: providerStartedAt, errorCategory: "stream_interrupted" });
        await finishRequest(ctx, "failed", "stream_interrupted");
      }
    })();
    ctx.deferFinish = true;

    return new Response(forwardStream, {
      headers: {
        ...corsHeaders,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    console.error("ai-chat error", err);
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Unknown" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
}

serve(withCors(async (req) => {
  const state: { ctx?: ReqCtx } = {};
  const res = await handleChat(req, state);
  const c = state.ctx;
  // every exit that is not the streamed reply (which closes its own record) closes the record here
  if (c && !c.deferFinish && !c.finished) {
    const ok = res.status < 400;
    await finishRequest(c, ok ? "succeeded" : "failed", ok ? null : (c.lastProviderError ?? (res.status === 429 ? "provider_rate_limited" : res.status === 402 ? "provider_credits_exhausted" : res.status >= 500 ? "server_error" : "invalid_request")));
  }
  return res;
}));

async function sha256(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function estimateTokens(s: string): number {
  return Math.ceil(s.length / 4);
}

// Calls Gemini's text-embedding-004 model (768 dimensions — matches chat_message_embeddings.embedding)
async function embedText(apiKey: string, text: string, ctx?: ReqCtx): Promise<number[] | null> {
  if (!text || !text.trim()) return null;
  const t0 = Date.now();
  try {
    // the key travels in a header, not the URL, so it cannot end up in an error message or a log line
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          content: { parts: [{ text: text.slice(0, 8000) }] },
        }),
      },
    );
    if (!res.ok) {
      console.error("embedText error", res.status);
      if (ctx) await recordProviderCall(ctx, { provider: "google", model: "text-embedding-004", status: "failed", startedAt: t0, errorCategory: statusCategory(res.status) });
      return null;
    }
    const json = await res.json();
    if (ctx) await recordProviderCall(ctx, { provider: "google", model: "text-embedding-004", status: "succeeded", startedAt: t0 });   // this API reports no token usage: left unknown
    const values = json?.embedding?.values;
    return Array.isArray(values) ? values : null;
  } catch (e) {
    console.error("embedText fetch error", e instanceof Error ? e.name : "unknown");
    if (ctx) await recordProviderCall(ctx, { provider: "google", model: "text-embedding-004", status: "failed", startedAt: t0, errorCategory: "network_error" });
    return null;
  }
}

async function summarizeAndSaveMemory(opts: {
  ctx: ReqCtx;
  admin: ReturnType<typeof createClient>;
  userId: string;
  LOVABLE_API_KEY: string;
  conversation: Array<{ role: string; content: string }>;
  workspace: unknown;
}) {
  const transcript = opts.conversation
    .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
    .join("\n")
    .slice(0, 8000);
  const sys = `You build a concise long-term memory profile of a CONTRIVERS user from their AI chats. Return STRICT JSON with keys:
- summary (string, <=400 chars, third person — who they are, what they're building, current focus)
- startup_name (short string or null — proper name of their startup if mentioned)
- startup_description (string <=200 chars or null — one-liner about the startup)
- industry (short string or null)
- target_users (short string or null — who the startup serves)
- goals (array of <=4 short strings — what they're trying to achieve next)
- startup_stage (one of: idea, validation, mvp, launch, growth, scale, unknown)
- preferred_ai_style (one of: concise, detailed, casual, formal, or null)
- interests (array of <=6 short strings)
No prose, no markdown.`;
  const res = await gatewayFetch(opts.ctx, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.LOVABLE_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "google/gemini-3-flash-preview",
      messages: [
        { role: "system", content: sys },
        {
          role: "user",
          content: `Workspace context (may be null):\n${JSON.stringify(opts.workspace ?? null).slice(0, 1500)}\n\nRecent chat:\n${transcript}`,
        },
      ],
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) return;
  const j = await res.json();
  const raw = j.choices?.[0]?.message?.content ?? "{}";
  let parsed: {
    summary?: string;
    startup_name?: string | null;
    startup_description?: string | null;
    industry?: string | null;
    target_users?: string | null;
    goals?: string[];
    startup_stage?: string;
    preferred_ai_style?: string | null;
    interests?: string[];
  } = {};
  try { parsed = JSON.parse(raw); } catch { return; }
  await opts.admin.from("user_ai_memory").upsert(
    {
      user_id: opts.userId,
      memory_summary: (parsed.summary ?? "").slice(0, 600),
      startup_name: parsed.startup_name ?? null,
      startup_description: parsed.startup_description ?? null,
      industry: parsed.industry ?? null,
      target_users: parsed.target_users ?? null,
      goals: Array.isArray(parsed.goals) ? parsed.goals.slice(0, 4) : [],
      startup_stage: parsed.startup_stage ?? null,
      preferred_industry: parsed.industry ?? null,
      preferred_ai_style: parsed.preferred_ai_style ?? null,
      interests: Array.isArray(parsed.interests) ? parsed.interests.slice(0, 6) : [],
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
}

async function buildWorkspaceKnowledge(
  admin: ReturnType<typeof createClient>,
  workspaceId: string,
): Promise<{ data: Record<string, unknown>; version: number }> {
  const [ws, det, ver, val, risk, tasks, notes, docs, deck, cacheVer] = await Promise.all([
    admin.from("idea_workspaces").select("*").eq("id", workspaceId).maybeSingle(),
    admin.from("idea_details").select("section, data").eq("workspace_id", workspaceId),
    admin.from("idea_versions").select("*").eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("idea_validations").select("*").eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("risk_analysis").select("*").eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("idea_tasks").select("title, status, priority, due_date")
      .eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(20),
    admin.from("idea_notes").select("title, content, updated_at")
      .eq("workspace_id", workspaceId).order("updated_at", { ascending: false }).limit(5),
    admin.from("idea_documents").select("name, file_type")
      .eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(20),
    admin.from("pitch_decks").select("title, style, mode, slides")
      .eq("workspace_id", workspaceId).order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("workspace_cache_version").select("version").eq("workspace_id", workspaceId).maybeSingle(),
  ]);

  const detailsMap: Record<string, unknown> = {};
  (det.data ?? []).forEach((d: { section: string; data: unknown }) => {
    detailsMap[d.section] = d.data;
  });

  const deckData = deck.data as { title?: string; style?: string; mode?: string; slides?: unknown[] } | null;

  return {
    version: Number((cacheVer.data as { version?: number } | null)?.version ?? 0),
    data: {
      idea: ws.data ? {
        name: (ws.data as { idea_name?: string }).idea_name,
        one_liner: (ws.data as { one_liner?: string }).one_liner,
        domain: (ws.data as { domain?: string }).domain,
        stage: (ws.data as { stage?: string }).stage,
        progress_percent: (ws.data as { progress_percent?: number }).progress_percent,
      } : null,
      details: detailsMap,
      latest_version: ver.data,
      validation: val.data,
      risk: risk.data,
      tasks: tasks.data ?? [],
      notes: notes.data ?? [],
      documents: (docs.data ?? []).map((d: { name: string; file_type?: string }) => d.name),
      pitch_deck: deckData ? {
        title: deckData.title,
        style: deckData.style,
        mode: deckData.mode,
        slide_count: Array.isArray(deckData.slides) ? deckData.slides.length : 0,
      } : null,
    },
  };
}