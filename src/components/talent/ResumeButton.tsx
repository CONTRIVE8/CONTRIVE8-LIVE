import { useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { openResume } from "@/hooks/useResume";

/**
 * "View Resume" / "Download". Render it only when the Talent row says a resume exists (resume_uploaded_at); the
 * database then decides, per request, whether THIS viewer may open it. A refusal is shown as a plain message.
 */
export function ResumeButton({ ownerId, fileName, size = "sm", showDownload = false }: { ownerId: string; fileName?: string | null; size?: "sm" | "default"; showDownload?: boolean }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState<"view" | "download" | null>(null);
  const run = async (kind: "view" | "download") => {
    setBusy(kind);
    try { await openResume(ownerId, kind === "download" ? { download: fileName || "resume.pdf" } : {}); }
    catch (e) { toast({ title: "Couldn't open the resume", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" }); }
    finally { setBusy(null); }
  };
  return (
    <>
      <Button type="button" variant="outline" size={size} onClick={() => run("view")} disabled={busy !== null} className="gap-2">
        {busy === "view" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} View Resume
      </Button>
      {showDownload && (
        <Button type="button" variant="outline" size={size} onClick={() => run("download")} disabled={busy !== null} className="gap-2">
          {busy === "download" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download
        </Button>
      )}
    </>
  );
}
