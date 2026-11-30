/**
 * Team workspaces: roles, tasks filters, grouping of the dashboard, conflict detection, friendly errors.
 * Pure functions only - the DATABASE decides who may do what (RLS + functions); these helpers only decide what to SHOW.
 */
import { friendlyIdeaError } from "@/lib/ideasHub";

export type WorkspaceRole = "admin" | "editor" | "viewer";

export const ROLE_META: Record<WorkspaceRole, { label: string; short: string; description: string; badge: string }> = {
  admin: { label: "Admin", short: "Admin", description: "Full control: members, roles, settings and every section", badge: "bg-primary/10 text-primary border-primary/30" },
  editor: { label: "Editor", short: "Editor", description: "Can edit tasks, details, notes, documents and other shared content", badge: "bg-primary/10 text-primary border-primary/30" },
  viewer: { label: "Viewer", short: "Viewer", description: "Can read the workspace but not change it", badge: "bg-muted text-muted-foreground border-border" },
};
export const ROLES: WorkspaceRole[] = ["admin", "editor", "viewer"];

export const asRole = (r: unknown): WorkspaceRole => (r === "admin" || r === "editor" || r === "viewer" ? r : "viewer");
export const isAdminRole = (r: WorkspaceRole | null | undefined) => r === "admin";
/** Mirrors ws_can_write(): editors and admins, and never in an archived workspace. */
export const canEditRole = (r: WorkspaceRole | null | undefined, archived = false) => !archived && (r === "admin" || r === "editor");

// ---- people ----------------------------------------------------------------------------------------------------------------------------

export interface PersonLite { id?: string; user_id?: string; full_name: string | null; username: string | null; avatar_url: string | null }
export interface TeamMember extends PersonLite {
  user_id: string; role: WorkspaceRole; is_owner: boolean; joined_at: string; added_by_name: string | null;
  open_tasks: number; done_tasks: number; last_active: string | null;
}
export interface TeamInvitation extends PersonLite {
  id: string; invitee_id: string; role: WorkspaceRole; status: "pending" | "accepted" | "declined" | "cancelled";
  created_at: string; responded_at: string | null; invited_by_name: string | null;
}
export interface MyInvitation {
  id: string; workspace_id: string; workspace_name: string; one_liner: string | null; domain: string; role: WorkspaceRole;
  invited_by: string | null; invited_by_name: string | null; created_at: string; member_count: number;
}
export interface ActivityEntry {
  id: string; action: string; entity_type: string | null; entity_id: string | null; summary: string | null; meta: Record<string, unknown>;
  created_at: string; actor_id: string | null; actor_name: string; actor_avatar: string | null;
}

export const personName = (p: Pick<PersonLite, "full_name" | "username"> | null | undefined) => p?.full_name?.trim() || p?.username?.trim() || "Member";
export const initialsOf = (p: Pick<PersonLite, "full_name" | "username"> | null | undefined) => {
  const n = personName(p).replace(/^@/, "");
  const parts = n.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};

// ---- the dashboard ---------------------------------------------------------------------------------------------------------------------

export interface WorkspaceCard {
  id: string; idea_name: string; one_liner: string | null; domain: string; stage: string; progress_percent: number; health_score: number | null;
  updated_at: string; created_at?: string; owner_id?: string; owner_name?: string; archived_at?: string | null;
  my_role?: WorkspaceRole; is_owner?: boolean; member_count?: number; members?: PersonLite[];
  last_activity_at?: string; last_activity?: string | null; last_actor?: string | null; open_tasks?: number; my_open_tasks?: number;
  source_idea_id?: string | null; published_idea_id?: string | null;
}

export type DashboardTab = "mine" | "shared" | "invitations" | "archived";
export const DASHBOARD_TABS: { value: DashboardTab; label: string }[] = [
  { value: "mine", label: "My Workspaces" },
  { value: "shared", label: "Shared With Me" },
  { value: "invitations", label: "Pending Invitations" },
  { value: "archived", label: "Archived" },
];
export const isDashboardTab = (v: unknown): v is DashboardTab => DASHBOARD_TABS.some((t) => t.value === v);

/** My Workspaces = I own them. Shared With Me = I joined (even as an admin). Archived = hidden from both. */
export function groupWorkspaces<T extends WorkspaceCard>(list: T[]): { mine: T[]; shared: T[]; archived: T[] } {
  const mine: T[] = [], shared: T[] = [], archived: T[] = [];
  for (const w of list) {
    if (w.archived_at) archived.push(w);
    else if (w.is_owner ?? w.my_role === "admin") mine.push(w);
    else shared.push(w);
  }
  const byRecent = (a: T, b: T) => (b.last_activity_at ?? b.updated_at).localeCompare(a.last_activity_at ?? a.updated_at);
  return { mine: mine.sort(byRecent), shared: shared.sort(byRecent), archived: archived.sort(byRecent) };
}

