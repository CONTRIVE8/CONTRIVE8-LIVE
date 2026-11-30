// Static checks of the deployment security configuration (vercel.json, robots.txt) and the edge-function CORS allowlist.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(__dirname, "../..");
const vercel = JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf8"));
const allHeaders: Record<string, string> = Object.fromEntries(
  vercel.headers.find((h: { source: string }) => h.source === "/(.*)").headers.map((h: { key: string; value: string }) => [h.key, h.value]),
);
const csp = allHeaders["Content-Security-Policy-Report-Only"] ?? allHeaders["Content-Security-Policy"] ?? "";

describe("vercel.json security headers", () => {
  it("sets the baseline headers on every route", () => {
    expect(allHeaders["Strict-Transport-Security"]).toMatch(/max-age=\d{7,}/);
    expect(allHeaders["X-Content-Type-Options"]).toBe("nosniff");
    expect(allHeaders["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(allHeaders["X-Frame-Options"]).toBe("DENY");
    expect(allHeaders["Permissions-Policy"]).toContain("camera=(self)");
    expect(allHeaders["Permissions-Policy"]).toContain("microphone=(self)");
  });
  it("keeps the SPA rewrite so auth redirects and deep links still load", () => {
    expect(vercel.rewrites).toEqual([{ source: "/(.*)", destination: "/index.html" }]);
  });
  it("has a CSP with no unsafe-eval, no inline scripts, no framing and no plugins", () => {
    expect(csp).toContain("default-src 'self'");
    const script = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("script-src")) ?? "";
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
  });
  it("allows what the app needs: Supabase (https + realtime wss), LiveKit, fonts, workers, captcha", () => {
    for (const part of ["https://hgbuphpufacjkcjquupd.supabase.co", "wss://hgbuphpufacjkcjquupd.supabase.co", "https://*.livekit.cloud", "wss://*.livekit.cloud", "https://fonts.googleapis.com", "https://fonts.gstatic.com", "worker-src 'self' blob:", "https://challenges.cloudflare.com"]) expect(csp).toContain(part);
  });
  it("marks private areas noindex", () => {
    const noindex = vercel.headers.filter((h: { headers: { key: string }[] }) => h.headers.some((x) => x.key === "X-Robots-Tag")).map((h: { source: string }) => h.source);
    for (const s of ["/dashboard/:path*", "/admin/:path*", "/onboarding", "/complete-profile"]) expect(noindex).toContain(s);
  });
  it("robots.txt keeps private areas out of search", () => {
    const robots = readFileSync(resolve(root, "public/robots.txt"), "utf8");
    for (const p of ["/dashboard", "/admin", "/onboarding"]) expect(robots).toContain(`Disallow: ${p}`);
  });
});

describe("edge-function CORS allowlist", () => {
  const env: Record<string, string> = {};
  beforeEach(() => {
    for (const k of Object.keys(env)) delete env[k];
    (globalThis as unknown as { Deno: unknown }).Deno = { env: { get: (k: string) => env[k] } };
  });
  afterEach(() => { delete (globalThis as unknown as { Deno?: unknown }).Deno; });

  const load = async () => await import("../../supabase/functions/_shared/cors");
  const req = (origin: string | null, method = "POST") => new Request("https://x.test/f", { method, headers: origin ? { Origin: origin } : {} });

  it("never answers with a wildcard", async () => {
    env.ALLOWED_ORIGINS = "https://app.example.com";
    const { corsFor, corsHeaders } = await load();
    expect(JSON.stringify(corsHeaders)).not.toContain("*");
    expect(corsFor(req("https://app.example.com"))["Access-Control-Allow-Origin"]).toBe("https://app.example.com");
  });
  it("rejects unlisted origins, lookalikes and Vercel previews", async () => {
    env.ALLOWED_ORIGINS = "https://app.example.com, https://www.example.com/";
    const { corsFor } = await load();
    for (const o of ["https://evil.com", "https://app.example.com.evil.com", "https://contriver-git-x.vercel.app", "http://app.example.com", null]) {
      expect(corsFor(req(o))["Access-Control-Allow-Origin"]).toBeUndefined();
    }
    expect(corsFor(req("https://www.example.com"))["Access-Control-Allow-Origin"]).toBe("https://www.example.com");
  });
  it("keeps local development working, and can turn it off", async () => {
    env.ALLOWED_ORIGINS = "https://app.example.com";
    const { corsFor } = await load();
    expect(corsFor(req("http://localhost:8080"))["Access-Control-Allow-Origin"]).toBe("http://localhost:8080");
    expect(corsFor(req("http://127.0.0.1:5173"))["Access-Control-Allow-Origin"]).toBe("http://127.0.0.1:5173");
    expect(corsFor(req("https://localhost:8080"))["Access-Control-Allow-Origin"]).toBeUndefined();
    env.ALLOW_LOCALHOST_CORS = "false";
    expect(corsFor(req("http://localhost:8080"))["Access-Control-Allow-Origin"]).toBeUndefined();
  });
  it("withCors answers preflight itself and replaces any static origin header", async () => {
    env.ALLOWED_ORIGINS = "https://app.example.com";
    const { withCors } = await load();
    let called = 0;
    const h = withCors(async () => { called++; return new Response("ok", { status: 201, headers: { "Access-Control-Allow-Origin": "*", "X-Keep": "1" } }); });
    const pre = await h(req("https://app.example.com", "OPTIONS"));
    expect(pre.status).toBe(204);
    expect(called).toBe(0);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.com");
    expect(pre.headers.get("Vary")).toBe("Origin");
    const good = await h(req("https://app.example.com"));
    expect(good.status).toBe(201);
    expect(good.headers.get("X-Keep")).toBe("1");
    expect(good.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.com");
    const bad = await h(req("https://evil.com"));
    expect(bad.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(await bad.text()).toBe("ok");
  });
});
