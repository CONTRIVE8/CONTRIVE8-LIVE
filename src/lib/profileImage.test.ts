import { describe, it, expect, vi } from "vitest";
import {
  validateProfileImage, profileImagePath, storagePathFromPublicUrl, uploadProfileImage, ProfileImageDeps,
} from "./profileImage";

const file = (over: Partial<{ name: string; type: string; size: number }> = {}) =>
  Object.assign(new File([new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0])], over.name ?? "me.png", { type: over.type ?? "image/png" }), over.size != null ? {} : {}) as File &
  { size: number };
const sized = (bytes: number, type = "image/png", name = "me.png") => { const f = new File([new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0])], name, { type }); Object.defineProperty(f, "size", { value: bytes }); return f; };

describe("validateProfileImage", () => {
  it("accepts common image types within the limit", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif"]) expect(validateProfileImage({ type, size: 1000 }, "cover")).toBeNull();
  });
  it("rejects non-images, including SVG (which can carry scripts) and PDFs", () => {
    for (const type of ["image/svg+xml", "application/pdf", "text/html", "video/mp4", ""]) {
      expect(validateProfileImage({ type, size: 1000 }, "avatar")).toMatch(/JPG, PNG, WebP or GIF/);
    }
  });
  it("enforces 5 MB for a photo and 8 MB for a cover", () => {
    expect(validateProfileImage({ type: "image/png", size: 5 * 1024 * 1024 }, "avatar")).toBeNull();
    expect(validateProfileImage({ type: "image/png", size: 5 * 1024 * 1024 + 1 }, "avatar")).toMatch(/over 5 MB/);
    expect(validateProfileImage({ type: "image/png", size: 8 * 1024 * 1024 }, "cover")).toBeNull();
    expect(validateProfileImage({ type: "image/png", size: 8 * 1024 * 1024 + 1 }, "cover")).toMatch(/over 8 MB/);
  });
  it("rejects an empty file", () => expect(validateProfileImage({ type: "image/png", size: 0 }, "cover")).toMatch(/empty/));
});

describe("profileImagePath", () => {
  it("always starts with the user's own id (the storage policy requires it)", () => {
    expect(profileImagePath("user-1", "cover", "Banner.JPG", 123)).toBe("user-1/cover-123.jpg");
    expect(profileImagePath("user-1", "avatar", "me.png", 5)).toBe("user-1/avatar-5.png");
  });
  it("cannot be steered into another folder by a hostile file name", () => {
    const p = profileImagePath("user-1", "cover", "../../other-user/x.png", 1);
    expect(p.startsWith("user-1/")).toBe(true);
    expect(p.split("/").length).toBe(2);
    expect(profileImagePath("user-1", "cover", "weird name.p/ng", 1).split("/").length).toBe(2);
  });
  it("copes with a file name that has no extension", () => expect(profileImagePath("u", "cover", "noext", 1)).toMatch(/^u\/cover-1\.[a-z]+$/));
});

describe("storagePathFromPublicUrl", () => {
  it("extracts the path from one of our public URLs", () => {
    expect(storagePathFromPublicUrl("https://x.supabase.co/storage/v1/object/public/avatars/u1/cover-1.png")).toBe("u1/cover-1.png");
    expect(storagePathFromPublicUrl("https://x.supabase.co/storage/v1/object/public/avatars/u1/cover-1.png?t=9")).toBe("u1/cover-1.png");
  });
  it("returns null for other buckets, outside links and empty values", () => {
    expect(storagePathFromPublicUrl("https://x.supabase.co/storage/v1/object/public/posts/u1/a.png")).toBeNull();
    expect(storagePathFromPublicUrl("https://example.com/me.png")).toBeNull();
    expect(storagePathFromPublicUrl(null)).toBeNull();
    expect(storagePathFromPublicUrl("")).toBeNull();
  });
});

function deps(over: Partial<ProfileImageDeps> = {}) {
  const calls: string[] = [];
  const d: ProfileImageDeps = {
    createSignedUploadUrl: vi.fn(async (p: string) => { calls.push(`sign:${p}`); return { signedUrl: `https://up/${p}` }; }),
    getPublicUrl: vi.fn((p: string) => `https://x/storage/v1/object/public/avatars/${p}`),
    remove: vi.fn(async (paths: string[]) => { calls.push(`remove:${paths.join(",")}`); }),
    authHeaders: vi.fn(async () => ({ Authorization: "Bearer t" })),
    upload: vi.fn((o) => { calls.push("upload"); o.onProgress?.(0.5); o.onProgress?.(1); return { promise: Promise.resolve(), abort: vi.fn() }; }),
    saveUrl: vi.fn(async (u: string | null) => { calls.push(`save:${u}`); return { error: null }; }),
    ...over,
  };
  return { d, calls };
}

