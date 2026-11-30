import { useRef, useState } from "react";
import {
  BellOff, Bell, Camera, ChevronRight, Download, Eraser, FileText, Flag, Image as ImageIcon, LogOut, Pencil, Search,
  Settings2, Star, Users, History, HardDrive, Loader2,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { Conversation } from "@/hooks/useMessages";
import {
  ListedMessage, MediaTab, useGroupDetails, useGroupMedia, useGroupMediaCounts, useGroupMembers, useGroupStorage,
  useMemberPrefs, useSignedUrls,
} from "@/hooks/useGroup";
import {
  canEditGroupInfo, canManagePermissions, canViewActivity, isMuted, muteLabel, buildChatExport,
} from "@/lib/groupRules";
import { formatFileSize } from "@/lib/messageAttachments";
import { ConfirmDialog, EditGroupDialog, MuteDialog, ReportGroupDialog } from "./GroupDialogs";
import { GroupMembersView } from "./GroupMembersView";
import { GroupMediaView, MediaThumb, MediaViewerDialog } from "./GroupMediaView";
import { ConversationSearchView, GroupActivityView, GroupStorageView, StarredMessagesView } from "./GroupExtraViews";
import { ViewHeader } from "./GroupShared";

export type GroupView = "info" | "members" | "media" | "storage" | "activity" | "starred" | "search";

const errText = (e: unknown) => (e instanceof Error ? e.message : "Please try again.");

function Row({ icon: Icon, label, value, onClick, destructive, disabled }: {
  icon: React.ComponentType<{ className?: string }>; label: string; value?: React.ReactNode; onClick?: () => void; destructive?: boolean; disabled?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`w-full flex items-center gap-4 px-4 py-3.5 text-left hover:bg-muted/50 disabled:opacity-50 ${destructive ? "text-destructive" : ""}`}>
      <Icon className="h-5 w-5 shrink-0" />
      <span className="flex-1 text-sm font-medium">{label}</span>
      {value != null && <span className="text-xs text-muted-foreground">{value}</span>}
      {onClick && !destructive && <ChevronRight className="h-4 w-4 text-muted-foreground" />}
    </button>
  );
}

