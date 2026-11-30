// Upload security: real magic bytes, spoofed types, traversal, double extensions, size and policy checks (server logic + the browser gate that uses it),
// plus static checks that every upload entry point actually calls the gate.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_POLICIES, nameProblem, sniff, verifyObject } from "../../supabase/functions/_shared/uploadVerify";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() }, rpc: vi.fn(() => Promise.resolve({})) } }));
import { enforceVerified, validateUpload } from "@/lib/uploadPolicy";

const bytes = (...n: number[]) => new Uint8Array(n);
const asc = (s: string, pad = 40) => { const u = new Uint8Array(pad); [...s].forEach((c, i) => (u[i] = c.charCodeAt(0))); return u; };
const PDF = asc("%PDF-1.7\n%âãÏÓ\n");
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0);
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 20, 0, 0, 0, 8, 0);
const EXE = asc("MZ\x90\x00\x03");
const HTML = asc("<!DOCTYPE html><script>alert(1)</script>");
const SVG = asc("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'></svg>", 80);
const file = (data: Uint8Array, name: string, type: string, size = data.length) => {
  const f = new File([data], name, { type });
  if (size !== data.length) Object.defineProperty(f, "size", { value: size });
  return f;
};

describe("signature sniffing", () => {
  it.each([["pdf", PDF], ["png", PNG], ["jpeg", JPG], ["zip", ZIP], ["active", EXE], ["active", HTML], ["active", SVG], ["empty", new Uint8Array(0)]])("%s", (k, b) => expect(sniff(b as Uint8Array)).toBe(k));
});

describe("object names", () => {
  it.each(["u/resume.pdf", "u/ws/17_file.docx", "u/photo.JPG", "u/my.report.v2.pdf", "u/.emptyFolderPlaceholder"])("accepts %s", (n) => expect(nameProblem(n)).toBeNull());
  it.each([
    ["u/../../etc/passwd", "path_traversal"], ["u/./x.pdf", "path_traversal"], ["u/.htaccess", "path_traversal"], ["u/%2e%2e/x.pdf", "path_traversal"],
    ["u\\x.pdf", "bad_characters"], ["/etc/x.pdf", "bad_path"], ["u//x.pdf", "bad_path"], ["u/invoice.php.pdf", "double_extension"], ["u/cv.exe.pdf", "double_extension"],
    ["u/run.exe", "blocked_extension"], ["u/page.html", "blocked_extension"], ["u/logo.svg", "blocked_extension"], ["u/m.xlsm", "blocked_extension"], ["a".repeat(301), "bad_length"],
  ])("refuses %s (%s)", (n, why) => expect(nameProblem(n)).toBe(why));
});

describe("verifyObject against the real bucket policies", () => {
  const resume = DEFAULT_POLICIES["talent-resumes"];
  it("accepts a real PDF resume", () => expect(verifyObject(resume, "u/resume.pdf", PDF.length, PDF).ok).toBe(true));
  it("refuses a PNG renamed to .pdf (signature)", () => expect(verifyObject(resume, "u/resume.pdf", PNG.length, PNG)).toMatchObject({ ok: false, reason: "signature_mismatch" }));
  it("refuses an executable renamed to .pdf", () => expect(verifyObject(resume, "u/resume.pdf", EXE.length, EXE)).toMatchObject({ ok: false, reason: "active_content" }));
  it("refuses HTML renamed to .pdf", () => expect(verifyObject(resume, "u/resume.pdf", HTML.length, HTML)).toMatchObject({ ok: false, reason: "active_content" }));
  it("refuses a spoofed MIME type (declared pdf, bytes are PNG)", () => expect(verifyObject(DEFAULT_POLICIES["hackathon-banners"], "u/b.png", PNG.length, PNG, "application/pdf")).toMatchObject({ ok: false, reason: "mime_mismatch" }));
  it("refuses a file that is empty", () => expect(verifyObject(resume, "u/resume.pdf", 0, new Uint8Array(0))).toMatchObject({ ok: false, reason: "empty_file" }));
  it("refuses an oversized file", () => expect(verifyObject(resume, "u/resume.pdf", 11 * 1024 * 1024, PDF)).toMatchObject({ ok: false, reason: "too_large" }));
  it("refuses an extension the bucket does not allow", () => expect(verifyObject(resume, "u/resume.docx", ZIP.length, ZIP)).toMatchObject({ ok: false, reason: "extension_not_allowed" }));
  it("refuses a double extension and path traversal", () => {
    expect(verifyObject(resume, "u/cv.php.pdf", PDF.length, PDF)).toMatchObject({ ok: false, reason: "double_extension" });
    expect(verifyObject(resume, "u/../x/resume.pdf", PDF.length, PDF)).toMatchObject({ ok: false, reason: "path_traversal" });
  });
  it("mentor application documents keep their existing formats (pdf, png, jpeg, docx)", () => {
    const p = DEFAULT_POLICIES["mentor-application-docs"];
    expect(verifyObject(p, "u/1-cv.pdf", PDF.length, PDF).ok).toBe(true);
    expect(verifyObject(p, "u/1-id.png", PNG.length, PNG).ok).toBe(true);
    expect(verifyObject(p, "u/1-id.jpg", JPG.length, JPG).ok).toBe(true);
    expect(verifyObject(p, "u/1-cv.docx", ZIP.length, ZIP).ok).toBe(true);
    expect(verifyObject(p, "u/1-cv.docx", PDF.length, PDF)).toMatchObject({ ok: false });
  });
  it("learning media: mp4 / webm / pdf / images stay supported, SVG does not", () => {
    const p = DEFAULT_POLICIES["learning-media"]; const mp4 = asc("\0\0\0\x18ftypmp42", 40);
    expect(verifyObject(p, "u/c/v.mp4", mp4.length, mp4).ok).toBe(true);
    expect(verifyObject(p, "u/c/v.mov", mp4.length, mp4, "video/quicktime").ok).toBe(true);
    expect(verifyObject(p, "u/c/d.pdf", PDF.length, PDF).ok).toBe(true);
    expect(verifyObject(p, "u/c/i.svg", SVG.length, SVG)).toMatchObject({ ok: false });
  });
});

