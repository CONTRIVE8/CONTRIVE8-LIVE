import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { friendlyTeamError, type ActivityEntry, type MyInvitation, type PersonLite, type TeamInvitation, type TeamMember, type WorkspaceRole } from "@/lib/teamWorkspace";

// The team workspace functions are newer than the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rpc<T = any>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

export const ACTIVITY_PAGE = 30;
export interface ConnectionPerson extends PersonLite { id: string; headline: string | null; invited: boolean }

/** Members, invitations and activity of one workspace, plus every membership action. The database checks each call; the UI only hides what would be refused. */
export function useWorkspaceTeam(workspaceId: string | undefined, opts: { isAdmin: boolean; canInvite?: boolean } = { isAdmin: false }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const refresh = () => {
    for (const k of ["workspace-members", "workspace-connections", "workspace-invitations", "workspace-activity", "workspace-role", "workspace-detail", "workspace-assignees"]) qc.invalidateQueries({ queryKey: [k, workspaceId] });
    qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
  };
  const fail = (title: string) => (e: Error) => toast({ title, description: friendlyTeamError(e), variant: "destructive" });

  const members = useQuery({
    queryKey: ["workspace-members", workspaceId],
    queryFn: () => rpc<TeamMember[]>("list_workspace_members", { _ws: workspaceId }),
    enabled: !!workspaceId,
    retry: false,
  });
  const invitations = useQuery({
    queryKey: ["workspace-invitations", workspaceId],
    queryFn: () => rpc<TeamInvitation[]>("list_workspace_invitations", { _ws: workspaceId }),
    enabled: !!workspaceId && opts.isAdmin,
    retry: false,
  });
  const activity = useQuery({
    queryKey: ["workspace-activity", workspaceId],
    queryFn: () => rpc<ActivityEntry[]>("list_workspace_activity", { _ws: workspaceId, _limit: ACTIVITY_PAGE }),
    enabled: !!workspaceId,
    retry: false,
  });

  /** My connections who are not in the team yet (the database also says who already has an invitation). */
  const connections = useQuery({
    queryKey: ["workspace-connections", workspaceId],
    queryFn: () => rpc<ConnectionPerson[]>("list_workspace_connections", { _ws: workspaceId }),
    enabled: !!workspaceId && !!opts.canInvite,
    retry: false,
  });
  const inviteConnection = useMutation({
    mutationFn: (v: { userId: string; role: WorkspaceRole }) => rpc<{ invitee_name: string }>("invite_workspace_connection", { _ws: workspaceId, _user: v.userId, _role: v.role }),
    onSuccess: (r) => { refresh(); toast({ title: "Invitation sent", description: `${r.invitee_name} can accept or decline it in My Ideas.` }); },
    onError: (e: Error) => { refresh(); fail("Couldn't send the invitation")(e); },
  });
  const addMember = useMutation({
    mutationFn: (v: { userId: string; role: WorkspaceRole }) => rpc<{ name: string }>("add_workspace_member", { _ws: workspaceId, _user: v.userId, _role: v.role }),
    onSuccess: (r) => { refresh(); toast({ title: "Member added", description: `${r.name} is now part of the team and has been notified.` }); },
    onError: (e: Error) => { refresh(); fail("Couldn't add the member")(e); },
  });

  const invite = useMutation({
    mutationFn: (v: { identifier: string; role: WorkspaceRole }) => rpc<{ invitee_name: string }>("invite_workspace_member", { _ws: workspaceId, _identifier: v.identifier, _role: v.role }),
    onSuccess: (r) => { refresh(); toast({ title: "Invitation sent", description: `${r.invitee_name} will see it in My Ideas and in their notifications.` }); },
    onError: fail("Couldn't send the invitation"),
  });
  const cancelInvitation = useMutation({
    mutationFn: (id: string) => rpc("cancel_workspace_invitation", { _inv: id }),
    onSuccess: () => { refresh(); toast({ title: "Invitation cancelled" }); },
    onError: fail("Couldn't cancel the invitation"),
  });
  const setRole = useMutation({
    mutationFn: (v: { userId: string; role: WorkspaceRole }) => rpc("set_workspace_member_role", { _ws: workspaceId, _user: v.userId, _role: v.role }),
    onSuccess: () => { refresh(); toast({ title: "Role updated" }); },
    onError: (e: Error) => { refresh(); fail("Couldn't change the role")(e); },
  });
  const removeMember = useMutation({
    mutationFn: (userId: string) => rpc("remove_workspace_member", { _ws: workspaceId, _user: userId }),
    onSuccess: (_r, userId) => { refresh(); toast({ title: userId === user?.id ? "You left the workspace" : "Member removed", description: userId === user?.id ? undefined : "They lost access immediately. Their work stays in the workspace." }); },
    onError: (e: Error) => { refresh(); fail("Couldn't remove the member")(e); },
  });
  const transferOwnership = useMutation({
    mutationFn: (v: { userId: string; confirmName: string }) => rpc("transfer_workspace_ownership", { _ws: workspaceId, _new_owner: v.userId, _confirm_name: v.confirmName }),
    onSuccess: () => { refresh(); toast({ title: "Ownership transferred", description: "You stay an admin of this workspace." }); },
    onError: fail("Couldn't transfer ownership"),
  });
  const loadMoreActivity = async () => {
    const cur = qc.getQueryData<ActivityEntry[]>(["workspace-activity", workspaceId]) ?? [];
    const before = cur[cur.length - 1]?.created_at;
    if (!before) return 0;
    const more = await rpc<ActivityEntry[]>("list_workspace_activity", { _ws: workspaceId, _limit: ACTIVITY_PAGE, _before: before });
    qc.setQueryData<ActivityEntry[]>(["workspace-activity", workspaceId], [...cur, ...more.filter((m) => !cur.some((c) => c.id === m.id))]);
    return more.length;
  };

  return { members, invitations, activity, connections, inviteConnection, addMember, invite, cancelInvitation, setRole, removeMember, transferOwnership, loadMoreActivity, refresh };
}

