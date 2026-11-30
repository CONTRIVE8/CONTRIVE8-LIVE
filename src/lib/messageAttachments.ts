/**
 * Attachment rules for chat messages: what may be sent, how it is classified,
 * where it is stored, and how it is described in previews.
 *
 * Everything here is pure so it can be unit-tested; the database and storage
 * policies enforce the same boundaries server-side (the browser is never the
 * only line of defence).
 */

export type AttachmentKind = "image" | "video" | "file";

export const ATTACHMENT_BUCKET = "attachments";

const MB = 1024 * 1024;

export const ATTACHMENT_LIMITS: Record<AttachmentKind, number> = {
  image: 10 * MB,
  video: 50 * MB,
  file: 20 * MB,
};

// SVG is deliberately NOT allowed: it can carry script.
const ALLOWED: Record<AttachmentKind, { mimes: string[]; exts: string[] }> = {
  image: {
    mimes: ["image/jpeg", "image/png", "image/gif", "image/webp"],
    exts: ["jpg", "jpeg", "png", "gif", "webp"],
  },
  video: {
    mimes: ["video/mp4", "video/webm", "video/quicktime"],
    exts: ["mp4", "webm", "mov"],
  },
  file: {
    mimes: [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "text/plain",
      "text/csv",
    ],
    exts: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv"],
  },
};

/** Value for an <input type="file" accept="..."> attribute. */
export const ATTACHMENT_ACCEPT = [
  ...ALLOWED.image.mimes,
  ...ALLOWED.video.mimes,
  ...ALLOWED.file.mimes,
  ...Object.values(ALLOWED).flatMap((a) => a.exts.map((e) => `.${e}`)),
].join(",");

/** The canonical MIME type for each allowed extension. */
const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain", csv: "text/csv",
};

/** Every MIME type the app accepts (the storage bucket enforces the same list). */
export const ALLOWED_MIME_TYPES: string[] = Array.from(new Set(Object.values(MIME_BY_EXTENSION)));

/**
 * The MIME type to upload a file as. Browsers sometimes report an empty type
 * for documents (e.g. .docx without Office installed); the server rejects
 * unknown types, so fall back to the canonical one for the extension.
 */
export function mimeTypeFor(file: { name: string; type: string }): string | undefined {
  return file.type || MIME_BY_EXTENSION[extensionOf(file.name)];
}

export type ClassifyResult =
  | { ok: true; kind: AttachmentKind }
  | { ok: false; error: string };

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

/**
 * Decide whether a file may be attached, and as what.
 * Both the MIME type and the file extension must agree on an allowed kind, so
 * renaming "malware.exe" to "photo.png" (or lying about the type) is rejected.
 */
export function classifyAttachment(file: { name: string; type: string; size: number }): ClassifyResult {
  if (file.size <= 0) return { ok: false, error: "That file is empty." };

  const ext = extensionOf(file.name);
  const mime = (file.type || "").toLowerCase();

  const kinds = Object.keys(ALLOWED) as AttachmentKind[];
  const kind = kinds.find((k) => ALLOWED[k].exts.includes(ext));
  if (!kind) {
    return { ok: false, error: "This file type isn't supported. Send an image, video, PDF or Office document." };
  }

  // Some browsers report an empty type for certain documents; the extension
  // already matched, so only reject when a type IS given and contradicts it.
  if (mime && !ALLOWED[kind].mimes.includes(mime)) {
    return { ok: false, error: "The file's contents don't match its extension." };
  }

  const limit = ATTACHMENT_LIMITS[kind];
  if (file.size > limit) {
    return { ok: false, error: `That ${kind === "file" ? "file" : kind} is too large (max ${formatFileSize(limit)}).` };
  }

  return { ok: true, kind };
}

/** Make a user-supplied file name safe to embed in a storage path. */
export function sanitizeFileName(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? "").normalize("NFKD");
  const ext = extensionOf(base);
  const stem = ext ? base.slice(0, base.length - ext.length - 1) : base;

  const clean = (s: string) =>
    s
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .replace(/_{2,}/g, "_")
      .replace(/^[._-]+/, "")
      .replace(/[._-]+$/, "");

  const safeStem = clean(stem).slice(0, 80) || "file";
  const safeExt = clean(ext).slice(0, 10);
  return safeExt ? `${safeStem}.${safeExt}` : safeStem;
}

/**
 * Storage path: <conversation_id>/<uploader_user_id>/<random>-<safe name>.
 * The storage policies read the first segment to check conversation
 * membership and the second to make sure you can only write into (and delete
 * from) your own folder.
 */
export function buildAttachmentPath(opts: {
  conversationId: string;
  userId: string;
  fileName: string;
  uniqueId?: string;
}): string {
  const id = opts.uniqueId ?? crypto.randomUUID();
  return `${opts.conversationId}/${opts.userId}/${id}-${sanitizeFileName(opts.fileName)}`;
}

interface PreviewSource {
  content: string;
  is_deleted?: boolean;
  attachment_type?: string | null;
  attachment_name?: string | null;
}

/** One-line description of a message for lists, replies and notifications. */
export function messagePreview(m: PreviewSource): string {
  if (m.is_deleted) return "This message was deleted";
  // Older shares were stored with a leading clapperboard emoji; show the words only.
  if (m.content.trim()) return m.content.replace(/^\u{1F3AC}\s*/u, "");
  switch (m.attachment_type) {
    case "image":
      return "Photo";
    case "video":
      return "Video";
    case "file":
      return m.attachment_name ? `File: ${m.attachment_name}` : "File";
    default:
      return "";
  }
}
