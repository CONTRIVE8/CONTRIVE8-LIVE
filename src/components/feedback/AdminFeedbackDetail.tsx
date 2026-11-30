import { useEffect, useRef, useState } from "react";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ErrorBlock } from "@/components/admin/AdminUI";
import { FeedbackIdentity } from "@/components/feedback/FeedbackBits";
import { ReplyList, SubmissionCard } from "@/components/feedback/ConversationView";
import { useAdminFeedbackThread, useReplyToFeedback, useSetFeedbackStatus } from "@/hooks/usePlatformFeedback";
import { LIMITS, STATUSES, newToken, type FeedbackStatus } from "@/lib/platformFeedback";

function ReplyBox({ id, replyCount }: { id: string; replyCount: number }) {
  const send = useReplyToFeedback();
  const [body, setBody] = useState("");
  const token = useRef(newToken());   // kept across failed attempts so a retry can never notify twice; renewed after a success
  const trimmed = body.trim();
  const tooLong = body.length > LIMITS.reply;
  return (
    <form
      className="space-y-2 rounded-lg border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!trimmed || tooLong || send.isPending) return;
        send.mutate({ id, body: trimmed, token: token.current }, { onSuccess: () => { setBody(""); token.current = newToken(); } });
      }}
    >
      <Label htmlFor="fb-reply" className="text-sm font-semibold">{replyCount > 0 ? "Send a follow-up reply" : "Reply to Feedback"}</Label>
      <Textarea id="fb-reply" rows={4} value={body} onChange={(e) => setBody(e.target.value)} disabled={send.isPending} placeholder="Write a reply. The person is notified in CONTRIVE8 and can read it in My Feedback." aria-describedby="fb-reply-help" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="fb-reply-help" className={tooLong ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{body.length}/{LIMITS.reply}. In-app notification only; no email or push is sent.</p>
        <Button type="submit" disabled={!trimmed || tooLong || send.isPending}>
          {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Send className="mr-2 h-4 w-4" aria-hidden />}Send Reply
        </Button>
      </div>
      {send.isError && <p role="alert" className="text-sm text-destructive">{send.error instanceof Error ? send.error.message : "Could not send the reply"}. Your text is still here; try again.</p>}
    </form>
  );
}

/** Slide-over with the full submission, the reply history, the status control and the reply form. */
export function AdminFeedbackDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useAdminFeedbackThread(id);
  const setStatus = useSetFeedbackStatus();
  const [status, setLocal] = useState<FeedbackStatus | "">("");
  useEffect(() => { setLocal(q.data?.feedback.status ?? ""); }, [q.data?.feedback.status, id]);
  const f = q.data?.feedback;
  return (
    <Sheet open={!!id} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader className="text-left">
          <SheetTitle>Feedback details</SheetTitle>
          <SheetDescription>Everything the person sent, the conversation so far, and your actions.</SheetDescription>
        </SheetHeader>
        <div className="mt-5 space-y-5">
          {q.isLoading ? <div aria-busy="true" className="space-y-3"><Skeleton className="h-12 w-2/3" /><Skeleton className="h-56 w-full rounded-lg" /></div>
            : q.isError ? <ErrorBlock error={q.error} onRetry={() => q.refetch()} />
            : f && q.data && (
              <>
                {f.person && <FeedbackIdentity person={f.person} role={f.role} />}
                <SubmissionCard f={f} />
                <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
                  <div className="min-w-48 flex-1 space-y-1">
                    <Label htmlFor="fb-status">Status</Label>
                    <Select value={status} onValueChange={(v) => { setLocal(v as FeedbackStatus); setStatus.mutate({ id: f.id, status: v }, { onError: () => setLocal(f.status) }); }} disabled={setStatus.isPending}>
                      <SelectTrigger id="fb-status"><SelectValue /></SelectTrigger>
                      <SelectContent>{STATUSES.map((s) => <SelectItem key={s.key} value={s.key}>{s.label}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <p className="pb-2 text-xs text-muted-foreground">Changing the status does not send a message.</p>
                </div>
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Conversation ({q.data.replies.length} {q.data.replies.length === 1 ? "reply" : "replies"})</h3>
                  {q.data.replies.length === 0 ? <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">No reply yet.</p> : <ReplyList replies={q.data.replies} />}
                </div>
                <ReplyBox id={f.id} replyCount={q.data.replies.length} />
              </>
            )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
