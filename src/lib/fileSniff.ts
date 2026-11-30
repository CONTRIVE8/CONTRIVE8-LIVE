/**
 * Content check for uploads. The browser's file.type and the file name are just labels the sender controls; the first bytes of the
 * file say what it really is. A file whose bytes do not match what it claims to be (or that is an active-content type such as
 * HTML / SVG / script / executable) is refused before it is sent. Storage buckets also enforce size and allowed types on the server.
 */
export type SniffedKind = "jpeg" | "png" | "gif" | "webp" | "pdf" | "mp4" | "webm" | "ogg" | "mp3" | "wav" | "zip" | "ole" | "text" | "active" | "unknown";

const ascii = (b: Uint8Array, from: number, s: string) => s.split("").every((c, i) => b[from + i] === c.charCodeAt(0));

export function sniffBytes(b: Uint8Array): SniffedKind {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, "PNG\r\n") && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 6 && (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a"))) return "gif";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (b.length >= 5 && ascii(b, 0, "%PDF-")) return "pdf";
  if (b.length >= 12 && ascii(b, 4, "ftyp")) return "mp4";                       // mp4 / m4a / mov family
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm";
  if (b.length >= 4 && ascii(b, 0, "OggS")) return "ogg";
  if (b.length >= 3 && (ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))) return "mp3";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05)) return "zip";   // zip, docx, xlsx, pptx
  if (b.length >= 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) return "ole";     // legacy doc / xls / ppt
  if (b.length >= 2 && ascii(b, 0, "MZ")) return "active";                       // Windows executable
  if (b.length >= 4 && b[0] === 0x7f && ascii(b, 1, "ELF")) return "active";
  if (b.length >= 2 && ascii(b, 0, "#!")) return "active";
  const head = new TextDecoder("utf-8", { fatal: false }).decode(b.slice(0, 512)).trimStart().toLowerCase();
  if (/^(<!doctype html|<html|<svg|<\?xml|<script|<iframe|<body)/.test(head)) return "active";
  // plain text: no control bytes other than tab / newline / return
  if (b.length > 0 && b.slice(0, 512).every((x) => x === 9 || x === 10 || x === 13 || (x >= 32 && x !== 127))) return "text";
  return "unknown";
}

/** Which sniffed kinds are acceptable for a declared MIME type. A type not listed here is not verified (the bucket's own allow-list still applies). */
const OK_FOR: Record<string, SniffedKind[]> = {
  "image/jpeg": ["jpeg"], "image/jpg": ["jpeg"], "image/png": ["png"], "image/gif": ["gif"], "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "video/mp4": ["mp4"], "video/quicktime": ["mp4"], "video/webm": ["webm"],
  "audio/mpeg": ["mp3"], "audio/mp4": ["mp4"], "audio/webm": ["webm"], "audio/ogg": ["ogg"], "audio/wav": ["wav"], "audio/x-wav": ["wav"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["zip"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["zip"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["zip"],
  "application/msword": ["ole", "zip"], "application/vnd.ms-powerpoint": ["ole"], "application/vnd.ms-excel": ["ole"],
  "application/zip": ["zip"],
  "text/plain": ["text"], "text/csv": ["text"], "text/markdown": ["text"],
};
const BLOCKED_EXT = /\.(html?|xhtml|svg|js|mjs|cjs|jsx|ts|php|asp|aspx|jsp|exe|dll|bat|cmd|com|scr|msi|ps1|vbs|sh|jar|apk|app|dmg|iso|lnk|hta)$/i;
const BLOCKED_TYPES = /^(text\/html|image\/svg\+xml|application\/(x-msdownload|x-sh|x-executable|javascript|x-javascript)|text\/javascript)$/i;

function readHead(file: File): Promise<Uint8Array> {
  const part = file.slice(0, 600);
  if (typeof part.arrayBuffer === "function") return part.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => {          // older browsers / test DOMs
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(part);
  });
}

/** Returns a message for the person when the file must be refused, or null when it looks like what it claims to be. */
export async function checkFileContent(file: File): Promise<string | null> {
  if (BLOCKED_EXT.test(file.name) || BLOCKED_TYPES.test(file.type)) return "This type of file can't be uploaded.";
  const allowed = OK_FOR[file.type.toLowerCase()];
  if (!allowed) return null;
  let kind: SniffedKind;
  try {
    kind = sniffBytes(await readHead(file));
  } catch {
    return "We couldn't read that file. Please try another one.";
  }
  if (kind === "active") return "This file contains executable or web-page content and can't be uploaded.";
  if (!allowed.includes(kind)) return "This file doesn't look like the type it says it is. Please choose a genuine file.";
  return null;
}
