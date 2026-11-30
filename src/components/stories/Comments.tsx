import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Pencil, Send, Trash2 } from "lucide-react";
import { formatDistanceToNowStrict } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useAddStoryComment, useDeleteStoryComment, useEditStoryComment, useStoryComments, useStoryReplies, type StoryComment } from "@/hooks/useStories";
import { PersonAvatar, QueryState } from "@/components/mentor/MentorUi";
import { ReportButton } from "@/components/stories/StoryActions";
import { profilePath } from "@/lib/profileRules";

function Composer({ placeholder, submitLabel, initial = "", busy, onSubmit, onCancel, autoFocus }: { placeholder: string; submitLabel: string; initial?: string; busy: boolean; onSubmit: (t: string) => void; onCancel?: () => void; autoFocus?: boolean }) {
  const [text, setText] = useState(initial);
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { onSubmit(text); if (!initial) setText(""); } }}>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={initial ? 3 : 2} maxLength={2000} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus} />
      <div className="flex items-center justify-end gap-2">
        {onCancel && <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" size="sm" disabled={!text.trim() || busy}>{busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}{submitLabel}</Button>
      </div>
    </form>
  );
}

function CommentRow({ c, storyId, canReply, level }: { c: StoryComment; storyId: string; canReply: boolean; level: 0 | 1 }) {
  const { user } = useAuth();
  const add = useAddStoryComment(storyId); const edit = useEditStoryComment(storyId); const del = useDeleteStoryComment(storyId);
  const [replying, setReplying] = useState(false); const [editing, setEditing] = useState(false); const [showReplies, setShowReplies] = useState(false); const [confirm, setConfirm] = useState(false);
  const replies = useStoryReplies(storyId, c.id, level === 0 && showReplies);
  const profile = c.is_mine ? "/dashboard/profile" : profilePath({ id: c.user_id, username: c.author.username });
  return (
    <li className="flex gap-3">
      <Link to={profile} aria-label={`Open ${c.author.name}'s profile`}><PersonAvatar person={{ name: c.author.name, avatar_url: c.author.avatar_url }} className={level ? "h-7 w-7" : "h-9 w-9"} /></Link>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="rounded-md bg-secondary/40 px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <Link to={profile} className="truncate text-sm font-medium hover:underline">{c.author.name}</Link>
            {c.is_story_author && <Badge variant="secondary" className="h-5 bg-primary/15 px-1.5 text-[10px] text-primary">Author</Badge>}
            <time className="text-xs text-muted-foreground" dateTime={c.created_at} title={new Date(c.created_at).toLocaleString()}>{formatDistanceToNowStrict(new Date(c.created_at), { addSuffix: true })}{c.edited_at ? " · edited" : ""}</time>
          </div>
          {editing
            ? <div className="mt-2"><Composer placeholder="Edit your comment" submitLabel="Save" initial={c.content} busy={edit.isPending} autoFocus onCancel={() => setEditing(false)} onSubmit={(t) => edit.mutate({ id: c.id, content: t }, { onSuccess: () => setEditing(false) })} /></div>
            : <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{c.content}</p>}
        </div>
        {!editing && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {canReply && level === 0 && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setReplying((v) => !v)}>Reply</Button>}
            {c.is_mine && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setEditing(true)} aria-label="Edit your comment"><Pencil className="mr-1 h-3 w-3" />Edit</Button>}
            {c.is_mine && (confirm
              ? <span className="flex items-center gap-1">Delete{c.reply_count ? ` with ${c.reply_count} repl${c.reply_count === 1 ? "y" : "ies"}` : ""}?
                  <Button type="button" variant="destructive" size="sm" className="h-7 px-2 text-xs" disabled={del.isPending} onClick={() => del.mutate({ id: c.id, replies: c.reply_count })}>Delete</Button>
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setConfirm(false)}>Keep</Button></span>
              : <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs hover:text-destructive" onClick={() => setConfirm(true)} aria-label="Delete your comment"><Trash2 className="mr-1 h-3 w-3" />Delete</Button>)}
            {!c.is_mine && <ReportButton type="comment" id={c.id} />}
            {level === 0 && c.reply_count > 0 && <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-primary" onClick={() => setShowReplies((v) => !v)}>{showReplies ? "Hide replies" : `View ${c.reply_count} repl${c.reply_count === 1 ? "y" : "ies"}`}</Button>}
          </div>
        )}
        {replying && <Composer placeholder={`Reply to ${c.author.name}`} submitLabel="Reply" busy={add.isPending} autoFocus onCancel={() => setReplying(false)} onSubmit={(t) => add.mutate({ content: t, parentId: c.id }, { onSuccess: () => { setReplying(false); setShowReplies(true); } })} />}
        {showReplies && (
          <div className="pt-1">
            {replies.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : replies.isError ? <p className="text-xs text-destructive">Couldn't load the replies. <button className="underline" onClick={() => replies.refetch()}>Retry</button></p>
              : <ul className="space-y-3 border-l pl-3">{(replies.data ?? []).map((r) => <CommentRow key={r.id} c={r} storyId={storyId} canReply={false} level={1} />)}</ul>}
          </div>
        )}
      </div>
    </li>
  );
}

/** The discussion under a story: comments (10 at a time), replies one level deep, edit / delete your own, report others'. */
export function StoryComments({ storyId, count, open }: { storyId: string; count: number; open: boolean }) {
  const q = useStoryComments(storyId); const add = useAddStoryComment(storyId);
  return (
    <section id="comments" className="scroll-mt-20 space-y-4" aria-labelledby="cm-h">
      <h2 id="cm-h" className="font-display text-xl font-semibold">Discussion <span className="text-base font-normal text-muted-foreground">({count})</span></h2>
      {open
        ? <Composer placeholder="Add a thoughtful comment" submitLabel="Post comment" busy={add.isPending} onSubmit={(t) => add.mutate({ content: t })} />
        : <p className="text-sm text-muted-foreground">Comments are open once a story is published.</p>}
      <QueryState query={q} empty={q.items.length === 0} emptyTitle="No comments yet" emptyHint="Be the first to say what this story meant to you." skeletonRows={2}>
        <ul className="space-y-4">{q.items.map((c) => <CommentRow key={c.id} c={c} storyId={storyId} canReply={open} level={0} />)}</ul>
        {q.hasNextPage && <div className="flex justify-center pt-2"><Button variant="outline" size="sm" disabled={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{q.isFetchingNextPage && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Show more comments</Button></div>}
      </QueryState>
    </section>
  );
}
