import { useState } from "react";
import { Copy, Check, Linkedin, Mail, MessageCircle, Share2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { emailUrl, linkedinUrl, whatsappUrl, xUrl, isLocalAddress } from "@/lib/shareLinks";
import { useToast } from "@/hooks/use-toast";

/** Share a learning item: copy the public link, the phone's share sheet where there is one, or a chat/e-mail/social app. */
export function ShareLearningDialog({ open, onOpenChange, title, url }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; url: string }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  const target = { title, url };
  const canNative = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const go = (address: string) => window.open(address, "_blank", "noopener,noreferrer");

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { toast({ variant: "destructive", title: "Couldn't copy", description: "Select the link and copy it manually." }); }
  };
  const native = async () => { try { await navigator.share({ title, url }); onOpenChange(false); } catch { /* cancelled */ } };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share this</DialogTitle>
          <DialogDescription className="line-clamp-2">{title}</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly value={url} aria-label="Link" onFocus={(e) => e.currentTarget.select()} />
          <Button onClick={copy} variant="secondary" className="shrink-0">{copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}{copied ? "Copied" : "Copy"}</Button>
        </div>
        {isLocalAddress(url) && <p className="text-xs text-warning">This link only works on your computer. Set VITE_APP_URL to your public address to share it with others.</p>}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {canNative && <Button variant="outline" onClick={native} className="col-span-2 sm:col-span-4"><Share2 className="mr-2 h-4 w-4" />Share via…</Button>}
          <Button variant="outline" onClick={() => go(whatsappUrl(target))}><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</Button>
          <Button variant="outline" onClick={() => go(linkedinUrl(target))}><Linkedin className="mr-1.5 h-4 w-4" />LinkedIn</Button>
          <Button variant="outline" onClick={() => go(xUrl(target))}>X</Button>
          <Button variant="outline" onClick={() => go(emailUrl(target))}><Mail className="mr-1.5 h-4 w-4" />Email</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
