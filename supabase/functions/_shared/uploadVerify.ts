// Pure upload-verification logic, shared by the edge function (verify-upload) and the browser tests. No Deno or browser APIs here.
// The database holds the editable policy (public.upload_policies); DEFAULT_POLICIES is the fallback and the documented baseline.

export type SniffedKind = "jpeg" | "png" | "gif" | "webp" | "pdf" | "mp4" | "webm" | "ogg" | "mp3" | "wav" | "zip" | "ole" | "text" | "vtt" | "active" | "empty" | "unknown";

export interface UploadPolicy {
  bucket: string;
  extensions: string[];       // lower-case, no dot
  kinds: SniffedKind[];       // what the first bytes may say the file is
  maxBytes: number;
  sensitive: boolean;         // private document: never public, always scanned when a scanner is configured
}

const ascii = (b: Uint8Array, at: number, s: string) => s.split("").every((c, i) => b[at + i] === c.charCodeAt(0));

export function sniff(b: Uint8Array): SniffedKind {
  if (b.length === 0) return "empty";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, "PNG\r\n") && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 6 && (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"))) return "gif";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (b.length >= 5 && ascii(b, 0, "%PDF-")) return "pdf";
  if (b.length >= 12 && ascii(b, 4, "ftyp")) return "mp4";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (b.length >= 4 && ascii(b, 0, "OggS")) return "ogg";
  if (b.length >= 3 && (ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))) return "mp3";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05)) return "zip";
  if (b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "ole";
  if (b.length >= 2 && ascii(b, 0, "MZ")) return "active";
  if (b.length >= 4 && b[0] === 0x7f && ascii(b, 1, "ELF")) return "active";
  if (b.length >= 4 && (ascii(b, 0, "\xca\xfe\xba\xbe") || ascii(b, 0, "\xfe\xed\xfa"))) return "active";
  if (b.length >= 2 && ascii(b, 0, "#!")) return "active";
  const head = new TextDecoder("utf-8", { fatal: false }).decode(b.slice(0, 512)).replace(/^\uFEFF/, "").trimStart().toLowerCase();
  if (/^(<!doctype html|<html|<svg|<\?xml|<\?php|<script|<iframe|<body|<%)/.test(head)) return "active";
  if (/^webvtt/.test(head)) return "vtt";
  if (b.slice(0, 512).every((x) => x === 9 || x === 10 || x === 13 || (x >= 32 && x !== 127))) return "text";
  return "unknown";
}

/** Executable / script / web-page extensions. Refused anywhere in a file name (not just at the end) to stop "invoice.php.pdf" tricks. */
export const DANGEROUS_EXT = new Set([
  "html", "htm", "xhtml", "shtml", "svg", "svgz", "xml", "xsl", "js", "mjs", "cjs", "jsx", "ts", "tsx", "php", "phtml", "php3", "php4", "php5", "asp", "aspx", "jsp", "jspx", "cgi", "pl", "py", "rb",
  "exe", "dll", "bat", "cmd", "com", "scr", "msi", "msp", "ps1", "psm1", "vbs", "vbe", "wsf", "wsh", "sh", "bash", "zsh", "jar", "war", "apk", "ipa", "app", "dmg", "iso", "lnk", "hta", "reg", "sys", "so", "dylib", "bin", "cpl", "gadget", "docm", "xlsm", "pptm",
]);

