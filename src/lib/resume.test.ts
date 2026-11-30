import { describe, it, expect } from "vitest";
import { RESUME_MAX_BYTES, describeResumeError, formatBytes, looksLikePdf, resumePath, validateResumeFile } from "./resume";

const f = (name: string, type: string, size: number) => ({ name, type, size });

describe("resume validation", () => {
  it("accepts a normal PDF", () => expect(validateResumeFile(f("cv.pdf", "application/pdf", 200_000))).toBeNull());
  it("accepts exactly 10 MB", () => expect(validateResumeFile(f("cv.pdf", "application/pdf", RESUME_MAX_BYTES))).toBeNull());
  it("rejects a file over 10 MB with its size in the message", () => {
    expect(validateResumeFile(f("cv.pdf", "application/pdf", RESUME_MAX_BYTES + 1))).toMatch(/10\.0 MB/);
  });
  it("rejects Word, images and executables", () => {
    for (const x of [f("cv.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 10), f("me.png", "image/png", 10), f("run.exe", "application/x-msdownload", 10)])
      expect(validateResumeFile(x)).toMatch(/Only PDF/);
  });
  it("rejects a PDF mime type on a non-.pdf name, and a .pdf name with the wrong mime type", () => {
    expect(validateResumeFile(f("cv.txt", "application/pdf", 10))).toMatch(/Only PDF/);
    expect(validateResumeFile(f("cv.pdf", "text/plain", 10))).toMatch(/Only PDF/);
  });
  it("rejects an empty file, and no file at all", () => {
    expect(validateResumeFile(f("cv.pdf", "application/pdf", 0))).toMatch(/empty/);
    expect(validateResumeFile(null)).toMatch(/Choose/);
  });
  it("checks the real file signature, not just the name", async () => {
    expect(await looksLikePdf(new Blob(["%PDF-1.7 ..."]))).toBe(true);
    expect(await looksLikePdf(new Blob(["MZ\u0090\u0000 not a pdf"]))).toBe(false);
  });
});
describe("resume path and messages", () => {
  it("is always {user id}/resume.pdf - one fixed file per person", () => expect(resumePath("abc")).toBe("abc/resume.pdf"));
  it("formats sizes", () => { expect(formatBytes(500)).toBe("500 B"); expect(formatBytes(2048)).toBe("2 KB"); expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB"); });
  it("turns storage errors into plain English", () => {
    expect(describeResumeError({ message: "The object exceeded the maximum allowed size" })).toMatch(/too large/);
    expect(describeResumeError({ message: "mime type text/plain is not supported" })).toMatch(/Only PDF/);
    expect(describeResumeError({ message: "new row violates row-level security policy" })).toMatch(/permission/);
    expect(describeResumeError({ message: "Failed to fetch" })).toMatch(/connection/);
    expect(describeResumeError({ message: "Save your Talent profile first" })).toMatch(/Talent profile first/);
  });
});
