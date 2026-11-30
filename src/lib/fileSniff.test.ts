import { describe, it, expect } from "vitest";
import { checkFileContent, sniffBytes } from "./fileSniff";

const bytes = (...n: number[]) => new Uint8Array(n);
const txt = (s: string) => new TextEncoder().encode(s);
const file = (data: Uint8Array | string, name: string, type: string) => new File([typeof data === "string" ? txt(data) : data], name, { type });
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46);
const PDF = txt("%PDF-1.7\n%....");

describe("sniffBytes", () => {
  it("recognises common formats by their first bytes", () => {
    expect(sniffBytes(PNG)).toBe("png");
    expect(sniffBytes(JPG)).toBe("jpeg");
    expect(sniffBytes(PDF)).toBe("pdf");
    expect(sniffBytes(txt("GIF89a....."))).toBe("gif");
    expect(sniffBytes(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50))).toBe("webp");
    expect(sniffBytes(bytes(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d))).toBe("mp4");
    expect(sniffBytes(bytes(0x50, 0x4b, 0x03, 0x04, 0))).toBe("zip");
  });
  it("flags executables and web pages as active content", () => {
    expect(sniffBytes(bytes(0x4d, 0x5a, 0x90, 0))).toBe("active");
    expect(sniffBytes(txt("<!DOCTYPE html><html>"))).toBe("active");
    expect(sniffBytes(txt("  <svg xmlns='http://www.w3.org/2000/svg'><script/></svg>"))).toBe("active");
    expect(sniffBytes(txt("#!/bin/sh\nrm -rf"))).toBe("active");
  });
});

describe("checkFileContent", () => {
  it("accepts genuine files", async () => {
    expect(await checkFileContent(file(PNG, "a.png", "image/png"))).toBeNull();
    expect(await checkFileContent(file(JPG, "a.jpg", "image/jpeg"))).toBeNull();
    expect(await checkFileContent(file(PDF, "cv.pdf", "application/pdf"))).toBeNull();
    expect(await checkFileContent(file("hello, notes", "n.txt", "text/plain"))).toBeNull();
  });
  it("refuses a file renamed to look like an image or PDF", async () => {
    expect(await checkFileContent(file("<html><script>alert(1)</script></html>", "photo.png", "image/png"))).toMatch(/executable|web-page/);
    expect(await checkFileContent(file(bytes(0x4d, 0x5a, 0x90, 0, 3, 0), "cv.pdf", "application/pdf"))).toMatch(/executable|web-page/);
    expect(await checkFileContent(file(PDF, "pic.png", "image/png"))).toMatch(/doesn't look like/);
  });
  it("refuses active-content types whatever their content", async () => {
    expect(await checkFileContent(file("<svg/>", "logo.svg", "image/svg+xml"))).toMatch(/can't be uploaded/);
    expect(await checkFileContent(file("x", "page.html", "text/html"))).toMatch(/can't be uploaded/);
    expect(await checkFileContent(file(PNG, "evil.exe", "image/png"))).toMatch(/can't be uploaded/);
  });
  it("leaves unlisted types to the bucket's own allow-list", async () => {
    expect(await checkFileContent(file("data", "x.bin", "application/octet-stream"))).toBeNull();
  });
});
