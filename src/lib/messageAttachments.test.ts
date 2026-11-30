import { describe, it, expect } from "vitest";
import {
  ALLOWED_MIME_TYPES,
  mimeTypeFor,
  classifyAttachment,
  sanitizeFileName,
  buildAttachmentPath,
  messagePreview,
  formatFileSize,
  ATTACHMENT_LIMITS,
} from "./messageAttachments";

const MB = 1024 * 1024;
const f = (name: string, type: string, size = 1000) => ({ name, type, size });

describe("classifyAttachment", () => {
  it("accepts normal images, videos and documents", () => {
    expect(classifyAttachment(f("a.png", "image/png"))).toEqual({ ok: true, kind: "image" });
    expect(classifyAttachment(f("a.JPG", "image/jpeg"))).toEqual({ ok: true, kind: "image" });
    expect(classifyAttachment(f("clip.mp4", "video/mp4"))).toEqual({ ok: true, kind: "video" });
    expect(classifyAttachment(f("iphone.mov", "video/quicktime"))).toEqual({ ok: true, kind: "video" });
    expect(classifyAttachment(f("cv.pdf", "application/pdf"))).toEqual({ ok: true, kind: "file" });
    expect(
      classifyAttachment(f("r.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")),
    ).toEqual({ ok: true, kind: "file" });
  });

  it("rejects dangerous or unsupported types", () => {
    for (const [name, type] of [
      ["x.exe", "application/x-msdownload"],
      ["x.svg", "image/svg+xml"], // can contain script
      ["x.html", "text/html"],
      ["x.js", "text/javascript"],
      ["x.zip", "application/zip"],
      ["x.bat", ""],
    ]) {
      expect(classifyAttachment(f(name, type)).ok, name).toBe(false);
    }
  });

  it("rejects a file whose declared type contradicts its extension (renamed/spoofed)", () => {
    const r = classifyAttachment(f("photo.png", "application/x-msdownload"));
    expect(r.ok).toBe(false);
    expect(classifyAttachment(f("report.pdf", "image/png")).ok).toBe(false);
  });

  it("accepts a document when the browser reports an empty type but the extension is fine", () => {
    expect(classifyAttachment(f("notes.docx", ""))).toEqual({ ok: true, kind: "file" });
  });

  it("rejects files with no extension, or only a dot-file name", () => {
    expect(classifyAttachment(f("README", "text/plain")).ok).toBe(false);
    expect(classifyAttachment(f(".png", "image/png")).ok).toBe(false);
  });

  it("enforces a different size limit per kind, and rejects empty files", () => {
    expect(classifyAttachment(f("a.png", "image/png", ATTACHMENT_LIMITS.image)).ok).toBe(true);
    expect(classifyAttachment(f("a.png", "image/png", ATTACHMENT_LIMITS.image + 1)).ok).toBe(false);
    expect(classifyAttachment(f("a.mp4", "video/mp4", 40 * MB)).ok).toBe(true); // over image limit, fine for video
    expect(classifyAttachment(f("a.mp4", "video/mp4", ATTACHMENT_LIMITS.video + 1)).ok).toBe(false);
    expect(classifyAttachment(f("a.pdf", "application/pdf", 25 * MB)).ok).toBe(false);
    expect(classifyAttachment(f("a.png", "image/png", 0)).ok).toBe(false);
  });

  it("only treats the LAST extension as the real one (double-extension trick)", () => {
    expect(classifyAttachment(f("invoice.pdf.exe", "application/pdf")).ok).toBe(false);
  });
});

