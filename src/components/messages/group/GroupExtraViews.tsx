import { Fragment, useEffect, useState } from "react";
import { Loader2, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import {
  ListedMessage, useConversationSearch, useDeleteOwnAttachment, useGroupEvents, useGroupMembers, useGroupStorage,
  useProfilesByIds, useStarredMessages,
} from "@/hooks/useGroup";
import { UNSEND_WINDOW_MS } from "@/hooks/useMessages";
import { describeEvent } from "@/lib/groupRules";
import { formatFileSize, messagePreview } from "@/lib/messageAttachments";
import { ConfirmDialog } from "./GroupDialogs";
import { ViewHeader, when } from "./GroupShared";

const Spinner = () => <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
const Failed = ({ retry }: { retry: () => void }) => (
  <p className="text-center text-sm text-destructive py-10">Couldn't load this. <button className="underline" onClick={retry}>Retry</button></p>
);

function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const lower = text.toLowerCase();
  const t = term.toLowerCase();
  const parts: React.ReactNode[] = [];
  let i = 0;
  for (;;) {
    const at = lower.indexOf(t, i);
    if (at === -1) { parts.push(text.slice(i)); break; }
    parts.push(text.slice(i, at), <mark key={at} className="bg-primary/30 text-foreground rounded px-0.5">{text.slice(at, at + t.length)}</mark>);
    i = at + t.length;
  }
  return <>{parts.map((p, idx) => <Fragment key={idx}>{p}</Fragment>)}</>;
}

function MessageList({ rows, onPick, term = "" }: { rows: ListedMessage[]; onPick: (id: string) => void; term?: string }) {
  const { data: people } = useProfilesByIds(rows.map((r) => r.sender_id));
  return (
    <ul className="divide-y divide-border">
      {rows.map((m) => (
        <li key={m.id}>
          <button type="button" onClick={() => onPick(m.id)} className="w-full text-left px-4 py-3 hover:bg-muted/50">
            <p className="text-xs text-muted-foreground">{people?.get(m.sender_id)?.full_name || "Someone"} · {when(m.created_at)}</p>
            <p className="text-sm mt-0.5 line-clamp-3 break-words"><Highlight text={messagePreview({ ...m, is_deleted: false })} term={term} /></p>
          </button>
        </li>
      ))}
    </ul>
  );
}

