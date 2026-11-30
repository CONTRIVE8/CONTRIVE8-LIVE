// React Query hooks for the admin screens. Reads and writes go through lib/adminApi (audited database functions).
// A success toast is shown only after the server confirmed the change; a failure shows the server's own message.
import { useMutation, useQuery, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import * as api from "@/lib/adminApi";
import type { AiSettings } from "@/lib/adminApi";
import { isMaintenanceError } from "@/lib/maintenance";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

/** Runs an admin write, refreshes what changed, and reports the real outcome. */
function useAdminWrite<A, R>(fn: (a: A) => Promise<R>, opts: { success: string | ((r: R, a: A) => string); invalidate?: string[][]; failure?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, a) => {
      for (const k of opts.invalidate ?? [["admin"]]) void qc.invalidateQueries({ queryKey: k });
      void qc.invalidateQueries({ queryKey: ["admin", "pending"] });
      toast({ title: typeof opts.success === "function" ? opts.success(r, a) : opts.success });
    },
    onError: (e) => toast({ title: isMaintenanceError(e) ? "Under maintenance" : (opts.failure ?? "That did not work"), description: msg(e), variant: "destructive" }),
  });
}

// ---- sidebar badges / admin check ---------------------------------------------------------------------------------------
export function usePendingCounts() {
  return useQuery({ queryKey: ["admin", "pending"], queryFn: api.getPendingCounts, refetchInterval: 60_000, retry: false });
}

// ---- dashboards ---------------------------------------------------------------------------------------------------------
export const useOverview = () => useQuery({ queryKey: ["admin", "overview"], queryFn: api.getOverview, refetchInterval: 120_000 });
export const useAnalytics = (from: string, to: string) => useQuery({ queryKey: ["admin", "analytics", from, to], queryFn: () => api.getAnalytics(from, to), placeholderData: keepPreviousData });
export const useFunnel = (from?: string, to?: string) => useQuery({ queryKey: ["admin", "funnel", from ?? "", to ?? ""], queryFn: () => api.getFunnel(from, to), placeholderData: keepPreviousData });

// ---- users --------------------------------------------------------------------------------------------------------------
export function useAdminUsers(p: { search: string; role: string; status: string; limit: number; offset: number }) {
  return useQuery({ queryKey: ["admin", "users", p], queryFn: () => api.listUsers(p), placeholderData: keepPreviousData });
}
export const useSetUserRole = () =>
  useAdminWrite((a: { userId: string; role: api.AppRoleName; reason?: string }) => api.setUserRole(a.userId, a.role, a.reason), { success: (_r, a) => (a.role === "admin" ? "Admin access granted" : "Role updated"), failure: "Could not change the role" });
export const useRemoveAdmin = () =>
  useAdminWrite((a: { userId: string; reason: string }) => api.removeAdmin(a.userId, a.reason), { success: "Admin access removed", failure: "Could not remove admin access" });
export const useBanUser = () =>
  useAdminWrite((a: { userId: string; banned: boolean; reason?: string }) => api.banUser(a.userId, a.banned, a.reason), { success: (_r, a) => (a.banned ? "Account suspended" : "Account restored"), failure: "Could not update the account" });

// ---- reports ------------------------------------------------------------------------------------------------------------
export function useReports(p: { status: string; limit: number; offset: number }) {
  return useQuery({ queryKey: ["admin", "reports", p], queryFn: () => api.listReports(p), placeholderData: keepPreviousData });
}
export const useResolveReport = () =>
  useAdminWrite((a: { id: string; status: "reviewed" | "resolved" | "dismissed"; note?: string }) => api.resolveReport(a.id, a.status, a.note),
    { success: (_r, a) => (a.status === "reviewed" ? "Marked as reviewed" : a.status === "resolved" ? "Report resolved" : "Report dismissed"), failure: "Could not update the report" });

// ---- content: talents / hackathons --------------------------------------------------------------------
const contentKeys = [["admin"], ["talents"], ["hackathons"]];
export const useSetTalentFeatured = () => useAdminWrite((a: { id: string; featured: boolean }) => api.setTalentFeatured(a.id, a.featured), { success: (_r, a) => (a.featured ? "Talent featured" : "Talent no longer featured"), invalidate: contentKeys });
export const useDeleteTalent = () => useAdminWrite((a: { id: string; reason: string }) => api.deleteTalent(a.id, a.reason), { success: "Talent profile deleted", invalidate: contentKeys });
export const useSetHackathonVerified = () => useAdminWrite((a: { id: string; verified: boolean; reason?: string }) => api.setHackathonVerified(a.id, a.verified, a.reason), { success: (_r, a) => (a.verified ? "Hackathon verified" : "Verification removed"), invalidate: contentKeys });

