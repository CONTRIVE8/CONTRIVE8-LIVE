import { ArrowLeft } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { ATTACHMENT_BUCKET } from "@/lib/messageAttachments";

export function ViewHeader({ title, onBack, right }: { title: string; onBack: () => void; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2 shrink-0">
      <button type="button" onClick={onBack} aria-label="Back" className="rounded-full p-2 hover:bg-muted">
        <ArrowLeft className="h-5 w-5" />
      </button>
      <h2 className="flex-1 text-base font-semibold truncate">{title}</h2>
      {right}
    </div>
  );
}

/** Open a private attachment through a short-lived signed link (only issued to members of the conversation). */
export async function openAttachment(path: string, name?: string | null) {
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrl(path, 3600, name ? { download: name } : undefined);
  if (error || !data) throw error ?? new Error("Couldn't open the file");
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.click();
}

export const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
