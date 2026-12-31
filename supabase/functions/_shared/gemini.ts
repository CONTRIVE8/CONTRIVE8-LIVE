// Direct Gemini protocol. Only server-selected configuration reaches the provider.
// The public chat SSE contract and existing structured-result parsers stay unchanged.
import type { GeminiReportedUsage, Usage } from "./usage.ts";
import { requireGeneration, type Candidate, type Completion, type CallResult, type ProviderAdapter } from "./aiProvider.ts";
export type { CallResult } from "./aiProvider.ts";

export const GEMINI_PROVIDER = "google-gemini";
const endpoint = "https://generativelanguage.googleapis.com/v1beta/models/";
export const devProject = "https://pvtjbwhwehujmywfgtjj.supabase.co";

interface Chunk {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: Record<string, unknown>;
  error?: unknown;
}

export function geminiRequest(input: Completion) {
  if (!Array.isArray(input.messages) || !input.messages.length) throw new Error("Missing messages");
  const contents = [];
  const system = [];
  for (const m of input.messages) {
    if (typeof m.content !== "string") throw new Error("Invalid content");
    if (m.role === "system" && !contents.length) system.push({ text: m.content });
    else if (m.role === "assistant" || m.role === "user") {
      contents.push({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] });
    } else throw new Error("Invalid message role");
  }
  if (!contents.length) throw new Error("Missing content");
  const fn = input.tools?.[0]?.function;
  if (input.tools || input.tool_choice) {
    if (!fn?.parameters || input.tools?.length !== 1 || fn.name !== input.tool_choice?.function.name || input.stream) {
      throw new Error("Invalid output schema");
    }
    // These are forced, single result shapes. No external tool is executed.
    if (fn.description) system.push({ text: fn.description });
  }
  return {
    contents,
    ...(system.length ? { systemInstruction: { parts: system } } : {}),
    generationConfig: {
      ...(input.max_tokens ? { maxOutputTokens: input.max_tokens } : {}),
      ...(fn || input.response_format?.type === "json_object" ? { responseMimeType: "application/json" } : {}),
      ...(fn ? { responseJsonSchema: fn.parameters } : {}),
    },
  };
}

const usageKeys = ["promptTokenCount", "candidatesTokenCount", "cachedContentTokenCount", "thoughtsTokenCount", "totalTokenCount"] as const;

export function geminiReportedUsage(u?: Record<string, unknown>): GeminiReportedUsage {
  const reported: GeminiReportedUsage = {};
  for (const key of usageKeys) {
    const value = u?.[key];
    // Match the PostgreSQL integer bounds; invalid or absent fields remain unknown.
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 2147483647) {
      reported[key] = value;
    }
  }
  return reported;
}

export function geminiUsage(u?: Record<string, unknown>): Usage | null {
  const reported = geminiReportedUsage(u);
  const input = reported.promptTokenCount;
  const visible = reported.candidatesTokenCount;
  const thoughts = reported.thoughtsTokenCount;
  const cached = reported.cachedContentTokenCount;
  const total = reported.totalTokenCount;
  // An inconsistent metadata frame is not promoted to actual usage.
  if ((input != null && cached != null && cached > input) ||
      (total != null && total < (input ?? 0) + (visible ?? 0) + (thoughts ?? 0))) return null;
  if (!Object.keys(reported).length) return null;
  // Do not invent a zero thinking-token count just because the field was omitted.
  const output = visible != null && thoughts != null && visible + thoughts <= 2147483647 ? visible + thoughts : null;
  return { input: input ?? null, output, cached: cached ?? null, reported };
}

function extract(chunk: Chunk) {
  const candidate = chunk.candidates?.[0];
  if (
    chunk.error || chunk.promptFeedback?.blockReason || (candidate?.finishReason && candidate.finishReason !== "STOP")
  ) {
    throw new Error("Incomplete generation");
  }
  return {
    text: (candidate?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text)
      .join(""),
    stopped: candidate?.finishReason === "STOP",
  };
}