describe("uploadProfileImage", () => {
  it("validates, uploads into the user's own folder, then saves the URL - in that order", async () => {
    const { d, calls } = deps();
    const progress: number[] = [];
    const r = await uploadProfileImage(d, { userId: "u1", file: sized(1000), kind: "cover", onProgress: (f) => progress.push(f) }).promise;
    expect(r.path).toMatch(/^u1\/cover-\d+\.png$/);
    expect(calls[0]).toMatch(/^sign:u1\/cover-/);
    expect(calls.indexOf("upload")).toBeLessThan(calls.findIndex((c) => c.startsWith("save:")));
    expect(d.saveUrl).toHaveBeenCalledWith(r.url);
    expect(progress).toEqual([0.5, 1]);
  });
  it("passes auth headers to the upload", async () => {
    const { d } = deps();
    await uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "avatar" }).promise;
    expect((d.upload as ReturnType<typeof vi.fn>).mock.calls[0][0].headers).toEqual({ Authorization: "Bearer t" });
  });
  it("refuses a bad file BEFORE contacting the server", async () => {
    const { d } = deps();
    await expect(uploadProfileImage(d, { userId: "u1", file: sized(10, "application/pdf", "x.pdf"), kind: "cover" }).promise).rejects.toThrow(/JPG, PNG/);
    expect(d.createSignedUploadUrl).not.toHaveBeenCalled();
  });
  it("shows the server's reason if the upload can't start", async () => {
    const { d } = deps({ createSignedUploadUrl: vi.fn(async () => ({ error: { message: "new row violates row-level security policy" } })) });
    await expect(uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover" }).promise).rejects.toThrow(/row-level security/);
    expect(d.saveUrl).not.toHaveBeenCalled();
  });
  it("never saves a URL if the upload itself fails", async () => {
    const { d } = deps({ upload: vi.fn(() => ({ promise: Promise.reject(new Error("network down")), abort: vi.fn() })) });
    await expect(uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover" }).promise).rejects.toThrow("network down");
    expect(d.saveUrl).not.toHaveBeenCalled();
  });
  it("removes the uploaded file again if saving it on the profile fails (no orphans)", async () => {
    const { d, calls } = deps({ saveUrl: vi.fn(async () => ({ error: new Error("profile update denied") })) });
    await expect(uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover" }).promise).rejects.toThrow("profile update denied");
    expect(calls.some((c) => c.startsWith("remove:u1/cover-"))).toBe(true);
  });
  it("replacing: deletes the OLD file only after the new one is live", async () => {
    const { d, calls } = deps();
    const old = "https://x/storage/v1/object/public/avatars/u1/cover-1.png";
    await uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover", previousUrl: old }).promise;
    expect(calls.findIndex((c) => c.startsWith("save:"))).toBeLessThan(calls.indexOf("remove:u1/cover-1.png"));
  });
  it("replacing: keeps the old file if the new one fails to save", async () => {
    const { d, calls } = deps({ saveUrl: vi.fn(async () => ({ error: new Error("nope") })) });
    await expect(uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover", previousUrl: "https://x/storage/v1/object/public/avatars/u1/cover-1.png" }).promise).rejects.toThrow();
    expect(calls).not.toContain("remove:u1/cover-1.png");
  });
  it("never deletes a file outside the user's own folder, even if the URL points at one", async () => {
    const { d, calls } = deps();
    await uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover", previousUrl: "https://x/storage/v1/object/public/avatars/someone-else/cover-1.png" }).promise;
    expect(calls.some((c) => c === "remove:someone-else/cover-1.png")).toBe(false);
  });
  it("a failure while tidying the old file doesn't fail the upload", async () => {
    const remove = vi.fn(async () => { throw new Error("cannot delete"); });
    const { d } = deps({ remove });
    const r = await uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover", previousUrl: "https://x/storage/v1/object/public/avatars/u1/cover-1.png" }).promise;
    expect(r.url).toBeTruthy();
  });
  it("cancelling aborts the in-flight upload and saves nothing", async () => {
    let rejectUpload: (e: Error) => void = () => undefined;
    const abort = vi.fn(() => rejectUpload(new Error("aborted")));
    const { d } = deps({ upload: vi.fn(() => ({ promise: new Promise<void>((_, rej) => { rejectUpload = rej; }), abort })) });
    const up = uploadProfileImage(d, { userId: "u1", file: sized(10), kind: "cover" });
    await new Promise((r) => setTimeout(r, 50));
    up.abort();
    await expect(up.promise).rejects.toThrow("aborted");
    expect(abort).toHaveBeenCalled();
    expect(d.saveUrl).not.toHaveBeenCalled();
  });
});
