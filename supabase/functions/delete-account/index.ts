// Permanently deletes the SIGNED-IN user's own account.
//
// Security model:
//  * The person is identified ONLY from their access token. A user id in the request body is never read.
//  * They must send { "confirm": "DELETE" }.
//  * The service-role key exists only here (an Edge Function secret); it is never in the browser.
//  * Row-level security stays on everywhere: the data clean-up is one database function (prepare_account_deletion)
//    that only the service role may run, then the sign-in account itself is deleted (everything else cascades).
//  * Admin accounts are refused, so the platform can never be left without an administrator.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { withTelemetry } from "../_shared/guard.ts";

serve(withTelemetry({ feature: "delete-account", kind: "api" }, async (req, ctx) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Please sign in again." }, 401);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return json({ error: "Please sign in again." }, 401);
    const uid = who.user.id;

    const body = await req.json().catch(() => ({}));
    if (body?.confirm !== "DELETE") return json({ error: 'Type DELETE to confirm.' }, 400);

    const { data: isAdmin } = await admin.rpc("has_role", { _user_id: uid, _role: "admin" });
    if (isAdmin) return json({ error: "Administrator accounts can't be deleted from here. Ask another administrator to remove the role first." }, 403);

    const { error: prepErr } = await admin.rpc("prepare_account_deletion", { _uid: uid });
    if (prepErr) { console.error("prepare_account_deletion failed", prepErr); return json({ error: "We couldn't remove your data. Nothing was deleted. Please try again." }, 500); }

    // The resume PDF lives in a private bucket; deleting the account must not leave it behind. A failure here is
    // logged but does not block the deletion (the file is unreachable once its owner and Talent row are gone).
    const { error: rmErr } = await admin.storage.from("talent-resumes").remove([`${uid}/resume.pdf`]);
    if (rmErr) console.error("resume removal failed", rmErr);

    const { error: delErr } = await admin.auth.admin.deleteUser(uid);
    if (delErr) { console.error("deleteUser failed", delErr); return json({ error: "We couldn't delete your account. Please try again or contact support." }, 500); }

    return json({ ok: true });
  } catch (e) {
    console.error("delete-account", e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
}));
