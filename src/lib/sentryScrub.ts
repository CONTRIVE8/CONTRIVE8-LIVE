/**
 * Removes anything private from an error report BEFORE it leaves the browser (and the same rules are mirrored in supabase/functions/_shared/sentry.ts).
 * Never sent: passwords, tokens, JWTs, API keys, e-mail addresses, cookies, request headers or bodies, the signed-in person, form input,
 * or the text of messages / AI conversations / documents. What remains is what a developer needs: the error type, a redacted message, the stack and the page path.
 */
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEYS = /\b(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|re_[A-Za-z0-9]{16,})\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_ASSIGN = /\b(password|passwd|pwd|token|access_token|refresh_token|apikey|api_key|secret|authorization|otp|code)\b(["'\s]*[:=]["'\s]*)[^\s"'&,;}]{3,}/gi;
const SENSITIVE_KEY = /pass(word)?|token|secret|authorization|cookie|api[-_]?key|jwt|otp|content|message|prompt|body|text|email|phone|resume|document|answer|reply|transcript|query/i;
export const REDACTED = "[redacted]";

export function redactString(s: string): string {
  return s.replace(JWT, REDACTED).replace(BEARER, `$1 ${REDACTED}`).replace(KEYS, REDACTED).replace(EMAIL, REDACTED).replace(SECRET_ASSIGN, `$1$2${REDACTED}`);
}
/** A URL without its query string / fragment values (they can carry auth codes, tokens or search text). */
export function cleanUrl(u: string): string {
  try { const x = new URL(u, "https://placeholder.invalid"); return (u.startsWith("/") ? "" : x.origin) + x.pathname + (x.search ? "?[redacted]" : ""); } catch { return redactString(u.split("?")[0].split("#")[0]); }
}

export function scrubValue(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return redactString(v).slice(0, 500);
  if (v == null || typeof v !== "object") return v;
  if (depth > 4) return REDACTED;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => scrubValue(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = SENSITIVE_KEY.test(k) ? REDACTED : scrubValue(val, depth + 1);
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function scrubEvent<T extends Record<string, any>>(event: T): T {
  const e: Record<string, any> = event; // eslint-disable-line @typescript-eslint/no-explicit-any
  delete e.user; delete e.server_name;
  if (e.request) {
    e.request = { url: e.request.url ? cleanUrl(e.request.url) : undefined, method: e.request.method };   // no headers, cookies, query string, or body
  }
  if (typeof e.message === "string") e.message = redactString(e.message);
  if (e.logentry?.message) e.logentry.message = redactString(String(e.logentry.message));
  for (const x of e.exception?.values ?? []) if (typeof x.value === "string") x.value = redactString(x.value).slice(0, 500);
  if (e.breadcrumbs) {
    const list = Array.isArray(e.breadcrumbs) ? e.breadcrumbs : e.breadcrumbs.values ?? [];
    const cleaned = list.filter((b: any) => b.category !== "console" && b.category !== "ui.input").map((b: any) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      ...b, message: typeof b.message === "string" ? redactString(b.message) : undefined,
      data: b.data ? { ...(b.data.url ? { url: cleanUrl(String(b.data.url)) } : {}), ...(b.data.method ? { method: b.data.method } : {}), ...(b.data.status_code ? { status_code: b.data.status_code } : {}) } : undefined,
    }));
    if (Array.isArray(e.breadcrumbs)) e.breadcrumbs = cleaned; else e.breadcrumbs.values = cleaned;
  }
  if (e.extra) e.extra = scrubValue(e.extra);
  if (e.contexts) for (const k of Object.keys(e.contexts)) if (!["browser", "os", "device", "runtime", "trace", "culture"].includes(k)) e.contexts[k] = scrubValue(e.contexts[k]);
  if (e.tags) e.tags = scrubValue(e.tags);
  if (e.transaction) e.transaction = cleanUrl(String(e.transaction));
  return event;
}
