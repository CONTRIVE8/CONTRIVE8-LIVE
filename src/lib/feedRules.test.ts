import { describe, expect, it } from "vitest";
import { dedupeById, ExposureQueue, imageProblem, loadRole, newItemsLabel, shouldRefreshOnReturn, storagePathOf, videoProblem, watchedEnough } from "./feedRules";

describe("dedupeById", () => {
  it("keeps the first copy and the order", () => expect(dedupeById([[{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]]).map((x) => x.id)).toEqual(["a", "b", "c"]));
  it("handles no pages", () => expect(dedupeById([])).toEqual([]));
});
describe("refresh and labels", () => {
  it("refreshes only a feed older than the limit", () => { expect(shouldRefreshOnReturn(1000, 1000 + 61_000)).toBe(true); expect(shouldRefreshOnReturn(1000, 1000 + 30_000)).toBe(false); expect(shouldRefreshOnReturn(undefined, 5)).toBe(false); });
  it("words the new-items banner", () => { expect(newItemsLabel(0, "post")).toBe(""); expect(newItemsLabel(1, "post")).toBe("1 new post"); expect(newItemsLabel(5, "short")).toBe("5 new shorts"); expect(newItemsLabel(250, "post")).toBe("99+ new posts"); });
});
describe("ExposureQueue", () => {
  it("queues a 'seen' or 'viewed' once per item however often it is added", () => {
    const q = new ExposureQueue();
    expect(q.add({ t: "post", id: "1", k: "seen" })).toBe(true); expect(q.add({ t: "post", id: "1", k: "seen" })).toBe(false);
    expect(q.add({ t: "post", id: "1", k: "viewed" })).toBe(true); expect(q.add({ t: "short", id: "1", k: "seen" })).toBe(true);
    expect(q.size).toBe(3);
  });
  it("lets hide / unhide through every time", () => { const q = new ExposureQueue(); q.add({ t: "post", id: "1", k: "hide" }); q.add({ t: "post", id: "1", k: "hide" }); expect(q.size).toBe(2); });
  it("hands out at most 100 and can put a failed batch back", () => {
    const q = new ExposureQueue(); for (let i = 0; i < 130; i++) q.add({ t: "post", id: String(i), k: "seen" });
    const first = q.take(100); expect(first).toHaveLength(100); expect(q.size).toBe(30); q.requeue(first); expect(q.size).toBe(130); expect(q.take()[0].id).toBe("0");
  });
});
describe("video rules", () => {
  it("counts a view after 3 seconds, or half of a short clip", () => { expect(watchedEnough(3000, 60)).toBe(true); expect(watchedEnough(1200, 2)).toBe(true); expect(watchedEnough(1200, 60)).toBe(false); expect(watchedEnough(0, null)).toBe(false); });
  it("loads only the playing video and the next one (not on data saver)", () => {
    expect(loadRole(3, 3)).toBe("active"); expect(loadRole(4, 3)).toBe("next"); expect(loadRole(5, 3)).toBe("none"); expect(loadRole(2, 3)).toBe("none"); expect(loadRole(4, 3, true)).toBe("none");
  });
  it("validates an upload before it starts", () => {
    expect(videoProblem({ type: "video/mp4", size: 10_000_000, duration: 30 })).toBeNull();
    expect(videoProblem({ type: "video/avi", size: 1, duration: 5 })).toMatch(/MP4/);
    expect(videoProblem({ type: "video/mp4", size: 60 * 1024 * 1024, duration: 5 })).toMatch(/50 MB/);
    expect(videoProblem({ type: "video/mp4", size: 1, duration: 600 })).toMatch(/3 minutes/);
    expect(videoProblem({ type: "video/mp4", size: 1, duration: null })).toMatch(/couldn't read/);
    expect(imageProblem({ type: "text/plain", size: 1 })).toMatch(/image/); expect(imageProblem({ type: "image/png", size: 11 * 1024 * 1024 })).toMatch(/10 MB/); expect(imageProblem({ type: "image/png", size: 5 })).toBeNull();
  });
  it("finds a file's storage path, so a failed publish can clean up", () => {
    expect(storagePathOf("https://x.supabase.co/storage/v1/object/public/posts/u1/a%20b.mp4?t=1", "posts")).toBe("u1/a b.mp4");
    expect(storagePathOf("https://elsewhere.com/a.mp4", "posts")).toBeNull();
  });
});