export function memberCountLabel(n: number | undefined): string {
  const c = n && n > 0 ? n : 1;
  return c === 1 ? "Just you" : `${c} members`;
}

// ---- tasks -----------------------------------------------------------------------------------------------------------------------------

export type TaskFilter = "all" | "mine" | "in_progress" | "completed" | "overdue";
export const TASK_FILTERS: { value: TaskFilter; label: string }[] = [
  { value: "all", label: "All Tasks" },
  { value: "mine", label: "My Tasks" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "overdue", label: "Overdue" },
];

export interface TaskLike { id: string; status: string; due_date?: string | null; user_id?: string }
export const isDone = (t: Pick<TaskLike, "status">) => t.status === "done";
export function isTaskOverdue(t: TaskLike, now: Date = new Date()): boolean {
  return !isDone(t) && !!t.due_date && new Date(t.due_date).getTime() < now.getTime();
}
/** "My tasks" = assigned to me; a task nobody is assigned to counts as mine only if I created it. */
export function isMyTask(t: TaskLike, assigneeIds: string[] | undefined, me: string | undefined): boolean {
  if (!me) return false;
  if (assigneeIds && assigneeIds.length > 0) return assigneeIds.includes(me);
  return t.user_id === me;
}
export function filterTasks<T extends TaskLike>(tasks: T[], filter: TaskFilter, me: string | undefined, assignees: Record<string, string[]>, now: Date = new Date()): T[] {
  switch (filter) {
    case "mine": return tasks.filter((t) => isMyTask(t, assignees[t.id], me));
    case "in_progress": return tasks.filter((t) => t.status === "in_progress");
    case "completed": return tasks.filter(isDone);
    case "overdue": return tasks.filter((t) => isTaskOverdue(t, now));
    default: return tasks;
  }
}
export function taskCounts<T extends TaskLike>(tasks: T[], me: string | undefined, assignees: Record<string, string[]>, now: Date = new Date()): Record<TaskFilter, number> {
  return {
    all: tasks.length,
    mine: filterTasks(tasks, "mine", me, assignees, now).length,
    in_progress: filterTasks(tasks, "in_progress", me, assignees, now).length,
    completed: filterTasks(tasks, "completed", me, assignees, now).length,
    overdue: filterTasks(tasks, "overdue", me, assignees, now).length,
  };
}
/** Open tasks first (overdue on top, then by deadline), finished ones last. */
export function sortTasks<T extends TaskLike & { created_at?: string }>(tasks: T[], now: Date = new Date()): T[] {
  const rank = (t: T) => (isDone(t) ? 3 : isTaskOverdue(t, now) ? 0 : t.status === "in_progress" ? 1 : 2);
  return [...tasks].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r) return r;
    const da = a.due_date ? new Date(a.due_date).getTime() : Infinity, db = b.due_date ? new Date(b.due_date).getTime() : Infinity;
    if (da !== db) return da - db;
    return (b.created_at ?? "").localeCompare(a.created_at ?? "");
  });
}
export function groupAssignees(rows: { task_id: string; user_id: string }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.task_id] ??= []).push(r.user_id);
  return out;
}

// ---- conflicts and errors --------------------------------------------------------------------------------------------------------------

const msgOf = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string } | null)?.message) || "";
/** Someone else saved first (SQLSTATE 40001 from the version checks). */
export function isConflictError(e: unknown): boolean {
  const code = (e as { code?: string } | null)?.code;
  return code === "40001" || /changed by someone else|Someone else saved|section was removed/i.test(msgOf(e));
}
export function friendlyTeamError(e: unknown, fallback = "Something went wrong. Please try again."): string {
  if (isConflictError(e)) return "Someone else changed this while you were editing. Reload to see their version.";
  const m = msgOf(e);
  if (/violates row-level security|permission denied/i.test(m)) return "You don't have permission to do that in this workspace.";
  if (/duplicate key|23505/.test(m) && !/already/.test(m)) return "That already exists.";
  return friendlyIdeaError(e, fallback);
}

