import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Loader2, LogOut, Plus, Search, UserMinus, UserPlus, Users, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { searchPeople, useHackathonTeams, type HackTeam, type TeamMember } from "@/hooks/useHackTeams";
import { TEAM_STATUS_LABEL, teamStatus } from "@/lib/hackradarRules";

const initials = (n: string | null | undefined) => (n || "U").split(" ").map((x) => x[0]).join("").toUpperCase().slice(0, 2);
const csv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function Person({ p, role }: { p: TeamMember["profile"]; role?: string | null }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <Avatar className="h-7 w-7"><AvatarImage src={p?.avatar_url || undefined} /><AvatarFallback className="text-[10px]">{initials(p?.full_name)}</AvatarFallback></Avatar>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium leading-tight">{p?.full_name || "CONTRIVE8 member"}</p>
        {role && <p className="truncate text-[11px] text-muted-foreground capitalize">{role}</p>}
      </div>
    </div>
  );
}

function CreateTeamDialog({ open, onOpenChange, hackathonId, defaultMax, pending, onCreate }: {
  open: boolean; onOpenChange: (o: boolean) => void; hackathonId: string; defaultMax: number; pending: boolean;
  onCreate: (args: Record<string, unknown>) => Promise<unknown>;
}) {
  const [name, setName] = useState(""); const [pitch, setPitch] = useState(""); const [roles, setRoles] = useState(""); const [skills, setSkills] = useState(""); const [size, setSize] = useState(String(defaultMax));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a team</DialogTitle>
          <DialogDescription>You become the owner. Others can apply, or you can invite people you know.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label className="text-xs" htmlFor="tm-name">Team name</Label><Input id="tm-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Team Aurora" /></div>
          <div><Label className="text-xs" htmlFor="tm-pitch">Description</Label><Textarea id="tm-pitch" value={pitch} onChange={(e) => setPitch(e.target.value)} maxLength={1000} placeholder="What you want to build and how you work" /></div>
          <div><Label className="text-xs" htmlFor="tm-roles">Roles needed (comma-separated)</Label><Input id="tm-roles" value={roles} onChange={(e) => setRoles(e.target.value)} placeholder="Designer, Backend" /></div>
          <div><Label className="text-xs" htmlFor="tm-skills">Required skills (comma-separated)</Label><Input id="tm-skills" value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="React, Python" /></div>
          <div><Label className="text-xs" htmlFor="tm-size">Team size (2-10)</Label><Input id="tm-size" type="number" min={2} max={10} value={size} onChange={(e) => setSize(e.target.value)} className="w-24" /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            disabled={name.trim().length < 2 || pending}
            onClick={async () => {
              try {
                await onCreate({ _hackathon: hackathonId, _name: name.trim(), _pitch: pitch.trim() || null, _looking_for: csv(roles), _required_skills: csv(skills), _max_size: Math.min(10, Math.max(2, Number(size) || defaultMax)) });
                onOpenChange(false); setName(""); setPitch(""); setRoles(""); setSkills("");
              } catch { /* the hook already showed why */ }
            }}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create team"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ApplyDialog({ team, onClose, pending, onApply }: { team: HackTeam | null; onClose: () => void; pending: boolean; onApply: (args: Record<string, unknown>) => Promise<unknown> }) {
  const [message, setMessage] = useState(""); const [role, setRole] = useState("");
  return (
    <Dialog open={!!team} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Apply to {team?.name}</DialogTitle><DialogDescription>The team owner will see your message and can accept or decline.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div><Label className="text-xs" htmlFor="ap-role">Role you'd take</Label><Input id="ap-role" value={role} onChange={(e) => setRole(e.target.value)} maxLength={40} placeholder="Frontend engineer" /></div>
          <div><Label className="text-xs" htmlFor="ap-msg">Message</Label><Textarea id="ap-msg" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} placeholder="What you bring and why you want to join" /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={pending} onClick={async () => { try { await onApply({ _team: team!.id, _message: message.trim() || null, _role: role.trim() || null }); onClose(); setMessage(""); setRole(""); } catch { /* shown by the hook */ } }}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send application"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InviteDialog({ team, onClose, pending, onInvite, selfId }: { team: HackTeam | null; onClose: () => void; pending: boolean; onInvite: (args: Record<string, unknown>) => Promise<unknown>; selfId?: string }) {
  const [term, setTerm] = useState(""); const [results, setResults] = useState<Awaited<ReturnType<typeof searchPeople>>>([]); const [picked, setPicked] = useState<string | null>(null);
  const [role, setRole] = useState(""); const [message, setMessage] = useState("");
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => { const r = await searchPeople(term, selfId); if (live) setResults(r); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [term, selfId]);
  const taken = new Set(team?.members.map((m) => m.user_id));
  return (
    <Dialog open={!!team} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Invite to {team?.name}</DialogTitle><DialogDescription>Search by name or username. They will be notified and can accept or decline.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search people" className="pl-9" value={term} onChange={(e) => { setTerm(e.target.value); setPicked(null); }} placeholder="Search people…" /></div>
          <div className="max-h-48 space-y-1 overflow-auto">
            {results.filter((p) => !taken.has(p.id)).map((p) => (
              <button key={p.id} type="button" onClick={() => setPicked(p.id)} className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left ${picked === p.id ? "border-primary bg-primary/5" : "border-border/50 hover:border-primary/40"}`}>
                <Person p={p} role={p.headline} />{picked === p.id && <Check className="h-4 w-4 text-primary" />}
              </button>
            ))}
            {term.trim().length >= 2 && !results.length && <p className="px-1 text-sm text-muted-foreground">No one found.</p>}
          </div>
          <div><Label className="text-xs" htmlFor="iv-role">Role (optional)</Label><Input id="iv-role" value={role} onChange={(e) => setRole(e.target.value)} maxLength={40} /></div>
          <div><Label className="text-xs" htmlFor="iv-msg">Message (optional)</Label><Textarea id="iv-msg" value={message} onChange={(e) => setMessage(e.target.value)} maxLength={500} /></div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!picked || pending} onClick={async () => { try { await onInvite({ _team: team!.id, _invitee: picked, _message: message.trim() || null, _role: role.trim() || null }); onClose(); setTerm(""); setPicked(null); } catch { /* shown by the hook */ } }}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send invitation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Team formation for one hackathon: create, invite, apply, accept / reject, members, leave, remove, open / closed.
 * Everything that changes membership goes through database functions that check who is asking; this panel only asks.
 */
export default function TeamsPanel({ hackathonId, teamSizeMax, over }: { hackathonId: string; teamSizeMax?: number | null; over?: boolean }) {
  const { user } = useAuth();
  const t = useHackathonTeams(hackathonId);
  const [createOpen, setCreateOpen] = useState(false);
  const [applyTo, setApplyTo] = useState<HackTeam | null>(null);
  const [inviteTo, setInviteTo] = useState<HackTeam | null>(null);
  const teams = t.data.data?.teams || [];
  const apps = t.data.data?.applications || [];
  const invites = (t.data.data?.invites || []).filter((i) => user && i.invitee_id === user.id);
  const defaultMax = Math.min(10, Math.max(2, teamSizeMax || 4));

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2"><Users className="h-5 w-5 text-primary" />Teams</CardTitle>
        {user && !t.myTeam && !over && <Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Create team</Button>}
      </CardHeader>
      <CardContent className="space-y-4">
        {!user && (
          <p className="text-sm text-muted-foreground"><Link to="/auth" className="font-medium text-primary hover:underline">Sign in</Link> to create a team, apply to one, or accept an invitation.</p>
        )}

        {invites.length > 0 && (
          <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
            <p className="text-sm font-medium">You have {invites.length === 1 ? "an invitation" : `${invites.length} invitations`}</p>
            {invites.map((i) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">Join <strong>{i.team_name || "a team"}</strong>{i.role ? ` as ${i.role}` : ""}{i.message ? ` - "${i.message}"` : ""}</span>
                <span className="flex gap-2">
                  <Button size="sm" disabled={t.respondInvite.isPending} onClick={() => t.respondInvite.mutate({ _invite: i.id, _accept: true })}>Accept</Button>
                  <Button size="sm" variant="outline" disabled={t.respondInvite.isPending} onClick={() => t.respondInvite.mutate({ _invite: i.id, _accept: false })}>Decline</Button>
                </span>
              </div>
            ))}
          </div>
        )}

        {t.data.isLoading && <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {t.data.isError && <p className="text-sm text-destructive">Couldn't load teams. <button className="underline" onClick={() => t.data.refetch()}>Retry</button></p>}
        {!t.data.isLoading && !t.data.isError && !teams.length && (
          <p className="text-sm text-muted-foreground">{over ? "This hackathon is over." : "No teams yet. Be the first to create one."}</p>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {teams.map((team) => {
            const status = teamStatus(team, team.members.length);
            const mine = !!user && team.owner_id === user.id;
            const member = !!user && team.members.some((m) => m.user_id === user.id);
            const pendingApps = apps.filter((a) => a.team_id === team.id);
            const myApp = user ? pendingApps.find((a) => a.applicant_id === user.id) : undefined;
            return (
              <div key={team.id} className="space-y-3 rounded-md border border-border/60 p-4" data-testid="team-card">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><h4 className="truncate font-semibold">{team.name}</h4><p className="text-xs text-muted-foreground">{team.members.length} / {team.max_size} members</p></div>
                  <Badge variant={status === "looking" ? "default" : "secondary"}>{TEAM_STATUS_LABEL[status]}</Badge>
                </div>
                {team.pitch && <p className="text-sm text-muted-foreground">{team.pitch}</p>}
                {(team.looking_for.length > 0 || team.required_skills.length > 0) && (
                  <div className="flex flex-wrap gap-1.5">
                    {team.looking_for.map((r) => <Badge key={`r-${r}`} variant="outline" className="text-[10px]">Needs {r}</Badge>)}
                    {team.required_skills.map((s) => <Badge key={`s-${s}`} variant="secondary" className="text-[10px]">{s}</Badge>)}
                  </div>
                )}
                <div className="space-y-2">
                  {team.members.map((m) => (
                    <div key={m.user_id} className="flex items-center justify-between gap-2">
                      <Person p={m.profile} role={m.user_id === team.owner_id ? "owner" : m.role} />
                      {mine && m.user_id !== team.owner_id && (
                        <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Remove ${m.profile?.full_name || "member"}`} disabled={t.removeMember.isPending} onClick={() => t.removeMember.mutate({ _team: team.id, _user: m.user_id })}><UserMinus className="h-4 w-4" /></Button>
                      )}
                    </div>
                  ))}
                </div>

                {mine && pendingApps.length > 0 && (
                  <div className="space-y-2 rounded-lg bg-secondary/40 p-2">
                    <p className="text-xs font-medium">Applications</p>
                    {pendingApps.map((a) => (
                      <div key={a.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <Person p={a.applicant} role={a.role} />
                          <span className="flex gap-1">
                            <Button size="icon" className="h-7 w-7" aria-label="Accept application" disabled={t.respondApplication.isPending || status !== "looking"} onClick={() => t.respondApplication.mutate({ _app: a.id, _accept: true })}><Check className="h-4 w-4" /></Button>
                            <Button size="icon" variant="outline" className="h-7 w-7" aria-label="Reject application" disabled={t.respondApplication.isPending} onClick={() => t.respondApplication.mutate({ _app: a.id, _accept: false })}><X className="h-4 w-4" /></Button>
                          </span>
                        </div>
                        {a.message && <p className="pl-9 text-xs text-muted-foreground">{a.message}</p>}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {user && !member && !t.myTeam && status === "looking" && !over && !myApp && (
                    <Button size="sm" onClick={() => setApplyTo(team)}>Apply to join</Button>
                  )}
                  {myApp && <Button size="sm" variant="outline" disabled={t.withdrawApplication.isPending} onClick={() => t.withdrawApplication.mutate({ _app: myApp.id })}>Applied · Withdraw</Button>}
                  {mine && status === "looking" && <Button size="sm" variant="outline" onClick={() => setInviteTo(team)}><UserPlus className="mr-1.5 h-4 w-4" />Invite</Button>}
                  {mine && <Button size="sm" variant="ghost" disabled={t.setOpen.isPending} onClick={() => t.setOpen.mutate({ teamId: team.id, open: !team.is_open })}>{team.is_open ? "Close team" : "Reopen team"}</Button>}
                  {mine && <Button size="sm" variant="ghost" className="text-destructive" disabled={t.deleteTeam.isPending} onClick={() => { if (window.confirm(`Delete "${team.name}"? Its members and applications are removed.`)) t.deleteTeam.mutate(team.id); }}>Delete</Button>}
                  {member && !mine && <Button size="sm" variant="ghost" disabled={t.leaveTeam.isPending} onClick={() => t.leaveTeam.mutate({ _team: team.id })}><LogOut className="mr-1.5 h-4 w-4" />Leave</Button>}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>

      <CreateTeamDialog open={createOpen} onOpenChange={setCreateOpen} hackathonId={hackathonId} defaultMax={defaultMax} pending={t.createTeam.isPending} onCreate={(a) => t.createTeam.mutateAsync(a)} />
      <ApplyDialog team={applyTo} onClose={() => setApplyTo(null)} pending={t.applyToTeam.isPending} onApply={(a) => t.applyToTeam.mutateAsync(a)} />
      <InviteDialog team={inviteTo} onClose={() => setInviteTo(null)} pending={t.inviteToTeam.isPending} selfId={user?.id} onInvite={(a) => t.inviteToTeam.mutateAsync(a)} />
    </Card>
  );
}
