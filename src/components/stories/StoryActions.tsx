import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Flag, Heart, Link2, Loader2, MessageCircle, Send, Share2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useToast } from "@/hooks/use-toast";
import { useConnections } from "@/hooks/useConnections";
import { REPORT_REASONS, SK, useReportContent, useShareStory, useToggleStoryLike, type StoryCardData } from "@/hooks/useStories";
import { supabase } from "@/integrations/supabase/client";
import { PersonAvatar } from "@/components/mentor/MentorUi";
import { appBaseUrl } from "@/lib/appUrl";
import { friendlyError } from "@/lib/mentorPlatform";
import { storyPath } from "@/lib/stories";
import { emailUrl, linkedinUrl, whatsappUrl, xUrl } from "@/lib/shareLinks";

type Counts = Pick<StoryCardData, "id" | "title" | "is_liked" | "likes_count" | "comments_count" | "shares_count">;

export const storyUrl = (id: string) => appBaseUrl() + storyPath(id);

export function StoryLikeButton({ story }: { story: Pick<StoryCardData, "id" | "is_liked" | "likes_count"> }) {
  const toggle = useToggleStoryLike();
  return (
    <Button type="button" variant="ghost" size="sm" aria-pressed={story.is_liked} aria-label={story.is_liked ? `Unlike this story (${story.likes_count} likes)` : `Like this story (${story.likes_count} likes)`}
      className={story.is_liked ? "text-clay hover:text-clay" : "text-muted-foreground"} onClick={(e) => { e.stopPropagation(); toggle.mutate({ storyId: story.id, liked: story.is_liked }); }}>
      <Heart className={`mr-1.5 h-4 w-4 transition-transform ${story.is_liked ? "scale-110 fill-current" : ""}`} />{story.likes_count}
    </Button>
  );
}

export function StoryCommentLink({ story }: { story: Pick<StoryCardData, "id" | "comments_count"> }) {
  return (
    <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
      <Link to={`${storyPath(story.id)}#comments`} aria-label={`${story.comments_count} comments. Open the discussion`} onClick={(e) => e.stopPropagation()}><MessageCircle className="mr-1.5 h-4 w-4" />{story.comments_count}</Link>
    </Button>
  );
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  try {
    const ta = document.createElement("textarea"); ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); document.body.removeChild(ta); return ok;
  } catch { return false; }
}

/** Share: copy the link, the device's share sheet, a message to a connection, WhatsApp / X / LinkedIn / e-mail. Every link opens the published story (never a draft). */
export function StoryShareButton({ story }: { story: Counts }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={(e) => { e.stopPropagation(); setOpen(true); }} aria-label={`Share this story (${story.shares_count} shares)`}>
        <Share2 className="mr-1.5 h-4 w-4" />{story.shares_count}
      </Button>
      {open && <ShareDialog story={story} onClose={() => setOpen(false)} />}
    </>
  );
}

