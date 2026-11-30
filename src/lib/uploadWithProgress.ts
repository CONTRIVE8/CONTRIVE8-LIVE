/**
 * Send a file to a Supabase Storage *signed upload URL* with real progress
 * events and cancellation.
 *
 * supabase-js's storage client uses fetch(), which cannot report upload
 * progress, so the transfer itself uses XMLHttpRequest. The URL comes from
 * supabase.storage.from(bucket).createSignedUploadUrl(path), which Supabase
 * only issues if the user's own session passes the bucket's INSERT policy -
 * so authorisation is still decided by the database policies, not by this file.
 *
 * The request mirrors storage-js's uploadToSignedUrl: PUT, `x-upsert: false`
 * (never overwrite) and a multipart body holding `cacheControl` plus the file
 * under an empty field name.
 */

export class UploadAbortedError extends Error {
  constructor() {
    super("Upload cancelled");
    this.name = "UploadAbortedError";
  }
}

export interface SignedUploadOptions {
  signedUrl: string;
  file: File | Blob;
  /** Extra headers, e.g. apikey / Authorization. */
  headers?: Record<string, string>;
  /** 0..1 */
  onProgress?: (fraction: number) => void;
}

export interface UploadHandle {
  promise: Promise<void>;
  abort: () => void;
}

export function uploadToSignedUrlWithProgress(opts: SignedUploadOptions): UploadHandle {
  const xhr = new XMLHttpRequest();

  const promise = new Promise<void>((resolve, reject) => {
    xhr.open("PUT", opts.signedUrl);
    for (const [k, v] of Object.entries(opts.headers ?? {})) xhr.setRequestHeader(k, v);
    xhr.setRequestHeader("x-upsert", "false");

    xhr.upload.onprogress = (e: ProgressEvent) => {
      if (e.lengthComputable && e.total > 0) {
        opts.onProgress?.(Math.min(1, e.loaded / e.total));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        opts.onProgress?.(1);
        resolve();
        return;
      }
      let message = `Upload failed (${xhr.status})`;
      try {
        const body = JSON.parse(xhr.responseText);
        message = body.message || body.error || message;
      } catch {
        /* non-JSON error body */
      }
      const err = new Error(message) as Error & { status?: number };
      err.status = xhr.status;
      reject(err);
    };
    xhr.onerror = () => reject(new Error("Network error - check your connection and try again."));
    xhr.onabort = () => reject(new UploadAbortedError());

    const body = new FormData();
    body.append("cacheControl", "3600");
    body.append("", opts.file);
    xhr.send(body);
  });

  return { promise, abort: () => xhr.abort() };
}
