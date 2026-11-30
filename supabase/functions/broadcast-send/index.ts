import { withCors } from "../_shared/cors.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";

// Thin, backwards-compatible wrapper. The real work (admin check, validation, audience, all-or-nothing delivery,
// duplicate protection, audit entry) happens in the database function admin_send_broadcast(), which runs as the CALLER
// so the admin check is made against their own login, not a service key. The admin screen calls that function directly.
serve(withCors(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { title, body, target_roles = [], key } = await req.json();
    const { data, error } = await caller.rpc("admin_send_broadcast", {
      _title: title, _body: body, _roles: target_roles, _key: key ?? crypto.randomUUID(),
    });
    if (error) return json({ error: error.message }, error.code === "42501" ? 403 : 400);
    return json({ ok: true, recipients: data.delivered, duplicate: data.duplicate, id: data.id });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Unknown" }, 500);
  }
}));
