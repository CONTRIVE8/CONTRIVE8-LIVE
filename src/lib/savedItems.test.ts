import { describe, it, expect } from "vitest";
import { collectionNameError, filterSaved, safeThumb, savedHref, savedKind, SAVED_FILTERS, type SavedItem } from "./savedItems";

const it_ = (o: Partial<SavedItem>): SavedItem => ({ savedId: "s", targetType: "post", targetId: "t", kind: "post", title: "x", thumbnail: null, authorName: null, savedAt: "", href: "", ...o });

describe("saved item rules", () => {
  it("tabs are exactly the content types this app has (no Audio / Series: none exist)", () => {
    expect(SAVED_FILTERS.map((f) => f.label)).toEqual(["All", "Collections", "Reels", "Posts"]);
  });
  it("a short and a video post are both Reels; image and text posts are Posts", () => {
    expect(savedKind("short")).toBe("reel");
    expect(savedKind("post", "video")).toBe("reel");
    expect(savedKind("post", "image")).toBe("post");
    expect(savedKind("post", "text")).toBe("post");
  });
  it("opens the original: shorts and posts have their own real pages", () => {
    expect(savedHref("short", "a")).toBe("/dashboard/short/a");
    expect(savedHref("post", "b")).toBe("/dashboard/post/b");
  });
  it("All is every item; Reels and Posts filter the same list", () => {
    const l = [it_({ savedId: "1", kind: "reel" }), it_({ savedId: "2", kind: "post" }), it_({ savedId: "3", kind: "reel" })];
    expect(filterSaved(l, "all")).toHaveLength(3);
    expect(filterSaved(l, "reels").map((i) => i.savedId)).toEqual(["1", "3"]);
    expect(filterSaved(l, "posts").map((i) => i.savedId)).toEqual(["2"]);
  });
  it("only http(s) pictures are used as thumbnails", () => {
    expect(safeThumb("https://cdn/x.jpg")).toBe("https://cdn/x.jpg");
    expect(safeThumb("javascript:alert(1)")).toBeNull();
    expect(safeThumb("data:text/html,x")).toBeNull();
    expect(safeThumb(null)).toBeNull();
  });
  it("collection names: required, <=60, unique ignoring case", () => {
    expect(collectionNameError("  ", [])).toMatch(/name/);
    expect(collectionNameError("a".repeat(61), [])).toMatch(/60/);
    expect(collectionNameError("Design", ["design"])).toMatch(/already/);
    expect(collectionNameError("Design", ["Code"])).toBeNull();
  });
});
