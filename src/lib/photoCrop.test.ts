import { describe, expect, it, vi } from "vitest";
import { AVATAR_OUTPUT, COVER_OUTPUT, PHOTO_MAX_SIDE, PHOTO_MIN_SIDE, checkDimensions, inspectImage, outputSize, sniffImageType } from "./photoCrop";

const bytes = (...n: number[]) => new Uint8Array(n);
describe("sniffImageType (what the file REALLY is)", () => {
  it("recognises JPEG, PNG, WebP, GIF", () => {
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe("image/webp");
    expect(sniffImageType(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("image/gif");
  });
  it("refuses text, executables, empty and WAV (RIFF but not WebP)", () => {
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns=...>"))).toBeNull();
    expect(sniffImageType(bytes(0x4d, 0x5a, 0x90, 0))).toBeNull();
    expect(sniffImageType(bytes())).toBeNull();
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBeNull();
  });
});

describe("checkDimensions", () => {
  it("accepts a normal photo", () => { expect(checkDimensions({ width: 1200, height: 900 })).toBeNull(); expect(checkDimensions({ width: PHOTO_MIN_SIDE, height: PHOTO_MIN_SIDE })).toBeNull(); });
  it("refuses tiny, huge and zero-sized pictures with a reason", () => {
    expect(checkDimensions({ width: 100, height: 100 })).toMatch(/too small/);
    expect(checkDimensions({ width: 5000, height: 150 })).toMatch(/too small/);
    expect(checkDimensions({ width: PHOTO_MAX_SIDE + 1, height: 1000 })).toMatch(/too large/);
    expect(checkDimensions({ width: 7000, height: 7000 })).toMatch(/too large/);
    expect(checkDimensions({ width: 0, height: 0 })).toMatch(/damaged/);
  });
});

describe("inspectImage", () => {
  it("refuses a text file renamed to .png (type says image, bytes say no) before decoding", async () => {
    const f = new File(["not an image at all"], "photo.png", { type: "image/png" });
    expect((await inspectImage(f, "avatar")).error).toMatch(/isn't a real/);
  });
  it("refuses a wrong MIME type and an empty file", async () => {
    expect((await inspectImage(new File(["x"], "a.pdf", { type: "application/pdf" }), "avatar")).error).toMatch(/JPG, PNG, WebP/);
    expect((await inspectImage(new File([], "a.png", { type: "image/png" }), "avatar")).error).toMatch(/empty/);
  });
  it("refuses a corrupt image whose header looks right but which cannot be decoded", async () => {
    const f = new File([bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3)], "bad.png", { type: "image/png" });
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
    vi.stubGlobal("Image", class { onload: null | (() => void) = null; onerror: null | (() => void) = null; naturalWidth = 0; set src(_v: string) { setTimeout(() => this.onerror?.(), 0); } });
    try { expect((await inspectImage(f, "avatar")).error).toMatch(/couldn't be read/); } finally { vi.unstubAllGlobals(); }
  });
  it("accepts a real, decodable picture of a sensible size", async () => {
    const f = new File([bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0)], "ok.jpg", { type: "image/jpeg" });
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
    vi.stubGlobal("Image", class { onload: null | (() => void) = null; onerror: null | (() => void) = null; naturalWidth = 800; naturalHeight = 600; set src(_v: string) { setTimeout(() => this.onload?.(), 0); } });
    try { expect(await inspectImage(f, "avatar")).toEqual({ error: null, width: 800, height: 600 }); } finally { vi.unstubAllGlobals(); }
  });
  it("refuses a picture that decodes but is too small", async () => {
    const f = new File([bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0)], "tiny.jpg", { type: "image/jpeg" });
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = vi.fn();
    vi.stubGlobal("Image", class { onload: null | (() => void) = null; onerror: null | (() => void) = null; naturalWidth = 64; naturalHeight = 64; set src(_v: string) { setTimeout(() => this.onload?.(), 0); } });
    try { expect((await inspectImage(f, "avatar")).error).toMatch(/too small/); } finally { vi.unstubAllGlobals(); }
  });
});

describe("outputSize", () => {
  it("avatars are square and cap at the standard size; covers keep 3:1", () => {
    expect(outputSize("avatar", { x: 0, y: 0, width: 2000, height: 2000 })).toEqual({ width: AVATAR_OUTPUT, height: AVATAR_OUTPUT });
    expect(outputSize("cover", { x: 0, y: 0, width: 4000, height: 1333 })).toEqual(COVER_OUTPUT);
  });
  it("does not blow a small crop up to a huge file", () => {
    const o = outputSize("avatar", { x: 0, y: 0, width: 200, height: 200 });
    expect(o.width).toBeLessThan(AVATAR_OUTPUT); expect(o.width).toBe(o.height);
  });
});
