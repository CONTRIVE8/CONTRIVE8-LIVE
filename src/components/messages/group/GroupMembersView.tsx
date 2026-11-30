import { profilePath } from "@/lib/profileRules";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { History, Loader2, MoreVertical, Search, UserPlus, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { useNavigateToMessage } from "@/hooks/useNavigateToMessage";
import { GroupMember, useGroupMembers } from "@/hooks/useGroup";
import { canAddMembers, canDemote, canEditTags, canPromote, canRemoveMember, canViewActivity } from "@/lib/groupRules";
import { AddMembersDialog, ConfirmDialog, EditTagDialog } from "./GroupDialogs";
import { ViewHeader } from "./GroupShared";

const errText = (e: unknown) => (e instanceof Error ? e.message : "Please try again.");

export function GroupMembersView({
  conversationId, ownerId, onBack, onOpenActivity,
}: { conversationId: string; ownerId: string | null; onBack: () => void; onOpenActivity: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { navigateToMessage } = useNavigateToMessage();
  const { members, myRole, isLoading, addMembers, removeMember, setRole, setTag } = useGroupMembers(conversationId);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<GroupMember | null>(null);
  const [tagging, setTagging] = useState<GroupMember | null>(null);

  const me = { id: user?.id ?? "", role: myRole };

  // You first, then the owner, then admins, then everyone else A-Z.
  const sorted = useMemo(() => {
    const rank = (m: GroupMember) => (m.user_id === user?.id ? 0 : m.user_id === ownerId ? 1 : m.role === "admin" ? 2 : 3);
    return [...members].sort((a, b) =>
      rank(a) - rank(b) || (a.profile?.full_name ?? "").localeCompare(b.profile?.full_name ?? ""));
  }, [members, user?.id, ownerId]);

  const term = q.trim().toLowerCase().replace(/^@/, "");
  const shown = term
    ? sorted.filter((m) => (m.profile?.full_name ?? "").toLowerCase().includes(term) || (m.profile?.username ?? "").toLowerCase().includes(term))
    : sorted;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast({ title: ok }); }
    catch (e) { toast({ variant: "destructive", title: "That didn't work", description: errText(e) }); }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <ViewHeader
        title={`${members.length} ${members.length === 1 ? "member" : "members"}`}
        onBack={onBack}
        right={
          <button type="button" aria-label={searching ? "Close member search" : "Search members"} className="rounded-full p-2 hover:bg-muted"
            onClick={() => { setSearching((s) => !s); setQ(""); }}>
            {searching ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
          </button>
        }
      />
      {searching && (
        <div className="px-3 py-2 border-b border-border">
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or @username" aria-label="Search members" />
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto">
        {canAddMembers(me) && !searching && (
          <button type="button" onClick={() => setAdding(true)} className="w-full flex items-center gap-3 px-4 py-3 hover:bg-muted/50 text-left">
            <span className="h-10 w-10 rounded-full bg-primary/15 text-primary flex items-center justify-center"><UserPlus className="h-5 w-5" /></span>
            <span className="text-sm font-medium">Add members</span>
          </button>
        )}
        {canViewActivity(me) && !searching && (
          <button type="button" onClick={onOpenActivity} className="w-full flex items-center gap-3 px-4 py-3 hover:bg-muted/50 text-left">
            <span className="h-10 w-10 rounded-full bg-muted flex items-center justify-center"><History className="h-5 w-5" /></span>
            <span className="text-sm font-medium">View member changes</span>
          </button>
        )}

        {isLoading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : shown.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-10">No members match “{q}”</p>
        ) : (
          <ul>
            {shown.map((m) => {
              const isMe = m.user_id === user?.id;
              const target = { id: m.user_id, role: m.role };
              const name = m.profile?.full_name || "User";
              const showPromote = canPromote(me, target);
              const showDemote = canDemote(me, target, ownerId) && !isMe;
              const showTag = canEditTags(me);
              const showRemove = canRemoveMember(me, target, ownerId);
              return (
                <li key={m.user_id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/40">
                  <Link to={isMe ? "/dashboard/profile" : profilePath({ id: m.user_id, username: m.profile?.username })} aria-label={`Open ${name}'s profile`}>
                    <Avatar className="h-10 w-10">
                      <AvatarImage src={m.profile?.avatar_url || undefined} />
                      <AvatarFallback>{name[0]?.toUpperCase()}</AvatarFallback>
                    </Avatar>
                  </Link>
                  <div className="flex-1 min-w-0">
                    <Link to={isMe ? "/dashboard/profile" : profilePath({ id: m.user_id, username: m.profile?.username })} className="block text-sm font-medium truncate hover:underline">
                      {isMe ? "You" : name}
                    </Link>
                    <p className="text-xs text-muted-foreground truncate">
                      {m.profile?.username ? `@${m.profile.username}` : m.profile?.headline || ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {m.member_tag && <Badge variant="outline" className="text-[10px]">{m.member_tag}</Badge>}
                    {m.role === "admin" && (
                      <Badge variant="secondary" className="text-[10px]">{m.user_id === ownerId ? "Group owner" : "Group admin"}</Badge>
                    )}
                  </div>
                  {!isMe && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" aria-label={`Actions for ${name}`} className="rounded-full p-1.5 hover:bg-muted"><MoreVertical className="h-4 w-4" /></button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild><Link to={profilePath({ id: m.user_id, username: m.profile?.username })}>View profile</Link></DropdownMenuItem>
                        <DropdownMenuItem onClick={() => navigateToMessage(m.user_id)}>Message {name}</DropdownMenuItem>
                        {(showPromote || showDemote || showTag || showRemove) && <DropdownMenuSeparator />}
                        {showPromote && (
                          <DropdownMenuItem onClick={() => act(() => setRole.mutateAsync({ userId: m.user_id, role: "admin" }), `${name} is now an admin`)}>Make group admin</DropdownMenuItem>
                        )}
                        {showDemote && (
                          <DropdownMenuItem onClick={() => act(() => setRole.mutateAsync({ userId: m.user_id, role: "member" }), `${name} is no longer an admin`)}>Dismiss as admin</DropdownMenuItem>
                        )}
                        {showTag && <DropdownMenuItem onClick={() => setTagging(m)}>Edit member tag</DropdownMenuItem>}
                        {showRemove && (
                          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setRemoving(m)}>Remove from group</DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                  {isMe && myRole === "admin" && canEditTags(me) && (
                    <Button variant="ghost" size="sm" className="text-xs" onClick={() => setTagging(m)}>Tag</Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <AddMembersDialog open={adding} onOpenChange={setAdding} existing={members} onAdd={(ids) => addMembers.mutateAsync(ids).then(() => undefined)} />
      <EditTagDialog open={!!tagging} onOpenChange={(o) => !o && setTagging(null)} member={tagging}
        onSave={async (tag) => { if (tagging) { await setTag.mutateAsync({ userId: tagging.user_id, tag }); toast({ title: tag ? "Tag saved" : "Tag removed" }); } }} />
      <ConfirmDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} destructive confirmLabel="Remove"
        title={`Remove ${removing?.profile?.full_name || "this member"}?`}
        description="They will lose access to the group and its future messages. Earlier messages stay in the group's history."
        onConfirm={async () => { if (removing) { await removeMember.mutateAsync(removing.user_id); toast({ title: "Member removed" }); } }}
      />
    </div>
  );
}
