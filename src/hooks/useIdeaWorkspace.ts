import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { checkFileContent } from "@/lib/fileSniff";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import type { ProgressBreakdown, ShareDraft } from "@/lib/ideasHub";
import {
  asRole, canEditRole, documentObjectPath, friendlyTeamError, groupAssignees, isConflictError,
  type PersonLite, type SaveState, type TeamDeletionSummary, type WorkspaceRole,
} from "@/lib/teamWorkspace";
import { useWorkspaceRealtime } from "@/hooks/useWorkspaceRealtime";

import { validateUpload, verifyOrThrow } from "@/lib/uploadPolicy";
// The Ideas Hub / team workspace functions are newer than the generated Supabase types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function rpc<T = any>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

export interface IdeaWorkspace {
  id: string;
  user_id: string;
  idea_name: string;
  one_liner: string | null;
  domain: string;
  stage: string;
  progress_percent: number;
  /** NULL until there is something to judge (no tasks, details or validation yet). Never shown as 0. */
  health_score: number | null;
  /** The Hub idea this workspace was started from, and the Hub idea it was shared as. */
  source_idea_id: string | null;
  published_idea_id: string | null;
  /** How the database arrived at progress / stage / health (see workspace_progress_calc). */
  progress_breakdown: ProgressBreakdown | null;
  created_at: string;
  updated_at: string;
  // ---- team workspace (all optional so older rows / mocks keep working) ----
  /** My role in this workspace (the database is the authority; this only decides what to show). */
  my_role?: WorkspaceRole;
  is_owner?: boolean;
  owner_id?: string;
  owner_name?: string;
  member_count?: number;
  members?: PersonLite[];
  archived_at?: string | null;
  last_activity_at?: string;
  last_activity?: string | null;
  last_actor?: string | null;
  open_tasks?: number;
  my_open_tasks?: number;
  version?: number;
  settings?: { editors_can_invite?: boolean } | null;
}

const STAGES = ["idea", "validation", "mvp", "pitch", "launch"];

const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

/** Every workspace I belong to (owned and shared), with my role, the member count and the latest activity. */
export function useIdeaWorkspaces() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data: workspaces = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ["idea-workspaces", user?.id],
    queryFn: async () => {
      if (!user) return [];
      const rows = await rpc<IdeaWorkspace[]>("list_my_workspaces");
      return (rows ?? []).map((w) => ({ ...w, user_id: w.owner_id ?? w.user_id, my_role: asRole(w.my_role) }));
    },
    enabled: !!user,
  });

  /** Creates the workspace once (a retry or double click returns the first one) and invites the people listed. */
  const createWorkspace = useMutation({
    mutationFn: async (input: { idea_name: string; one_liner?: string; domain: string; invites?: { identifier: string; role: WorkspaceRole }[]; request_id?: string }) => {
      if (!user) throw new Error("Not authenticated");
      const res = await rpc<{ workspace_id: string; created: boolean; invites: { identifier: string; ok: boolean; error?: string }[] }>("create_team_workspace", {
        _name: input.idea_name, _description: input.one_liner ?? null, _domain: input.domain, _request_id: input.request_id ?? newId(), _invites: input.invites ?? [],
      });
      return { id: res.workspace_id, created: res.created, invites: res.invites ?? [] };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      const failed = r.invites.filter((i) => !i.ok);
      toast({
        title: r.created ? "Workspace created" : "Workspace already created",
        description: failed.length ? `${failed.length} invitation${failed.length === 1 ? "" : "s"} could not be sent: ${failed.map((f) => `${f.identifier} (${f.error})`).join("; ")}` : r.invites.length ? `${r.invites.length} invitation${r.invites.length === 1 ? "" : "s"} sent.` : undefined,
        variant: failed.length ? "destructive" : undefined,
      });
    },
    onError: (e: Error) => toast({ title: "Couldn't create the workspace", description: friendlyTeamError(e), variant: "destructive" }),
  });

  /** What deleting would remove - shown in the confirmation dialog before anything is deleted. */
  const loadDeletionSummary = (id: string) => rpc<TeamDeletionSummary>("workspace_deletion_summary", { _ws: id });

  /**
   * Deletes in one database transaction, then removes the uploaded files from storage (the deleter may clear exactly the files that were in
   * the workspace). A team workspace needs the typed name. If the file cleanup fails the workspace is still gone - the files are unreachable.
   */
  const deleteWorkspace = useMutation({
    mutationFn: async (input: { id: string; confirmName?: string }) => {
      const summary = await rpc<TeamDeletionSummary>("delete_idea_workspace", { _ws: input.id, _confirm_name: input.confirmName ?? null });
      let filesLeft = false;
      try {
        const paths = (summary?.storage_paths ?? []).map((p) => documentObjectPath({ storage_path: /^https?:/.test(p) ? null : p, file_url: p })).filter((p): p is string => !!p);
        if (paths.length) {
          const { error } = await supabase.storage.from("idea-documents").remove(paths);
          if (error) filesLeft = true;
        }
      } catch { filesLeft = true; }
      return { summary, filesLeft };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      qc.invalidateQueries({ queryKey: ["ideas"] });
      toast({ title: "Workspace deleted" });
    },
    onError: (e: Error) => toast({ title: "Couldn't delete the workspace", description: friendlyTeamError(e), variant: "destructive" }),
  });

  const setArchived = useMutation({
    mutationFn: (input: { id: string; archived: boolean }) => rpc("set_workspace_archived", { _ws: input.id, _archived: input.archived }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      qc.invalidateQueries({ queryKey: ["workspace-detail", v.id] });
      toast({ title: v.archived ? "Workspace archived" : "Workspace restored", description: v.archived ? "It is read-only for everyone until you restore it." : "Your team can edit it again." });
    },
    onError: (e: Error) => toast({ title: "Couldn't update the workspace", description: friendlyTeamError(e), variant: "destructive" }),
  });

  const leaveWorkspace = useMutation({
    mutationFn: (id: string) => rpc("remove_workspace_member", { _ws: id, _user: user?.id }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["idea-workspaces"] }); toast({ title: "You left the workspace" }); },
    onError: (e: Error) => toast({ title: "Couldn't leave the workspace", description: friendlyTeamError(e), variant: "destructive" }),
  });

  return { workspaces, isLoading, isError, error, refetch, createWorkspace, deleteWorkspace, setArchived, leaveWorkspace, loadDeletionSummary, STAGES };
}

