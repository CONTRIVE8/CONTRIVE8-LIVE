import { useCallback, useEffect, useRef, useState } from "react";
import { checkFileContent } from "@/lib/fileSniff";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  ATTACHMENT_BUCKET,
  AttachmentKind,
  buildAttachmentPath,
  classifyAttachment,
  mimeTypeFor,
} from "@/lib/messageAttachments";
import { UploadAbortedError, UploadHandle, uploadToSignedUrlWithProgress } from "@/lib/uploadWithProgress";

export type PendingStatus = "ready" | "uploading" | "sending" | "error";

export interface PendingAttachment {
  file: File;
  kind: AttachmentKind;
  /** Local object URL for previewing images/videos before they are sent. */
  previewUrl: string | null;
  status: PendingStatus;
  /** 0..1, meaningful while uploading */
  progress: number;
  error: string | null;
}

/** An attachment that is safely in storage and ready to reference from a message. */
export interface UploadedAttachment {
  path: string;
  name: string;
  size: number;
  mime: string | undefined;
  kind: AttachmentKind;
}

export type SendOutcome = "sent" | "failed" | "cancelled" | "busy" | "none";

function friendlyUploadError(e: unknown): string {
  const status = (e as { status?: number } | null)?.status;
  if (status === 413) return "That file is larger than the server allows.";
  if (e instanceof Error && e.message) return e.message;
  return "Upload failed. Please try again.";
}

/**
 * Owns the "file attached to the message I'm composing" lifecycle:
 * choose -> preview -> upload (with progress) -> send -> clean up.
 *
 * Guarantees:
 *  - a file that was uploaded but whose message then failed to send is deleted
 *    from storage again, so failed sends never leave orphans;
 *  - sending twice at once is impossible (a second call returns "busy");
 *  - removing the attachment mid-upload cancels the transfer;
 *  - switching conversation discards the pending attachment and cancels any
 *    in-flight upload, and a stale completion can't touch the new conversation.
 */
export function useAttachmentComposer(conversationId: string | null) {
  const { user } = useAuth();
  const [pending, setPending] = useState<PendingAttachment | null>(null);

  const pendingRef = useRef<PendingAttachment | null>(null);
  pendingRef.current = pending;
  const busyRef = useRef(false);
  const handleRef = useRef<UploadHandle | null>(null);
  const generationRef = useRef(0);

  const revokePreview = useCallback((p: PendingAttachment | null) => {
    if (p?.previewUrl) URL.revokeObjectURL(p.previewUrl);
  }, []);

  const discard = useCallback(() => {
    generationRef.current += 1;
    handleRef.current?.abort();
    handleRef.current = null;
    revokePreview(pendingRef.current);
    pendingRef.current = null;
    setPending(null);
  }, [revokePreview]);

  /** Validate and stage a file. Returns an error message to show, or null. */
  const select = useCallback(
    (file: File): string | null => {
      const result = classifyAttachment(file);
      if ("error" in result) return result.error; // not allowed
      revokePreview(pendingRef.current);
      generationRef.current += 1;
      const next: PendingAttachment = {
        file,
        kind: result.kind,
        previewUrl: result.kind === "file" ? null : URL.createObjectURL(file),
        status: "ready",
        progress: 0,
        error: null,
      };
      pendingRef.current = next;
      setPending(next);
      return null;
    },
    [revokePreview],
  );

  // A staged attachment belongs to the conversation it was chosen in.
  useEffect(() => {
    discard();
    return () => {
      // unmount: stop any transfer and free the preview
      handleRef.current?.abort();
      revokePreview(pendingRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  const uploadFile = useCallback(async (path: string, file: File, onProgress: (f: number) => void) => {
    const contentProblem = await checkFileContent(file);
    if (contentProblem) throw new Error(contentProblem);
    const bucket = supabase.storage.from(ATTACHMENT_BUCKET);

    // Supabase checks the storage INSERT policy (membership + own folder)
    // when it issues this URL, using the user's own session.
    const { data: signed, error: signError } = await bucket.createSignedUploadUrl(path);
    if (signError || !signed) throw new Error(signError?.message || "Couldn't start the upload.");

    const { data: sessionData } = await supabase.auth.getSession();
    const apikey = (supabase as unknown as { supabaseKey?: string }).supabaseKey;
    const headers: Record<string, string> = {};
    if (sessionData.session) headers.Authorization = `Bearer ${sessionData.session.access_token}`;
    if (apikey) headers.apikey = apikey;

    const handle = uploadToSignedUrlWithProgress({ signedUrl: signed.signedUrl, file, headers, onProgress });
    handleRef.current = handle;
    try {
      await handle.promise;
    } catch (e) {
      if (e instanceof UploadAbortedError) throw e;
      const status = (e as { status?: number }).status;
      if (status === 409) return; // an earlier attempt already stored this exact object
      if (status === undefined) {
        // The progress-tracking transfer failed at the transport level. Retry
        // once through the library's own uploader with the same signed token
        // (same path your other uploads use; just no percentage).
        const { error: libError } = await bucket.uploadToSignedUrl(path, signed.token, file);
        if (libError) throw new Error(libError.message);
        onProgress(1);
        return;
      }
      throw e;
    }
  }, []);

  const removeFromStorage = useCallback(async (path: string) => {
    try {
      await supabase.storage.from(ATTACHMENT_BUCKET).remove([path]);
    } catch {
      /* best effort - the object is unreachable once nothing references it */
    }
  }, []);

  /**
   * Upload the staged file, then call `send` with its metadata so the caller
   * can create the message. If `send` throws, the uploaded file is removed
   * again and the attachment stays staged so the user can retry.
   */
  const sendWith = useCallback(
    async (send: (attachment: UploadedAttachment) => Promise<void>): Promise<SendOutcome> => {
      if (busyRef.current) return "busy";
      const current = pendingRef.current;
      if (!current || !user || !conversationId) return "none";

      busyRef.current = true;
      const generation = generationRef.current;
      const stillCurrent = () => generation === generationRef.current;
      const update = (patch: Partial<PendingAttachment>) => {
        if (!stillCurrent()) return;
        const next = pendingRef.current ? { ...pendingRef.current, ...patch } : null;
        pendingRef.current = next;
        setPending(next);
      };

      const path = buildAttachmentPath({ conversationId, userId: user.id, fileName: current.file.name });
      let uploaded = false;

      // The bucket only accepts known MIME types, so make sure the upload carries
      // one even when the browser reported none.
      const mime = mimeTypeFor(current.file);
      const body = current.file.type === mime ? current.file : new File([current.file], current.file.name, { type: mime });

      try {
        update({ status: "uploading", progress: 0, error: null });
        await uploadFile(path, body, (f) => update({ progress: f }));
        uploaded = true;

        update({ status: "sending", progress: 1 });
        await send({
          path,
          name: current.file.name,
          size: current.file.size,
          mime,
          kind: current.kind,
        });

        // Success: the message now references the file, so keep it.
        if (stillCurrent()) {
          revokePreview(pendingRef.current);
          pendingRef.current = null;
          setPending(null);
        }
        return "sent";
      } catch (e) {
        if (uploaded) await removeFromStorage(path); // never leave an orphan behind
        if (e instanceof UploadAbortedError) {
          update({ status: "ready", progress: 0 });
          return "cancelled";
        }
        update({ status: "error", error: friendlyUploadError(e) });
        return "failed";
      } finally {
        busyRef.current = false;
        handleRef.current = null;
      }
    },
    [user, conversationId, uploadFile, removeFromStorage, revokePreview],
  );

  return { pending, select, remove: discard, sendWith };
}