// ---- activity log -------------------------------------------------------------------------------------------------------
export function useActivity(p: { search: string; action: string; target?: string; from?: string; to?: string; severity?: string; outcome?: string; limit: number; offset: number }) {
  return useQuery({ queryKey: ["admin", "activity", p], queryFn: () => api.listActivity(p), placeholderData: keepPreviousData });
}

// ---- platform settings --------------------------------------------------------------------------------------------------
export const usePlatformSettings = () => useQuery({ queryKey: ["admin", "settings"], queryFn: api.getPlatformSettings });
export function useUpdatePlatformSettings() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (a: { changes: Parameters<typeof api.updatePlatformSettings>[0]; reason?: string; version: number }) => api.updatePlatformSettings(a.changes, a.reason, a.version),
    onSuccess: (saved) => {
      // what the server returned is the truth: put it straight into the cache
      qc.setQueryData(["admin", "settings"], saved);
      void qc.invalidateQueries({ queryKey: ["platform-status"] });
      void qc.invalidateQueries({ queryKey: ["admin", "activity"] });
      toast({ title: "Settings saved" });
    },
    onError: (e) => {
      void qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      toast({ title: "Settings were not saved", description: msg(e), variant: "destructive" });
    },
  });
}
/** Signed-out safe: used by the sign-up page, the maintenance gate and the public pages. */
export const usePlatformStatus = () => useQuery({ queryKey: ["platform-status"], queryFn: api.getPlatformStatus, staleTime: 30_000, retry: 1 });

// ---- AI settings / usage ------------------------------------------------------------------------------------------------
export function useAdminAiSettings() {
  return useQuery({
    queryKey: ["admin", "ai-settings"],
    queryFn: async (): Promise<AiSettings> => {
      const { data, error } = await db.from("ai_settings").select("id, validation_weights, modules_enabled, match_weights, updated_at, updated_by").maybeSingle();
      if (error) throw new api.AdminApiError(api.cleanMessage(error.message), error.code);
      if (!data) throw new Error("AI settings have not been created yet");
      let updated_by: AiSettings["updated_by"] = null;
      if (data.updated_by) {
        const { data: p } = await db.from("profiles").select("id, full_name").eq("id", data.updated_by).maybeSingle();
        updated_by = { id: data.updated_by, name: p?.full_name ?? null };
      }
      return { ...data, updated_by } as AiSettings;
    },
  });
}
export function useUpdateAiSettings() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (p: Parameters<typeof api.updateAiSettings>[0]) => api.updateAiSettings(p),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["admin", "ai-settings"] }); void qc.invalidateQueries({ queryKey: ["admin", "activity"] }); toast({ title: "AI settings saved" }); },
    onError: (e) => toast({ title: "AI settings were not saved", description: msg(e), variant: "destructive" }),
  });
}
export const useAdminAiUsage = (hours = 24) => useQuery({ queryKey: ["admin", "ai-usage", hours], queryFn: () => api.getAiUsage(hours), refetchInterval: 60_000 });

// ---- broadcast ----------------------------------------------------------------------------------------------------------
export const useBroadcastAudience = (roles: string[]) => useQuery({ queryKey: ["admin", "audience", [...roles].sort().join(",")], queryFn: () => api.getBroadcastAudience(roles), enabled: roles.length > 0 });
export function useBroadcastHistory() {
  return useQuery({
    queryKey: ["admin", "broadcasts"],
    queryFn: async () => {
      const { data, error } = await db.from("broadcast_messages").select("id, title, body, target_roles, recipients_count, delivered_count, status, created_at").order("created_at", { ascending: false }).limit(50);
      if (error) throw new api.AdminApiError(api.cleanMessage(error.message), error.code);
      return (data ?? []) as { id: string; title: string; body: string; target_roles: string[]; recipients_count: number; delivered_count: number; status: string; created_at: string }[];
    },
  });
}
export function useSendBroadcast() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (a: { title: string; body: string; roles: string[]; key: string }) => api.sendBroadcast(a.title, a.body, a.roles, a.key),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ["admin", "broadcasts"] });
      void qc.invalidateQueries({ queryKey: ["admin", "activity"] });
      toast({ title: r.duplicate ? "Already sent" : "Broadcast delivered", description: `${r.delivered} ${r.delivered === 1 ? "person" : "people"} received it` });
    },
    onError: (e) => toast({ title: "Broadcast was not sent", description: msg(e), variant: "destructive" }),
  });
}

