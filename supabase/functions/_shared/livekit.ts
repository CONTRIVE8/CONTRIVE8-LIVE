// LiveKit access tokens, signed with Web Crypto (works in Deno edge functions and in Node for tests).
// A token is a short-lived HS256 JWT. The API secret never leaves the server.

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const b64urlJson = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));

export type PublishSource = "camera" | "microphone" | "screen_share" | "screen_share_audio";

export interface VideoGrant {
  room: string;
  roomJoin?: boolean;
  roomAdmin?: boolean;
  canSubscribe?: boolean;
  canPublish?: boolean;
  canPublishData?: boolean;
  canPublishSources?: PublishSource[];
  hidden?: boolean;
  recorder?: boolean;
}

export interface TokenInput {
  apiKey: string;
  apiSecret: string;
  identity: string;
  name?: string;
  ttlSeconds: number;
  grant: VideoGrant;
  now?: number; // seconds, for tests
}

/** The longest a token may live, whatever the caller asks for. */
export const MAX_TTL_SECONDS = 4 * 60 * 60;

export async function signAccessToken(i: TokenInput): Promise<string> {
  if (!i.apiKey || !i.apiSecret) throw new Error("LiveKit credentials are missing");
  if (!i.identity) throw new Error("identity is required");
  const now = i.now ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(60, Math.min(Math.floor(i.ttlSeconds), MAX_TTL_SECONDS));
  const payload: Record<string, unknown> = {
    iss: i.apiKey, sub: i.identity, nbf: now - 5, iat: now, exp: now + ttl, jti: i.identity,
    video: i.grant,
  };
  if (i.name) payload.name = i.name;
  const head = b64urlJson({ alg: "HS256", typ: "JWT" });
  const body = b64urlJson(payload);
  const key = await crypto.subtle.importKey("raw", enc.encode(i.apiSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

/** What a person in a session may publish. Audio-only sessions never get a camera. Only the host (or an allowed attendee) may share a screen. */
export function grantFor(o: { room: string; format: "video" | "audio"; canShare: boolean }): VideoGrant {
  const sources: PublishSource[] = ["microphone"];
  if (o.format === "video") sources.push("camera");
  if (o.canShare) sources.push("screen_share", "screen_share_audio");
  return { room: o.room, roomJoin: true, canSubscribe: true, canPublish: true, canPublishData: true, canPublishSources: sources };
}

/** wss://x.livekit.cloud -> https://x.livekit.cloud (the server API is plain HTTPS). */
export function httpUrl(wsUrl: string): string {
  return wsUrl.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:").replace(/\/+$/, "");
}

/** Seconds a participant's token should live: until 15 minutes after the session ends. */
export function ttlUntil(endsAtIso: string, nowMs: number = Date.now()): number {
  const end = new Date(endsAtIso).getTime();
  if (Number.isNaN(end)) return 3600;
  return Math.max(60, Math.min(MAX_TTL_SECONDS, Math.floor((end + 15 * 60_000 - nowMs) / 1000)));
}

/** Calls the LiveKit server API (Twirp over HTTPS) with a short-lived admin token for ONE room. */
export async function roomService(o: { url: string; apiKey: string; apiSecret: string; room: string }, method: string, body: Record<string, unknown>): Promise<unknown> {
  const token = await signAccessToken({ apiKey: o.apiKey, apiSecret: o.apiSecret, identity: "mentor-server", ttlSeconds: 60, grant: { room: o.room, roomAdmin: true } });
  const res = await fetch(`${httpUrl(o.url)}/twirp/livekit.RoomService/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ room: o.room, ...body }),
  });
  if (!res.ok) throw new Error(`LiveKit ${method} failed (${res.status})`);
  return await res.json().catch(() => ({}));
}
