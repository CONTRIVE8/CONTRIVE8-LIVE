// CORS: an explicit allowlist instead of "*".
//   ALLOWED_ORIGINS  comma-separated exact origins, e.g. "https://contrive8.com,https://www.contrive8.com"   (set it as an Edge Function secret)
//   Local development origins (localhost / 127.0.0.1 on any port) are always allowed; set ALLOW_LOCALHOST_CORS=false to turn that off.
//   Vercel preview URLs are NOT allowed unless you list them explicitly.
// If ALLOWED_ORIGINS is not set, only local development works and browsers will block production calls - set it BEFORE deploying.
// minimal typing so the browser-side unit test (src/security) can import this file; the real Deno global is used at runtime
declare const Deno: { env: { get(key: string): string | undefined } };

const BASE_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Max-Age": "600",
};

export function allowedOrigins(): string[] {
  return (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
}

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (allowedOrigins().includes(origin)) return true;
  if (Deno.env.get("ALLOW_LOCALHOST_CORS") !== "false" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  return false;
}

/** Headers for a given request: the origin is echoed only when it is on the list (never "*"), and caches are told the answer depends on it. */
export function corsFor(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin");
  const h: Record<string, string> = { ...BASE_HEADERS, Vary: "Origin" };
  if (isAllowedOrigin(origin)) h["Access-Control-Allow-Origin"] = origin as string;
  return h;
}

/** Wrap a handler: answers preflight itself and stamps the right CORS headers on every response (replacing any static ones). */
export function withCors(handler: (req: Request) => Promise<Response> | Response): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    const cors = corsFor(req);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const res = await handler(req);
    const headers = new Headers(res.headers);
    headers.delete("Access-Control-Allow-Origin");
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}

// Kept so existing imports keep compiling. These carry NO Allow-Origin: withCors() adds the right one per request.
export const corsHeaders = { ...BASE_HEADERS };

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
