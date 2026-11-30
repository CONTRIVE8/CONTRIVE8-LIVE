import { describe, it, expect } from "vitest";
import { legacyReelRef, reelPath, reelRefFromMessage, safeImageUrl } from "./sharedContent";

const ID = "84000000-0000-4000-8000-000000000001";
const HOSTS = ["n-contriver.vercel.app", "localhost:8081"];

describe("shared reel rules", () => {
  it("reads the structured reference and rejects malformed ones", () => {
    expect(reelRefFromMessage({ shared_kind: "short", shared_short_id: ID })).toEqual({ ref: { kind: "short", id: ID }, unavailable: false });
    expect(reelRefFromMessage({ shared_kind: "post", shared_post_id: ID }).ref).toEqual({ kind: "post", id: ID });
    expect(reelRefFromMessage({}).ref).toBeNull();
    expect(reelRefFromMessage({ shared_kind: "short", shared_short_id: null })).toEqual({ ref: null, unavailable: true }); // original deleted
    expect(reelRefFromMessage({ shared_kind: "short", shared_short_id: "not-a-uuid" })).toEqual({ ref: null, unavailable: false });
    expect(reelRefFromMessage({ shared_kind: "short", shared_short_id: ID, shared_post_id: ID }).ref).toBeNull(); // both ids
    expect(reelRefFromMessage({ shared_kind: "evil" as never, shared_short_id: ID }).ref).toBeNull();
  });
  it("opens the real pages", () => {
    expect(reelPath({ kind: "short", id: ID })).toBe(`/dashboard/short/${ID}`);
    expect(reelPath({ kind: "post", id: ID })).toBe(`/dashboard/post/${ID}`);
  });
  it("an old text message with our own reel link can be shown as a card; the note is kept", () => {
    const r = legacyReelRef(`Look at this\n\n📎 https://n-contriver.vercel.app/post/${ID}`, HOSTS)!;
    expect(r.ref).toEqual({ kind: "post", id: ID });
    expect(r.rest).toBe("Look at this");
    expect(legacyReelRef(`📎 Shared: https://n-contriver.vercel.app/short/${ID}`, HOSTS)!.rest).toBe("");
    expect(legacyReelRef(`http://localhost:8081/short/${ID}?x=1`, HOSTS)!.ref.kind).toBe("short");
  });
  it("links to other sites, or without a real id, are never turned into a card", () => {
    expect(legacyReelRef(`https://evil.example/short/${ID}`, HOSTS)).toBeNull();
    expect(legacyReelRef("https://n-contriver.vercel.app/short/abc", HOSTS)).toBeNull();
    expect(legacyReelRef("just text", HOSTS)).toBeNull();
  });
  it("only http(s) images are used", () => {
    expect(safeImageUrl("https://x/t.jpg")).toBe("https://x/t.jpg");
    expect(safeImageUrl("javascript:alert(1)")).toBeNull();
    expect(safeImageUrl("data:image/png;base64,AAA")).toBeNull();
    expect(safeImageUrl(null)).toBeNull();
  });
});
