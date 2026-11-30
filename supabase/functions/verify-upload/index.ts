// verify-upload: the server-side check that cannot be skipped by the browser.
//
// After a file is stored, the app calls this function with { bucket, path }. It
//   1. identifies the caller from their access token (a user id in the body is never read),
//   2. makes sure the object is in the caller's own area (the first two path segments must contain their user id),
//   3. reads only the first 600 bytes of the object (Range request) and its total size,
//   4. checks name, extension allow-list, size and the REAL file signature against the policy (public.upload_policies, with built-in defaults),
//   5. on any failure DELETES the object and records a "reject" in public.upload_audit,
//   6. optionally sends the file to a malware scanner (MALWARE_SCAN_URL) - see docs/security/UPLOADS.md for the contract.
// The service-role key lives only in this function's environment.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { withCors, json } from "../_shared/cors.ts";
import { DEFAULT_POLICIES, nameProblem, verifyObject, type UploadPolicy } from "../_shared/uploadVerify.ts";
import { captureEdgeError } from "../_shared/sentry.ts";

const SCAN_LIMIT = 25 * 1024 * 1024;   // larger files are not sent to the scanner (recorded as scan_skipped)

serve(withCors(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ ok: false, reason: "unauthorized" }, 401);
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: who } = await admin.auth.getUser(token);
    const uid = who?.user?.id;
    if (!uid) return json({ ok: false, reason: "unauthorized" }, 401);

    const body = await req.json().catch(() => ({}));
    const bucket = typeof body?.bucket === "string" ? body.bucket : "";
    const path = typeof body?.path === "string" ? body.path : "";
    const audit = (action: string, reason: string | null, size: number | null, detail: Record<string, unknown> = {}) =>
      admin.rpc("upload_audit_write", { _user: uid, _bucket: bucket, _name: path, _action: action, _reason: reason, _size: size, _detail: detail }).then(() => undefined, () => undefined);

    // the policy: the database row wins over the built-in defaults
    const base = DEFAULT_POLICIES[bucket];
    const { data: row } = await admin.from("upload_policies").select("*").eq("bucket_id", bucket).maybeSingle();
    if (!base && !row) return json({ ok: false, reason: "unknown_bucket" }, 400);
    if (row && row.enabled === false) return json({ ok: true, skipped: "policy_disabled" });
    const policy: UploadPolicy = {
      bucket,
      extensions: (row?.extensions as string[] | null) ?? base?.extensions ?? [],
      kinds: base?.kinds ?? [],
      maxBytes: Number(row?.max_bytes ?? base?.maxBytes ?? 10 * 1024 * 1024),
      sensitive: Boolean(row?.sensitive ?? base?.sensitive),
    };
    if (!base) return json({ ok: true, skipped: "name_checks_only" });   // buckets with their own validator (messages, posts)

    // ownership: the person's own area only
    const bad = nameProblem(path);
    if (bad) { await audit("reject", bad, null); return json({ ok: false, reason: bad }, 400); }
    const segs = path.split("/");
    if (segs[0] !== uid && segs[1] !== uid) return json({ ok: false, reason: "not_yours" }, 403);

    // first bytes + size, through a short-lived link that never leaves this function
    const { data: signed, error: sErr } = await admin.storage.from(bucket).createSignedUrl(path, 60);
    if (sErr || !signed?.signedUrl) return json({ ok: false, reason: "not_found" }, 404);
    const r = await fetch(signed.signedUrl, { headers: { Range: "bytes=0-599" } });
    if (!r.ok && r.status !== 206) return json({ ok: false, reason: "not_found" }, 404);
    const head = new Uint8Array(await r.arrayBuffer()).slice(0, 600);
    const cr = r.headers.get("content-range");                                   // "bytes 0-599/12345"
    const size = cr ? Number(cr.split("/")[1]) : Number(r.headers.get("content-length") ?? head.length);

    const verdict = verifyObject(policy, path, size, head, null);
    if (verdict.ok !== true) {
      const reason = (verdict as { reason: string }).reason;
      await admin.storage.from(bucket).remove([path]);                          // an object that fails is not kept
      await audit("reject", reason, size, { kind: (verdict as { kind?: string }).kind ?? null });
      return json({ ok: false, reason });
    }

    // optional malware scan (design contract in docs/security/UPLOADS.md)
    const scanUrl = Deno.env.get("MALWARE_SCAN_URL");
    let scan: "clean" | "skipped" = "skipped";
    if (scanUrl) {
      try {
        if (size > SCAN_LIMIT) throw new Error("too_large_to_scan");
        const full = await fetch(signed.signedUrl);
        const res = await fetch(scanUrl, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "X-File-Name": segs[segs.length - 1].slice(-80), ...(Deno.env.get("MALWARE_SCAN_TOKEN") ? { Authorization: `Bearer ${Deno.env.get("MALWARE_SCAN_TOKEN")}` } : {}) },
          body: await full.arrayBuffer(),
        });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`scanner_${res.status}`);
        if (out?.infected === true) {
          await admin.storage.from(bucket).remove([path]);
          await audit("scan_infected", "malware_detected", size);
          return json({ ok: false, reason: "malware_detected" });
        }
        scan = "clean";
        await audit("scan_clean", null, size);
      } catch (e) {
        await audit("scan_skipped", String((e as Error)?.message ?? e).slice(0, 80), size);
        if (Deno.env.get("MALWARE_SCAN_REQUIRED") === "true" && policy.sensitive) {
          await admin.storage.from(bucket).remove([path]);          // fail closed for sensitive documents when a scan is mandatory
          return json({ ok: false, reason: "scan_unavailable" });
        }
      }
    }
    await audit("verified", null, size, { kind: verdict.kind, scan });
    return json({ ok: true, scan });
  } catch (e) {
    await captureEdgeError("verify-upload", e);
    return json({ ok: false, reason: "server_error" }, 500);
  }
}));
