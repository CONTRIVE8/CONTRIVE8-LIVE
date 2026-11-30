// Error reporting for edge functions. No SDK: a small, scrubbed event is sent to Sentry's envelope endpoint with fetch (the Deno SDK adds weight
// and collects request data we do not want). Active ONLY when the secret SENTRY_DSN is set on the function; otherwise this does nothing.
//   Sent:  function name, status, error type, redacted+truncated message, stack frames (file:line only).
//   Never: request/response bodies, headers, the Authorization token, user id / e-mail, AI prompts or replies, database rows.
// Keep the scrubbing rules in step with src/lib/sentryScrub.ts.
declare const Deno: { env: { get(key: string): string | undefined } };

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEYS = /\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|re_[A-Za-z0-9]{16,})\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_ASSIGN = /\b(password|passwd|pwd|token|access_token|refresh_token|apikey|api_key|secret|authorization|otp)\b(["'\s]*[:=]["'\s]*)[^\s"'&,;}]{3,}/gi;

export function redact(s: string): string {
  return s.replace(JWT, "[redacted]").replace(BEARER, "$1 [redacted]").replace(KEYS, "[redacted]").replace(EMAIL, "[redacted]").replace(SECRET_ASSIGN, "$1$2[redacted]").slice(0, 500);
}

/** Pure: builds the event that would be sent (exported for tests). */
export function buildEvent(feature: string, error: unknown, tags: Record<string, string | number> = {}) {
  const e = error instanceof Error ? error : new Error(typeof error === "string" ? error : "Unknown error");
  const frames = (e.stack ?? "").split("\n").slice(1, 12).map((l) => {
    const m = l.match(/([^\s(/]+\.(?:ts|js|mjs)):(\d+)/);
    return m ? { filename: m[1], lineno: Number(m[2]) } : null;
  }).filter(Boolean).reverse();
  return {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    environment: Deno.env.get("SENTRY_ENVIRONMENT") ?? "production",
    server_name: undefined,
    tags: { runtime: "supabase-edge", function: feature.slice(0, 60), ...Object.fromEntries(Object.entries(tags).map(([k, v]) => [k.slice(0, 32), String(v).slice(0, 60)])) },
    exception: { values: [{ type: (e.name || "Error").slice(0, 60), value: redact(e.message), stacktrace: frames.length ? { frames } : undefined }] },
  };
}

function parseDsn(dsn: string): { url: string; key: string } | null {
  try {
    const u = new URL(dsn);
    const project = u.pathname.replace(/^\//, "");
    if (!u.username || !project) return null;
    return { url: `${u.protocol}//${u.host}/api/${project}/envelope/`, key: u.username };
  } catch { return null; }
}

/** Fire-and-forget (bounded to 2 s so it can never hold a response up). Never throws. */
export async function captureEdgeError(feature: string, error: unknown, tags: Record<string, string | number> = {}): Promise<void> {
  try {
    const dsn = Deno.env.get("SENTRY_DSN");
    if (!dsn) return;
    const p = parseDsn(dsn);
    if (!p) return;
    const event = buildEvent(feature, error, tags);
    const body = [JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
    await Promise.race([
      fetch(`${p.url}?sentry_version=7&sentry_key=${p.key}`, { method: "POST", headers: { "Content-Type": "application/x-sentry-envelope" }, body }).then(() => undefined),
      new Promise<void>((r) => setTimeout(r, 2000)),
    ]);
  } catch { /* monitoring must never break a request */ }
}
