import { useEffect, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { SyncState } from "@/lib/teamWorkspace";

/**
 * Real-time collaboration plumbing. The database publishes every change to the shared workspace tables; each member's browser listens (Supabase
 * applies THAT member's row-level security to what it delivers, and a removed member stops receiving) and refreshes exactly the data that changed.
 * What is on screen is always re-read from the database - nothing is trusted from the event itself - so a missed event can only delay an update,
 * never show something wrong. After a dropped connection the whole workspace is re-read.
 */

/** Which cached queries a change in `table` makes stale (pure, so it can be tested). */
export function queryKeysForChange(table: string, ws: string): unknown[][] {
  switch (table) {
    case "idea_tasks": return [["workspace-tasks", ws], ["workspace-detail", ws], ["workspace-activity", ws]];
    case "idea_task_assignees": return [["workspace-assignees", ws], ["workspace-members", ws], ["workspace-activity", ws]];
    case "idea_task_comments": return [["task-comments"], ["workspace-activity", ws]];
    case "idea_details": return [["workspace-details", ws], ["workspace-detail", ws], ["workspace-activity", ws]];
    case "idea_documents": return [["workspace-documents", ws], ["workspace-activity", ws]];
    case "idea_feedback": return [["workspace-feedback", ws], ["workspace-activity", ws]];
    case "idea_notes": return [["idea-notes", ws]];
    case "idea_validations": return [["workspace-validations", ws], ["idea-evolution", ws], ["risk-analysis", ws], ["workspace-detail", ws]];
    case "idea_versions": return [["idea-evolution", ws], ["risk-analysis", ws]];
    case "pitch_decks": return [["pitch-decks", ws], ["workspace-detail", ws]];
    case "workspace_members": return [["workspace-members", ws], ["workspace-connections", ws], ["workspace-role", ws], ["workspace-detail", ws], ["workspace-activity", ws], ["workspace-assignees", ws], ["idea-workspaces"]];
    case "workspace_invitations": return [["workspace-invitations", ws], ["workspace-connections", ws], ["workspace-activity", ws]];
    case "workspace_activity": return [["workspace-activity", ws]];
    case "idea_workspaces": return [["workspace-detail", ws], ["idea-workspaces"]];
    default: return [];
  }
}

export const WORKSPACE_TABLES = [
  "idea_tasks", "idea_task_assignees", "idea_task_comments", "idea_details", "idea_documents", "idea_feedback", "idea_notes",
  "idea_validations", "idea_versions", "pitch_decks", "workspace_members", "workspace_invitations", "workspace_activity",
] as const;

function makeFlusher(qc: QueryClient) {
  const pending = new Map<string, unknown[]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    for (const key of pending.values()) qc.invalidateQueries({ queryKey: key });
    pending.clear();
  };
  return {
    add(keys: unknown[][]) {
      for (const k of keys) pending.set(JSON.stringify(k), k);
      if (!timer) timer = setTimeout(flush, 120);       // a burst of changes becomes one refresh
    },
    stop() { if (timer) clearTimeout(timer); timer = null; pending.clear(); },
  };
}

/** Subscribes to one workspace while its screen is open. Returns the connection state for the "Live" indicator. */
export function useWorkspaceRealtime(workspaceId: string | undefined): SyncState {
  const qc = useQueryClient();
  const [state, setState] = useState<SyncState>("connecting");
  const wasLive = useRef(false);

  useEffect(() => {
    if (!workspaceId) return;
    setState("connecting");
    wasLive.current = false;
    const flusher = makeFlusher(qc);
    let channel = supabase.channel(`workspace-${workspaceId}`);
    for (const table of WORKSPACE_TABLES) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `workspace_id=eq.${workspaceId}` }, () => flusher.add(queryKeysForChange(table, workspaceId)));
    }
    channel = channel.on("postgres_changes", { event: "*", schema: "public", table: "idea_workspaces", filter: `id=eq.${workspaceId}` }, () => flusher.add(queryKeysForChange("idea_workspaces", workspaceId)));
    channel.subscribe((status: string) => {
      if (status === "SUBSCRIBED") {
        setState("live");
        if (wasLive.current) {
          // we were offline for a while: re-read everything instead of guessing what was missed
          for (const t of WORKSPACE_TABLES) flusher.add(queryKeysForChange(t, workspaceId));
          flusher.add(queryKeysForChange("idea_workspaces", workspaceId));
        }
        wasLive.current = true;
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setState("offline");
      }
    });
    const online = () => { for (const t of WORKSPACE_TABLES) flusher.add(queryKeysForChange(t, workspaceId)); };
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("online", online);
      flusher.stop();
      supabase.removeChannel(channel);
    };
  }, [workspaceId, qc]);

  return state;
}

/** The dashboard lists: my memberships, my invitations and any workspace I can see. Mounted once (ActiveWorkspaceProvider). */
export function useWorkspaceListRealtime(userId: string | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const flusher = makeFlusher(qc);
    const keys = [["idea-workspaces"], ["my-workspace-invitations"]];
    const channel = supabase
      .channel(`workspace-list-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "workspace_members", filter: `user_id=eq.${userId}` }, () => flusher.add(keys))
      .on("postgres_changes", { event: "*", schema: "public", table: "workspace_invitations", filter: `invitee_id=eq.${userId}` }, () => flusher.add(keys))
      .on("postgres_changes", { event: "*", schema: "public", table: "idea_workspaces" }, () => flusher.add([["idea-workspaces"]]))
      .subscribe();
    return () => { flusher.stop(); supabase.removeChannel(channel); };
  }, [userId, qc]);
}
