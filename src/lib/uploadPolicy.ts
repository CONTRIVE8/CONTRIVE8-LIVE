/**
 * One client-side gate for every upload. It runs the SAME checks as the server (supabase/functions/_shared/uploadVerify.ts, used by the
 * verify-upload function and mirrored by the database trigger), so people get a clear message before bytes are sent. It is a convenience, not the
 * security boundary: the database trigger and the verify-upload function repeat it where the sender cannot skip it.
 */
import { DEFAULT_POLICIES, verifyObject } from "../../supabase/functions/_shared/uploadVerify";
import { supabase } from "@/integrations/supabase/client";

export type UploadBucket = keyof typeof DEFAULT_POLICIES;

const REASON_TEXT: Record<string, string> = {
  bad_length: "That file name is too long or empty.",
  bad_characters: "That file name has characters that can't be used.",
  bad_path: "That file name isn't valid.",
  too_deep: "That file name isn't valid.",
  path_traversal: "That file name isn't valid.",
  double_extension: "Files with a hidden second extension (like report.php.pdf) can't be uploaded.",
  blocked_extension: "This type of file can't be uploaded.",
  empty_file: "That file is empty.",
  too_large: "That file is larger than the allowed size.",
  extension_not_allowed: "That file type isn't accepted here.",
  active_content: "This file contains executable or web-page content and can't be uploaded.",
  signature_mismatch: "This file doesn't look like the type it says it is. Please choose a genuine file.",
  extension_mismatch: "This file doesn't look like the type it says it is. Please choose a genuine file.",
  mime_mismatch: "This file doesn't look like the type it says it is. Please choose a genuine file.",
};
export const uploadReasonText = (reason: string) => REASON_TEXT[reason] ?? "That file can't be uploaded.";

async function head(file: Blob): Promise<Uint8Array> {
  const part = file.slice(0, 600);
  if (typeof part.arrayBuffer === "function") return new Uint8Array(await part.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(part);
  });
}

const EXT_FOR_MIME: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "text/vtt": "vtt" };
/** Some tools hand over a file with no extension (a pasted screenshot). Existing behaviour accepted it by MIME type, so the extension is taken from the declared type, and the signature check still has to agree. */
const effectiveName = (f: File) => (/\.[A-Za-z0-9]+$/.test(f.name) || !EXT_FOR_MIME[f.type] ? f.name : `${f.name || "file"}.${EXT_FOR_MIME[f.type]}`);

/** Returns a message for the person, or null when the file passes every check for that bucket. */
export async function validateUpload(file: File, bucket: UploadBucket): Promise<string | null> {
  const policy = DEFAULT_POLICIES[bucket];
  if (!policy) return "This upload isn't available.";
  let bytes: Uint8Array;
  try { bytes = await head(file); } catch { return "We couldn't read that file. Please try another one."; }
  const r = verifyObject(policy, effectiveName(file), file.size, bytes, file.type || null);
  return r.ok === true ? null : uploadReasonText((r as { reason: string }).reason);
}

/** Same as validateUpload but throws, for hooks that already work with exceptions. */
export async function assertUpload(file: File, bucket: UploadBucket): Promise<void> {
  const msg = await validateUpload(file, bucket);
  if (msg) throw new Error(msg);
}

/** Asks the server to re-check the stored object (first bytes, policy, optional malware scan). A bad object is deleted by the server. Resolves with the verdict. */
export async function verifyStoredUpload(bucket: string, path: string): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await supabase.functions.invoke("verify-upload", { body: { bucket, path } });
  if (error) {
    // an unreachable verifier must not silently pass a sensitive upload
    return { ok: false, reason: "verifier_unavailable" };
  }
  return data as { ok: boolean; reason?: string };
}

/** Best-effort audit entry for a download (the signed link itself is authorised by storage RLS). Never blocks the person. */
export function auditDownload(bucket: string, path: string): void {
  void supabase.rpc("upload_audit_log" as never, { _action: "download", _bucket: bucket, _name: path } as never).then(() => undefined, () => undefined);
}

/** Throws when the server rejected the stored object. If the verifier itself can't be reached the upload is allowed unless VITE_UPLOAD_VERIFY_STRICT=true (set it once verify-upload is deployed). */
export function enforceVerified(res: { ok: boolean; reason?: string }): void {
  if (res.ok) return;
  if (res.reason === "verifier_unavailable" && import.meta.env.VITE_UPLOAD_VERIFY_STRICT !== "true") return;
  throw new Error(res.reason === "verifier_unavailable" ? "We couldn't verify that upload. Please try again." : uploadReasonText(res.reason ?? ""));
}

/** Verify a stored object and throw (after the server removed it) when it is not what it claims to be. */
export async function verifyOrThrow(bucket: string, path: string): Promise<void> {
  enforceVerified(await verifyStoredUpload(bucket, path));
}