export function decodeCompletion(chunk: Chunk, name?: string) {
  const { text, stopped } = extract(chunk);
  if (!stopped || !text.trim()) throw new Error("Incomplete generation");
  if (name) {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid structured result");
  }
  return {
    choices: [{
      message: name ? { tool_calls: [{ type: "function", function: { name, arguments: text } }] } : { content: text },
    }],
  };
}

// Preserve fragmented UTF-8, CRLF, multi-line events and final usage-only frames.
export function geminiStream(source: ReadableStream<Uint8Array>, finish: (result: CallResult) => Promise<void>) {
  const reader = source.pipeThrough(new TextDecoderStream()).getReader();
  const encoder = new TextEncoder();
  let completedText = "";
  let buffer = "", stopped = false, hasText = false, closed = false;
  let usage: Usage | null = null;
  let reported: GeminiReportedUsage = {};
  const close = async (status: CallResult["status"]) => {
    if (closed) return;
    closed = true;
    await finish({ status, usage, ...(status === "succeeded" ? { completedText } : {}), ...(status !== "succeeded" ? { errorCategory: "stream_interrupted" } : {}) });
  };
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (!closed) {
          const { done, value } = await reader.read();
          if (closed) return;
          buffer += done ? "\n\n" : value;
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";
          if (buffer.length > 4_000_000) throw new Error("Oversized event");
          let wrote = false;
          for (const frame of frames) {
            const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) =>
              line.slice(5).trimStart()
            ).join("\n");
            if (!data) continue;
            const chunk: Chunk = JSON.parse(data);
            // Gemini's reported values are cumulative, never sums of SSE chunks.
            // A final usage-only frame may omit fields reported in earlier frames.
            if (chunk.usageMetadata) {
              reported = { ...reported, ...geminiReportedUsage(chunk.usageMetadata) };
              usage = geminiUsage(reported);
            }
            const result = extract(chunk);
            if (result.text) {
              if (stopped) throw new Error("Unexpected text after stop");
              completedText += result.text;
              const delta = { choices: [{ delta: { content: result.text } }] };
              controller.enqueue(encoder.encode("data: " + JSON.stringify(delta) + "\n\n"));
              wrote = true;
              hasText ||= !!result.text.trim();
            }
            stopped ||= result.stopped;
          }
          if (done) {
            if (!stopped || !hasText) throw new Error("Incomplete stream");
            await close("succeeded");
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            return;
          }
          if (wrote) return;
        }
      } catch {
        await reader.cancel().catch(() => {});
        await close("failed");
        controller.error(new Error("Generation interrupted"));
      }
    },
    async cancel() {
      await close("cancelled");
      await reader.cancel().catch(() => {});
    },
  });
}

// No approved USD budget. A secret or environment flag alone must never authorize spending.
// Replace only after database-backed reservations and pricing are verified for this model.
export function generationAllowed(project: string | undefined): boolean {
  const approvedBudget = false;
  return project === devProject && approvedBudget;
}

export function geminiReady() {
  return generationAllowed(Deno.env.get("SUPABASE_URL")) &&
    !!Deno.env.get("GEMINI_API_KEY")?.trim();
}

export async function googleRequest(route: Candidate, input: Completion, signal?: AbortSignal) {
  if (!geminiReady()) throw new Error("Generation disabled");
  requireGeneration(route);
  if (route.provider !== GEMINI_PROVIDER || !route.model || !/^gemini-[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(route.model)) throw new Error("Invalid Gemini route");
  const body = JSON.stringify(geminiRequest(input));
  const timeout = AbortSignal.timeout(90000);
  return fetch(endpoint + encodeURIComponent(route.model!) + (input.stream ? ":streamGenerateContent?alt=sse" : ":generateContent"), {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", "x-goog-api-key": Deno.env.get("GEMINI_API_KEY")!.trim() },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body,
  });
}

export const geminiAdapter: ProviderAdapter = {
  provider: GEMINI_PROVIDER, request: googleRequest,
  decode: (value, name) => decodeCompletion(value as Chunk, name),
  usage: value => geminiUsage((value as Chunk)?.usageMetadata), stream: geminiStream,
};
