import { useEffect, useState } from "react";
import { Users, Search, Ban, ShieldCheck, ShieldOff, Eye, FileText, UserCheck } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UserContentViewer } from "@/components/admin/UserContentViewer";
import { UserProfileDrawer } from "@/components/admin/UserProfileDrawer";
import { PrivilegeDialog } from "@/components/admin/PrivilegeDialog";
import { ExportCsvButton } from "@/components/admin/ExportCsvButton";
import { ConfirmDialog, EmptyBlock, ErrorBlock, LoadingBlock, PageHeader, PaginationBar } from "@/components/admin/AdminUI";
import { useAuth } from "@/contexts/AuthContext";
import { useAdminUsers, useBanUser, useSetUserRole } from "@/hooks/useAdmin";
import { BASE_ROLES, PAGE_SIZE, baseRoleOf, primaryRole } from "@/lib/adminUtils";
import type { AdminUserRow, AppRoleName } from "@/lib/adminApi";

const roleColors: Record<string, string> = {
  startup: "bg-clay/10 text-clay", mentor: "bg-success/10 text-success", student: "bg-primary/10 text-primary",
  investor: "bg-warning/10 text-warning", innovator: "bg-primary/10 text-primary", admin: "bg-destructive/10 text-destructive",
};

type Dialog =
  | { kind: "ban"; user: AdminUserRow }
  | { kind: "unban"; user: AdminUserRow }
  | { kind: "role"; user: AdminUserRow; role: AppRoleName }
  | { kind: "make-admin"; user: AdminUserRow }
  | { kind: "remove-admin"; user: AdminUserRow }
  | null;

function initials(name: string | null) {
  return (name || "?").split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
}

