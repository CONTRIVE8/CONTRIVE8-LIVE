import { useEffect, useMemo, useState } from "react";
import { useParams, useNavigate, useSearchParams, Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  ArrowLeft,
  LayoutDashboard,
  FileText,
  TrendingUp,
  Target,
  CheckSquare,
  FolderOpen,
  Loader2,
  Milestone,
  Shield,
  Bot,
  StickyNote,
  Share2,
  RefreshCw,
  Lightbulb,
  Users,
  Activity as ActivityIcon,
  Archive,
  Lock,
  ShieldOff,
  Settings2,
} from "lucide-react";
import { useWorkspaceDetail, useIdeaWorkspaces } from "@/hooks/useIdeaWorkspace";
import { useWorkspaceTeam } from "@/hooks/useWorkspaceTeam";
import { useAuth } from "@/contexts/AuthContext";
import { TeamMembers } from "@/components/workspace/TeamMembers";
import { WorkspaceActivity } from "@/components/workspace/WorkspaceActivity";
import { WorkspaceSettings } from "@/components/workspace/WorkspaceSettings";
import { AvatarStack, RoleBadge, SyncSaveIndicator } from "@/components/workspace/TeamBits";
import { DeleteWorkspaceDialog } from "@/components/workspace/DeleteWorkspaceDialog";
import { personName } from "@/lib/teamWorkspace";
import { WorkspaceOverview } from "@/components/workspace/WorkspaceOverview";
import { WorkspaceDetails } from "@/components/workspace/WorkspaceDetails";
import { WorkspaceValidation } from "@/components/workspace/WorkspaceValidation";
import { WorkspaceTasks } from "@/components/workspace/WorkspaceTasks";
import { WorkspaceDocuments } from "@/components/workspace/WorkspaceDocuments";
import { WorkspaceRoadmap } from "@/components/workspace/WorkspaceRoadmap";
import { WorkspaceBlockchain } from "@/components/workspace/WorkspaceBlockchain";
import { WorkspaceNotes } from "@/components/workspace/WorkspaceNotes";
import { WorkspacePitchDeck } from "@/components/workspace/WorkspacePitchDeck";
import { WorkspaceFeedback } from "@/components/workspace/WorkspaceFeedback";
import { IdeaEvolutionTimeline } from "@/components/workspace/IdeaEvolutionTimeline";
import { ShareToHubDialog } from "@/components/workspace/ShareToHubDialog";
import { AIChat } from "@/components/ai-hub/AIChat";
import { cn } from "@/lib/utils";

interface NavLeaf {
  value: string;
  label: string;
  icon: React.ElementType;
}
interface NavGroup {
  label: string;
  items: NavLeaf[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [{ value: "overview", label: "Overview", icon: LayoutDashboard }],
  },
  {
    label: "Planning",
    items: [
      { value: "details", label: "Details", icon: FileText },
      { value: "validation", label: "Validation", icon: TrendingUp },
      { value: "strategy", label: "Strategy", icon: Target },
    ],
  },
  {
    label: "Execution",
    items: [
      { value: "tasks", label: "Tasks", icon: CheckSquare },
      { value: "roadmap", label: "Roadmap", icon: Milestone },
      { value: "documents", label: "Documents", icon: FolderOpen },
    ],
  },
  {
    label: "AI",
    items: [
      { value: "ai-mentor", label: "AI Mentor", icon: Bot },
    ],
  },
  {
    label: "Knowledge",
    items: [{ value: "notes", label: "Notes", icon: StickyNote }],
  },
  {
    label: "Security",
    items: [{ value: "blockchain", label: "Proof", icon: Shield }],
  },
  {
    label: "Team",
    items: [
      { value: "team", label: "Team", icon: Users },
      { value: "activity", label: "Activity", icon: ActivityIcon },
      { value: "settings", label: "Settings", icon: Settings2 },
    ],
  },
];

const ALL_TAB_VALUES = new Set(
  NAV_GROUPS.flatMap((g) => g.items.map((i) => i.value)).concat([
    "evolution",
    "pitch",
    "feedback",
  ]),
);

