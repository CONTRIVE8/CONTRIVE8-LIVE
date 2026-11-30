// Mentor meeting boundary.
//
// What it does:  checks, AS THE SIGNED-IN USER, that they may be in this session (the database function mentor_meeting_join
//                decides: participant, time window, status, waiting room), then issues a short-lived LiveKit token for that one room.
// What it never does: use a service-role key, trust an id from the browser, record anything, or return the LiveKit secret.
//
// Secrets (supabase secrets set ...):  LIVEKIT_URL (wss://...), LIVEKIT_API_KEY, LIVEKIT_API_SECRET
// If they are missing the function answers 503 { error: "not_configured" } BEFORE touching the database, so nobody is
// marked as having attended a meeting that could not take place.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders, json } from "../_shared/cors.ts";
import { grantFor, roomService, signAccessToken, ttlUntil } from "../_shared/livekit.ts";
import { withTelemetry } from "../_shared/guard.ts";

type Body = { action?: string; session_id?: string; user_id?: string };

Deno.serve(withTelemetry({ feature: "mentor-meeting", kind: "api" }, async (req, ctx) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("LIVEKIT_URL");
  const apiKey = Deno.env.get("LIVEKIT_API_KEY");
  const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !apiKey || !apiSecret) return json({ error: "not_configured", message: "Live meetings are not set up on this server yet." }, 503);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Unauthorized" }, 401);
  // A client that acts as the caller: every database check below runs with THEIR identity and the normal security rules.
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
  const { data: u, error: ue } = await asUser.auth.getUser();
  if (ue || !u.user) return json({ error: "Unauthorized" }, 401);

  let body: Body;
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const sessionId = body.session_id;
  if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) return json({ error: "session_id is required" }, 400);

  try {
    switch (body.action) {
      case "join": {
        const { data, error } = await asUser.rpc("mentor_meeting_join", { _session_id: sessionId });
        if (error) return json({ error: error.message }, error.code === "42501" ? 403 : error.code === "55000" ? 409 : 400);
        if (data.waiting) return json({ waiting: true, role: data.role, status: data.status });
        const token = await signAccessToken({
          apiKey, apiSecret, identity: data.identity, name: data.name, ttlSeconds: ttlUntil(data.ends_at),
          grant: grantFor({ room: data.room, format: data.format, canShare: !!data.can_share }),
        });
        // `room` stays on the server side of the token; the browser only needs the url + token.
        const { room: _room, ...safe } = data;
        return json({ ...safe, url, token });
      }

      // Host-only actions. The database decides who is a host; LiveKit is told afterwards.
      case "end": {
        const { error } = await asUser.rpc("mentor_meeting_end", { _session_id: sessionId });
        if (error) return json({ error: error.message }, error.code === "42501" ? 403 : 400);
        const room = await roomName(asUser, sessionId);
        if (room) await roomService({ url, apiKey, apiSecret, room }, "DeleteRoom", {}).catch(() => {});
        return json({ ok: true });
      }
      case "remove": {
        if (!body.user_id) return json({ error: "user_id is required" }, 400);
        const { error } = await asUser.rpc("mentor_session_manage", { _session_id: sessionId, _user_id: body.user_id, _action: "remove" });
        if (error) return json({ error: error.message }, error.code === "42501" ? 403 : 400);
        const room = await roomName(asUser, sessionId);
        if (room) await roomService({ url, apiKey, apiSecret, room }, "RemoveParticipant", { identity: body.user_id }).catch(() => {});
        return json({ ok: true });
      }
      case "mute": {
        if (!body.user_id) return json({ error: "user_id is required" }, 400);
        const { data: s, error } = await asUser.rpc("mentor_session_get", { _session_id: sessionId });
        if (error) return json({ error: error.message }, 400);
        if (!s?.is_host) return json({ error: "Only a host can do that" }, 403);
        const room = await roomName(asUser, sessionId);
        if (!room) return json({ error: "Room not found" }, 404);
        const info = await roomService({ url, apiKey, apiSecret, room }, "GetParticipant", { identity: body.user_id }) as { tracks?: { sid: string; type?: string | number }[] };
        for (const t of info.tracks ?? []) {
          if (t.type === "AUDIO" || t.type === 0) await roomService({ url, apiKey, apiSecret, room }, "MutePublishedTrack", { identity: body.user_id, track_sid: t.sid, muted: true });
        }
        return json({ ok: true });
      }
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    console.error("mentor-meeting", (e as Error).message);
    return json({ error: "The meeting service could not be reached. Please try again." }, 502);
  }
}));

/** The room name is secret-ish; read it with the caller's own rights via the session row the join function created. */
async function roomName(asUser: ReturnType<typeof createClient>, sessionId: string): Promise<string | null> {
  const { data, error } = await asUser.rpc("mentor_meeting_room", { _session_id: sessionId });
  return error ? null : (data as string | null);
}
