import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Flag, Loader2, MessageSquare, Pencil, Reply, Trash2 } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PersonLink } from "@/components/profile/PersonLink";
import { useAuth } from "@/contexts/AuthContext";
import { useLearningComments, type LearningComment } from "@/hooks/useLearning";
import { useToast } from "@/hooks/use-toast";

const initials = (n?: string | null) => (n ? n.split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2) : "U");
const MAX = 2000;

function Composer({ placeholder, onSubmit, busy, onCancel, initial = "", cta = "Post" }: { placeholder: string; onSubmit: (text: string) => void; busy: boolean; onCancel?: () => void; initial?: string; cta?: string }) {
  const [text, setText] = useState(initial);
  const empty = text.trim().length === 0;
  return (
    <div className="space-y-2">
      <Textarea value={text} onChange={(e) => setText(e.target.value.slice(0, MAX))} placeholder={placeholder} rows={2} aria-label={placeholder} />
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">{text.length}/{MAX}</span>
        <div className="flex gap-2">
          {onCancel && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
          <Button size="sm" disabled={empty || busy} onClick={() => { onSubmit(text); if (!initial) setText(""); }}>{busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{cta}</Button>
        </div>
      </div>
    </div>
  );
}

function CommentRow({ c, hook, isReply = false, canModerate }: { c: LearningComment; hook: ReturnType<typeof useLearningComments>; isReply?: boolean; canModerate: boolean }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [mode, setMode] = useState<"view" | "reply" | "edit">("view");
  const mine = user?.id === c.user_id;
  const a = c.author;
  return (
    <div className="flex gap-3">
      {a ? <PersonLink person={a} label><Avatar className={isReply ? "h-7 w-7" : "h-9 w-9"}><AvatarImage src={a.avatar_url ?? undefined} alt="" /><AvatarFallback>{initials(a.full_name)}</AvatarFallback></Avatar></PersonLink>
        : <Avatar className="h-9 w-9"><AvatarFallback>U</AvatarFallback></Avatar>}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          {a ? <PersonLink person={a} className="font-medium hover:text-primary">{a.full_name || a.username}</PersonLink> : <span className="font-medium">Someone</span>}
          {a?.username && <PersonLink person={a} className="text-xs text-muted-foreground hover:text-primary">@{a.username}</PersonLink>}
          <span className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</span>
        </div>
        {mode === "edit" ? (
          <Composer placeholder="Edit your comment" initial={c.content} cta="Save" busy={hook.edit.isPending} onCancel={() => setMode("view")}
            onSubmit={(t) => hook.edit.mutate({ commentId: c.id, content: t }, { onSuccess: () => setMode("view") })} />
        ) : <p className="whitespace-pre-wrap break-words text-sm">{c.content}</p>}
        {mode === "view" && user && (
          <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
            {!isReply && <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setMode("reply")}><Reply className="mr-1 h-3 w-3" />Reply</Button>}
            {mine && <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setMode("edit")}><Pencil className="mr-1 h-3 w-3" />Edit</Button>}
            {(mine || canModerate) && <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => { if (window.confirm("Delete this comment?")) hook.remove.mutate(c.id); }}><Trash2 className="mr-1 h-3 w-3" />Delete</Button>}
            {!mine && <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => hook.report.mutate({ commentId: c.id, reason: "inappropriate" }, { onSuccess: () => toast({ title: "Thanks, we'll take a look" }) })}><Flag className="mr-1 h-3 w-3" />Report</Button>}
          </div>
        )}
        {mode === "reply" && (
          <Composer placeholder={`Reply to ${a?.full_name || "this comment"}`} busy={hook.add.isPending} onCancel={() => setMode("view")}
            onSubmit={(t) => hook.add.mutate({ content: t, parentId: c.id }, { onSuccess: () => setMode("view") })} />
        )}
        {c.replies.length > 0 && <div className="mt-3 space-y-3 border-l border-border/60 pl-4">{c.replies.map((r) => <CommentRow key={r.id} c={r} hook={hook} isReply canModerate={canModerate} />)}</div>}
      </div>
    </div>
  );
}

export function CommentsSection({ contentId, allowed, isAdmin }: { contentId: string; allowed: boolean; isAdmin?: boolean }) {
  const { user } = useAuth();
  const hook = useLearningComments(contentId, true);
  if (!allowed) return <section aria-label="Comments" className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Comments are turned off for this content.</section>;
  return (
    <section aria-label="Comments" className="space-y-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><MessageSquare className="h-5 w-5" />Comments{hook.data ? ` (${hook.data.reduce((n, c) => n + 1 + c.replies.length, 0)})` : ""}</h2>
      {user ? <Composer placeholder="Add a comment…" busy={hook.add.isPending} onSubmit={(t) => hook.add.mutate({ content: t })} />
        : <p className="text-sm text-muted-foreground">Sign in to join the conversation.</p>}
      {hook.isLoading ? <p className="text-sm text-muted-foreground">Loading comments…</p>
        : hook.isError ? <p className="text-sm text-destructive">Couldn't load comments.</p>
        : !hook.data?.length ? <p className="text-sm text-muted-foreground">No comments yet. Start the conversation.</p>
        : <div className="space-y-5">{hook.data.map((c) => <CommentRow key={c.id} c={c} hook={hook} canModerate={!!isAdmin} />)}</div>}
    </section>
  );
}
