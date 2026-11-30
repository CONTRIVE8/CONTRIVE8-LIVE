import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { RESUME_BUCKET, RESUME_MIME, describeResumeError, looksLikePdf, resumePath, validateResumeFile } from "@/lib/resume";

import { validateUpload, verifyOrThrow, auditDownload } from "@/lib/uploadPolicy";
// The generated types may not know the new functions until the user regenerates them.
const db = () => supabase as any; // eslint-disable-line @typescript-eslint/no-explicit-any

export type ResumeStatus = "idle" | "uploading" | "replacing" | "removing";

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  for (const k of ["talent-profile", "talents", "profile-talent", "admin"]) qc.invalidateQueries({ queryKey: [k] });
};

/**
 * Upload, replace, remove and open a resume. The file always goes to `{your id}/resume.pdf` in the PRIVATE bucket;
 * the database function set_my_resume() then records that it exists. Nothing here ever builds a public URL.
 */
export function useResume(userId: string | undefined) {
  const qc = useQueryClient();
  const [status, setStatus] = useState<ResumeStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  /** Throws a friendly Error on failure. `replacing` only changes the label the UI shows. */
  const upload = useCallback(async (file: File, replacing = false) => {
    if (!userId) throw new Error("Please sign in again.");
    setError(null);
    const problem = validateResumeFile(file) ?? ((await looksLikePdf(file)) ? null : "That file doesn't look like a real PDF.");
    const deep = problem ?? (await validateUpload(file, "talent-resumes"));
    if (deep) { setError(deep); throw new Error(deep); }
    setStatus(replacing ? "replacing" : "uploading");
    try {
      const { error: upErr } = await supabase.storage.from(RESUME_BUCKET).upload(resumePath(userId), file, {
        upsert: true, contentType: RESUME_MIME, cacheControl: "0",
      });
      if (upErr) throw upErr;
      await verifyOrThrow(RESUME_BUCKET, resumePath(userId));
      const { error: rpcErr } = await db().rpc("set_my_resume", { _name: file.name, _size: file.size });
      if (rpcErr) throw rpcErr;
      refresh(qc);
    } catch (e) {
      const msg = describeResumeError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setStatus("idle");
    }
  }, [userId, qc]);

  const remove = useCallback(async () => {
    if (!userId) throw new Error("Please sign in again.");
    setError(null);
    setStatus("removing");
    try {
      // File first: if that fails nothing is half-deleted and the card still says a resume exists.
      const { error: rmErr } = await supabase.storage.from(RESUME_BUCKET).remove([resumePath(userId)]);
      if (rmErr) throw rmErr;
      const { error: rpcErr } = await db().rpc("clear_my_resume");
      if (rpcErr) throw rpcErr;
      refresh(qc);
    } catch (e) {
      const msg = describeResumeError(e);
      setError(msg);
      throw new Error(msg);
    } finally {
      setStatus("idle");
    }
  }, [userId, qc]);

  return { status, error, clearError: () => setError(null), upload, remove, busy: status !== "idle" };
}

/**
 * Open (or download) someone's resume through a short-lived signed link. The storage policy decides whether the
 * caller may - the browser never sees a permanent URL, and the stored path is never shown.
 */
export async function openResume(ownerId: string, opts: { download?: string } = {}): Promise<void> {
  // Open the tab synchronously (inside the click) so pop-up blockers allow it, then point it at the link.
  const tab = opts.download ? null : window.open("about:blank", "_blank");
  try {
    const { data, error } = await supabase.storage.from(RESUME_BUCKET).createSignedUrl(resumePath(ownerId), 60, opts.download ? { download: opts.download } : undefined);
    if (error || !data?.signedUrl) throw error ?? new Error("Couldn't open the resume.");
    auditDownload(RESUME_BUCKET, resumePath(ownerId));
    if (tab) { tab.opener = null; tab.location.href = data.signedUrl; }
    else window.location.assign(data.signedUrl);
  } catch (e) {
    tab?.close();
    throw new Error(describeResumeError(e));
  }
}