// ---- paged, searchable table reads for the content screens (talents, hackathons) ------------------------
import { sanitizeSearch } from "@/lib/adminUtils";
export function useAdminList<T = Record<string, unknown>>(
  name: string, table: string,
  p: { select?: string; search?: string; searchCols?: string[]; eq?: Record<string, string | boolean>; order?: string; limit: number; offset: number },
) {
  return useQuery({
    queryKey: ["admin", "list", name, p],
    queryFn: async () => {
      let q = db.from(table).select(p.select ?? "*", { count: "exact" });
      const s = sanitizeSearch(p.search ?? "");
      if (s && p.searchCols?.length) q = q.or(p.searchCols.map((c) => `${c}.ilike.%${s}%`).join(","));
      for (const [k, v] of Object.entries(p.eq ?? {})) q = q.eq(k, v);
      q = q.order(p.order ?? "created_at", { ascending: false }).range(p.offset, p.offset + p.limit - 1);
      const { data, error, count } = await q;
      if (error) throw new api.AdminApiError(api.cleanMessage(error.message), error.code);
      return { rows: (data ?? []) as T[], total: count ?? (data?.length ?? 0) };
    },
    placeholderData: keepPreviousData,
  });
}

/** id -> display name for a page of rows (one small query, only the names). */
export function usePersonNames(ids: (string | null | undefined)[]) {
  const list = [...new Set(ids.filter((x): x is string => !!x))].sort();
  return useQuery({
    queryKey: ["admin", "names", list],
    enabled: list.length > 0,
    queryFn: async () => {
      const { data, error } = await db.from("profiles").select("id, full_name, username").in("id", list);
      if (error) throw new api.AdminApiError(api.cleanMessage(error.message), error.code);
      return new Map<string, string>((data ?? []).map((p: { id: string; full_name: string | null; username: string | null }) => [p.id, p.full_name || (p.username ? `@${p.username}` : "Member")]));
    },
  });
}

// ======================================================================================================================
// Admin improvements: CSV export, admin access, lists with bulk actions, moderation, email overview
// ======================================================================================================================
import { useCallback, useRef, useState } from "react";
import { csvLine, downloadCsv, exportFileName } from "@/lib/csv";

export interface ExportState { running: boolean; rows: number; total: number | null; error: string | null }

/**
 * Downloads a dataset as CSV. Rows arrive one page (<= 1000 rows) at a time and are kept as text pieces, so the browser never holds
 * the whole dataset as objects. The server decides which columns exist, checks the caller is an admin and records the export.
 */
export function useAdminExport(dataset: api.ExportDataset) {
  const { toast } = useToast();
  const [state, setState] = useState<ExportState>({ running: false, rows: 0, total: null, error: null });
  const busy = useRef(false);
  const run = useCallback(async (filters: Record<string, unknown> = {}) => {
    if (busy.current) return;           // one export at a time per button, even on a double click
    busy.current = true;
    setState({ running: true, rows: 0, total: null, error: null });
    try {
      const parts: string[] = [];
      let after: string | null = null; let n = 0; let total = 0; let header = false;
      for (let guard = 0; guard < 100; guard++) {
        const page: api.ExportPage = await api.exportPage(dataset, filters, after);
        total = page.total;
        if (!header) { parts.push(csvLine(page.columns) + "\r\n"); header = true; }
        if (page.rows.length) parts.push(page.rows.map((r) => csvLine(r)).join("\r\n") + "\r\n");
        n += page.rows.length;
        setState({ running: true, rows: n, total, error: null });
        if (!page.next) break;
        after = page.next;
      }
      downloadCsv(exportFileName(dataset), parts);
      setState({ running: false, rows: n, total, error: null });
      toast({ title: n === 0 ? "Nothing to export" : "Export ready", description: n === 0 ? "No rows match the current filters, so the file only has its header." : `${n} ${n === 1 ? "row" : "rows"} saved to your downloads.` });
    } catch (e) {
      const text = msg(e);
      setState({ running: false, rows: 0, total: null, error: text });
      toast({ title: "Export failed", description: text, variant: "destructive" });
    } finally { busy.current = false; }
  }, [dataset, toast]);
  return { ...state, run };
}

// ---- admin access --------------------------------------------------------------------------------------------------------
export const useAdminRoster = () => useQuery({ queryKey: ["admin", "roster"], queryFn: api.listAdmins, retry: false });