const Section = ({ children, title }: { children: React.ReactNode; title?: string }) => (
  <section className="border-t border-border">
    {title && <h3 className="px-4 pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>}
    {children}
  </section>
);

interface GroupInfoPanelProps {
  conversation: Conversation;
  initialView?: GroupView;
  onBack: () => void;
  onExited: () => void;
  /** Close the panel and scroll the chat to this message. */
  onJumpToMessage: (messageId: string) => void;
}

export function GroupInfoPanel({ conversation, initialView = "info", onBack, onExited, onJumpToMessage }: GroupInfoPanelProps) {
  const { user } = useAuth();
  const { toast } = useToast();
  const id = conversation.id;
  const [view, setView] = useState<GroupView>(initialView);
  const [mediaTab, setMediaTab] = useState<MediaTab>("media");
  const [dialog, setDialog] = useState<null | "edit" | "mute" | "exit" | "clear" | "export" | "report">(null);
  const [viewing, setViewing] = useState<ListedMessage | null>(null);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const { members, myRole, leaveGroup } = useGroupMembers(id);
  const { updateGroup, uploadAvatar } = useGroupDetails(id);
  const { prefs, clearChat } = useMemberPrefs(id);
  const { data: counts } = useGroupMediaCounts(id);
  const { data: storage } = useGroupStorage(id);
  const recent = useGroupMedia(id, "media");
  const recentItems = (recent.data?.pages[0]?.rows ?? []).slice(0, 8);
  const { data: urls } = useSignedUrls(recentItems.flatMap((r) => (r.attachment_url ? [r.attachment_url] : [])));
  const { data: viewerUrls } = useSignedUrls(viewing?.attachment_url ? [viewing.attachment_url] : []);

  const me = { id: user?.id ?? "", role: myRole };
  const isAdmin = myRole === "admin";
  const canEdit = canEditGroupInfo(me, conversation.members_can_edit_info);
  const totalBytes = (storage?.usage ?? []).reduce((n, u) => n + Number(u.bytes), 0);
  const name = conversation.name || "Group";

  const pickAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try { await uploadAvatar.mutateAsync(file); toast({ title: "Group photo updated" }); }
    catch (err) { toast({ variant: "destructive", title: "Couldn't update the photo", description: errText(err) }); }
  };

  const setFlag = async (patch: { only_admins_can_send?: boolean; members_can_edit_info?: boolean }) => {
    try { await updateGroup.mutateAsync(patch); toast({ title: "Group permissions updated" }); }
    catch (err) { toast({ variant: "destructive", title: "Couldn't change that", description: errText(err) }); }
  };

  // Only exports what this user can already see (row-level security decides), as plain text.
  const exportChat = async () => {
    setExporting(true);
    try {
      const all: (ListedMessage & { is_deleted: boolean })[] = [];
      for (let from = 0; ; from += 500) {
        const { data, error } = await supabase
          .from("messages")
          .select("id, created_at, sender_id, content, attachment_url, attachment_type, attachment_name, attachment_size, is_deleted")
          .eq("conversation_id", id).order("created_at", { ascending: true }).order("id", { ascending: true }).range(from, from + 499);
        if (error) throw error;
        all.push(...((data ?? []) as (ListedMessage & { is_deleted: boolean })[]));
        if (!data || data.length < 500) break;
      }
      const nameOf = (uid: string) => members.find((m) => m.user_id === uid)?.profile?.full_name || "Former member";
      const text = buildChatExport(all, nameOf, { title: name });
      const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${name.replace(/[^a-z0-9]+/gi, "_")}-chat.txt`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Chat exported", description: `${all.filter((m) => !m.is_deleted).length} messages saved.` });
    } finally { setExporting(false); }
  };

  const jump = (messageId: string) => onJumpToMessage(messageId);

  // ------------------------------------------------------------ sub-views
  if (view === "members") return <GroupMembersView conversationId={id} ownerId={conversation.created_by} onBack={() => setView("info")} onOpenActivity={() => setView("activity")} />;
  if (view === "media") return <GroupMediaView conversationId={id} initialTab={mediaTab} onBack={() => setView("info")} />;
  if (view === "storage") return <GroupStorageView conversationId={id} onBack={() => setView("info")} />;
  if (view === "activity") return <GroupActivityView conversationId={id} onBack={() => setView(initialView === "activity" ? "info" : "members")} />;
  if (view === "starred") return <StarredMessagesView conversationId={id} onBack={() => setView("info")} onPick={jump} />;
  if (view === "search") return <ConversationSearchView conversationId={id} onBack={() => setView("info")} onPick={jump} />;

  // ------------------------------------------------------------- main view
  return (
    <div className="flex flex-col h-full min-h-0 bg-background">
      <ViewHeader title="Group info" onBack={onBack} />
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="flex flex-col items-center px-4 pt-6 pb-4 text-center">
          <div className="relative">
            <Avatar className="h-28 w-28">
              <AvatarImage src={conversation.avatar_url || undefined} alt={name} />
              <AvatarFallback className="bg-primary/10 text-primary"><Users className="h-12 w-12" /></AvatarFallback>
            </Avatar>
            {canEdit && (
              <>
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={pickAvatar} aria-hidden="true" tabIndex={-1} />
                <button type="button" aria-label="Change group photo" onClick={() => fileRef.current?.click()} disabled={uploadAvatar.isPending}
                  className="absolute bottom-0 right-0 rounded-full bg-primary p-2 text-primary-foreground shadow disabled:opacity-60">
                  {uploadAvatar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                </button>
              </>
            )}
          </div>
          <h1 className="mt-3 text-xl font-semibold break-words max-w-full">{name}</h1>
          <button type="button" onClick={() => setView("members")} className="mt-0.5 text-sm text-muted-foreground hover:underline">
            Group · {members.length} {members.length === 1 ? "member" : "members"}
          </button>
          {conversation.description ? (
            <p className="mt-3 text-sm text-foreground/80 whitespace-pre-wrap break-words max-w-md">{conversation.description}</p>
          ) : canEdit ? (
            <button type="button" className="mt-3 text-sm text-primary hover:underline" onClick={() => setDialog("edit")}>Add group description</button>
          ) : null}
          {canEdit && (
            <button type="button" onClick={() => setDialog("edit")} className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs hover:bg-muted">
              <Pencil className="h-3 w-3" /> Edit name and description
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 px-4 pb-4">
          {[
            { icon: Search, label: "Search", on: () => setView("search") },
            { icon: isMuted(prefs.muted_until) ? BellOff : Bell, label: isMuted(prefs.muted_until) ? "Muted" : "Notifications", on: () => setDialog("mute") },
            { icon: ImageIcon, label: "Media", on: () => { setMediaTab("media"); setView("media"); } },
          ].map((a) => (
            <button key={a.label} type="button" onClick={a.on} className="flex flex-col items-center gap-1.5 rounded-md border border-border py-3 text-xs font-medium hover:bg-muted/50">
              <a.icon className="h-5 w-5 text-primary" />{a.label}
            </button>
          ))}
        </div>

        <Section>
          <div className="flex items-center justify-between px-4 pt-4">
            <h3 className="text-sm font-semibold">Media, links and docs</h3>
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => setView("media")}>
              {counts ? counts.media + counts.links + counts.docs : "…"} <ChevronRight className="inline h-3 w-3" />
            </button>
          </div>
          {recentItems.length === 0 ? (
            <p className="px-4 py-4 text-xs text-muted-foreground">Photos and videos shared in this group appear here.</p>
          ) : (
            <div className="flex gap-1.5 overflow-x-auto px-4 py-3">
              {recentItems.map((r) => (
                <MediaThumb key={r.id} item={r} url={r.attachment_url ? urls?.get(r.attachment_url) : undefined} onOpen={() => setViewing(r)} className="h-20 w-20 shrink-0" />
              ))}
            </div>
          )}
          <div className="flex gap-2 px-4 pb-3 text-xs">
            {([["links", "Links", counts?.links], ["docs", "Docs", counts?.docs]] as const).map(([t, l, n]) => (
              <button key={t} type="button" onClick={() => { setMediaTab(t); setView("media"); }} className="rounded-full border border-border px-3 py-1 hover:bg-muted">{l}{n != null ? ` (${n})` : ""}</button>
            ))}
          </div>
          <Row icon={HardDrive} label="Manage storage" value={storage ? `~${formatFileSize(totalBytes) || "0 B"}` : undefined} onClick={() => setView("storage")} />
        </Section>

        <Section title={`${members.length} ${members.length === 1 ? "member" : "members"}`}>
          <ul>
            {members.slice(0, 5).map((m) => (
              <li key={m.user_id} className="flex items-center gap-3 px-4 py-2">
                <Avatar className="h-8 w-8"><AvatarImage src={m.profile?.avatar_url || undefined} /><AvatarFallback>{(m.profile?.full_name || "U")[0].toUpperCase()}</AvatarFallback></Avatar>
                <span className="flex-1 text-sm truncate">{m.user_id === user?.id ? "You" : m.profile?.full_name || "User"}</span>
                {m.role === "admin" && <span className="text-[10px] text-muted-foreground">{m.user_id === conversation.created_by ? "Group owner" : "Group admin"}</span>}
              </li>
            ))}
          </ul>
          <Row icon={Users} label={members.length > 5 ? `View all ${members.length}` : "Manage members"} onClick={() => setView("members")} />
        </Section>

        <Section title="Settings">
          <Row icon={isMuted(prefs.muted_until) ? BellOff : Bell} label="Notifications" value={muteLabel(prefs.muted_until)} onClick={() => setDialog("mute")} />
          <Row icon={Star} label="Starred messages" onClick={() => setView("starred")} />
          <Row icon={Search} label="Search in conversation" onClick={() => setView("search")} />
          <Row icon={Download} label="Export chat" onClick={() => setDialog("export")} />
          <Row icon={Eraser} label="Clear chat" onClick={() => setDialog("clear")} />
        </Section>

        {isAdmin && (
          <Section title="Admin settings">
            <label className="flex items-center gap-4 px-4 py-3.5">
              <Settings2 className="h-5 w-5 shrink-0" />
              <span className="flex-1"><span className="block text-sm font-medium">Members can edit group info</span><span className="block text-xs text-muted-foreground">Name, description and photo</span></span>
              <Switch checked={conversation.members_can_edit_info} disabled={!canManagePermissions(me) || updateGroup.isPending}
                onCheckedChange={(v) => setFlag({ members_can_edit_info: v })} aria-label="Members can edit group info" />
            </label>
            <label className="flex items-center gap-4 px-4 py-3.5">
              <FileText className="h-5 w-5 shrink-0" />
              <span className="flex-1"><span className="block text-sm font-medium">Only admins can send messages</span><span className="block text-xs text-muted-foreground">Everyone else can read but not post</span></span>
              <Switch checked={conversation.only_admins_can_send} disabled={!canManagePermissions(me) || updateGroup.isPending}
                onCheckedChange={(v) => setFlag({ only_admins_can_send: v })} aria-label="Only admins can send messages" />
            </label>
            <Row icon={Users} label="Manage members and admins" onClick={() => setView("members")} />
            {canViewActivity(me) && <Row icon={History} label="Review group activity" onClick={() => setView("activity")} />}
          </Section>
        )}

        <Section>
          <Row icon={Flag} label="Report group" destructive onClick={() => setDialog("report")} />
          <Row icon={LogOut} label="Exit group" destructive onClick={() => setDialog("exit")} />
        </Section>
        <div className="h-6" />
      </div>

      <EditGroupDialog open={dialog === "edit"} onOpenChange={(o) => !o && setDialog(null)} conversationId={id} name={name} description={conversation.description} />
      <MuteDialog open={dialog === "mute"} onOpenChange={(o) => !o && setDialog(null)} conversationId={id} />
      <ReportGroupDialog open={dialog === "report"} onOpenChange={(o) => !o && setDialog(null)} conversationId={id} />
      <MediaViewerDialog item={viewing} url={viewing?.attachment_url ? viewerUrls?.get(viewing.attachment_url) : undefined} onClose={() => setViewing(null)} />

      <ConfirmDialog
        open={dialog === "clear"} onOpenChange={(o) => !o && setDialog(null)} confirmLabel="Clear chat" destructive
        title="Clear this chat?"
        description={<>This clears the chat <strong>from your view only</strong>. Other members keep all their messages, and you stay in the group. New messages will still arrive.</>}
        onConfirm={async () => { await clearChat.mutateAsync(); toast({ title: "Chat cleared" }); }}
      />
      <ConfirmDialog
        open={dialog === "export"} onOpenChange={(o) => !o && setDialog(null)} confirmLabel={exporting ? "Exporting…" : "Export"}
        title="Export this chat?"
        description="Saves the messages you can see as a text file. Attachments are listed by name only, and messages that were deleted are left out."
        onConfirm={exportChat}
      />
      <ConfirmDialog
        open={dialog === "exit"} onOpenChange={(o) => !o && setDialog(null)} confirmLabel="Exit group" destructive
        title={`Exit “${name}”?`}
        description={<>You'll stop receiving messages and lose access to the group's future messages. Earlier messages stay with the group.{isAdmin && " If you're the last admin, another member will be made an admin."}</>}
        onConfirm={async () => { await leaveGroup.mutateAsync(); toast({ title: "You left the group" }); onExited(); }}
      />
    </div>
  );
}