const MIME_KIND: Record<string, SniffedKind[]> = {
  "image/jpeg": ["jpeg"], "image/png": ["png"], "image/webp": ["webp"], "image/gif": ["gif"],
  "application/pdf": ["pdf"], "video/mp4": ["mp4"], "video/quicktime": ["mp4"], "video/webm": ["webm"], "text/vtt": ["vtt", "text"],
  "audio/mpeg": ["mp3"], "audio/mp4": ["mp4"], "audio/webm": ["webm"], "audio/ogg": ["ogg"], "audio/wav": ["wav"],
  "application/zip": ["zip"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["zip"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["zip"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["zip"],
  "application/msword": ["ole", "zip"], "application/vnd.ms-powerpoint": ["ole"], "application/vnd.ms-excel": ["ole"],
  "text/plain": ["text"], "text/csv": ["text"], "text/markdown": ["text"],
};
export const kindsForMime = (mime: string) => MIME_KIND[mime.toLowerCase().split(";")[0].trim()] ?? null;

const IMG: SniffedKind[] = ["jpeg", "png", "webp"];
const MB = 1024 * 1024;

/** Baseline policy per bucket. Keep in step with the seed rows of public.upload_policies (the database copy wins at run time). */
export const DEFAULT_POLICIES: Record<string, UploadPolicy> = {
  "talent-resumes":          { bucket: "talent-resumes", extensions: ["pdf"], kinds: ["pdf"], maxBytes: 10 * MB, sensitive: true },
  "resumes":                 { bucket: "resumes", extensions: ["pdf"], kinds: ["pdf"], maxBytes: 10 * MB, sensitive: true },
  "mentor-application-docs": { bucket: "mentor-application-docs", extensions: ["pdf", "png", "jpg", "jpeg", "webp", "docx", "pptx"], kinds: ["pdf", "png", "jpeg", "webp", "zip"], maxBytes: 10 * MB, sensitive: true },
  "mentor-resources":        { bucket: "mentor-resources", extensions: ["pdf", "png", "jpg", "jpeg", "webp", "docx", "pptx", "xlsx", "txt", "md", "csv", "zip", "mp4", "mp3"], kinds: ["pdf", "png", "jpeg", "webp", "zip", "text", "mp4", "mp3"], maxBytes: 20 * MB, sensitive: true },
  "hackathon-documents":     { bucket: "hackathon-documents", extensions: ["pdf"], kinds: ["pdf"], maxBytes: 10 * MB, sensitive: false },
  "hackathon-banners":       { bucket: "hackathon-banners", extensions: ["png", "jpg", "jpeg", "webp"], kinds: IMG, maxBytes: 5 * MB, sensitive: false },
  "learning-media":          { bucket: "learning-media", extensions: ["pdf", "png", "jpg", "jpeg", "webp", "gif", "mp4", "mov", "webm", "vtt"], kinds: ["pdf", ...IMG, "gif", "mp4", "webm", "vtt", "text"], maxBytes: 50 * MB, sensitive: false },
  "learning-thumbnails":     { bucket: "learning-thumbnails", extensions: ["png", "jpg", "jpeg", "webp"], kinds: IMG, maxBytes: 5 * MB, sensitive: false },
  "idea-documents":          { bucket: "idea-documents", extensions: ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "txt", "md", "csv", "png", "jpg", "jpeg", "webp"], kinds: ["pdf", "ole", "zip", "text", "png", "jpeg", "webp"], maxBytes: 25 * MB, sensitive: true },
  "mentor-stories":          { bucket: "mentor-stories", extensions: ["png", "jpg", "jpeg", "webp", "gif"], kinds: [...IMG, "gif"], maxBytes: 5 * MB, sensitive: false },
  "avatars":                 { bucket: "avatars", extensions: ["png", "jpg", "jpeg", "webp", "gif"], kinds: [...IMG, "gif"], maxBytes: 5 * MB, sensitive: false },
};

/** Problems with the object NAME alone (no bytes needed). Returns a short reason code or null. Mirrors public.upload_name_problem(). */
export function nameProblem(name: string): string | null {
  if (!name || name.length > 300) return "bad_length";
  if (name.includes("\\") || Array.from(name).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return "bad_characters";
  if (name.startsWith("/") || name.includes("//")) return "bad_path";
  const parts = name.split("/");
  if (parts.length > 8) return "too_deep";
  for (const p of parts) {
    if (p === "" || p === "." || p === ".." || (p.startsWith(".") && p !== ".emptyFolderPlaceholder") || /%2e|%2f|%5c/i.test(p)) return "path_traversal";
  }
  const file = parts[parts.length - 1];
  if (file === ".emptyFolderPlaceholder") return null;
  const pieces = file.toLowerCase().split(".");
  if (pieces.length > 2) {                                    // "a.php.pdf": every dot-separated piece after the first is an extension
    for (const piece of pieces.slice(1, -1)) if (DANGEROUS_EXT.has(piece)) return "double_extension";
  }
  const ext = pieces.length > 1 ? pieces[pieces.length - 1] : "";
  if (DANGEROUS_EXT.has(ext)) return "blocked_extension";
  return null;
}

export type VerifyResult = { ok: true; kind: SniffedKind } | { ok: false; reason: string; kind?: SniffedKind };

/** The full check on one stored object: name, extension allow-list, size, and the real file signature. `head` = first bytes of the object. */
export function verifyObject(policy: UploadPolicy, name: string, size: number, head: Uint8Array, declaredMime?: string | null): VerifyResult {
  const np = nameProblem(name);
  if (np) return { ok: false, reason: np };
  if (size <= 0) return { ok: false, reason: "empty_file" };
  if (size > policy.maxBytes) return { ok: false, reason: "too_large" };
  const ext = name.split("/").pop()!.toLowerCase().split(".").pop() ?? "";
  if (!policy.extensions.includes(ext)) return { ok: false, reason: "extension_not_allowed" };
  const kind = sniff(head);
  if (kind === "active") return { ok: false, reason: "active_content", kind };
  if (kind === "empty") return { ok: false, reason: "empty_file", kind };
  if (!policy.kinds.includes(kind)) return { ok: false, reason: "signature_mismatch", kind };
  // the extension has to agree with the real content (a .pdf must BE a pdf), and so must the declared MIME type
  const EXT_KIND: Record<string, SniffedKind[]> = {
    pdf: ["pdf"], png: ["png"], jpg: ["jpeg"], jpeg: ["jpeg"], webp: ["webp"], gif: ["gif"], mp4: ["mp4"], mov: ["mp4"], mp3: ["mp3"], webm: ["webm"], vtt: ["vtt", "text"],
    doc: ["ole", "zip"], docx: ["zip"], ppt: ["ole"], pptx: ["zip"], xls: ["ole"], xlsx: ["zip"], zip: ["zip"], txt: ["text"], csv: ["text"], md: ["text"],
  };
  const want = EXT_KIND[ext];
  if (want && !want.includes(kind)) return { ok: false, reason: "extension_mismatch", kind };
  if (declaredMime) {
    const k = kindsForMime(declaredMime);
    if (k && !k.includes(kind)) return { ok: false, reason: "mime_mismatch", kind };
  }
  return { ok: true, kind };
}
