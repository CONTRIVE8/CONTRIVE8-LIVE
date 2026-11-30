import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ATTACHMENT_BUCKET } from "@/lib/messageAttachments";

const URL_LIFETIME_SECONDS = 60 * 60;

/**
 * Short-lived signed URL for a private attachment. Supabase only issues one if
 * the caller passes the bucket's SELECT policy (i.e. is a participant of the
 * conversation the file belongs to), so possessing a path grants nothing.
 * Cached just under its lifetime so it is refreshed before it expires.
 */
export function useAttachmentUrl(path: string | null | undefined, downloadName?: string) {
  return useQuery({
    queryKey: ["attachment-url", path, downloadName ?? null],
    enabled: !!path,
    queryFn: async () => {
      const { data, error } = await supabase.storage
        .from(ATTACHMENT_BUCKET)
        .createSignedUrl(path as string, URL_LIFETIME_SECONDS, downloadName ? { download: downloadName } : undefined);
      if (error || !data) throw error ?? new Error("Couldn't load attachment");
      return data.signedUrl;
    },
    staleTime: (URL_LIFETIME_SECONDS - 600) * 1000,
    gcTime: URL_LIFETIME_SECONDS * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