/** Type-ahead for the invite box: members whose name / username starts like what was typed (never e-mail addresses). */
export function useInviteSearch(workspaceId: string | undefined, text: string, enabled: boolean) {
  const q = text.trim().replace(/^@/, "");
  return useQuery({
    queryKey: ["invite-search", workspaceId, q.toLowerCase()],
    queryFn: () => rpc<PersonLite[]>("search_invitable_users", { _ws: workspaceId, _q: q }),
    enabled: !!workspaceId && enabled && q.length >= 2 && !q.includes("@") && !/[\s,;]/.test(q),
    staleTime: 15_000,
  });
}

/** Invitations waiting for ME, and the two answers. */
export function useMyInvitations() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["my-workspace-invitations", user?.id],
    queryFn: () => rpc<MyInvitation[]>("list_my_workspace_invitations"),
    enabled: !!user,
  });
  const respond = useMutation({
    mutationFn: (v: { id: string; accept: boolean; name: string }) => rpc<{ workspace_id: string; status: string }>("respond_workspace_invitation", { _inv: v.id, _accept: v.accept }),
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["my-workspace-invitations"] });
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      toast({ title: v.accept ? `You joined “${v.name}”` : "Invitation declined", description: v.accept ? "It now appears under Shared With Me." : undefined });
    },
    onError: (e: Error) => { qc.invalidateQueries({ queryKey: ["my-workspace-invitations"] }); toast({ title: "Couldn't answer the invitation", description: friendlyTeamError(e), variant: "destructive" }); },
  });
  return { invitations: list.data ?? [], isLoading: list.isLoading, isError: list.isError, refetch: list.refetch, respond };
}

export interface TaskComment { id: string; task_id: string; user_id: string; body: string; created_at: string; author?: PersonLite }

/** The comment thread of one task (loaded when the task is opened). */
export function useTaskComments(taskId: string | undefined, workspaceId: string | undefined, enabled = true) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const key = ["task-comments", taskId];
  const list = useQuery({
    queryKey: key,
    queryFn: async (): Promise<TaskComment[]> => {
      const { data, error } = await db.from("idea_task_comments").select("id, task_id, user_id, body, created_at").eq("task_id", taskId).order("created_at", { ascending: true });
      if (error) throw error;
      const ids = [...new Set((data ?? []).map((c: TaskComment) => c.user_id))];
      const { data: profiles } = ids.length ? await supabase.from("profiles").select("id, full_name, username, avatar_url").in("id", ids as string[]) : { data: [] };
      const map = new Map((profiles ?? []).map((p: any) => [p.id, p]));
      return (data ?? []).map((c: TaskComment) => ({ ...c, author: map.get(c.user_id) as PersonLite | undefined }));
    },
    enabled: !!taskId && enabled,
  });
  const add = useMutation({
    mutationFn: async (body: string) => {
      if (!user || !taskId || !workspaceId) throw new Error("Missing context");
      const { error } = await db.from("idea_task_comments").insert({ task_id: taskId, workspace_id: workspaceId, user_id: user.id, body: body.trim() });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e: Error) => toast({ title: "Couldn't post the comment", description: friendlyTeamError(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("idea_task_comments").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
    onError: (e: Error) => toast({ title: "Couldn't delete the comment", description: friendlyTeamError(e), variant: "destructive" }),
  });
  return { list, add, remove };
}

/** Sweeps my overdue tasks into notifications (once per task); called when My Ideas opens. */
export async function notifyMyOverdueTasks(): Promise<void> {
  try { await rpc("notify_my_overdue_tasks"); } catch { /* a reminder must never get in the way of opening the page */ }
}
