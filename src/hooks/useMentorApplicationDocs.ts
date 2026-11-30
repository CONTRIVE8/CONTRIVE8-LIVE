import { useCallback, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { DOC_TYPES, type DocRef, documentPath, documentProblem } from "@/lib/mentorApplication";

import { validateUpload, verifyOrThrow, auditDownload } from "@/lib/uploadPolicy";
export const APPLICATION_BUCKET = "mentor-application-docs";

/** Uploads to the applicant's own folder of the private bucket. The database re-checks that every attached file is theirs and really exists. */
export function useApplicationUploads() {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);

  const upload = useCallback(async (file: File, kind: string, existingCount: number): Promise<DocRef> => {
    if (!user) throw new Error("Please sign in first");
    const problem = documentProblem(file, existingCount) ?? (await validateUpload(file, "mentor-application-docs"));
    if (problem) throw new Error(problem);
    setBusy(true);
    try {
      const path = documentPath(user.id, file.name, crypto.randomUUID());
      const { error } = await supabase.storage.from(APPLICATION_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      await verifyOrThrow(APPLICATION_BUCKET, path);
      return { path, name: file.name, kind, size: String(file.size), type: DOC_TYPES[file.type] ?? file.type };
    } finally { setBusy(false); }
  }, [user]);

  /** Removes an upload that was never submitted (the bucket refuses to delete evidence of a submitted application). */
  const remove = useCallback(async (path: string) => {
    const { error } = await supabase.storage.from(APPLICATION_BUCKET).remove([path]);
    if (error) throw error;
  }, []);

  return { upload, remove, busy };
}

/** A short-lived link to open a document (owner or admin only; the bucket's policies decide). */
export async function signedDocumentUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(APPLICATION_BUCKET).createSignedUrl(path, 120);
  if (!error) auditDownload(APPLICATION_BUCKET, path);
  if (error || !data?.signedUrl) throw new Error("This document could not be opened. It may have been removed.");
  return data.signedUrl;
}
