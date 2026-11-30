// How the app words a "slow down" answer from the server. The server decides whether a request may run; the app only explains it.
// Nothing here retries anything: after a 429 the person chooses when to try again, and the wait is the one the server gave.
export interface LimitBody { error?: string; code?: string; retry_after_seconds?: number | null; reset_at?: string | null; limit?: number | null; used?: number | null; reason?: string | null; scope?: string | null }

export function formatWait(seconds: number | null | undefined): string {
  const s = Math.max(1, Math.round(Number(seconds) || 0));
  if (s < 60) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.ceil(m / 60);
  return `${h} hour${h === 1 ? "" : "s"}`;
}

/** A person-friendly message for a refused request, or null when the answer was not a rate-limit answer. */
export function rateLimitMessage(status: number, body: LimitBody | null | undefined, retryAfterHeader?: string | null): string | null {
  if (status === 429 && body?.code === "rate_limited") {
    const wait = body.retry_after_seconds ?? (retryAfterHeader ? Number(retryAfterHeader) : null);
    return `${body.error ?? "You're sending requests too quickly."}${wait ? ` You can try again in about ${formatWait(wait)}.` : ""}`;
  }
  // quota refusals (daily / monthly / tokens / at-once / paused / too large): the server wrote a clear sentence; the reset time is shown in the person's own time zone
  if (body?.code === "quota_exceeded" || body?.code === "concurrency_limit" || body?.code === "ai_access_paused" || body?.code === "quota_request_too_large") {
    const base = (body.error ?? "You have reached your AI limit.").replace(/ Your quota resets at [^.]*\.$/, "");
    const reset = body.reset_at ? new Date(body.reset_at) : null;
    const local = reset && !Number.isNaN(reset.getTime()) && body.code === "quota_exceeded" ? ` Your quota resets at ${reset.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : "";
    const wait = !local && body.code === "concurrency_limit" && body.retry_after_seconds ? ` Try again in about ${formatWait(body.retry_after_seconds)}.` : "";
    return `${base}${local}${wait}`;
  }
  if (status === 503 && body?.code === "rate_limit_unavailable") return body.error ?? "This service is busy right now. Please try again in a moment.";
  return null;
}