export interface DetailMeta { version: number; updated_by: string | null; updated_at: string | null }
interface DetailsData { map: Record<string, Record<string, string>>; meta: Record<string, DetailMeta> }
const NO_DETAILS: DetailsData = { map: {}, meta: {} };

/** Tracks "saving / saved / error" for the indicator, and fades "saved" back to nothing. */
function useSaveTracker() {
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef(0);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const track = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (timer.current) clearTimeout(timer.current);
    inFlight.current += 1;
    setState("saving");
    try {
      const out = await fn();
      inFlight.current -= 1;
      if (inFlight.current === 0) { setState("saved"); timer.current = setTimeout(() => setState("idle"), 4000); }
      return out;
    } catch (e) {
      inFlight.current -= 1;
      setState("error");
      throw e;
    }
  }, []);
  return { saveState: state, track };
}

export function useWorkspaceDetail(workspaceId: string | undefined) {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { saveState, track } = useSaveTracker();
  const sync = useWorkspaceRealtime(workspaceId);

  const { data: workspace, isLoading, isError, refetch } = useQuery({
    queryKey: ["workspace-detail", workspaceId],
    queryFn: async () => {
      if (!workspaceId) return null;
      const { data, error } = await supabase.from("idea_workspaces").select("*").eq("id", workspaceId).single();
      if (error) throw error;
      return data as unknown as IdeaWorkspace;
    },
    enabled: !!workspaceId,
    retry: false,
  });

  // My role comes from the database (ws_role); a removed member gets null and the page shows "no access" instead of stale data.
  const roleQ = useQuery({
    queryKey: ["workspace-role", workspaceId],
    queryFn: async () => { const r = await rpc<string | null>("ws_role", { _ws: workspaceId }); return r ? asRole(r) : null; },
    enabled: !!workspaceId && !!workspace,
    retry: false,
  });
  const role: WorkspaceRole | null = roleQ.data ?? null;
  const archived = !!workspace?.archived_at;
  const canEdit = canEditRole(role, archived);
  const isAdmin = role === "admin";
  const isOwner = !!user && !!workspace && workspace.user_id === user.id;

  /** Asks the database to recalculate progress / stage / health from the real data, then reloads the workspace. */
  const refreshProgress = useMutation({
    mutationFn: () => rpc("refresh_workspace_progress", { _ws: workspaceId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-detail", workspaceId] });
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
    },
  });

  /** Anything that changes the score is followed by a reload of the number the database recalculated. */
  const reloadProgress = () => {
    qc.invalidateQueries({ queryKey: ["workspace-detail", workspaceId] });
    qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
  };

  /** Edit name / description / domain / settings. Carries the version it was loaded at, so a stale form is refused instead of overwriting. */
  const updateWorkspace = useMutation({
    mutationFn: async (updates: Partial<Pick<IdeaWorkspace, "idea_name" | "one_liner" | "domain" | "settings">> & { version?: number }) => track(async () => {
      if (!workspaceId) throw new Error("No workspace");
      const version = updates.version ?? workspace?.version;
      const { data, error } = await db.from("idea_workspaces").update({ ...updates, version }).eq("id", workspaceId).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("You don't have permission to edit this workspace.");
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-detail", workspaceId] });
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
    },
    onError: (e: Error) => { if (isConflictError(e)) qc.invalidateQueries({ queryKey: ["workspace-detail", workspaceId] }); },
  });

  // ---- Idea Details sections (one versioned row per section) ----
  const detailsQ = useQuery({
    queryKey: ["workspace-details", workspaceId],
    queryFn: async (): Promise<DetailsData> => {
      if (!workspaceId) return NO_DETAILS;
      const { data, error } = await db.from("idea_details").select("section, data, version, updated_by, updated_at").eq("workspace_id", workspaceId);
      if (error) throw error;
      const out: DetailsData = { map: {}, meta: {} };
      (data ?? []).forEach((d) => { out.map[d.section] = d.data; out.meta[d.section] = { version: d.version ?? 1, updated_by: d.updated_by ?? null, updated_at: d.updated_at ?? null }; });
      return out;
    },
    enabled: !!workspaceId,
  });
  const details = detailsQ.data?.map ?? NO_DETAILS.map;
  const detailMeta = detailsQ.data?.meta ?? NO_DETAILS.meta;

  /** Saves a section against the version it was based on. If someone saved first the call fails with a conflict and nothing is overwritten. */
  const saveDetail = useMutation({
    mutationFn: async ({ section, data, expectedVersion }: { section: string; data: Record<string, string>; expectedVersion?: number | null }) => track(async () => {
      if (!workspaceId) throw new Error("No workspace");
      const cached = qc.getQueryData<DetailsData>(["workspace-details", workspaceId]);
      const expected = expectedVersion !== undefined ? expectedVersion : (cached?.meta[section]?.version ?? null);
      return rpc<{ section: string; data: Record<string, string>; version: number; updated_by: string | null; updated_at: string }>("save_workspace_section", {
        _ws: workspaceId, _section: section, _data: data, _expected_version: expected,
      });
    }),
    onSuccess: (row) => {
      qc.setQueryData<DetailsData>(["workspace-details", workspaceId], (old) => {
        const base = old ?? { map: {}, meta: {} };
        return { map: { ...base.map, [row.section]: row.data }, meta: { ...base.meta, [row.section]: { version: row.version, updated_by: row.updated_by, updated_at: row.updated_at } } };
      });
      reloadProgress();
    },
    onError: (e: Error) => {
      if (isConflictError(e)) qc.invalidateQueries({ queryKey: ["workspace-details", workspaceId] });   // fetch what the other person saved
      else toast({ title: "Couldn't save", description: friendlyTeamError(e), variant: "destructive" });
    },
  });

  // ---- Tasks ----
  const { data: tasks = [], isLoading: tasksLoading } = useQuery({
    queryKey: ["workspace-tasks", workspaceId],
    queryFn: async () => {
      if (!workspaceId) return [];
      const { data, error } = await supabase.from("idea_tasks").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceId,
  });

  const { data: assigneeRows = [] } = useQuery({
    queryKey: ["workspace-assignees", workspaceId],
    queryFn: async () => {
      if (!workspaceId) return [];
      const { data, error } = await db.from("idea_task_assignees").select("task_id, user_id, assigned_by, created_at").eq("workspace_id", workspaceId);
      if (error) throw error;
      return (data ?? []) as { task_id: string; user_id: string; assigned_by: string | null; created_at: string }[];
    },
    enabled: !!workspaceId,
  });
  const assignees = useMemo(() => groupAssignees(assigneeRows), [assigneeRows]);

  const createTask = useMutation({
    mutationFn: async (input: { title: string; description?: string; priority?: string; due_date?: string | null; assignees?: string[]; request_id?: string }) => track(async () => {
      if (!user || !workspaceId) throw new Error("Missing context");
      const { assignees: who, request_id, ...fields } = input;
      const { data, error } = await db.from("idea_tasks").insert({ ...fields, workspace_id: workspaceId, user_id: user.id, client_request_id: request_id ?? newId() }).select("id").single();
      if (error) throw error;
      if (who?.length) {
        const { error: aErr } = await db.from("idea_task_assignees").insert(who.map((u) => ({ task_id: data.id, user_id: u, workspace_id: workspaceId, assigned_by: user.id })));
        if (aErr) throw aErr;
      }
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["workspace-tasks", workspaceId] }); qc.invalidateQueries({ queryKey: ["workspace-assignees", workspaceId] }); reloadProgress(); },
    onError: (e: Error) => toast({ title: "Couldn't add the task", description: friendlyTeamError(e), variant: "destructive" }),
  });

  /** Updates carry the task's version: if a teammate changed it meanwhile the update is refused and the fresh copy is loaded. */
  const updateTask = useMutation({
    mutationFn: async ({ id, ...updates }: { id: string; [key: string]: unknown }) => track(async () => {
      const cached = qc.getQueryData<{ id: string; version?: number }[]>(["workspace-tasks", workspaceId])?.find((t) => t.id === id);
      const { data, error } = await db.from("idea_tasks").update({ ...updates, ...(cached?.version != null ? { version: cached.version } : {}) }).eq("id", id).select("id");
      if (error) throw error;
      if (!data || data.length === 0) throw new Error("You don't have permission to change this task.");
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["workspace-tasks", workspaceId] }); reloadProgress(); },
    onError: (e: Error) => {
      qc.invalidateQueries({ queryKey: ["workspace-tasks", workspaceId] });
      toast({ title: isConflictError(e) ? "Task changed by a teammate" : "Couldn't update the task", description: friendlyTeamError(e), variant: "destructive" });
    },
  });

  const deleteTask = useMutation({
    mutationFn: async (id: string) => track(async () => {
      const { error } = await supabase.from("idea_tasks").delete().eq("id", id);
      if (error) throw error;
    }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["workspace-tasks", workspaceId] }); reloadProgress(); },
    onError: (e: Error) => toast({ title: "Couldn't delete the task", description: friendlyTeamError(e), variant: "destructive" }),
  });

  /** Replaces the people responsible for a task (only the differences are written). */
  const setTaskAssignees = useMutation({
    mutationFn: async ({ taskId, userIds }: { taskId: string; userIds: string[] }) => track(async () => {
      if (!user || !workspaceId) throw new Error("Missing context");
      const current = assignees[taskId] ?? [];
      const add = userIds.filter((u) => !current.includes(u));
      const remove = current.filter((u) => !userIds.includes(u));
      if (remove.length) { const { error } = await db.from("idea_task_assignees").delete().eq("task_id", taskId).in("user_id", remove); if (error) throw error; }
      if (add.length) { const { error } = await db.from("idea_task_assignees").insert(add.map((u) => ({ task_id: taskId, user_id: u, workspace_id: workspaceId, assigned_by: user.id }))); if (error) throw error; }
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workspace-assignees", workspaceId] }),
    onError: (e: Error) => { qc.invalidateQueries({ queryKey: ["workspace-assignees", workspaceId] }); toast({ title: "Couldn't change the assignment", description: friendlyTeamError(e), variant: "destructive" }); },
  });

  // ---- Documents (private bucket: the file is reached through a short-lived signed link) ----
  const { data: documents = [] } = useQuery({
    queryKey: ["workspace-documents", workspaceId],
    queryFn: async () => {
      if (!workspaceId) return [];
      const { data, error } = await supabase.from("idea_documents").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceId,
  });

  const uploadDocument = useMutation({
    mutationFn: async (file: File) => track(async () => {
      if (!user || !workspaceId) throw new Error("Missing context");
      const contentProblem = (await checkFileContent(file)) ?? (await validateUpload(file, "idea-documents"));
      if (contentProblem) throw new Error(contentProblem);
      const safe = file.name.replace(/[^\w.\- ()]+/g, "_");
      const filePath = `${user.id}/${workspaceId}/${Date.now()}_${safe}`;
      const { error: uploadError } = await supabase.storage.from("idea-documents").upload(filePath, file);
      if (uploadError) throw uploadError;
      await verifyOrThrow("idea-documents", filePath);
      const { error } = await db.from("idea_documents").insert({
        workspace_id: workspaceId, user_id: user.id, name: file.name, file_url: filePath, storage_path: filePath, file_type: file.type, file_size: file.size,
      });
      if (error) {
        await supabase.storage.from("idea-documents").remove([filePath]);     // no orphan file when the record is refused
        throw error;
      }
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-documents", workspaceId] });
      toast({ title: "Document uploaded" });
    },
    onError: (e: Error) => toast({ title: "Upload failed", description: friendlyTeamError(e), variant: "destructive" }),
  });

  /** A 5-minute link to the file. Throws a readable error when the person no longer has access. */
  const signedDocumentUrl = useCallback(async (doc: { storage_path?: string | null; file_url?: string | null }) => {
    const path = documentObjectPath(doc);
    if (!path) throw new Error("This document's file could not be located.");
    const { data, error } = await supabase.storage.from("idea-documents").createSignedUrl(path, 300);
    if (error || !data?.signedUrl) throw new Error("You don't have access to this file any more, or it was removed.");
    return data.signedUrl;
  }, []);

  const deleteDocument = useMutation({
    mutationFn: async (doc: { id: string; storage_path?: string | null; file_url?: string | null }) => track(async () => {
      const { error } = await supabase.from("idea_documents").delete().eq("id", doc.id);
      if (error) throw error;
      const path = documentObjectPath(doc);
      if (path) await supabase.storage.from("idea-documents").remove([path]).catch(() => undefined);   // best effort: the record is already gone
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workspace-documents", workspaceId] }),
    onError: (e: Error) => toast({ title: "Couldn't remove the document", description: friendlyTeamError(e), variant: "destructive" }),
  });

  // ---- Feedback ----
  const { data: feedback = [] } = useQuery({
    queryKey: ["workspace-feedback", workspaceId],
    queryFn: async () => {
      if (!workspaceId) return [];
      const { data, error } = await supabase.from("idea_feedback").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false });
      if (error) throw error;
      const userIds = [...new Set(data.map((f) => f.user_id))];
      const { data: profiles } = await supabase.from("profiles").select("id, full_name, avatar_url").in("id", userIds);
      const profileMap = new Map(profiles?.map((p) => [p.id, p]) || []);
      return data.map((f) => ({ ...f, author: profileMap.get(f.user_id) }));
    },
    enabled: !!workspaceId,
  });

  const addFeedback = useMutation({
    mutationFn: async (content: string) => track(async () => {
      if (!user || !workspaceId) throw new Error("Missing context");
      const { error } = await supabase.from("idea_feedback").insert({ workspace_id: workspaceId, user_id: user.id, content });
      if (error) throw error;
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["workspace-feedback", workspaceId] }),
    onError: (e: Error) => toast({ title: "Couldn't add the feedback", description: friendlyTeamError(e), variant: "destructive" }),
  });

  // ---- Validations ----
  const { data: validations = [] } = useQuery({
    queryKey: ["workspace-validations", workspaceId],
    queryFn: async () => {
      if (!workspaceId) return [];
      const { data, error } = await supabase.from("idea_validations").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceId,
  });

  // ---- sharing to Ideas Hub (the owner publishes; see share_workspace_to_hub) ----
  const share = useMutation({
    mutationFn: (d: ShareDraft & { publish: boolean }) => rpc<{ idea_id: string; is_published: boolean }>("share_workspace_to_hub", {
      _ws: workspaceId, _title: d.title.trim(), _description: d.description.trim(), _domain: d.domain.trim(),
      _target_market: d.target_market.trim() || null, _problem: d.problem_statement.trim() || null, _solution: d.solution.trim() || null, _publish: d.publish,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["workspace-detail", workspaceId] });
      qc.invalidateQueries({ queryKey: ["idea-workspaces"] });
      qc.invalidateQueries({ queryKey: ["ideas"] });
    },
  });

  return {
    workspace, isLoading, isError, refetch, updateWorkspace, refreshProgress, share,
    role, canEdit, isAdmin, isOwner, archived, sync, saveState,
    details, detailMeta, saveDetail,
    tasks, tasksLoading, assignees, createTask, updateTask, deleteTask, setTaskAssignees,
    documents, uploadDocument, deleteDocument, signedDocumentUrl,
    feedback, addFeedback,
    validations,
    STAGES,
  };
}

