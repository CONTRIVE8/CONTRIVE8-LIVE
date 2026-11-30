import { describe, it, expect } from "vitest";
import { cleanUrl, redactString, scrubEvent, scrubValue } from "./sentryScrub";
import { buildEvent, redact } from "../../supabase/functions/_shared/sentry";

const JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwicm9sZSI6InNlcnZpY2Vfcm9sZSJ9.abcDEF123_-xyz";

describe("redactString", () => {
  it("removes tokens, keys, e-mails and password assignments", () => {
    const out = redactString(`Authorization: Bearer ${JWT} sent for ada@example.com with password=hunter2hunter2 and key sk-abcdefghijklmnopqrstuv`);
    expect(out).not.toMatch(/eyJ|ada@|hunter2|sk-abc/);
    expect(out).toContain("[redacted]");
  });
  it("leaves ordinary text alone", () => { expect(redactString("Failed to load profile (404)")).toBe("Failed to load profile (404)"); });
});

describe("cleanUrl", () => {
  it("drops query strings and fragments (auth codes, search text)", () => {
    expect(cleanUrl("https://x.supabase.co/rest/v1/profiles?select=*&email=eq.ada@x.com")).toBe("https://x.supabase.co/rest/v1/profiles?[redacted]");
    expect(cleanUrl("/dashboard/search?q=my%20secret%20idea")).toBe("/dashboard/search?[redacted]");
  });
});

describe("scrubEvent", () => {
  const raw = () => ({
    user: { id: "u1", email: "ada@x.com", ip_address: "1.2.3.4" },
    request: { url: "https://app.example.com/dashboard/messages?conversation=abc#token=zzz", headers: { authorization: `Bearer ${JWT}`, cookie: "sb=1" }, cookies: { a: "b" }, data: { message: "private chat text" }, method: "POST" },
    message: `failed for ada@x.com ${JWT}`,
    exception: { values: [{ type: "Error", value: `bad token ${JWT}` }] },
    breadcrumbs: [
      { category: "console", message: "user typed hunter2" },
      { category: "ui.input", message: "input" },
      { category: "fetch", message: "fetch", data: { url: `https://x.co/functions/v1/ai-chat?apikey=${JWT}`, method: "POST", status_code: 500, request_body: "my business plan" } },
    ],
    extra: { password: "p", prompt: "write my pitch", note: "ok", nested: { token: "t", fine: "yes" } },
    tags: { feature: "ai-chat", contact: "ada@x.com" },
  });
  it("removes the person, headers, cookies, bodies and query strings", () => {
    const e: any = scrubEvent(raw());
    const json = JSON.stringify(e);
    expect(e.user).toBeUndefined();
    expect(e.request).toEqual({ url: "https://app.example.com/dashboard/messages?[redacted]", method: "POST" });
    for (const secret of ["ada@x.com", "eyJhbGci", "hunter2", "private chat text", "my business plan", "write my pitch", "1.2.3.4", "sb=1"]) expect(json).not.toContain(secret);
  });
  it("drops console and input breadcrumbs, keeps request metadata only", () => {
    const e: any = scrubEvent(raw());
    expect(e.breadcrumbs).toHaveLength(1);
    expect(e.breadcrumbs[0].data).toEqual({ url: "https://x.co/functions/v1/ai-chat?[redacted]", method: "POST", status_code: 500 });
  });
  it("keeps what a developer needs", () => {
    const e: any = scrubEvent(raw());
    expect(e.exception.values[0].type).toBe("Error");
    expect(e.extra.note).toBe("ok");
    expect(e.extra.nested.fine).toBe("yes");
    expect(e.tags.feature).toBe("ai-chat");
  });
  it("scrubValue redacts sensitive keys at any depth", () => {
    expect(scrubValue({ a: { authorization: "x", b: [{ content: "secret" }] } })).toEqual({ a: { authorization: "[redacted]", b: [{ content: "[redacted]" }] } });
  });
});

describe("edge-function events (backend)", () => {
  it("never carries request data, only type, redacted message and file:line frames", () => {
    (globalThis as any).Deno = { env: { get: () => undefined } };
    const err = new Error(`provider said no for ada@x.com using Bearer ${JWT}`);
    const ev: any = buildEvent("ai-chat", err, { kind: "ai_provider", status: 503 });
    const json = JSON.stringify(ev);
    expect(json).not.toMatch(/ada@x\.com|eyJhbGci/);
    expect(ev.tags).toMatchObject({ function: "ai-chat", kind: "ai_provider", status: "503", runtime: "supabase-edge" });
    expect(ev.request).toBeUndefined();
    expect(ev.user).toBeUndefined();
    delete (globalThis as any).Deno;
  });
  it("redact() matches the browser rules", () => { expect(redact(`password=abcdefgh ${JWT}`)).not.toMatch(/abcdefgh|eyJ/); });
});