// ------------------------------------------------------------------ starred
export function StarredMessagesView({ conversationId, onBack, onPick }: { conversationId: string; onBack: () => void; onPick: (id: string) => void }) {
  const q = useStarredMessages(conversationId);
  return (
    <div className="flex flex-col h-full min-h-0">
      <ViewHeader title="Starred messages" onBack={onBack} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        {q.isLoading ? <Spinner /> : q.isError ? <Failed retry={() => q.refetch()} /> : (q.data ?? []).length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-10 px-6">No starred messages yet. Open a message's ⋮ menu and choose Star to bookmark it. Stars are private to you.</p>
        ) : <MessageList rows={q.data ?? []} onPick={onPick} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- search
export function ConversationSearchView({ conversationId, onBack, onPick }: { conversationId: string; onBack: () => void; onPick: (id: string) => void }) {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const q = useConversationSearch(conversationId, term);
  return (
    <div className="flex flex-col h-full min-h-0">
      <ViewHeader title="Search messages" onBack={onBack} />
      <div className="px-3 py-2 border-b border-border relative">
        <Search className="absolute left-6 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input autoFocus className="pl-9" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search this conversation" aria-label="Search messages" />
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {term.length < 2 ? (
          <p className="text-center text-sm text-muted-foreground py-10">Type at least 2 letters</p>
        ) : q.isLoading ? <Spinner /> : q.isError ? <Failed retry={() => q.refetch()} /> : (q.data ?? []).length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-10">No messages match “{term}”</p>
        ) : <MessageList rows={q.data ?? []} onPick={onPick} term={term} />}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- activity
export function GroupActivityView({ conversationId, onBack }: { conversationId: string; onBack: () => void }) {
  const q = useGroupEvents(conversationId, true);
  const events = q.data ?? [];
  const ids = events.flatMap((e) => [e.actor_id, e.target_user_id].filter((x): x is string => !!x));
  const { data: people } = useProfilesByIds(ids);
  const nameOf = (id: string | null) => (id ? people?.get(id)?.full_name || "Someone" : "Someone");
  return (
    <div className="flex flex-col h-full min-h-0">
      <ViewHeader title="Group activity" onBack={onBack} />
      <p className="px-4 py-2 text-xs text-muted-foreground border-b border-border">Only group admins can see this history.</p>
      <div className="flex-1 min-h-0 overflow-y-auto">
        {q.isLoading ? <Spinner /> : q.isError ? <Failed retry={() => q.refetch()} /> : events.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-10">Nothing has changed yet</p>
        ) : (
          <ul className="divide-y divide-border">
            {events.map((e) => (
              <li key={e.id} className="px-4 py-3">
                <p className="text-sm">{describeEvent(e, nameOf)}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{when(e.created_at)}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ storage
const KIND_LABEL: Record<string, string> = { image: "Photos", video: "Videos", file: "Documents" };

export function GroupStorageView({ conversationId, onBack }: { conversationId: string; onBack: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const q = useGroupStorage(conversationId);
  const del = useDeleteOwnAttachment(conversationId);
  const { members } = useGroupMembers(conversationId);
  const [confirming, setConfirming] = useState<ListedMessage | null>(null);
  const nameOf = (id: string) => members.find((m) => m.user_id === id)?.profile?.full_name || "Someone";

  const usage = q.data?.usage ?? [];
  const total = usage.reduce((n, u) => n + Number(u.bytes), 0);

  return (
    <div className="flex flex-col h-full min-h-0">
      <ViewHeader title="Manage storage" onBack={onBack} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        {q.isLoading ? <Spinner /> : q.isError ? <Failed retry={() => q.refetch()} /> : (
          <>
            <div className="px-4 py-5 text-center">
              <p className="text-3xl font-semibold">{formatFileSize(total) || "0 B"}</p>
              <p className="text-xs text-muted-foreground mt-1">Estimate - adds up the file sizes recorded when files were sent. Files you've cleared from your view are still counted if others can see them.</p>
            </div>
            <ul className="divide-y divide-border border-y border-border">
              {usage.length === 0 && <li className="px-4 py-3 text-sm text-muted-foreground">No files shared yet</li>}
              {usage.map((u) => (
                <li key={u.kind} className="flex items-center justify-between px-4 py-3 text-sm">
                  <span>{KIND_LABEL[u.kind] ?? u.kind} <span className="text-muted-foreground">({u.items})</span></span>
                  <span className="font-medium">{formatFileSize(Number(u.bytes))}</span>
                </li>
              ))}
            </ul>
            <h3 className="px-4 pt-5 pb-2 text-sm font-semibold">Largest files</h3>
            <ul className="divide-y divide-border">
              {(q.data?.largest ?? []).map((f) => {
                const mine = f.sender_id === user?.id;
                const eligible = mine && Date.now() - new Date(f.created_at).getTime() <= UNSEND_WINDOW_MS;
                return (
                  <li key={f.id} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">{f.attachment_name || KIND_LABEL[f.attachment_type ?? ""] || "File"}</p>
                      <p className="text-xs text-muted-foreground truncate">{formatFileSize(f.attachment_size ?? 0)} · {mine ? "You" : nameOf(f.sender_id)} · {when(f.created_at)}</p>
                      {!eligible && <p className="text-[11px] text-muted-foreground">{mine ? "Too old to delete for everyone" : "Only the sender can delete this"}</p>}
                    </div>
                    {eligible && (
                      <Button variant="ghost" size="icon" aria-label={`Delete ${f.attachment_name || "file"} for everyone`} onClick={() => setConfirming(f)}>
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      <ConfirmDialog
        open={!!confirming} onOpenChange={(o) => !o && setConfirming(null)} destructive confirmLabel="Delete for everyone"
        title="Delete this file?"
        description="The message is replaced with “This message was deleted” for everyone, and the file is removed. This can't be undone."
        onConfirm={async () => {
          if (!confirming) return;
          await del.mutateAsync({ messageId: confirming.id, path: confirming.attachment_url });
          toast({ title: "File deleted" });
        }}
      />
    </div>
  );
}
