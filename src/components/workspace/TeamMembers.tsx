import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Link } from "react-router-dom";
import { Loader2, LogOut, Mail, Search, Send, Trash2, UserPlus, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { PersonAvatar, RoleBadge } from "@/components/workspace/TeamBits";
import { useInviteSearch, useWorkspaceTeam } from "@/hooks/useWorkspaceTeam";
import { ROLES, ROLE_META, parseInvitees, personName, type TeamMember, type WorkspaceRole } from "@/lib/teamWorkspace";
import type { IdeaWorkspace } from "@/hooks/useIdeaWorkspace";

type Team = ReturnType<typeof useWorkspaceTeam>;

interface Props {
  workspace: IdeaWorkspace;
  team: Team;
  currentUserId: string | undefined;
  isAdmin: boolean;
  isOwner: boolean;
  archived: boolean;
  /** an admin, or an editor when the workspace lets editors invite */
  canInvite: boolean;
  onLeft?: () => void;
}

const STATUS_BADGE: Record<string, string> = {
  pending: "bg-warning/10 text-warning border-warning/30",
  accepted: "bg-success/10 text-success border-success/30",
  declined: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

export function TeamMembers({ workspace, team, currentUserId, isAdmin, isOwner, archived, canInvite, onLeft }: Props) {
  const [text, setText] = useState("");
  const [role, setRole] = useState<WorkspaceRole>("editor");
  const [results, setResults] = useState<{ identifier: string; ok: boolean; error?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [connQuery, setConnQuery] = useState("");
  const [connRole, setConnRole] = useState<WorkspaceRole>("editor");
  const [toRemove, setToRemove] = useState<TeamMember | null>(null);
  const suggestions = useInviteSearch(workspace.id, text, canInvite && !archived);
  const members = team.members.data ?? [];
  const invitations = team.invitations.data ?? [];
  const pending = invitations.filter((i) => i.status === "pending");
  const history = invitations.filter((i) => i.status !== "pending");
  const cq = connQuery.trim().toLowerCase();
  const shownConnections = (team.connections.data ?? []).filter((c) => !cq || personName(c).toLowerCase().includes(cq) || (c.username ?? "").toLowerCase().includes(cq));
  const inviteRoles = ROLES.filter((r) => r !== "admin" || isAdmin);

  const send = async () => {
    const people = parseInvitees(text, role);
    if (!people.length || busy) return;
    setBusy(true);
    const out: typeof results = [];
    for (const p of people) {
      try { await team.invite.mutateAsync({ identifier: p.identifier, role: p.role }); out.push({ identifier: p.identifier, ok: true }); }
      catch (e) { out.push({ identifier: p.identifier, ok: false, error: (e as Error).message }); }
    }
    setBusy(false);
    setResults(out.filter((o) => !o.ok));
    if (out.every((o) => o.ok)) setText("");
    else setText(out.filter((o) => !o.ok).map((o) => o.identifier).join(", "));
  };

  const confirmRemove = async () => {
    if (!toRemove) return;
    const self = toRemove.user_id === currentUserId;
    try { await team.removeMember.mutateAsync(toRemove.user_id); if (self) onLeft?.(); } catch { /* the toast already says why */ }
    setToRemove(null);
  };

  return (
    <div className="space-y-6">
      {canInvite && (
        <Card className="bg-card/80 border-border/50">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2"><UserPlus className="h-5 w-5 text-primary" /> Invite teammates</CardTitle>
            <CardDescription>Use their CONTRIVER username or e-mail. Several people can be separated by commas. They choose to accept or decline.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {archived ? (
              <p className="text-sm text-muted-foreground">This workspace is archived. Restore it to invite people.</p>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="flex-1 relative">
                    <Label htmlFor="invite-identifier" className="sr-only">Username or e-mail</Label>
                    <Input id="invite-identifier" placeholder="@username or name@example.com" value={text} onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void send(); } }} autoComplete="off" />
                    {(suggestions.data?.length ?? 0) > 0 && (
                      <ul className="absolute z-20 mt-1 w-full rounded-lg border bg-popover shadow-md max-h-56 overflow-auto" role="listbox" aria-label="People you can invite">
                        {suggestions.data!.map((p) => (
                          <li key={p.id}>
                            <button type="button" role="option" aria-selected={false} className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent outline-none"
                              onClick={() => setText(`@${p.username}`)}>
                              <PersonAvatar person={p} className="h-6 w-6" />
                              <span className="font-medium">{personName(p)}</span>
                              {p.username && <span className="text-muted-foreground">@{p.username}</span>}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <Select value={role} onValueChange={(v) => setRole(v as WorkspaceRole)}>
                    <SelectTrigger className="sm:w-36" aria-label="Role for the invited people"><SelectValue /></SelectTrigger>
                    <SelectContent>{inviteRoles.map((r) => <SelectItem key={r} value={r}>{ROLE_META[r].label}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button onClick={send} disabled={busy || parseInvitees(text).length === 0}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Send className="h-4 w-4 mr-2" />} Invite
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{ROLE_META[role].description}.</p>
                {results.length > 0 && (
                  <ul className="text-sm text-destructive space-y-0.5" role="alert">
                    {results.map((r) => <li key={r.identifier}><strong>{r.identifier}</strong>: {r.error}</li>)}
                  </ul>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}


      {canInvite && !archived && (
        <Card className="bg-card/80 border-border/50" data-testid="connections-card">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2"><Users className="h-5 w-5 text-primary" /> Your connections</CardTitle>
            <CardDescription>Invite a connection (they accept or decline){isAdmin ? ", or add them straight into the team" : ""}. Pick their role first.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input aria-label="Search your connections" placeholder="Search your connections" className="pl-8" value={connQuery} onChange={(e) => setConnQuery(e.target.value)} />
              </div>
              <Select value={connRole} onValueChange={(v) => setConnRole(v as WorkspaceRole)}>
                <SelectTrigger className="sm:w-36" aria-label="Role for the person you pick"><SelectValue /></SelectTrigger>
                <SelectContent>{inviteRoles.map((r) => <SelectItem key={r} value={r}>{ROLE_META[r].label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {team.connections.isLoading ? <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading your connections…</p>
              : team.connections.isError ? <p className="text-sm text-destructive" role="alert">Couldn't load your connections. <button className="underline" onClick={() => team.connections.refetch()}>Try again</button></p>
              : (team.connections.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">Everyone you are connected with is already here, or you have no connections yet. <Link to="/dashboard/network" className="underline">Find people in My Network</Link>, or invite by username above.</p>
              ) : shownConnections.length === 0 ? <p className="text-sm text-muted-foreground">No connection matches “{connQuery}”.</p>
              : (
                <ul className="space-y-2 max-h-80 overflow-auto" aria-label="Your connections">
                  {shownConnections.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-3 p-2.5 rounded-lg bg-secondary/30" data-testid="connection-row">
                      <PersonAvatar person={c} />
                      <div className="flex-1 min-w-[140px]"><p className="text-sm font-medium">{personName(c)}</p><p className="text-xs text-muted-foreground line-clamp-1">{c.headline ?? (c.username ? `@${c.username}` : "")}</p></div>
                      {c.invited ? <Badge variant="outline" className={STATUS_BADGE.pending}>Invited</Badge> : (
                        <div className="flex gap-2">
                          <Button size="sm" variant="outline" disabled={team.inviteConnection.isPending || team.addMember.isPending} aria-label={`Invite ${personName(c)}`}
                            onClick={() => team.inviteConnection.mutate({ userId: c.id, role: connRole })}><Send className="h-3.5 w-3.5 mr-1.5" /> Invite</Button>
                          {isAdmin && <Button size="sm" disabled={team.inviteConnection.isPending || team.addMember.isPending} aria-label={`Add ${personName(c)} now`}
                            onClick={() => team.addMember.mutate({ userId: c.id, role: connRole })}><UserPlus className="h-3.5 w-3.5 mr-1.5" /> Add now</Button>}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
          </CardContent>
        </Card>
      )}

      <Card className="bg-card/80 border-border/50">
        <CardHeader>
          <CardTitle className="text-lg">Members ({members.length})</CardTitle>
          <CardDescription>Everyone here works on the same workspace. Removing someone ends their access at once and keeps everyone's work.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {team.members.isLoading ? <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Loading the team…</p>
            : team.members.isError ? <p className="text-sm text-destructive" role="alert">Couldn't load the team. <button className="underline" onClick={() => team.members.refetch()}>Try again</button></p>
            : members.map((m) => {
              const self = m.user_id === currentUserId;
              const canChangeRole = isAdmin && !archived && !m.is_owner;
              const canRemove = isAdmin && !m.is_owner && !self && !archived;
              const canLeave = self && !m.is_owner;
              return (
                <div key={m.user_id} className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-secondary/30" data-testid="member-row">
                  <PersonAvatar person={m} className="h-10 w-10" />
                  <div className="flex-1 min-w-[140px]">
                    <div className="text-sm font-medium flex items-center gap-2 flex-wrap">{personName(m)}{self && <Badge variant="secondary" className="text-[10px]">You</Badge>}</div>
                    <p className="text-xs text-muted-foreground">
                      {m.username ? `@${m.username} · ` : ""}{m.open_tasks} open · {m.done_tasks} done
                      {m.last_active ? ` · active ${formatDistanceToNow(new Date(m.last_active), { addSuffix: true })}` : ""}
                    </p>
                  </div>
                  {canChangeRole ? (
                    <Select value={m.role} onValueChange={(v) => team.setRole.mutate({ userId: m.user_id, role: v as WorkspaceRole })} disabled={team.setRole.isPending}>
                      <SelectTrigger className="w-32 h-8 text-xs" aria-label={`Role of ${personName(m)}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{ROLES.map((r) => <SelectItem key={r} value={r}>{ROLE_META[r].label}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : <RoleBadge role={m.role} owner={m.is_owner} />}
                  {canRemove && (
                    <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setToRemove(m)} aria-label={`Remove ${personName(m)}`}>
                      <Trash2 className="h-4 w-4 sm:mr-1.5" /><span className="hidden sm:inline">Remove</span>
                    </Button>
                  )}
                  {canLeave && (
                    <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setToRemove(m)}>
                      <LogOut className="h-4 w-4 mr-1.5" /> Leave
                    </Button>
                  )}
                </div>
              );
            })}
        </CardContent>
      </Card>

      {isAdmin && invitations.length > 0 && (
        <Card className="bg-card/80 border-border/50">
          <CardHeader>
            <CardTitle className="text-lg flex items-center gap-2"><Mail className="h-5 w-5 text-primary" /> Invitations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {pending.length === 0 ? <p className="text-sm text-muted-foreground">No invitations are waiting for an answer.</p> : (
              <div className="space-y-2">
                {pending.map((i) => (
                  <div key={i.id} className="flex flex-wrap items-center gap-3 p-3 rounded-lg bg-secondary/30" data-testid="pending-invitation">
                    <PersonAvatar person={i} />
                    <div className="flex-1 min-w-[140px]"><p className="text-sm font-medium">{personName(i)}</p><p className="text-xs text-muted-foreground">{i.username ? `@${i.username} · ` : ""}invited {formatDistanceToNow(new Date(i.created_at), { addSuffix: true })} by {i.invited_by_name ?? "someone"}</p></div>
                    <RoleBadge role={i.role} />
                    <Badge variant="outline" className={STATUS_BADGE.pending}>Pending</Badge>
                    <Button variant="ghost" size="sm" onClick={() => team.cancelInvitation.mutate(i.id)} disabled={team.cancelInvitation.isPending} aria-label={`Cancel the invitation for ${personName(i)}`}><X className="h-4 w-4 mr-1" /> Cancel</Button>
                  </div>
                ))}
              </div>
            )}
            {history.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Earlier invitations ({history.length})</summary>
                <ul className="mt-2 space-y-1.5">
                  {history.map((i) => (
                    <li key={i.id} className="flex items-center gap-2 text-xs"><span className="font-medium">{personName(i)}</span><RoleBadge role={i.role} />
                      <Badge variant="outline" className={STATUS_BADGE[i.status]}>{i.status}</Badge>
                      <span className="text-muted-foreground">{formatDistanceToNow(new Date(i.responded_at ?? i.created_at), { addSuffix: true })}</span></li>
                  ))}
                </ul>
              </details>
            )}
          </CardContent>
        </Card>
      )}

      <AlertDialog open={!!toRemove} onOpenChange={(o) => { if (!o && !team.removeMember.isPending) setToRemove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{toRemove?.user_id === currentUserId ? "Leave this workspace?" : `Remove ${toRemove ? personName(toRemove) : ""}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {toRemove?.user_id === currentUserId
                ? "You will lose access to this workspace straight away. Your tasks, notes and files stay with the team."
                : "They lose access straight away and are taken off their tasks. Everything they added stays in the workspace for the rest of the team."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={team.removeMember.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void confirmRemove(); }} disabled={team.removeMember.isPending} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {team.removeMember.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : toRemove?.user_id === currentUserId ? "Leave" : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {isOwner && null}
    </div>
  );
}
