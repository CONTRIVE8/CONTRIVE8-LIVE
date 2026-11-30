import { useRef, useState } from "react";
import { Copy, Check, Linkedin, Facebook, Mail, Link2, MessageCircle, Repeat2, Loader2, Send, ArrowLeft } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useShare } from "@/hooks/useShare";
import { useConnections } from "@/hooks/useConnections";
import { useRepostActions, useRepostInfo } from "@/hooks/useReposts";
import { useAuth } from "@/contexts/AuthContext";
import { MAX_THOUGHTS } from "@/lib/repostRules";

interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** the public address of the post (built from VITE_APP_URL, never localhost in production) */
  url: string;
  postId?: string;
  shortId?: string;
  /** the author: you can't repost your own content */
  ownerId?: string;
}

const XIcon = () => (
  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
    <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
  </svg>
);

const initials = (name: string | null) => (name ? name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2) : "U");

export function ShareDialog({ open, onOpenChange, title, url, postId, shortId, ownerId }: ShareDialogProps) {
  const [view, setView] = useState<"menu" | "connections" | "repost">("menu");
  const [copied, setCopied] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [thoughts, setThoughts] = useState("");
  const sending = useRef(false); // a ref, so two taps in the same instant still send only one message

  const { user } = useAuth();
  const { connections } = useConnections();
  const share = useShare();

  const kind = postId ? "post" : "short";
  const targetId = (postId ?? shortId) as string;
  const info = useRepostInfo(kind, targetId);
  const reposts = useRepostActions(kind, targetId);
  const isOwn = !!user && !!ownerId && user.id === ownerId;
  const target = { title, url };

  const close = (o: boolean) => { onOpenChange(o); if (!o) { setView("menu"); setSelected(null); setMessage(""); setThoughts(""); } };

  const handleCopy = async () => { if (await share.copyLink(url)) { setCopied(true); setTimeout(() => setCopied(false), 2000); } };

  const send = async () => {
    if (!selected || sending.current) return;
    sending.current = true;
    try {
      await share.shareToConnection.mutateAsync({ connectionId: selected, postId, shortId, message, url });
      close(false);
    } catch { /* the hook has shown the reason */ } finally { sending.current = false; }
  };

  const doRepost = async () => { try { await reposts.repost(thoughts); close(false); } catch { /* shown by the hook */ } };
  const doUndo = async () => { try { await reposts.undoRepost(); close(false); } catch { /* shown by the hook */ } };

  const tile = "flex flex-col items-center gap-2 p-3 rounded-md bg-secondary/50 hover:bg-secondary active:scale-95 transition disabled:opacity-50";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        {view === "menu" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><Link2 className="h-5 w-5" />Share</DialogTitle>
              <DialogDescription className="sr-only">Send this to a connection, share it on another app, or copy the link</DialogDescription>
            </DialogHeader>
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-3">
                {user && (
                  <button type="button" onClick={() => setView("connections")} className={tile}>
                    <span className="rounded-full bg-primary/10 p-2"><Send className="h-5 w-5 text-primary" /></span>
                    <span className="text-xs font-medium">Connection</span>
                  </button>
                )}
                <button type="button" onClick={() => share.shareToWhatsApp(target)} className={tile}>
                  <span className="rounded-full bg-success/10 p-2"><MessageCircle className="h-5 w-5 text-success" /></span>
                  <span className="text-xs font-medium">WhatsApp</span>
                </button>
                {user && !isOwn && (
                  <button type="button" disabled={reposts.pending} onClick={() => (info.byMe ? void doUndo() : setView("repost"))} className={tile}>
                    <span className="rounded-full bg-accent/10 p-2"><Repeat2 className="h-5 w-5 text-accent" /></span>
                    <span className="text-xs font-medium">{info.byMe ? "Undo repost" : "Repost"}</span>
                  </button>
                )}
              </div>

              <div>
                <p className="mb-3 text-xs text-muted-foreground">Share on social media</p>
                <div className="flex justify-center gap-4">
                  {[
                    { name: "X", icon: <XIcon />, go: () => share.shareToX(target) },
                    { name: "LinkedIn", icon: <Linkedin className="h-5 w-5" />, go: () => share.shareToLinkedIn(target) },
                    { name: "Facebook", icon: <Facebook className="h-5 w-5" />, go: () => share.shareToFacebook(target) },
                    { name: "Email", icon: <Mail className="h-5 w-5" />, go: () => share.shareByEmail(target) },
                  ].map((l) => (
                    <button key={l.name} type="button" onClick={l.go} title={`Share on ${l.name}`} aria-label={`Share on ${l.name}`}
                      className="rounded-full bg-secondary/50 p-3 text-muted-foreground transition hover:text-foreground active:scale-95">{l.icon}</button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2">
                <Input value={url} readOnly aria-label="Link to this post" className="flex-1 bg-secondary/30 text-sm" onFocus={(e) => e.currentTarget.select()} />
                <Button type="button" variant="outline" size="icon" onClick={handleCopy} className="shrink-0" aria-label={copied ? "Link copied" : "Copy link"}>
                  {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
            </div>
          </>
        )}

        {view === "connections" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <button type="button" onClick={() => setView("menu")} aria-label="Back" className="rounded p-1 hover:bg-muted"><ArrowLeft className="h-4 w-4" /></button>
                <Send className="h-5 w-5" />Send to a connection
              </DialogTitle>
              <DialogDescription className="sr-only">Choose who to send this to</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <ScrollArea className="h-48">
                {connections.length > 0 ? (
                  <ul className="space-y-1" aria-label="Your connections">
                    {connections.map((c) => (
                      <li key={c.id}>
                        <button type="button" aria-pressed={selected === c.profile?.id} onClick={() => setSelected(c.profile?.id || null)}
                          className={`flex w-full items-center gap-3 rounded-lg p-2 transition-colors ${selected === c.profile?.id ? "border border-primary bg-primary/10" : "border border-transparent hover:bg-muted"}`}>
                          <Avatar className="h-10 w-10"><AvatarImage src={c.profile?.avatar_url || undefined} /><AvatarFallback>{initials(c.profile?.full_name || null)}</AvatarFallback></Avatar>
                          <span className="text-left">
                            <span className="block text-sm font-medium">{c.profile?.full_name || "User"}</span>
                            {c.profile?.username && <span className="text-xs text-muted-foreground">@{c.profile.username}</span>}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-8 text-center text-muted-foreground">No connections yet. Connect with people to send them posts.</p>
                )}
              </ScrollArea>
              {selected && <Textarea aria-label="Message (optional)" placeholder="Add a message... (optional)" maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} className="min-h-[80px]" />}
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setView("menu")} className="flex-1" disabled={share.shareToConnection.isPending}>Cancel</Button>
                <Button type="button" onClick={send} disabled={!selected || share.shareToConnection.isPending} className="flex-1 bg-primary text-primary-foreground">
                  {share.shareToConnection.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Sending...</> : "Send"}
                </Button>
              </div>
            </div>
          </>
        )}

        {view === "repost" && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <button type="button" onClick={() => setView("menu")} aria-label="Back" className="rounded p-1 hover:bg-muted"><ArrowLeft className="h-4 w-4" /></button>
                <Repeat2 className="h-5 w-5" />Repost
              </DialogTitle>
              <DialogDescription>Add your thoughts if you like. The original author stays credited.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <Textarea aria-label="Your thoughts (optional)" placeholder="Add your thoughts... (optional)" maxLength={MAX_THOUGHTS} value={thoughts} onChange={(e) => setThoughts(e.target.value)} className="min-h-[100px]" />
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => setView("menu")} className="flex-1" disabled={reposts.pending}>Cancel</Button>
                <Button type="button" onClick={doRepost} disabled={reposts.pending} className="flex-1 bg-primary text-primary-foreground">
                  {reposts.pending ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Reposting" /> : "Repost"}
                </Button>
              </div>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
