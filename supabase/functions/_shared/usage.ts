// Pure helpers for reading what an AI provider reported. No imports and no Deno APIs, so they are unit tested in the app's test suite.
// Exact Gemini fields are preserved separately from legacy normalized usage.
export type GeminiReportedUsage = Partial<Record<"promptTokenCount" | "candidatesTokenCount" | "cachedContentTokenCount" | "thoughtsTokenCount" | "totalTokenCount", number>>;
export interface Usage {
  input?: number | null;
  output?: number | null;
  cached?: number | null;
  reported?: GeminiReportedUsage;
}

/** The usage block the provider returned (OpenAI-compatible shape). Anything not a number is treated as not reported. */
export function readUsage(j: unknown): Usage | null {
  const u = (j as { usage?: Record<string, unknown> } | null)?.usage;
  if (!u || typeof u !== "object") return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
  const input = num(u.prompt_tokens ?? u.input_tokens); const output = num(u.completion_tokens ?? u.output_tokens);
  const cached = num((u.prompt_tokens_details as Record<string, unknown> | undefined)?.cached_tokens);
  if (input == null && output == null) return null;
  return { input, output, cached };
}

export function statusCategory(status: number): string {
  if (status === 429) return "provider_rate_limited";
  if (status === 402) return "provider_credits_exhausted";
  if (status === 401 || status === 403) return "provider_auth_error";
  if (status === 408 || status === 504) return "provider_timeout";
  if (status >= 500) return "provider_error";
  return "provider_rejected";
}
