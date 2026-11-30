import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Plus, Lightbulb, Trash2, Loader2, ArrowRight, Share2, ExternalLink, RefreshCw, Activity, Archive, ArchiveRestore, LogOut, Users, Check, X, Mail } from "lucide-react";
import { useIdeaWorkspaces, useWorkspaceDetail, type IdeaWorkspace } from "@/hooks/useIdeaWorkspace";
import { useMyInvitations, notifyMyOverdueTasks } from "@/hooks/useWorkspaceTeam";
import { useWorkspaceListRealtime } from "@/hooks/useWorkspaceRealtime";
import { useAuth } from "@/contexts/AuthContext";
import { ShareToHubDialog } from "@/components/workspace/ShareToHubDialog";
import { DeleteWorkspaceDialog } from "@/components/workspace/DeleteWorkspaceDialog";
import { AvatarStack, RoleBadge } from "@/components/workspace/TeamBits";
import { IDEA_DOMAINS, STAGE_META, friendlyIdeaError, healthView } from "@/lib/ideasHub";
import { DASHBOARD_TABS, ROLE_META, friendlyTeamError, groupWorkspaces, isDashboardTab, parseInvitees, type DashboardTab, type WorkspaceRole } from "@/lib/teamWorkspace";

/** Loads one workspace's details only while its share dialog is open. */
function ShareFromList({ workspace, onClose }: { workspace: IdeaWorkspace; onClose: () => void }) {
  const { details, share } = useWorkspaceDetail(workspace.id);
  return <ShareToHubDialog open onClose={onClose} workspace={workspace} details={details} share={share} />;
}

const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const EMPTY_FORM = { idea_name: "", one_liner: "", domain: "General", invites: "", role: "editor" as WorkspaceRole };

const EMPTY_TEXT: Record<Exclude<DashboardTab, "invitations">, { title: string; body: string }> = {
  mine: { title: "No workspaces yet", body: "Create your first workspace, or start one from an idea on Ideas Hub." },
  shared: { title: "Nothing shared with you yet", body: "When a teammate invites you and you accept, their workspace shows up here." },
  archived: { title: "No archived workspaces", body: "Archived workspaces keep all their data, are read-only, and can be restored by an admin." },
};

