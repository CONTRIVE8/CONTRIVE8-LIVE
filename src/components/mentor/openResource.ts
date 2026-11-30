import type { useToast } from "@/hooks/use-toast";
import { resourceSignedUrl, type ResourceRow } from "@/hooks/useMentorPlatform";
import { friendlyError } from "@/lib/mentorPlatform";

export async function openResource(r: Pick<ResourceRow, "kind" | "url" | "storage_path">, toast: ReturnType<typeof useToast>["toast"]) {
  try {
    if (r.kind === "link" && r.url) { window.open(r.url, "_blank", "noopener,noreferrer"); return; }
    if (r.storage_path) window.open(await resourceSignedUrl(r.storage_path), "_blank", "noopener,noreferrer");
  } catch (e) { toast({ title: "Could not open this file", description: friendlyError(e), variant: "destructive" }); }
}