describe("browser gate (validateUpload)", () => {
  it("accepts a genuine pdf resume", async () => expect(await validateUpload(file(PDF, "cv.pdf", "application/pdf"), "talent-resumes")).toBeNull());
  it("refuses a spoofed pdf that is really an executable", async () => expect(await validateUpload(file(EXE, "cv.pdf", "application/pdf"), "talent-resumes")).toMatch(/executable|web-page/));
  it("refuses a wrong signature", async () => expect(await validateUpload(file(PNG, "cv.pdf", "application/pdf"), "talent-resumes")).toMatch(/genuine file/));
  it("refuses an oversized file without reading it", async () => expect(await validateUpload(file(PDF, "cv.pdf", "application/pdf", 11 * 1024 * 1024), "talent-resumes")).toMatch(/larger/));
  it("refuses a double extension", async () => expect(await validateUpload(file(PDF, "cv.php.pdf", "application/pdf"), "talent-resumes")).toMatch(/second extension/));
  it("refuses an empty file", async () => expect(await validateUpload(file(new Uint8Array(0), "cv.pdf", "application/pdf"), "talent-resumes")).toMatch(/empty/));
  it("never reveals internals in the message", async () => expect(await validateUpload(file(EXE, "a.exe", ""), "avatars")).not.toMatch(/bucket|policy|sniff/i));
});

describe("verifier availability", () => {
  it("a verdict of not-ok throws the friendly message", () => expect(() => enforceVerified({ ok: false, reason: "signature_mismatch" })).toThrow(/genuine file/));
  it("an unreachable verifier is tolerated until strict mode is switched on", () => expect(() => enforceVerified({ ok: false, reason: "verifier_unavailable" })).not.toThrow());
});

describe("every upload entry point is guarded", () => {
  const root = resolve(__dirname, "../..");
  const src = (p: string) => readFileSync(resolve(root, p), "utf8");
  it.each([
    ["src/hooks/useMentorApplicationDocs.ts", "mentor-application-docs"], ["src/hooks/useMentorPlatform.ts", "mentor-resources"], ["src/hooks/useOrganizer.ts", "hackathon-documents"],
    ["src/hooks/useOrganizer.ts", "hackathon-banners"], ["src/hooks/useLearning.ts", "assertUpload"], ["src/hooks/useResume.ts", "talent-resumes"], ["src/hooks/useGroup.ts", "avatars"], ["src/hooks/useIdeaWorkspace.ts", "idea-documents"],
  ])("%s validates (%s)", (f, needle) => { const s = src(f); expect(s).toContain("@/lib/uploadPolicy"); expect(s).toContain(needle); });
  it.each(["src/hooks/useMentorApplicationDocs.ts", "src/hooks/useMentorPlatform.ts", "src/hooks/useOrganizer.ts", "src/hooks/useLearning.ts", "src/hooks/useResume.ts", "src/hooks/useIdeaWorkspace.ts"])("%s asks the server to verify", (f) => expect(src(f)).toContain("verifyOrThrow"));
  it("the verify-upload function deletes failures and checks ownership", () => {
    const s = src("supabase/functions/verify-upload/index.ts");
    expect(s).toMatch(/\.remove\(\[path\]\)/); expect(s).toContain("not_yours"); expect(s).toContain("getUser(token)"); expect(s).not.toMatch(/body\??\.user_?id/i);
  });
  it("the migration guards storage.objects and keeps sensitive buckets private", () => {
    const m = src("supabase/migrations/20261124100000_secure_uploads.sql");
    expect(m).toContain("BEFORE INSERT OR UPDATE OF name, metadata ON storage.objects"); expect(m).toMatch(/SET public = false[\s\S]*talent-resumes[\s\S]*mentor-application-docs/);
  });
});

describe("files without an extension (pasted screenshots)", () => {
  it("are still accepted when the declared type and the real bytes agree", async () => expect(await validateUpload(file(PNG, "Screenshot", "image/png"), "hackathon-banners")).toBeNull());
  it("but not when the bytes disagree", async () => expect(await validateUpload(file(EXE, "Screenshot", "image/png"), "hackathon-banners")).not.toBeNull());
});
