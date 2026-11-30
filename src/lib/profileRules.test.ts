import { describe, it, expect, vi } from "vitest";
import {
  savedSub,
  parseHandle, profilePath, profileUrl, shareProfile, copyText, visitorActions, asConnectionState,
  visibleTabs, normalizeTab, formatCount, safeExternalUrl, TAB_LABELS,
} from "./profileRules";

describe("parseHandle", () => {
  it("accepts @username, plain username and a profile id", () => {
    expect(parseHandle("@AdityaPandey")).toEqual({ username: "adityapandey" });
    expect(parseHandle("aditya.pandey_1")).toEqual({ username: "aditya.pandey_1" });
    expect(parseHandle("123e4567-e89b-12d3-a456-426614174000")).toEqual({ id: "123e4567-e89b-12d3-a456-426614174000" });
    expect(parseHandle("%40alice")).toEqual({ username: "alice" }); // an encoded @ in the URL
  });
  it("rejects anything else, including injection-style input", () => {
    for (const bad of ["", null, undefined, "ab", "a".repeat(31), "bad name", "x'; drop table--", "<script>", "%E0%A4%A", "../etc"]) {
      expect(parseHandle(bad as string)).toBeNull();
    }
  });
});

describe("profile URLs", () => {
  it("uses /dashboard/profile/@username when there is a username", () => {
    expect(profilePath({ id: "1", username: "alice" })).toBe("/dashboard/profile/@alice");
  });
  it("falls back to the id route for a profile without a username", () => {
    expect(profilePath({ id: "abc", username: null })).toBe("/dashboard/user/abc");
  });
  it("builds a full shareable link", () => {
    expect(profileUrl("https://n-contriver.vercel.app/", { id: "1", username: "alice" })).toBe("https://n-contriver.vercel.app/dashboard/profile/@alice");
  });
});

describe("shareProfile", () => {
  const data = { url: "https://x/p", name: "Alice" };
  it("uses the native share sheet when available", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await shareProfile(data, { share })).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "Alice on CONTRIVE8", url: "https://x/p" });
  });
  it("does not copy when the person simply closes the share sheet", async () => {
    const writeText = vi.fn();
    const share = vi.fn().mockRejectedValue(Object.assign(new Error("x"), { name: "AbortError" }));
    expect(await shareProfile(data, { share, clipboard: { writeText } })).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });
  it("falls back to copying when sharing fails for another reason", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const share = vi.fn().mockRejectedValue(new Error("not allowed"));
    expect(await shareProfile(data, { share, clipboard: { writeText } })).toBe("copied");
    expect(writeText).toHaveBeenCalledWith("https://x/p");
  });
  it("copies when there is no share sheet", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await shareProfile(data, { clipboard: { writeText } })).toBe("copied");
  });
  it("uses the textarea fallback when the clipboard API is missing or refuses", async () => {
    document.execCommand = vi.fn().mockReturnValue(true);
    expect(await copyText("hello", {})).toBe("copied");
    expect(await copyText("hello", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } })).toBe("copied");
    expect(document.querySelectorAll("textarea").length).toBe(0); // cleaned up
  });
  it("reports failure honestly when nothing works", async () => {
    document.execCommand = vi.fn().mockReturnValue(false);
    expect(await copyText("hello", {})).toBe("failed");
  });
});

describe("visitor actions: connection state changes ACTIONS only", () => {
  it("NONE -> Connect + Message", () => expect(visitorActions("NONE")).toEqual(["connect", "message"]));
  it("REQUEST_SENT -> Request sent + Message", () => expect(visitorActions("REQUEST_SENT")).toEqual(["request_sent", "message"]));
  it("REQUEST_RECEIVED -> Accept + Ignore + Message", () => expect(visitorActions("REQUEST_RECEIVED")).toEqual(["accept", "ignore", "message"]));
  it("CONNECTED -> Connected + Message", () => expect(visitorActions("CONNECTED")).toEqual(["connected", "message"]));
  it("your own profile gets no visitor actions", () => expect(visitorActions("SELF")).toEqual([]));
  it("every state still offers Message (except your own profile)", () => {
    for (const s of ["NONE", "REQUEST_SENT", "REQUEST_RECEIVED", "CONNECTED"] as const) expect(visitorActions(s)).toContain("message");
  });
  it("unknown values from the server are treated as NONE", () => {
    expect(asConnectionState("weird")).toBe("NONE");
    expect(asConnectionState(undefined)).toBe("NONE");
    expect(asConnectionState("CONNECTED")).toBe("CONNECTED");
  });
});

