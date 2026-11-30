import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { emailUrl, facebookUrl, linkedinUrl, whatsappUrl, xUrl, type ShareTarget } from "@/lib/shareLinks";

// share_to_connection is newer than the generated types
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/** Friendly wording for the real database errors (the technical one is logged in development). */
export function describeShareError(message: string | undefined): string {
  const m = (message ?? "").toLowerCase();
  if (m.includes("only send this to your connections")) return "You can only send this to your connections.";
  if (m.includes("can't share something you can't see")) return "You can't share something you don't have access to.";
  if (m.includes("row-level security") || m.includes("permission")) return "Couldn't send this post. Please check your connection permissions.";
  if (m.includes("network") || m.includes("fetch")) return "Couldn't reach the server. Check your connection and try again.";
  return "Couldn't send this. Please try again.";
}

export function useShare() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { toast } = useToast();

  /** Send a post / SeedShort to a connection: one checked call that reuses the 1:1 chat or creates it. */
  const shareToConnection = useMutation({
    mutationFn: async ({ connectionId, postId, shortId, message, url }: { connectionId: string; postId?: string; shortId?: string; message?: string; url: string }) => {
      if (!user) throw new Error("Not authenticated");
      if (!postId && !shortId) throw new Error("Nothing to share");
      const { data, error } = await db.rpc("share_to_connection", {
        _recipient: connectionId, _message: message?.trim() || null, _link: url, _post: postId ?? null, _short: shortId ?? null,
      });
      if (error) throw error;
      return data as string;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      toast({ title: "Sent", description: "Your connection has received it in Messages." });
    },
    onError: (error: Error) => {
      if (import.meta.env?.DEV) console.error("[share] failed:", error);
      toast({ variant: "destructive", title: "Couldn't share", description: describeShareError(error.message) });
    },
  });

  const open = (address: string) => { window.open(address, "_blank", "noopener,noreferrer"); };
  const shareToWhatsApp = (t: ShareTarget) => open(whatsappUrl(t));
  const shareToX = (t: ShareTarget) => open(xUrl(t));
  const shareToLinkedIn = (t: ShareTarget) => open(linkedinUrl(t));
  const shareToFacebook = (t: ShareTarget) => open(facebookUrl(t));
  const shareByEmail = (t: ShareTarget) => { window.location.href = emailUrl(t); };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast({ title: "Link copied" });
      return true;
    } catch {
      toast({ variant: "destructive", title: "Couldn't copy the link", description: "Select the link and copy it manually." });
      return false;
    }
  };

  return { shareToConnection, shareToWhatsApp, shareToX, shareToLinkedIn, shareToFacebook, shareByEmail, copyLink };
}
