import { withCors } from "../_shared/cors.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

// Sends the emails waiting in public.email_outbox. Nothing here decides WHO gets an email or WHETHER a category is allowed:
// the database does that (email_enqueue when the row is queued, and email_claim_batch again at the moment of sending, so a category an admin
// switched off after queueing is suppressed instead of sent). This function only delivers what the database hands it and reports the result.
//
// Call it on a schedule (see docs/ADMIN_IMPROVEMENTS.md) with the header  x-dispatch-secret: <EMAIL_DISPATCH_SECRET>.
// Secrets (set with `supabase secrets set`): EMAIL_DISPATCH_SECRET, RESEND_API_KEY, EMAIL_FROM, SITE_URL.
// If any of them is missing the function answers 503 {configured:false} and claims NOTHING, so queued emails simply wait.

const BATCH = 20;

function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let d = 0;
  for (let i = 0; i < ea.length; i++) d |= ea[i] ^ eb[i];
  return d === 0;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function render(site: string, subject: string, body: string, path: string | null): { html: string; text: string } {
  const link = path && path.startsWith("/") ? `${site}${path}` : null;
  const paragraphs = body.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.55">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const html = `<div style="font-family:Inter,Arial,sans-serif;background:#0b0f19;padding:24px"><div style="max-width:520px;margin:auto;background:#121826;color:#e5e7eb;border-radius:14px;padding:24px">
<h2 style="margin:0 0 16px;font-size:18px;color:#fff">${esc(subject)}</h2>${paragraphs}
${link ? `<p style="margin:20px 0 0"><a href="${esc(link)}" style="background:#6366f1;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;display:inline-block">Open in CONTRIVE8</a></p>` : ""}
<p style="margin:24px 0 0;font-size:12px;color:#9ca3af">You receive this because of your CONTRIVE8 account.</p></div></div>`;
  return { html, text: `${subject}\n\n${body}${link ? `\n\n${link}` : ""}` };
}

serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const secret = Deno.env.get("EMAIL_DISPATCH_SECRET") ?? "";
  const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  const from = Deno.env.get("EMAIL_FROM") ?? "";
  const site = (Deno.env.get("SITE_URL") ?? "").replace(/\/+$/, "");
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  // who may trigger a run: only the scheduler that knows the secret
  const given = req.headers.get("x-dispatch-secret") ?? "";
  if (!secret || !safeEqual(given, secret)) return json({ error: "Unauthorized" }, 401);

  if (!apiKey || !from || !site || !url || !serviceKey) {
    return json({ configured: false, error: "Email delivery is not configured (RESEND_API_KEY, EMAIL_FROM, SITE_URL). Queued emails are waiting." }, 503);
  }

  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data: batch, error } = await db.rpc("email_claim_batch", { _limit: BATCH });
  if (error) {
    // the database's own error text and code (no addresses, bodies or keys), so a setup problem can be found in the function logs
    console.error(JSON.stringify({ stage: "claim", code: error.code ?? null, message: String(error.message ?? "").slice(0, 300), hint: String(error.hint ?? "").slice(0, 200) }));
    return json({ error: "Could not read the email queue", code: error.code ?? null, detail: String(error.message ?? "").slice(0, 200) }, 500);
  }

  let sent = 0, failed = 0;
  // deno-lint-ignore no-explicit-any
  for (const m of (batch ?? []) as any[]) {
    try {
      const { html, text } = render(site, m.subject, m.body, m.path);
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": String(m.id) },
        body: JSON.stringify({ from, to: [m.to_email], subject: m.subject, html, text }),
      });
      if (res.ok) {
        await db.rpc("email_mark_result", { _id: m.id, _ok: true, _error: null });
        sent++;
      } else {
        // only the status code is recorded: the provider's answer can echo the address
        await db.rpc("email_mark_result", { _id: m.id, _ok: false, _error: `provider status ${res.status}` });
        failed++;
      }
    } catch (e) {
      await db.rpc("email_mark_result", { _id: m.id, _ok: false, _error: e instanceof Error ? e.name : "send failed" });
      failed++;
    }
  }
  // counts only: no addresses, subjects or bodies in logs
  console.log(JSON.stringify({ claimed: (batch ?? []).length, sent, failed }));
  return json({ configured: true, claimed: (batch ?? []).length, sent, failed });
}));
