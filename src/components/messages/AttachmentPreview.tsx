import { AlertCircle, FileText, Loader2, RefreshCw, X } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import type { PendingAttachment } from "@/hooks/useAttachmentComposer";
import { formatFileSize } from "@/lib/messageAttachments";
import { cn } from "@/lib/utils";

interface AttachmentPreviewProps {
  pending: PendingAttachment;
  onRemove: () => void;
  onRetry: () => void;
}

/** The chosen file, shown above the composer before (and while) it is sent. */
export function AttachmentPreview({ pending, onRemove, onRetry }: AttachmentPreviewProps) {
  const { file, kind, previewUrl, status, progress, error } = pending;
  const percent = Math.round(progress * 100);
  const busy = status === "uploading" || status === "sending";

  return (
    <div
      className={cn(
        "mx-3 mt-2 flex items-center gap-3 rounded-lg border p-2",
        status === "error" ? "border-destructive/50 bg-destructive/5" : "border-border bg-muted/40",
      )}
    >
      <div className="h-12 w-12 shrink-0 rounded-md overflow-hidden bg-muted flex items-center justify-center">
        {kind === "image" && previewUrl ? (
          <img src={previewUrl} alt="" className="h-full w-full object-cover" />
        ) : kind === "video" && previewUrl ? (
          <video src={previewUrl} muted preload="metadata" className="h-full w-full object-cover" />
        ) : (
          <FileText className="h-6 w-6 text-muted-foreground" />
        )}
      </div>

      <div className="flex-1 min-w-0" aria-live="polite">
        <p className="text-sm font-medium truncate">{file.name}</p>
        {status === "error" ? (
          <p className="text-xs text-destructive flex items-center gap-1">
            <AlertCircle className="h-3 w-3 shrink-0" />
            <span className="truncate">{error || "Upload failed"}</span>
          </p>
        ) : status === "uploading" ? (
          <div className="flex items-center gap-2">
            <Progress value={percent} className="h-1.5 flex-1" aria-label="Upload progress" />
            <span className="text-xs text-muted-foreground tabular-nums w-9 text-right">{percent}%</span>
          </div>
        ) : status === "sending" ? (
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" /> Sending…
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{formatFileSize(file.size)} · ready to send</p>
        )}
      </div>

      {status === "error" && (
        <button
          type="button"
          onClick={onRetry}
          className="shrink-0 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium hover:bg-muted"
        >
          <RefreshCw className="h-3 w-3" />
          Retry
        </button>
      )}

      <button
        type="button"
        onClick={onRemove}
        // While the message is being created the file is committed; cancelling
        // is only offered during the upload itself.
        disabled={status === "sending"}
        className="shrink-0 rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
        aria-label={status === "uploading" ? "Cancel upload" : "Remove attachment"}
        title={status === "uploading" ? "Cancel upload" : "Remove attachment"}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
