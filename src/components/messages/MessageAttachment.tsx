import { useState } from "react";
import { AlertCircle, Download, FileText, Loader2, RefreshCw } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAttachmentUrl } from "@/hooks/useAttachmentUrl";
import { formatFileSize } from "@/lib/messageAttachments";
import { cn } from "@/lib/utils";

interface MessageAttachmentProps {
  path: string;
  type: "image" | "video" | "file";
  name: string | null;
  size: number | null;
  /** Styling hint: attachment sits inside the user's own (coloured) bubble. */
  isOwn?: boolean;
}

/**
 * Renders one message attachment from PRIVATE storage via a short-lived signed
 * URL. Handles loading and error (with retry) states. Videos use
 * preload="metadata" so a long video isn't downloaded until it's played.
 */
export function MessageAttachment({ path, type, name, size, isOwn }: MessageAttachmentProps) {
  const [viewerOpen, setViewerOpen] = useState(false);
  const label = name || (type === "image" ? "Photo" : type === "video" ? "Video" : "File");
  // Only documents need a "download" URL (forces a save instead of opening inline).
  const { data: url, isLoading, isError, refetch, isFetching } = useAttachmentUrl(
    path,
    type === "file" ? label : undefined,
  );

  if (isLoading) {
    return (
      <div
        className="h-40 w-56 max-w-full rounded-lg bg-background/30 animate-pulse flex items-center justify-center"
        role="status"
        aria-label={`Loading ${label}`}
      >
        <Loader2 className="h-5 w-5 animate-spin opacity-60" />
      </div>
    );
  }

  if (isError || !url) {
    return (
      <div className="flex items-center gap-2 rounded-lg bg-background/30 px-3 py-2 text-xs" role="alert">
        <AlertCircle className="h-4 w-4 shrink-0" />
        <span className="flex-1">Couldn't load {label}</span>
        <button
          type="button"
          onClick={() => refetch()}
          disabled={isFetching}
          className="inline-flex items-center gap-1 underline"
        >
          <RefreshCw className={cn("h-3 w-3", isFetching && "animate-spin")} />
          Retry
        </button>
      </div>
    );
  }

  if (type === "image") {
    return (
      <>
        <button
          type="button"
          onClick={() => setViewerOpen(true)}
          className="block rounded-lg overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open ${label}`}
        >
          <img
            src={url}
            alt={label}
            loading="lazy"
            className="max-h-72 max-w-full object-cover cursor-zoom-in"
          />
        </button>
        <Dialog open={viewerOpen} onOpenChange={setViewerOpen}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate">{label}</DialogTitle>
            </DialogHeader>
            <img src={url} alt={label} className="max-h-[70vh] w-full object-contain rounded-md" />
            <Button asChild variant="outline" className="w-fit">
              <a href={url} target="_blank" rel="noopener noreferrer">
                <Download className="h-4 w-4 mr-2" />
                Open original
              </a>
            </Button>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  if (type === "video") {
    return (
      <video
        src={url}
        controls
        preload="metadata"
        playsInline
        className="max-h-72 max-w-full rounded-lg bg-black"
        aria-label={label}
      />
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      download={label}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2 min-w-[12rem] max-w-full transition-colors",
        isOwn ? "bg-primary-foreground/10 hover:bg-primary-foreground/20" : "bg-background/50 hover:bg-background/80",
      )}
    >
      <FileText className="h-8 w-8 shrink-0 opacity-80" />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium truncate">{label}</span>
        {size ? <span className="block text-xs opacity-70">{formatFileSize(size)}</span> : null}
      </span>
      <Download className="h-4 w-4 shrink-0 opacity-70" />
    </a>
  );
}
