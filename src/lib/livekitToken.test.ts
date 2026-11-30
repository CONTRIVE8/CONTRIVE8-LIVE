import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MAX_TTL_SECONDS, grantFor, httpUrl, signAccessToken, ttlUntil } from "../../supabase/functions/_shared/livekit";

const decode = (part: string) => JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
const base = { apiKey: "APIkey123", apiSecret: "s3cret-s3cret-s3cret-s3cret-s3cret!", identity: "user-1", name: "Asha", now: 1_700_000_000 };

describe("LiveKit access token", () => {
  it("is a valid HS256 JWT signed with the API secret", async () => {
    const t = await signAccessToken({ ...base, ttlSeconds: 600, grant: grantFor({ room: "r1", format: "video", canShare: false }) });
    const [h, p, sig] = t.split(".");
    expect(decode(h)).toEqual({ alg: "HS256", typ: "JWT" });
    const expected = createHmac("sha256", base.apiSecret).update(`${h}.${p}`).digest("base64url");
    expect(sig).toBe(expected);
  });

  it("carries the identity, name, room and a short expiry", async () => {
    const t = await signAccessToken({ ...base, ttlSeconds: 600, grant: grantFor({ room: "r1", format: "video", canShare: false }) });
    const p = decode(t.split(".")[1]);
    expect(p.iss).toBe(base.apiKey);
    expect(p.sub).toBe("user-1");
    expect(p.name).toBe("Asha");
    expect(p.video.room).toBe("r1");
    expect(p.exp - p.iat).toBe(600);
  });

  it("never lives longer than the cap, and never less than a minute", async () => {
    const long = decode((await signAccessToken({ ...base, ttlSeconds: 999_999, grant: { room: "r" } })).split(".")[1]);
    expect(long.exp - long.iat).toBe(MAX_TTL_SECONDS);
    const short = decode((await signAccessToken({ ...base, ttlSeconds: 1, grant: { room: "r" } })).split(".")[1]);
    expect(short.exp - short.iat).toBe(60);
  });

  it("refuses to sign without credentials or an identity", async () => {
    await expect(signAccessToken({ ...base, apiSecret: "", ttlSeconds: 60, grant: { room: "r" } })).rejects.toThrow(/credentials/);
    await expect(signAccessToken({ ...base, identity: "", ttlSeconds: 60, grant: { room: "r" } })).rejects.toThrow(/identity/);
  });

  it("a different secret gives a different signature (the secret really is used)", async () => {
    const a = await signAccessToken({ ...base, ttlSeconds: 60, grant: { room: "r" } });
    const b = await signAccessToken({ ...base, apiSecret: "another-secret-another-secret-12345", ttlSeconds: 60, grant: { room: "r" } });
    expect(a.split(".")[2]).not.toBe(b.split(".")[2]);
  });
});

describe("what a person may publish", () => {
  it("audio-only sessions never allow a camera", () => {
    expect(grantFor({ room: "r", format: "audio", canShare: false }).canPublishSources).toEqual(["microphone"]);
  });
  it("video sessions allow camera and microphone, but screen sharing only when permitted", () => {
    expect(grantFor({ room: "r", format: "video", canShare: false }).canPublishSources).toEqual(["microphone", "camera"]);
    expect(grantFor({ room: "r", format: "video", canShare: true }).canPublishSources).toEqual(["microphone", "camera", "screen_share", "screen_share_audio"]);
  });
  it("is limited to the one room, and is not an admin grant", () => {
    const g = grantFor({ room: "only-this", format: "video", canShare: true });
    expect(g.room).toBe("only-this");
    expect(g.roomAdmin).toBeUndefined();
    expect(g.recorder).toBeUndefined();
  });
});

describe("helpers", () => {
  it("turns a websocket URL into the https API URL", () => {
    expect(httpUrl("wss://x.livekit.cloud/")).toBe("https://x.livekit.cloud");
    expect(httpUrl("ws://localhost:7880")).toBe("http://localhost:7880");
  });
  it("a token lasts until 15 minutes after the session ends", () => {
    const now = Date.UTC(2026, 0, 1, 10, 0, 0);
    expect(ttlUntil(new Date(now + 45 * 60_000).toISOString(), now)).toBe(60 * 60);
  });
  it("bad dates fall back to an hour, and old sessions to the minimum", () => {
    expect(ttlUntil("nonsense")).toBe(3600);
    expect(ttlUntil("2000-01-01T00:00:00Z")).toBe(60);
  });
});