// ---- hackathons / talents (server-side search, filters, sort, paging) ----------------------------------------------------
export const useHackathonList = (q: api.ListQuery) => useQuery({ queryKey: ["admin", "hackathon-list", q], queryFn: () => api.listHackathons(q), placeholderData: keepPreviousData });
export const useTalentList = (q: api.ListQuery) => useQuery({ queryKey: ["admin", "talent-list", q], queryFn: () => api.listTalents(q), placeholderData: keepPreviousData });

function useBulk<A>(fn: (a: A) => Promise<api.BulkResult>, label: (a: A) => string) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r, a) => {
      for (const k of [["admin"], ["talents"], ["hackathons"]]) void qc.invalidateQueries({ queryKey: k });
      toast(r.failed === 0
        ? { title: `${label(a)}: done`, description: `${r.succeeded} of ${r.requested} updated.` }
        : { title: `${label(a)}: ${r.succeeded} of ${r.requested} updated`, description: `${r.failed} could not be changed. See the list for each reason.`, variant: r.succeeded === 0 ? "destructive" : "default" });
    },
    onError: (e) => toast({ title: `${label({} as A)} did not run`, description: msg(e), variant: "destructive" }),
  });
}
export const useBulkHackathons = () => useBulk((a: { ids: string[]; action: api.HackathonBulkAction; reason?: string }) => api.bulkHackathons(a.ids, a.action, a.reason), (a) => `Hackathons (${a.action ?? "bulk"})`);
export const useBulkTalents = () => useBulk((a: { ids: string[]; action: api.TalentBulkAction; reason?: string; confirm?: string }) => api.bulkTalents(a.ids, a.action, a.reason, a.confirm), (a) => `Talents (${a.action ?? "bulk"})`);

// ---- moderation ------------------------------------------------------------------------------------------------------------
export const useModerationQueue = (q: api.ListQuery) => useQuery({ queryKey: ["admin", "moderation", "queue", q], queryFn: () => api.listModerationQueue(q), placeholderData: keepPreviousData });
export const useModerationItem = (type: api.ModContentType | null, id: string | null) =>
  useQuery({ queryKey: ["admin", "moderation", "item", type, id], queryFn: () => api.getModerationItem(type!, id!), enabled: !!type && !!id });
export const useModerate = () =>
  useAdminWrite((a: { type: api.ModContentType; id: string; action: api.ModAction; reason: string; report?: string | null }) => api.moderateContent(a.type, a.id, a.action, a.reason, a.report),
    { success: (_r, a) => ({ hide: "Content hidden", remove: "Content removed", restore: "Content restored", dismiss: "Report dismissed", resolve: "Report resolved" }[a.action]), invalidate: [["admin", "moderation"], ["admin", "reports"], ["admin"]], failure: "Moderation did not go through" });

// ---- email --------------------------------------------------------------------------------------------------------------------
export const useEmailOverview = () => useQuery({ queryKey: ["admin", "email-overview"], queryFn: api.getEmailOverview, refetchInterval: 60_000, retry: false });


// ---- Match Engine Control -----------------------------------------------------------------------------------------------
export const useMatchConfig = () => useQuery({ queryKey: ["admin", "match", "config"], queryFn: api.getMatchConfig, retry: false });
export const useMatchHistory = (limit = 20) => useQuery({ queryKey: ["admin", "match", "history", limit], queryFn: () => api.getMatchHistory(limit, 0), retry: false });
export const usePublishMatchConfig = () =>
  useAdminWrite((a: { config: api.MatchConfig; expectedVersion: number; reason: string }) => api.publishMatchConfig(a.config, a.expectedVersion, a.reason),
    { success: (r) => `Match settings published (version ${r.version})`, invalidate: [["admin", "match"], ["admin", "activity"]], failure: "The settings were not published" });
export const useRollbackMatchConfig = () =>
  useAdminWrite((a: { toVersion: number; expectedVersion: number; reason: string }) => api.rollbackMatchConfig(a.toVersion, a.expectedVersion, a.reason),
    { success: (r) => `Restored as version ${r.version}`, invalidate: [["admin", "match"], ["admin", "activity"]], failure: "The settings were not restored" });

// ---- Realtime Monitor ---------------------------------------------------------------------------------------------------
export const useMonitorSummary = (hours: number) => useQuery({ queryKey: ["admin", "monitor", "summary", hours], queryFn: () => api.getMonitorSummary(hours), retry: false, refetchInterval: 60_000 });
