/**
 * Profile photo and cover uploads.
 *
 * Order matters, and each step is covered by tests:
 *   validate -> ask for an upload URL inside YOUR OWN folder -> upload with
 *   progress -> save the URL on YOUR profile -> (only then) tidy up the old file.
 * If saving fails the new file is removed again, so nothing is left orphaned and
 * the profile never points at a file that was not stored.
 */
import { UploadHandle } from "@/lib/uploadWithProgress";
import { checkFileContent } from "@/lib/fileSniff";

export type ProfileImageKind = "avatar" | "cover";

export const PROFILE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
export const PROFILE_IMAGE_MAX_MB: Record<ProfileImageKind, number> = { avatar: 5, cover: 8 };
export const PROFILE_IMAGE_BUCKET = "avatars";

export function validateProfileImage(file: { type: string; size: number }, kind: ProfileImageKind): string | null {
  if (!PROFILE_IMAGE_TYPES.includes(file.type)) return "Please choose a JPG, PNG, WebP or GIF image.";
  if (file.size <= 0) return "That file is empty.";
  const max = PROFILE_IMAGE_MAX_MB[kind];
  if (file.size > max * 1024 * 1024) return `That image is over ${max} MB.`;
  return null;
}

/** `<userId>/<kind>-<time>.<ext>` - the first folder must be the user's id (the storage policy checks it). */
export function profileImagePath(userId: string, kind: ProfileImageKind, fileName: string, now: number = Date.now()): string {
  const ext = (fileName.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "png";
  return `${userId}/${kind}-${now}.${ext}`;
}

/** The storage path behind one of OUR public image URLs, or null for anything else. */
export function storagePathFromPublicUrl(url: string | null | undefined, bucket: string = PROFILE_IMAGE_BUCKET): string | null {
  if (!url) return null;
  const marker = `/object/public/${bucket}/`;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  try { return decodeURIComponent(url.slice(at + marker.length).split("?")[0]); } catch { return null; }
}

export interface ProfileImageDeps {
  createSignedUploadUrl: (path: string) => Promise<{ signedUrl?: string; error?: { message: string } | null }>;
  getPublicUrl: (path: string) => string;
  remove: (paths: string[]) => Promise<unknown>;
  authHeaders: () => Promise<Record<string, string>>;
  upload: (opts: { signedUrl: string; file: File; headers: Record<string, string>; onProgress?: (fraction: number) => void }) => UploadHandle;
  /** Save the URL on the signed-in user's own profile (null clears it). */
  saveUrl: (url: string | null) => Promise<{ error: Error | null }>;
}

export interface ProfileImageUpload {
  promise: Promise<{ url: string; path: string }>;
  abort: () => void;
}

export function uploadProfileImage(
  deps: ProfileImageDeps,
  args: { userId: string; file: File; kind: ProfileImageKind; previousUrl?: string | null; onProgress?: (fraction: number) => void },
): ProfileImageUpload {
  let handle: UploadHandle | null = null;
  let aborted = false;

  const promise = (async () => {
    const problem = validateProfileImage(args.file, args.kind);
    if (problem) throw new Error(problem);
    const contentProblem = await checkFileContent(args.file);
    if (contentProblem) throw new Error(contentProblem);

    const path = profileImagePath(args.userId, args.kind, args.file.name);
    const signed = await deps.createSignedUploadUrl(path);
    if (signed.error || !signed.signedUrl) throw new Error(signed.error?.message || "Couldn't start the upload.");
    if (aborted) throw new Error("Upload cancelled");

    handle = deps.upload({ signedUrl: signed.signedUrl, file: args.file, headers: await deps.authHeaders(), onProgress: args.onProgress });
    if (aborted) handle.abort();
    await handle.promise;

    const url = deps.getPublicUrl(path);
    const { error } = await deps.saveUrl(url);
    if (error) {
      await deps.remove([path]).catch(() => undefined); // never leave an orphan behind
      throw error;
    }

    // The new image is live; only now is it safe to drop the one it replaced
    // (and only if it is one of our own files).
    const old = storagePathFromPublicUrl(args.previousUrl);
    if (old && old !== path && old.startsWith(`${args.userId}/`)) await deps.remove([old]).catch(() => undefined);

    return { url, path };
  })();

  return { promise, abort: () => { aborted = true; handle?.abort(); } };
}