function ShareDialog({ story, onClose }: { story: Counts; onClose: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const share = useShareStory();
  const { connections } = useConnections();
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState("");
  const [sentTo, setSentTo] = useState<string[]>([]);
  const url = storyUrl(story.id);
  const t = { title: story.title, url };
  const count = (channel: "copy" | "native" | "message") => share.mutate({ storyId: story.id, channel });
  const bump = () => { void qc.invalidateQueries({ queryKey: [SK, "one", story.id] }); };

  const copy = async () => { if (await copyText(url)) { setCopied(true); count("copy"); toast({ title: "Link copied" }); setTimeout(() => setCopied(false), 1800); } else toast({ variant: "destructive", title: "Couldn't copy the link", description: url }); };
  const native = async () => { try { await navigator.share({ title: story.title, url }); count("native"); } catch (e) { if ((e as { name?: string })?.name !== "AbortError") toast({ variant: "destructive", title: "Couldn't open the share sheet" }); } };
  const out = (address: string) => { window.open(address, "_blank", "noopener,noreferrer"); count("native"); };
  const send = useMutation({
    mutationFn: async (to: string) => { const { error } = await (supabase as unknown as { rpc: (f: string, a: object) => Promise<{ error: Error | null }> }).rpc("story_share_to_connection", { _story: story.id, _recipient: to, _message: msg.trim() || null, _link: url }); if (error) throw error; return to; },
    onSuccess: (to) => { setSentTo((s) => [...s, to]); void qc.invalidateQueries({ queryKey: ["conversations"] }); bump(); toast({ title: "Sent", description: "They'll see it in Messages." }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't send", description: friendlyError(e) }),
  });
  const people = connections.filter((c) => c.profile).slice(0, 30);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) { bump(); onClose(); } }}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Share this story</DialogTitle><DialogDescription className="line-clamp-2">{story.title}</DialogDescription></DialogHeader>
        <div className="flex gap-2"><Input readOnly value={url} aria-label="Link to this story" onFocus={(e) => e.currentTarget.select()} /><Button type="button" variant="secondary" onClick={copy}>{copied ? <Check className="mr-1 h-4 w-4" /> : <Link2 className="mr-1 h-4 w-4" />}{copied ? "Copied" : "Copy"}</Button></div>
        <div className="flex flex-wrap gap-2">
          {typeof navigator !== "undefined" && typeof navigator.share === "function" && <Button type="button" variant="outline" size="sm" onClick={native}><Share2 className="mr-1 h-4 w-4" />Share via…</Button>}
          <Button type="button" variant="outline" size="sm" onClick={() => out(whatsappUrl(t))}>WhatsApp</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => out(linkedinUrl(t))}>LinkedIn</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => out(xUrl(t))}>X</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => { count("native"); window.location.href = emailUrl(t); }}>Email</Button>
        </div>
        <div className="space-y-2 border-t pt-3">
          <Label htmlFor="sh-msg">Send to a connection in Messages</Label>
          <Input id="sh-msg" value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={300} placeholder="Add a note (optional)" />
          {people.length === 0 ? <p className="text-sm text-muted-foreground">Connect with people to send them stories directly.</p> : (
            <ul className="max-h-48 space-y-1 overflow-y-auto">
              {people.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg px-1 py-1.5">
                  <span className="flex min-w-0 items-center gap-2"><PersonAvatar person={{ name: c.profile!.full_name || "Member", avatar_url: c.profile!.avatar_url }} className="h-8 w-8" /><span className="truncate text-sm">{c.profile!.full_name || c.profile!.username}</span></span>
                  <Button type="button" size="sm" variant={sentTo.includes(c.profile!.id) ? "ghost" : "outline"} disabled={send.isPending || sentTo.includes(c.profile!.id)} onClick={() => send.mutate(c.profile!.id)}>
                    {sentTo.includes(c.profile!.id) ? <><Check className="mr-1 h-3 w-3" />Sent</> : send.isPending && send.variables === c.profile!.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <><Send className="mr-1 h-3 w-3" />Send</>}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Report a story or a comment to the moderators (the existing Moderation queue). */
export function ReportButton({ type, id, label }: { type: "story" | "comment"; id: string; label?: string }) {
  const [open, setOpen] = useState(false); const [reason, setReason] = useState(REPORT_REASONS[0]); const [details, setDetails] = useState("");
  const report = useReportContent();
  return (
    <>
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" onClick={(e) => { e.stopPropagation(); setOpen(true); }} aria-label={label ?? `Report this ${type}`}><Flag className="mr-1 h-3 w-3" />Report</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Report this {type}</DialogTitle><DialogDescription>Tell the moderators what's wrong. The author isn't told who reported.</DialogDescription></DialogHeader>
          <RadioGroup value={reason} onValueChange={setReason} className="gap-2">
            {REPORT_REASONS.map((r) => <div key={r} className="flex items-center gap-2"><RadioGroupItem value={r} id={`rp-${r}`} /><Label htmlFor={`rp-${r}`} className="font-normal">{r}</Label></div>)}
          </RadioGroup>
          <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} rows={3} placeholder="More details (optional)" aria-label="More details" />
          <DialogFooter><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={report.isPending} onClick={() => report.mutate({ type, id, reason, details }, { onSuccess: () => { setOpen(false); setDetails(""); } })}>{report.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Send report</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