export default function MyIdeas() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab: DashboardTab = isDashboardTab(params.get("tab")) ? (params.get("tab") as DashboardTab) : "mine";
  const { workspaces, isLoading, isError, error, refetch, createWorkspace, deleteWorkspace, setArchived, leaveWorkspace, loadDeletionSummary } = useIdeaWorkspaces();
  const inv = useMyInvitations();
  useWorkspaceListRealtime(user?.id);
  const swept = useRef(false);
  useEffect(() => { if (user && !swept.current) { swept.current = true; void notifyMyOverdueTasks(); } }, [user]);

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [requestId, setRequestId] = useState(newRequestId);
  const [toDelete, setToDelete] = useState<IdeaWorkspace | null>(null);
  const [toShare, setToShare] = useState<IdeaWorkspace | null>(null);
  const [toLeave, setToLeave] = useState<IdeaWorkspace | null>(null);
  const [toArchive, setToArchive] = useState<IdeaWorkspace | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);

  const groups = useMemo(() => groupWorkspaces(workspaces), [workspaces]);
  const counts: Record<DashboardTab, number> = { mine: groups.mine.length, shared: groups.shared.length, invitations: inv.invitations.length, archived: groups.archived.length };
  const setTab = (t: string) => setParams(t === "mine" ? {} : { tab: t }, { replace: true });

  const handleCreate = async () => {
    if (!form.idea_name.trim() || createWorkspace.isPending) return;
    setCreateError(null);
    try {
      const result = await createWorkspace.mutateAsync({
        idea_name: form.idea_name, one_liner: form.one_liner, domain: form.domain, request_id: requestId, invites: parseInvitees(form.invites, form.role),
      });
      setShowCreate(false);
      setForm(EMPTY_FORM);
      setRequestId(newRequestId());
      navigate(`/dashboard/workspace/${result.id}`);
    } catch (e) {
      setCreateError(friendlyTeamError(e, "Couldn't create the workspace."));
    }
  };

  const renderCard = (ws: IdeaWorkspace, i: number) => {
    const stageInfo = STAGE_META[ws.stage] || STAGE_META.idea;
    const health = healthView(ws.health_score);
    const role = ws.my_role ?? "admin";
    const owner = ws.is_owner ?? role === "admin";
    const archived = !!ws.archived_at;
    const last = ws.last_activity_at ?? ws.updated_at;
    return (
      <motion.div key={ws.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.04 }}>
        <Card className="h-full flex flex-col bg-card/80 border-border/50 hover:border-primary/30 transition-all" data-testid="workspace-card">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <CardTitle className="text-lg line-clamp-2">
                <Link to={`/dashboard/workspace/${ws.id}`} className="hover:text-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded">{ws.idea_name}</Link>
              </CardTitle>
              <RoleBadge role={role} owner={owner && (ws.member_count ?? 1) > 1} className="shrink-0" />
            </div>
            {ws.one_liner && <p className="text-sm text-muted-foreground line-clamp-2">{ws.one_liner}</p>}
          </CardHeader>
          <CardContent className="space-y-3 flex-1 flex flex-col">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={stageInfo.color}>{stageInfo.label}</Badge>
              <Badge variant="secondary">{ws.domain}</Badge>
              {archived && <Badge variant="outline" className="gap-1"><Archive className="h-3 w-3" /> Archived</Badge>}
              {ws.source_idea_id && <Badge variant="outline" className="gap-1"><Lightbulb className="h-3 w-3" /> From Ideas Hub</Badge>}
              {ws.published_idea_id && <Badge variant="outline" className="gap-1"><Share2 className="h-3 w-3" /> Shared</Badge>}
            </div>
            <AvatarStack people={ws.members} count={ws.member_count} />
            {!owner && ws.owner_name && <p className="text-xs text-muted-foreground">Owned by {ws.owner_name}</p>}
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-muted-foreground"><span>Progress</span><span>{ws.progress_percent}%</span></div>
              <Progress value={ws.progress_percent} className="h-1.5" aria-label={`${ws.idea_name} progress`} />
            </div>
            <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Activity className="h-3.5 w-3.5" /> Health: <span className="text-foreground">{health.value === "-" ? health.label : `${health.value} - ${health.label}`}</span></p>
            <p className="text-xs text-muted-foreground" title={new Date(last).toLocaleString()}>
              Updated {formatDistanceToNow(new Date(last), { addSuffix: true })}{ws.last_actor ? ` by ${ws.last_actor}` : ""}
              {(ws.my_open_tasks ?? 0) > 0 ? ` · ${ws.my_open_tasks} open task${ws.my_open_tasks === 1 ? "" : "s"} for you` : ""}
            </p>

            {/* always visible - no hover needed on touch screens */}
            <div className="mt-auto pt-2 flex flex-wrap gap-2 border-t border-border/50">
              <Button size="sm" className="gap-1.5" onClick={() => navigate(`/dashboard/workspace/${ws.id}`)}>Open <ArrowRight className="h-3.5 w-3.5" /></Button>
              {owner && !archived && (ws.published_idea_id ? (
                <Button size="sm" variant="outline" className="gap-1.5" asChild><Link to={`/dashboard/ideas/${ws.published_idea_id}`}><ExternalLink className="h-3.5 w-3.5" /> View on Hub</Link></Button>
              ) : (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setToShare(ws)}><Share2 className="h-3.5 w-3.5" /> Share to Ideas Hub</Button>
              ))}
              {role === "admin" && (archived
                ? <Button size="sm" variant="outline" className="gap-1.5" disabled={setArchived.isPending} onClick={() => setArchived.mutate({ id: ws.id, archived: false })}><ArchiveRestore className="h-3.5 w-3.5" /> Restore</Button>
                : <Button size="sm" variant="ghost" className="gap-1.5 text-muted-foreground" onClick={() => setToArchive(ws)}><Archive className="h-3.5 w-3.5" /> Archive</Button>)}
              {!owner && <Button size="sm" variant="ghost" className="gap-1.5 text-muted-foreground hover:text-destructive" onClick={() => setToLeave(ws)}><LogOut className="h-3.5 w-3.5" /> Leave</Button>}
              {owner && (
                <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground hover:text-destructive" aria-label={`Delete ${ws.idea_name}`} onClick={() => setToDelete(ws)}>
                  <Trash2 className="h-4 w-4" /><span className="ml-1.5">Delete</span>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </motion.div>
    );
  };

  const list = tab === "mine" ? groups.mine : tab === "shared" ? groups.shared : tab === "archived" ? groups.archived : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold text-foreground">My Ideas</h1>
          <p className="text-muted-foreground mt-1">Develop your ideas alone or together with your team</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" asChild><Link to="/dashboard/ideas"><Lightbulb className="h-4 w-4 mr-2" /> Browse Ideas Hub</Link></Button>
          <Button onClick={() => setShowCreate(true)} className="bg-primary text-primary-foreground"><Plus className="h-4 w-4 mr-2" /> New Idea</Button>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto -mx-1 px-1">
          <TabsList className="w-max">
            {DASHBOARD_TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="gap-1.5">
                {t.label}
                {counts[t.value] > 0 && <span className={`rounded-full px-1.5 text-[11px] ${t.value === "invitations" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`} data-testid={`count-${t.value}`}>{counts[t.value]}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>

      {tab === "invitations" ? (
        inv.isLoading ? <Skeleton className="h-32 rounded-md" />
        : inv.isError ? (
          <Card className="bg-card/80 border-border/50" role="alert"><CardContent className="py-10 text-center space-y-3">
            <p className="text-sm text-muted-foreground">Couldn't load your invitations.</p>
            <Button variant="outline" onClick={() => inv.refetch()}><RefreshCw className="h-4 w-4 mr-2" /> Try again</Button>
          </CardContent></Card>
        ) : inv.invitations.length === 0 ? (
          <Card className="bg-card/80 border-border/50"><CardContent className="py-14 text-center">
            <Mail className="h-14 w-14 mx-auto text-muted-foreground/30 mb-3" />
            <h3 className="text-lg font-semibold mb-1">No pending invitations</h3>
            <p className="text-sm text-muted-foreground">When someone invites you to a workspace, you can accept or decline here.</p>
          </CardContent></Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2" data-testid="invitation-list">
            {inv.invitations.map((i) => (
              <Card key={i.id} className="bg-card/80 border-border/50" data-testid="invitation-card">
                <CardHeader className="pb-2">
                  <CardTitle className="text-lg">{i.workspace_name}</CardTitle>
                  {i.one_liner && <p className="text-sm text-muted-foreground line-clamp-2">{i.one_liner}</p>}
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2"><Badge variant="secondary">{i.domain}</Badge><RoleBadge role={i.role} /><span className="text-xs text-muted-foreground flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {i.member_count} member{i.member_count === 1 ? "" : "s"}</span></div>
                  <p className="text-xs text-muted-foreground">{ROLE_META[i.role].description}. Invited by {i.invited_by_name ?? "a teammate"} {formatDistanceToNow(new Date(i.created_at), { addSuffix: true })}.</p>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={inv.respond.isPending} onClick={() => inv.respond.mutate({ id: i.id, accept: true, name: i.workspace_name })}><Check className="h-4 w-4 mr-1.5" /> Accept</Button>
                    <Button size="sm" variant="outline" disabled={inv.respond.isPending} onClick={() => inv.respond.mutate({ id: i.id, accept: false, name: i.workspace_name })}><X className="h-4 w-4 mr-1.5" /> Decline</Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )
      ) : isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading your ideas">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-60 rounded-md" />)}
        </div>
      ) : isError ? (
        <Card className="bg-card/80 border-border/50" role="alert">
          <CardContent className="py-12 text-center space-y-3">
            <h3 className="text-lg font-semibold">Couldn't load your ideas</h3>
            <p className="text-sm text-muted-foreground">{friendlyIdeaError(error)}</p>
            <Button variant="outline" onClick={() => refetch()}><RefreshCw className="h-4 w-4 mr-2" /> Try again</Button>
          </CardContent>
        </Card>
      ) : list.length === 0 ? (
        <Card className="bg-card/80 border-border/50">
          <CardContent className="py-16 text-center">
            <Lightbulb className="h-16 w-16 mx-auto text-muted-foreground/30 mb-4" />
            <h3 className="text-xl font-semibold mb-2">{EMPTY_TEXT[tab].title}</h3>
            <p className="text-muted-foreground mb-6">{EMPTY_TEXT[tab].body}</p>
            {tab === "mine" && (
              <div className="flex gap-2 justify-center flex-wrap">
                <Button onClick={() => setShowCreate(true)}><Plus className="h-4 w-4 mr-2" /> Create First Idea</Button>
                <Button variant="outline" asChild><Link to="/dashboard/ideas">Browse Ideas Hub</Link></Button>
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{list.map(renderCard)}</div>
      )}

      {toShare && <ShareFromList workspace={toShare} onClose={() => setToShare(null)} />}

      <DeleteWorkspaceDialog workspace={toDelete} loadSummary={loadDeletionSummary} pending={deleteWorkspace.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={(id, confirmName) => deleteWorkspace.mutate({ id, confirmName }, { onSuccess: () => setToDelete(null) })} />

      <AlertDialog open={!!toArchive} onOpenChange={(o) => { if (!o) setToArchive(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive “{toArchive?.idea_name}”?</AlertDialogTitle>
            <AlertDialogDescription>It disappears from the active lists and becomes read-only for everyone. Nothing is deleted, and an admin can restore it any time.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (toArchive) setArchived.mutate({ id: toArchive.id, archived: true }); setToArchive(null); }}>Archive</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!toLeave} onOpenChange={(o) => { if (!o) setToLeave(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave “{toLeave?.idea_name}”?</AlertDialogTitle>
            <AlertDialogDescription>You lose access straight away. Your work stays with the team, and an admin can invite you again.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { if (toLeave) leaveWorkspace.mutate(toLeave.id); setToLeave(null); }}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={showCreate} onOpenChange={(o) => { setShowCreate(o); if (!o) setCreateError(null); }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New Idea</DialogTitle>
            <DialogDescription>You become the workspace admin. Invite teammates now or any time later.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="new-idea-name">Idea Name *</Label><Input id="new-idea-name" placeholder="My brilliant idea" value={form.idea_name} onChange={(e) => setForm((p) => ({ ...p, idea_name: e.target.value }))} /></div>
            <div className="space-y-1.5"><Label htmlFor="new-idea-line">Short Description</Label><Textarea id="new-idea-line" rows={2} placeholder="A short description of your idea" value={form.one_liner} onChange={(e) => setForm((p) => ({ ...p, one_liner: e.target.value }))} /></div>
            <div className="space-y-1.5">
              <Label htmlFor="new-idea-domain">Domain</Label>
              <Select value={form.domain} onValueChange={(v) => setForm((p) => ({ ...p, domain: v }))}>
                <SelectTrigger id="new-idea-domain"><SelectValue /></SelectTrigger>
                <SelectContent>{IDEA_DOMAINS.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-idea-invites">Invite teammates <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <div className="flex gap-2">
                <Input id="new-idea-invites" placeholder="@username, name@example.com" value={form.invites} onChange={(e) => setForm((p) => ({ ...p, invites: e.target.value }))} />
                <Select value={form.role} onValueChange={(v) => setForm((p) => ({ ...p, role: v as WorkspaceRole }))}>
                  <SelectTrigger className="w-32" aria-label="Role for invited people"><SelectValue /></SelectTrigger>
                  <SelectContent>{(["admin", "editor", "viewer"] as WorkspaceRole[]).map((r) => <SelectItem key={r} value={r}>{ROLE_META[r].label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <p className="text-xs text-muted-foreground">They get an invitation they can accept or decline.</p>
            </div>
            {createError && <p className="text-sm text-destructive" role="alert">{createError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button onClick={handleCreate} disabled={!form.idea_name.trim() || createWorkspace.isPending}>
              {createWorkspace.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Create Workspace
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
