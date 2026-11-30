import { useState } from "react";
import { Check, Link2, MessageCircle, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { hackathonUrl } from "@/lib/appUrl";
import { whatsappUrl } from "@/lib/shareLinks";
import { recordHackathonEvent } from "@/hooks/useHackRadar";

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch { return false; }
}

/**
 * External sharing of a hackathon: copy link, the device's share sheet (where there is one), WhatsApp.
 * The link is the public page for THIS hackathon. A share is only counted once it actually happened (the link was
 * copied, the share sheet resolved, WhatsApp was opened); opening the menu counts for nothing.
 * This is a link to the listing, not a CONTRIVE8 repost.
 */
export default function ShareMenu({ hackathon, size = "icon" }: { hackathon: { id: string; title: string }; size?: "icon" | "sm" }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const url = hackathonUrl(hackathon.id);
  const canNative = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const copy = async () => {
    if (await copyText(url)) {
      setCopied(true); setTimeout(() => setCopied(false), 1800);
      toast({ title: "Link copied!" });
      void recordHackathonEvent(hackathon.id, "share", "copy");
    } else {
      toast({ variant: "destructive", title: "Couldn't copy the link", description: url });
    }
  };
  const native = async () => {
    try {
      await navigator.share({ title: hackathon.title, text: `${hackathon.title} on HackRadar`, url });
      void recordHackathonEvent(hackathon.id, "share", "native");
    } catch (e: any) {
      if (e?.name !== "AbortError") toast({ variant: "destructive", title: "Couldn't open the share sheet" });
    }
  };
  const whatsapp = () => {
    window.open(whatsappUrl({ title: `${hackathon.title} - hackathon on CONTRIVE8 HackRadar`, url }), "_blank", "noopener,noreferrer");
    void recordHackathonEvent(hackathon.id, "share", "whatsapp");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size={size} aria-label="Share this hackathon" onClick={(e) => e.stopPropagation()}>
          <Share2 className="h-4 w-4" />
          {size === "sm" && <span className="ml-1.5">Share</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onSelect={copy}>{copied ? <Check className="mr-2 h-4 w-4" /> : <Link2 className="mr-2 h-4 w-4" />}Copy link</DropdownMenuItem>
        {canNative && <DropdownMenuItem onSelect={native}><Share2 className="mr-2 h-4 w-4" />Share…</DropdownMenuItem>}
        <DropdownMenuItem onSelect={whatsapp}><MessageCircle className="mr-2 h-4 w-4" />WhatsApp</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