export type SaveState = "idle" | "saving" | "saved" | "error";
export function saveLabel(s: SaveState): string {
  return s === "saving" ? "Saving…" : s === "saved" ? "All changes saved" : s === "error" ? "Couldn't save" : "";
}
export type SyncState = "connecting" | "live" | "offline";
export function syncLabel(s: SyncState): string {
  return s === "live" ? "Live" : s === "connecting" ? "Connecting…" : "Reconnecting…";
}

// ---- inviting --------------------------------------------------------------------------------------------------------------------------

/** "ann, @bob c@x.io" -> [{identifier:"ann"},{identifier:"bob"},{identifier:"c@x.io"}] without duplicates. */
export function parseInvitees(text: string, role: WorkspaceRole = "editor"): { identifier: string; role: WorkspaceRole }[] {
  const seen = new Set<string>();
  const out: { identifier: string; role: WorkspaceRole }[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const id = raw.trim().replace(/^@/, "");
    if (!id) continue;
    const k = id.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ identifier: id, role });
  }
  return out;
}

// ---- activity --------------------------------------------------------------------------------------------------------------------------

export type ActivityTone = "create" | "update" | "done" | "member" | "danger" | "info";
const ACTIVITY: Record<string, { label: string; tone: ActivityTone }> = {
  workspace_created: { label: "created the workspace", tone: "create" },
  workspace_updated: { label: "updated the workspace", tone: "update" },
  workspace_archived: { label: "archived the workspace", tone: "danger" },
  workspace_restored: { label: "restored the workspace", tone: "done" },
  member_invited: { label: "invited", tone: "member" },
  member_added: { label: "added", tone: "member" },
  invitation_accepted: { label: "joined", tone: "member" },
  invitation_declined: { label: "declined an invitation", tone: "info" },
  invitation_cancelled: { label: "cancelled an invitation", tone: "info" },
  member_removed: { label: "removed a member", tone: "danger" },
  member_left: { label: "left", tone: "danger" },
  role_changed: { label: "changed a role", tone: "member" },
  ownership_transferred: { label: "transferred ownership", tone: "member" },
  task_created: { label: "created a task", tone: "create" },
  task_updated: { label: "updated a task", tone: "update" },
  task_completed: { label: "completed a task", tone: "done" },
  task_reopened: { label: "reopened a task", tone: "update" },
  task_deleted: { label: "deleted a task", tone: "danger" },
  task_assigned: { label: "assigned a task", tone: "member" },
  task_unassigned: { label: "unassigned a task", tone: "info" },
  task_commented: { label: "commented on a task", tone: "info" },
  section_updated: { label: "edited a section", tone: "update" },
  document_added: { label: "added a document", tone: "create" },
  document_removed: { label: "removed a document", tone: "danger" },
  feedback_added: { label: "added feedback", tone: "info" },
  pitch_deck_created: { label: "created a pitch deck", tone: "create" },
  pitch_deck_updated: { label: "edited the pitch deck", tone: "update" },
  pitch_shared: { label: "sent the pitch to an investor", tone: "member" },
  validation_run: { label: "ran a validation", tone: "update" },
  note_shared: { label: "shared a note", tone: "create" },
  note_updated: { label: "edited a shared note", tone: "update" },
};
export function activityView(action: string): { label: string; tone: ActivityTone } {
  return ACTIVITY[action] ?? { label: action.replace(/_/g, " "), tone: "info" };
}

// ---- documents (private bucket: links are signed on demand) -----------------------------------------------------------------------------

/** The object path inside the bucket: stored directly, or taken (URL-decoded) from the public-style link older uploads kept. */
export function documentObjectPath(doc: { storage_path?: string | null; file_url?: string | null }): string | null {
  if (doc.storage_path) return doc.storage_path;
  const url = doc.file_url ?? "";
  const m = url.match(/\/idea-documents\/([^?]+)/);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
  return url && !/^https?:\/\//.test(url) ? url : null;
}

// ---- deleting --------------------------------------------------------------------------------------------------------------------------

export interface TeamDeletionSummary {
  name: string; tasks: number; documents: number; notes: number; private_notes_of_others?: number; pitch_decks: number; pitch_shares: number;
  feedback: number; validations: number; members?: number; pending_invitations?: number; ai_chats_kept: number;
  published_idea: { id: string; title: string; is_published: boolean } | null; storage_prefix: string; storage_paths?: string[];
}
export const confirmMatches = (typed: string, name: string) => typed.trim() === name.trim() && name.trim() !== "";
export const needsTypedConfirm = (s: Pick<TeamDeletionSummary, "members"> | null | undefined) => (s?.members ?? 1) > 1;