export default function UserManagement() {
  const { user: me } = useAuth();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [status, setStatus] = useState("all");
  const [offset, setOffset] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [content, setContent] = useState<{ id: string; name: string } | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);

  // wait for a pause in typing before asking the database
  useEffect(() => { const t = setTimeout(() => { setSearch(searchInput); setOffset(0); }, 350); return () => clearTimeout(t); }, [searchInput]);

  const { data, isLoading, isFetching, error, refetch } = useAdminUsers({ search, role, status, limit: PAGE_SIZE, offset });
  const setUserRole = useSetUserRole();
  const ban = useBanUser();
  const busy = setUserRole.isPending || ban.isPending;
  const close = () => setDialog(null);

  const rows = data?.rows ?? [];
  const filtersActive = !!search || role !== "all" || status !== "all";

  const confirm = (reason: string) => {
    if (!dialog) return;
    const u = dialog.user;
    const done = { onSuccess: close };
    if (dialog.kind === "ban") ban.mutate({ userId: u.id, banned: true, reason }, done);
    else if (dialog.kind === "unban") ban.mutate({ userId: u.id, banned: false, reason: reason || undefined }, done);
    else if (dialog.kind === "role") setUserRole.mutate({ userId: u.id, role: dialog.role, reason: reason || undefined }, done);
  };

  const dialogProps = (() => {
    if (!dialog) return null;
    const n = dialog.user.full_name || dialog.user.email || "this person";
    const self = dialog.user.id === me?.id;
    switch (dialog.kind) {
      case "ban": return { title: `Suspend ${n}?`, confirmLabel: "Suspend account", destructive: true, requireReason: true, reasonLabel: "Reason for suspending", description: "They will be signed out of new actions, unable to post or message, and told nothing until you restore them. The reason is saved in the activity log." };
      case "unban": return { title: `Restore ${n}?`, confirmLabel: "Restore account", destructive: false, requireReason: false, reasonLabel: "Note", description: "They will be able to use CONTRIVE8 again and are notified." };
      case "role": return { title: `Change ${n} to ${dialog.role}?`, confirmLabel: "Change role", destructive: false, requireReason: self, reasonLabel: "Reason", description: self ? "You are changing your own role, so please write why." : "This replaces their current everyday role. Admin and mentor access are not affected." };
    }
  })();

  return (
    <div className="space-y-6">
      <PageHeader icon={Users} section="Management" title="User Management" description="Search accounts, change roles, and suspend or restore access. Every change is saved in the activity log."
        actions={<ExportCsvButton dataset="users" filters={{ q: search, role, status }} />} />

      <Card className="border-border/50">
        <CardContent className="p-4 flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden />
            <Input aria-label="Search users" placeholder="Search by name, @username or email" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} className="pl-9" />
          </div>
          <Select value={role} onValueChange={(v) => { setRole(v); setOffset(0); }}>
            <SelectTrigger className="lg:w-44" aria-label="Filter by role"><SelectValue placeholder="Role" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All roles</SelectItem>
              {[...BASE_ROLES, "mentor", "admin"].map((r) => <SelectItem key={r} value={r} className="capitalize">{r}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(v) => { setStatus(v); setOffset(0); }}>
            <SelectTrigger className="lg:w-44" aria-label="Filter by status"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="banned">Suspended</SelectItem>
            </SelectContent>
          </Select>
          {filtersActive && <Button variant="ghost" onClick={() => { setSearchInput(""); setSearch(""); setRole("all"); setStatus("all"); setOffset(0); }}>Clear</Button>}
        </CardContent>
      </Card>

      {error ? <ErrorBlock error={error} onRetry={() => void refetch()} />
        : isLoading ? <LoadingBlock rows={6} label="Loading users" />
        : rows.length === 0 ? <EmptyBlock icon={Users} title={filtersActive ? "No one matches these filters" : "No users yet"} hint={filtersActive ? "Try a different search or clear the filters." : undefined} />
        : (
          <div className={isFetching ? "opacity-70 transition-opacity" : ""}>
            <ul className="space-y-3">
              {rows.map((u) => {
                const isMe = u.id === me?.id;
                const isAdmin = u.roles.includes("admin");
                const isMentor = u.roles.includes("mentor");
                const shown = primaryRole(u.roles);
                return (
                  <li key={u.id}>
                    <Card className={`border-border/50 ${u.is_banned ? "bg-destructive/5" : ""}`}>
                      <CardContent className="p-4 flex flex-col xl:flex-row xl:items-center gap-4">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <Avatar className="h-11 w-11 shrink-0"><AvatarImage src={u.avatar_url || undefined} /><AvatarFallback>{initials(u.full_name)}</AvatarFallback></Avatar>
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{u.full_name || "Unnamed"}{isMe && <span className="text-xs text-muted-foreground font-normal"> (you)</span>}</p>
                            <p className="text-sm text-muted-foreground truncate">{u.email || (u.username ? `@${u.username}` : "No email on file")}</p>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                              <Badge className={`${roleColors[shown] ?? ""} border-0 capitalize`}>{shown}</Badge>
                              {isMentor && !isAdmin && <Badge variant="outline" className="capitalize">{baseRoleOf(u.roles)}</Badge>}
                              {u.is_banned && <Badge variant="destructive">Suspended</Badge>}
                              <span className="text-xs text-muted-foreground">Joined {formatDistanceToNow(new Date(u.created_at), { addSuffix: true })}</span>
                            </div>
                            {u.is_banned && u.ban_reason && <p className="text-xs text-destructive mt-1 break-words">Reason: {u.ban_reason}</p>}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 xl:justify-end">
                          <Button size="sm" variant="outline" onClick={() => setProfileId(u.id)}><Eye className="h-4 w-4 mr-1.5" />Profile</Button>
                          <Button size="sm" variant="outline" onClick={() => setContent({ id: u.id, name: u.full_name || "this user" })}><FileText className="h-4 w-4 mr-1.5" />Content</Button>
                          {isMentor ? (
                            <Badge variant="outline" className="gap-1" title="Mentors are approved from Mentor Approvals"><UserCheck className="h-3 w-3" />Mentor</Badge>
                          ) : (
                            <Select value={baseRoleOf(u.roles)} onValueChange={(v) => v !== baseRoleOf(u.roles) && setDialog({ kind: "role", user: u, role: v as AppRoleName })}>
                              <SelectTrigger className="w-36 h-9" aria-label={`Role for ${u.full_name || "user"}`}><SelectValue /></SelectTrigger>
                              <SelectContent>{BASE_ROLES.map((r) => <SelectItem key={r} value={r} className="capitalize">{r}</SelectItem>)}</SelectContent>
                            </Select>
                          )}
                          {isAdmin ? (
                            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "remove-admin", user: u })}><ShieldOff className="h-4 w-4 mr-1.5" />{isMe ? "Step down" : "Remove admin"}</Button>
                          ) : (
                            <Button size="sm" variant="outline" disabled={u.is_banned} title={u.is_banned ? "Restore the account first" : undefined} onClick={() => setDialog({ kind: "make-admin", user: u })}><ShieldCheck className="h-4 w-4 mr-1.5" />Make admin</Button>
                          )}
                          {u.is_banned ? (
                            <Button size="sm" onClick={() => setDialog({ kind: "unban", user: u })}>Restore</Button>
                          ) : (
                            <Button size="sm" variant="destructive" disabled={isMe || isAdmin} title={isMe ? "You cannot suspend yourself" : isAdmin ? "Remove admin access first" : undefined} onClick={() => setDialog({ kind: "ban", user: u })}><Ban className="h-4 w-4 mr-1.5" />Suspend</Button>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
            <PaginationBar total={data?.total ?? 0} offset={offset} size={PAGE_SIZE} shown={rows.length} onPage={setOffset} disabled={isFetching} />
          </div>
        )}

      {(dialog?.kind === "make-admin" || dialog?.kind === "remove-admin") && (
        <PrivilegeDialog action={dialog.kind === "make-admin" ? "grant" : "revoke"} target={{ id: dialog.user.id, name: dialog.user.full_name, username: dialog.user.username }} onClose={close} />
      )}
      {dialog && dialogProps && dialog.kind !== "make-admin" && dialog.kind !== "remove-admin" && (
        <ConfirmDialog open onOpenChange={(o) => !o && close()} busy={busy} onConfirm={confirm} {...dialogProps} />
      )}
      {content && <UserContentViewer userId={content.id} userName={content.name} open onOpenChange={(o) => !o && setContent(null)} />}
      {profileId && <UserProfileDrawer userId={profileId} open onOpenChange={(o) => !o && setProfileId(null)} />}
    </div>
  );
}