describe("sanitizeFileName", () => {
  it("strips path traversal and separators", () => {
    const n = sanitizeFileName("../../etc/passwd.png");
    expect(n).toBe("passwd.png");
    expect(n).not.toMatch(/[\\/]/);
    expect(sanitizeFileName("..\\..\\windows\\evil.png")).toBe("evil.png");
  });

  it("replaces unsafe characters and keeps the extension", () => {
    expect(sanitizeFileName("My Résumé (final) #2.PDF")).toMatch(/^[A-Za-z0-9._-]+\.pdf$/i);
    expect(sanitizeFileName("a b.png")).toBe("a_b.png");
  });

  it("never returns an empty or dot-leading name", () => {
    expect(sanitizeFileName("???.png")).toBe("file.png");
    expect(sanitizeFileName("...hidden.png").startsWith(".")).toBe(false);
    expect(sanitizeFileName("")).toBe("file");
  });

  it("limits very long names without losing the extension", () => {
    const n = sanitizeFileName("a".repeat(500) + ".pdf");
    expect(n.length).toBeLessThanOrEqual(91);
    expect(n.endsWith(".pdf")).toBe(true);
  });
});

describe("buildAttachmentPath", () => {
  const conv = "11111111-2222-3333-4444-555555555555";
  const user = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

  it("lays the path out as conversation/user/unique-name", () => {
    const p = buildAttachmentPath({ conversationId: conv, userId: user, fileName: "cv.pdf", uniqueId: "u1" });
    expect(p).toBe(`${conv}/${user}/u1-cv.pdf`);
  });

  it("cannot be tricked into escaping its folder by a hostile file name", () => {
    const p = buildAttachmentPath({ conversationId: conv, userId: user, fileName: "../../other/evil.png", uniqueId: "u1" });
    expect(p.split("/")).toHaveLength(3); // exactly conversation / user / file
    expect(p.startsWith(`${conv}/${user}/`)).toBe(true);
  });

  it("generates a different path each time for the same file", () => {
    const a = buildAttachmentPath({ conversationId: conv, userId: user, fileName: "a.png" });
    const b = buildAttachmentPath({ conversationId: conv, userId: user, fileName: "a.png" });
    expect(a).not.toBe(b);
  });
});

describe("messagePreview", () => {
  it("prefers text, then describes the attachment", () => {
    expect(messagePreview({ content: "hi", attachment_type: "image" })).toBe("hi");
    expect(messagePreview({ content: "", attachment_type: "image" })).toBe("Photo");
    expect(messagePreview({ content: "", attachment_type: "video" })).toBe("Video");
    expect(messagePreview({ content: "", attachment_type: "file", attachment_name: "cv.pdf" })).toBe("File: cv.pdf");
    expect(messagePreview({ content: "  ", attachment_type: "file" })).toBe("File");
  });

  it("shows a placeholder for an unsent message and never leaks the old text", () => {
    expect(messagePreview({ content: "secret", is_deleted: true, attachment_type: "image" })).toBe("This message was deleted");
  });
});

describe("formatFileSize", () => {
  it("formats sizes humanly", () => {
    expect(formatFileSize(500)).toBe("500 B");
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(formatFileSize(5 * MB)).toBe("5.0 MB");
    expect(formatFileSize(-1)).toBe("");
  });
});

describe("mimeTypeFor", () => {
  it("keeps the browser's type when it gave one", () => {
    expect(mimeTypeFor({ name: "a.png", type: "image/png" })).toBe("image/png");
  });

  it("fills in the canonical type when the browser reported none (e.g. .docx)", () => {
    expect(mimeTypeFor({ name: "cv.docx", type: "" })).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(mimeTypeFor({ name: "data.CSV", type: "" })).toBe("text/csv");
  });

  it("returns nothing for an unknown extension with no type", () => {
    expect(mimeTypeFor({ name: "mystery.xyz", type: "" })).toBeUndefined();
  });

  it("every file the client allows maps to a type on the server-side allow-list", () => {
    for (const name of ["a.jpg", "a.png", "a.gif", "a.webp", "a.mp4", "a.webm", "a.mov", "a.pdf", "a.doc", "a.docx", "a.xls", "a.xlsx", "a.ppt", "a.pptx", "a.txt", "a.csv"]) {
      expect(ALLOWED_MIME_TYPES, name).toContain(mimeTypeFor({ name, type: "" }));
    }
  });

  it("the allow-list contains nothing scriptable", () => {
    for (const bad of ["image/svg+xml", "text/html", "application/javascript", "application/x-msdownload", "application/zip"]) {
      expect(ALLOWED_MIME_TYPES).not.toContain(bad);
    }
  });
});