export default function IdeaWorkspace() {
  const { ideaId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab") || "overview";
  const activeTab = ALL_TAB_VALUES.has(tabParam) ? tabParam : "overview";

  const { user } = useAuth();
  const {
    workspace, isLoading, isError, refetch, refreshProgress, share, updateWorkspace,
    role, canEdit, isAdmin, isOwner, archived, sync, saveState,
    details, detailMeta, saveDetail,
    tasks, assignees, createTask, updateTask, deleteTask, setTaskAssignees,
    documents, uploadDocument, deleteDocument, signedDocumentUrl,
    feedback, addFeedback,
    validations,
  } = useWorkspaceDetail(ideaId);
  const canInvite = isAdmin || (role === "editor" && !!workspace?.settings?.editors_can_invite && !archived);
  const team = useWorkspaceTeam(ideaId, { isAdmin, canInvite });
  const { setArchived, deleteWorkspace, loadDeletionSummary } = useIdeaWorkspaces();
  const members = team.members.data ?? [];
  const nameOf = (id: string | null | undefined) => {
    const m = members.find((x) => x.user_id === id);
    return m ? personName(m) : null;
  };
  const [showDelete, setShowDelete] = useState(false);

  const [showShare, setShowShare] = useState(false);

  const setTab = (tab: string) => {
    setSearchParams({ tab });
  };

  // Progress is recalculated by the database whenever work changes; recalculating on open and when the overview/roadmap is shown
  // also catches older workspaces and changes made on another device.
  const { mutate: recalc } = refreshProgress;
  useEffect(() => {
    if (ideaId && canEdit && (activeTab === "overview" || activeTab === "roadmap")) recalc();
  }, [ideaId, activeTab, recalc, canEdit]);

  const aiContext = useMemo(() => {
    if (!workspace) return null;
    return {
      idea_name: workspace.idea_name,
      one_liner: workspace.one_liner,
      stage: workspace.stage,
      domain: workspace.domain,
      details,
      latest_validation: validations?.[0] ?? null,
      tasks: tasks?.slice(0, 20) ?? [],
    };
  }, [workspace, details, validations, tasks]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError && !workspace) {
    return (
      <div className="text-center py-16 space-y-3" role="alert">
        <h2 className="text-xl font-semibold">Couldn't load this workspace</h2>
        <p className="text-sm text-muted-foreground">Check your connection and try again.</p>
        <div className="flex gap-2 justify-center">
          <Button variant="outline" onClick={() => refetch()}><RefreshCw className="h-4 w-4 mr-2" /> Try again</Button>
          <Button onClick={() => navigate("/dashboard/my-ideas")}><ArrowLeft className="h-4 w-4 mr-2" />Back to My Ideas</Button>
        </div>
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="text-center py-16 space-y-2" data-testid="no-access">
        <ShieldOff className="h-10 w-10 mx-auto text-muted-foreground/40" />
        <h2 className="text-xl font-semibold mb-2">Workspace not found, or you no longer have access</h2>
        <p className="text-sm text-muted-foreground max-w-md mx-auto">If you were removed from this team, an admin can invite you again.</p>
        <Button onClick={() => navigate("/dashboard/my-ideas")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to My Ideas
        </Button>
      </div>
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case "overview":
        return <WorkspaceOverview workspace={workspace} tasks={tasks} validations={validations} />;
      case "details":
        return <WorkspaceDetails details={details} saveDetail={saveDetail} detailMeta={detailMeta} canEdit={canEdit} nameOf={nameOf} />;
      case "validation":
        return (
          <WorkspaceValidation
            workspaceId={workspace.id}
            details={details}
            validations={validations}
            workspaceName={workspace.idea_name}
            canEdit={canEdit}
          />
        );
      case "strategy":
        return (
          <div className="text-center py-16 text-muted-foreground">
            <Target className="h-12 w-12 mx-auto mb-3 opacity-30" />
            <h3 className="text-lg font-semibold mb-2">Strategy Builder</h3>
            <p>Generate business model and go-to-market plans for this idea.</p>
            <Button className="mt-4" onClick={() => navigate("/dashboard/ai/strategy")}>
              Open Strategy Builder
            </Button>
          </div>
        );
      case "tasks":
        return (
          <WorkspaceTasks workspaceId={workspace.id} tasks={tasks} members={members} assignees={assignees} currentUserId={user?.id} canEdit={canEdit}
            createTask={createTask} updateTask={updateTask} deleteTask={deleteTask} setTaskAssignees={setTaskAssignees} />
        );
      case "roadmap":
        return <WorkspaceRoadmap breakdown={workspace.progress_breakdown} />;
      case "documents":
        return (
          <WorkspaceDocuments documents={documents} uploadDocument={uploadDocument} deleteDocument={deleteDocument} signedDocumentUrl={signedDocumentUrl}
            canEdit={canEdit} currentUserId={user?.id} isAdmin={isAdmin} nameOf={nameOf} />
        );
      case "ai-mentor":
        return (
          <div className="h-[calc(100vh-16rem)] min-h-[480px] border rounded-md overflow-hidden bg-card">
            <AIChat
              moduleKey="mentor"
              conversationId={null}
              workspaceId={workspace.id}
              workspaceContext={aiContext}
              embedded
            />
          </div>
        );
      case "notes":
        return <WorkspaceNotes workspaceId={workspace.id} canEdit={canEdit} nameOf={nameOf} />;
      case "blockchain":
        return <WorkspaceBlockchain workspace={workspace} details={details} />;
      case "evolution":
        return <IdeaEvolutionTimeline workspaceId={workspace.id} />;
      case "pitch":
        return <WorkspacePitchDeck workspace={workspace} details={details} validations={validations} canEdit={canEdit} />;
      case "feedback":
        return <WorkspaceFeedback feedback={feedback} addFeedback={addFeedback} canEdit={canEdit} />;
      case "team":
        return (
          <TeamMembers workspace={workspace} team={team} currentUserId={user?.id} isAdmin={isAdmin} isOwner={isOwner} archived={archived} canInvite={canInvite}
            onLeft={() => navigate("/dashboard/my-ideas")} />
        );
      case "activity":
        return <WorkspaceActivity entries={team.activity.data ?? []} isLoading={team.activity.isLoading} isError={team.activity.isError} onRetry={() => team.activity.refetch()} onLoadMore={team.loadMoreActivity} />;
      case "settings":
        return (
          <WorkspaceSettings workspace={workspace} members={members} isAdmin={isAdmin} isOwner={isOwner} archived={archived}
            updateWorkspace={updateWorkspace} transferOwnership={team.transferOwnership}
            onArchive={(a) => setArchived.mutate({ id: workspace.id, archived: a })} archivePending={setArchived.isPending}
            onDelete={() => setShowDelete(true)} />
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-4">
      {/* Sticky header */}
      <div className="sticky top-0 z-10 -mx-6 sm:-mx-8 px-6 sm:px-8 py-3 bg-background border-b">
        <div className="flex items-center gap-3 flex-wrap">
          <Button variant="ghost" size="icon" onClick={() => navigate("/dashboard/my-ideas")}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-foreground truncate">{workspace.idea_name}</h1>
              <Badge variant="outline" className="capitalize text-xs">{workspace.stage}</Badge>
              {role && <RoleBadge role={role} owner={isOwner && members.length > 1} />}
              {archived && <Badge variant="secondary" className="gap-1 text-xs"><Archive className="h-3 w-3" /> Archived</Badge>}
            </div>
            <div className="flex items-center gap-3 mt-1 flex-wrap">
              <AvatarStack people={members.slice(0, 5)} count={members.length || workspace.member_count} />
              <SyncSaveIndicator sync={sync} save={saveState} />
            </div>
            {workspace.one_liner && (
              <p className="text-muted-foreground text-xs sm:text-sm truncate">{workspace.one_liner}</p>
            )}
            {(workspace.published_idea_id || workspace.source_idea_id) && (
              <p className="text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                {workspace.source_idea_id && <Link className="inline-flex items-center gap-1 hover:text-foreground underline-offset-2 hover:underline" to={`/dashboard/ideas/${workspace.source_idea_id}`}><Lightbulb className="h-3 w-3" /> Started from an Ideas Hub idea</Link>}
                {workspace.published_idea_id && <Link className="inline-flex items-center gap-1 hover:text-foreground underline-offset-2 hover:underline" to={`/dashboard/ideas/${workspace.published_idea_id}`}><Share2 className="h-3 w-3" /> View on Ideas Hub</Link>}
              </p>
            )}
          </div>
          <div className="hidden sm:flex items-center gap-3 min-w-[180px]">
            <span className="text-xs text-muted-foreground">Progress</span>
            <Progress value={workspace.progress_percent ?? 0} className="h-1.5 flex-1" />
            <span className="text-xs font-medium tabular-nums">{workspace.progress_percent ?? 0}%</span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setTab("ai-mentor")}>
              <Bot className="h-3.5 w-3.5 mr-1.5" /> AI Mentor
            </Button>
            <Button size="sm" variant="outline" onClick={() => setTab("notes")}>
              <StickyNote className="h-3.5 w-3.5 mr-1.5" /> Note
            </Button>
            {isOwner && !archived && (
              <Button size="sm" onClick={() => setShowShare(true)}>
                <Share2 className="h-3.5 w-3.5 mr-1.5" /> {workspace.published_idea_id ? "Update on Hub" : "Share to Ideas Hub"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {archived && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm" role="status"><Archive className="h-4 w-4" /> This workspace is archived and read-only.{isAdmin && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setArchived.mutate({ id: workspace.id, archived: false })}>Restore</Button>}</div>
      )}
      {!archived && role === "viewer" && (
        <div className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-sm" role="status"><Lock className="h-4 w-4" /> You have view-only access to this workspace.</div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6">
        {/* Vertical nav */}
        <nav className="space-y-5">
          {NAV_GROUPS.map((g) => (
            <div key={g.label}>
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground px-2 mb-1.5">
                {g.label}
              </p>
              <div className="space-y-0.5">
                {g.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.value;
                  return (
                    <button
                      key={item.value}
                      onClick={() => setTab(item.value)}
                      className={cn(
                        "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors",
                        active
                          ? "bg-accent text-foreground font-medium"
                          : "text-muted-foreground hover:text-foreground hover:bg-accent/50",
                      )}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="min-w-0"
        >
          {renderContent()}
        </motion.div>
      </div>

      <DeleteWorkspaceDialog workspace={showDelete ? { id: workspace.id, idea_name: workspace.idea_name } : null} loadSummary={loadDeletionSummary} pending={deleteWorkspace.isPending}
        onClose={() => setShowDelete(false)}
        onConfirm={(id, confirmName) => deleteWorkspace.mutate({ id, confirmName }, { onSuccess: () => navigate("/dashboard/my-ideas") })} />
      <ShareToHubDialog open={showShare} onClose={() => setShowShare(false)} workspace={workspace} details={details} share={share} />
    </div>
  );
}