describe("tabs (the final profile structure)", () => {
  const PUBLIC = ["posts", "reposts", "shorts", "about"];
  const PRIVATE = ["liked", "commented", "saved"];
  it("the owner sees: Posts, Reposts, SeedShorts, About, Liked, Commented, Saved - in that order", () => {
    expect(visibleTabs(true)).toEqual([...PUBLIC, ...PRIVATE]);
    expect(visibleTabs(true).map((t) => TAB_LABELS[t])).toEqual(["Posts", "Reposts", "SeedShorts", "About", "Liked", "Commented", "Saved"]);
  });
  it("a visitor sees only Posts, Reposts, SeedShorts and About", () => {
    expect(visibleTabs(false)).toEqual(PUBLIC);
    for (const t of PRIVATE) expect(visibleTabs(false)).not.toContain(t);
  });
  it("there is no Projects or Following tab at all", () => {
    for (const owner of [true, false]) {
      expect(visibleTabs(owner) as string[]).not.toContain("projects");
      expect(visibleTabs(owner) as string[]).not.toContain("following");
      expect(Object.values(TAB_LABELS)).not.toContain("Projects");
      expect(Object.values(TAB_LABELS)).not.toContain("Following");
    }
  });
  it("only enabled tabs are offered", () => expect(visibleTabs(true, ["posts", "about"])).toEqual(["posts", "about"]));
  it("a private tab can't be smuggled in for a visitor by enabling it", () => {
    expect(visibleTabs(false, ["posts", "saved", "liked", "commented"])).toEqual(["posts"]);
  });
  it("a visitor asking for a private tab by address lands on the first tab", () => {
    for (const t of [...PRIVATE, "saved"]) expect(normalizeTab(t, visibleTabs(false))).toBe("posts");
    expect(normalizeTab("about", visibleTabs(false))).toBe("about");
  });
  it("the owner can open a private tab by address", () => {
    expect(normalizeTab("saved_ideas", visibleTabs(true))).toBe("saved");
    expect(normalizeTab("liked", visibleTabs(true))).toBe("liked");
  });
  it("?tab=saved opens Saved; the old ?tab=saved_content / saved_ideas links land on it too", () => {
    expect(normalizeTab("saved", visibleTabs(true))).toBe("saved");
    expect(normalizeTab("saved_content", visibleTabs(true))).toBe("saved");
  });
  it("which Saved sub-section opens: ?sub wins, an old saved_ideas link opens Ideas, default is Content", () => {
    expect(savedSub("saved", "hackathons")).toBe("hackathons");
    expect(savedSub("saved_ideas", null)).toBe("ideas");
    expect(savedSub("saved", "nonsense")).toBe("content");
    expect(savedSub(null, null)).toBe("content");
  });
  it("old ?tab=projects and ?tab=following links just open the first tab", () => {
    expect(normalizeTab("projects", visibleTabs(true))).toBe("posts");
    expect(normalizeTab("following", visibleTabs(true))).toBe("posts");
    expect(normalizeTab(null, visibleTabs(true))).toBe("posts");
    expect(normalizeTab("nonsense", visibleTabs(true))).toBe("posts");
  });
});

describe("formatCount / safeExternalUrl", () => {
  it("abbreviates large numbers", () => {
    expect([0, 8, 134, 999, 1000, 1250, 172000, 2500000, null, undefined].map(formatCount))
      .toEqual(["0", "8", "134", "999", "1K", "1.3K", "172K", "2.5M", "0", "0"]);
  });
  it("only ever produces http(s) links", () => {
    expect(safeExternalUrl("https://a.com/x")).toBe("https://a.com/x");
    expect(safeExternalUrl("github.com/alice")).toBe("https://github.com/alice");
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "ftp://x.com", "file:///etc/passwd", "", null, undefined, "vbscript:x"]) {
      expect(safeExternalUrl(bad as string)).toBeNull();
    }
  });
});
