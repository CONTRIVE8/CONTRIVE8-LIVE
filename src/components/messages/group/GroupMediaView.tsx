import { useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, FileText, Loader2, Play } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  ListedMessage, MediaTab, linksFromMessages, useGroupMedia, useGroupMediaCounts, useProfilesByIds, useSignedUrls,
} from "@/hooks/useGroup";
import { formatFileSize } from "@/lib/messageAttachments";
import { ViewHeader, openAttachment, when } from "./GroupShared";

/** A thumbnail for an image or video. Videos are NOT downloaded until opened (metadata only). */
export function MediaThumb({ item, url, onOpen, className }: { item: ListedMessage; url?: string; onOpen: () => void; className?: string }) {
  return (
    <button type="button" onClick={onOpen} aria-label={`Open ${item.attachment_name || item.attachment_type}`}
      className={`relative aspect-square overflow-hidden rounded-md bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className ?? ""}`}>
      {!url ? (
        <span className="absolute inset-0 animate-pulse bg-muted" />
      ) : item.attachment_type === "video" ? (
        <>
          <video src={url} preload="metadata" muted className="h-full w-full object-cover" />
          <span className="absolute inset-0 flex items-center justify-center bg-black/25"><Play className="h-6 w-6 text-white fill-white" /></span>
        </>
      ) : (
        <img src={url} alt={item.attachment_name || "Shared photo"} loading="lazy" className="h-full w-full object-cover" />
      )}
    </button>
  );
}

export function MediaViewerDialog({ item, url, onClose }: { item: ListedMessage | null; url?: string; onClose: () => void }) {
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader><DialogTitle className="truncate">{item?.attachment_name || "Shared media"}</DialogTitle></DialogHeader>
        {item && url && (item.attachment_type === "video"
          ? <video src={url} controls autoPlay playsInline preload="metadata" className="max-h-[70vh] w-full rounded-md bg-black" />
          : <img src={url} alt={item.attachment_name || "Shared photo"} className="max-h-[70vh] w-full object-contain rounded-md" />)}
      </DialogContent>
    </Dialog>
  );
}

export function GroupMediaView({ conversationId, initialTab = "media", onBack }: { conversationId: string; initialTab?: MediaTab; onBack: () => void }) {
  const { toast } = useToast();
  const [tab, setTab] = useState<MediaTab>(initialTab);
  const [viewing, setViewing] = useState<ListedMessage | null>(null);
  const { data: counts } = useGroupMediaCounts(conversationId);

  return (
    <div className="flex flex-col h-full min-h-0">
      <ViewHeader title="Media, links and docs" onBack={onBack} />
      <Tabs value={tab} onValueChange={(v) => setTab(v as MediaTab)} className="flex-1 min-h-0 flex flex-col">
        <TabsList className="mx-3 mt-3 grid grid-cols-3">
          <TabsTrigger value="media">Media{counts ? ` (${counts.media})` : ""}</TabsTrigger>
          <TabsTrigger value="links">Links{counts ? ` (${counts.links})` : ""}</TabsTrigger>
          <TabsTrigger value="docs">Docs{counts ? ` (${counts.docs})` : ""}</TabsTrigger>
        </TabsList>
        <div className="flex-1 min-h-0 overflow-y-auto p-3">
          <TabsContent value="media" className="mt-0"><MediaTabBody conversationId={conversationId} tab="media" onView={setViewing} /></TabsContent>
          <TabsContent value="links" className="mt-0"><MediaTabBody conversationId={conversationId} tab="links" onView={setViewing} /></TabsContent>
          <TabsContent value="docs" className="mt-0"><MediaTabBody conversationId={conversationId} tab="docs" onView={setViewing} onError={(m) => toast({ variant: "destructive", title: "Couldn't open the file", description: m })} /></TabsContent>
        </div>
      </Tabs>
      <ViewerFromCache item={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}

function ViewerFromCache({ item, onClose }: { item: ListedMessage | null; onClose: () => void }) {
  const { data } = useSignedUrls(item?.attachment_url ? [item.attachment_url] : []);
  return <MediaViewerDialog item={item} url={item?.attachment_url ? data?.get(item.attachment_url) : undefined} onClose={onClose} />;
}

function MediaTabBody({ conversationId, tab, onView, onError }: {
  conversationId: string; tab: MediaTab; onView: (m: ListedMessage) => void; onError?: (message: string) => void;
}) {
  const q = useGroupMedia(conversationId, tab);
  const rows = (q.data?.pages ?? []).flatMap((p) => p.rows);
  const links = tab === "links" ? linksFromMessages(rows) : [];
  const { data: urls } = useSignedUrls(tab === "media" ? rows.flatMap((r) => (r.attachment_url ? [r.attachment_url] : [])) : []);
  const { data: people } = useProfilesByIds(rows.map((r) => r.sender_id));
  const nameOf = (id: string) => people?.get(id)?.full_name || "Someone";

  if (q.isLoading) return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError) return <p className="text-center text-sm text-destructive py-10">Couldn't load this. <button className="underline" onClick={() => q.refetch()}>Retry</button></p>;

  const empty = tab === "links" ? links.length === 0 : rows.length === 0;
  if (empty && !q.hasNextPage) {
    return <p className="text-center text-sm text-muted-foreground py-10">
      {tab === "media" ? "No photos or videos shared yet" : tab === "links" ? "No links shared yet" : "No documents shared yet"}
    </p>;
  }

  return (
    <div>
      {tab === "media" && (
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
          {rows.map((r) => <MediaThumb key={r.id} item={r} url={r.attachment_url ? urls?.get(r.attachment_url) : undefined} onOpen={() => onView(r)} />)}
        </div>
      )}
      {tab === "docs" && (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="w-full flex items-center gap-3 py-2.5 text-left hover:bg-muted/40 rounded-md px-1"
                onClick={() => r.attachment_url && openAttachment(r.attachment_url, r.attachment_name).catch((e) => onError?.(e instanceof Error ? e.message : "Try again"))}>
                <FileText className="h-8 w-8 shrink-0 text-muted-foreground" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium truncate">{r.attachment_name || "Document"}</span>
                  <span className="block text-xs text-muted-foreground truncate">
                    {r.attachment_size ? `${formatFileSize(r.attachment_size)} · ` : ""}{nameOf(r.sender_id)} · {when(r.created_at)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {tab === "links" && (
        <ul className="divide-y divide-border">
          {links.map((l) => (
            <li key={`${l.messageId}-${l.url}`} className="py-2.5">
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-primary hover:underline break-all">
                <ExternalLink className="h-4 w-4 shrink-0" />{l.url}
              </a>
              <p className="text-xs text-muted-foreground mt-0.5">{nameOf(l.senderId)} · {when(l.createdAt)}</p>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <div className="flex justify-center pt-4">
          <Button variant="outline" size="sm" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            {q.isFetchingNextPage && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Load more
          </Button>
        </div>
      )}
    </div>
  );
}
