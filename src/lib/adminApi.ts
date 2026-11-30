// Every admin screen talks to the database through these functions, and ONLY through them. Each one is a database
// function that checks the caller is an admin, validates the input, and records the action in the audit log. Nothing here
// writes a table directly, and nothing here is trusted by the server: the server re-checks everything.
import { supabase } from "@/integrations/supabase/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export class AdminApiError extends Error {
  code?: string;
  hint?: string;
  /** true when the server said the signed-in person is not (or no longer) an admin */
  notAdmin: boolean;
  constructor(message: string, code?: string, hint?: string) {
    super(message);
    this.name = "AdminApiError";
    this.code = code;
    this.hint = hint;
    this.notAdmin = code === "42501" && /admin|suspended/i.test(message);
  }
}

export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args ?? {});
  if (error) throw new AdminApiError(cleanMessage(error.message), error.code, error.hint ?? error.details);
  return data as T;
}

/** Database errors can carry extra detail after a newline; show people the first sentence. */
export function cleanMessage(m: string | undefined | null): string {
  return String(m || "Something went wrong").split("\n")[0].trim();
}

// ---- types (what the functions return) --------------------------------------------------------------------------------
export type BaseRole = "student" | "innovator" | "startup" | "investor";
export type AppRoleName = BaseRole | "mentor" | "admin";

export interface AdminUserRow {
  id: string; full_name: string | null; username: string | null; email: string | null; avatar_url: string | null;
  created_at: string; is_banned: boolean; ban_reason: string | null; roles: string[]; is_mentor: boolean;
}
export interface Paged<T> { total: number; limit: number; offset: number; rows: T[] }
export interface PersonRef { id: string; name: string | null; username?: string | null }
export interface AdminReport {
  id: string; content_type: string; content_id: string; reason: string; description: string | null;
  status: "pending" | "reviewed" | "resolved" | "dismissed"; resolution: string | null; created_at: string; resolved_at: string | null;
  preview: string | null; reporter: PersonRef | null; reviewer: PersonRef | null;
}
export interface ReportsPage extends Paged<AdminReport> { counts: Record<string, number> }
export type Severity = "critical" | "notice" | "info";
export interface AuditEntry {
  id: string; created_at: string; action: string; severity?: Severity; target_type: string | null; target_id: string | null; reason: string | null;
  before: unknown; after: unknown; outcome: string; actor: PersonRef | null; target_user: PersonRef | null;
}
export interface Overview {
  generated_at: string; total_users: number; new_users_7d: number; verified_mentors: number;
  pending_mentor_applications: number; pending_reports: number; published_learning: number; open_hackathons: number; suspended_accounts: number;
}
export interface AnalyticsPoint { day: string; users: number; ideas: number }
export interface Analytics {
  from: string; to: string; generated_at: string; points: AnalyticsPoint[];
  totals_in_range: Record<"users" | "ideas", number>; totals_all_time: Record<"users" | "ideas", number>;
  earliest_record: Record<"users" | "ideas", string | null>; users_by_role: Record<string, number>;
}
export interface FunnelStage { key: string; label: string; count: number; rule: string }
export interface Funnel { from: string | null; to: string | null; generated_at: string; stages: FunnelStage[]; rates: Record<string, number | null> }
export interface PlatformSettings {
  registration_enabled: boolean; email_notifications_enabled: boolean; mentor_applications_enabled: boolean; public_api_enabled: boolean;
  /** per-category email switches (security / sign-in emails are NOT governed by these) */
  email_general_enabled: boolean; email_mentor_enabled: boolean; email_learning_enabled: boolean;
  maintenance_mode: boolean; maintenance_message: string | null; version: number; updated_at: string | null; updated_by: { id: string; name: string | null } | null;
}
export type PlatformStatus = Pick<PlatformSettings, "registration_enabled" | "mentor_applications_enabled" | "maintenance_mode" | "maintenance_message" | "public_api_enabled">;
export interface AiSettings {
  id: string; validation_weights: Record<string, number>; modules_enabled: Record<string, boolean>; match_weights: Record<string, Record<string, number>>;
  updated_at: string | null; updated_by: { id: string; name: string | null } | null;
}
export interface AiUsage {
  window_hours: number; generated_at: string; requests: number; cache_hits: number; cache_hit_rate: number | null; tokens: number;
  avg_latency_ms: number | null; last_event_at: string | null; by_module: { module: string; requests: number; tokens: number }[];
}
export interface BroadcastResult { id: string; delivered: number; status: string; duplicate: boolean }

// ---- reads ------------------------------------------------------------------------------------------------------------
export const getOverview = () => rpc<Overview>("admin_overview");
export const getPendingCounts = () => rpc<{ mentor_applications: number; reports: number; feedback?: number; hackathons?: number }>("admin_pending_counts");
export const getAnalytics = (from?: string, to?: string) => rpc<Analytics>("admin_analytics", { _from: from ?? null, _to: to ?? null });
export const getFunnel = (from?: string, to?: string) => rpc<Funnel>("admin_success_funnel", { _from: from ?? null, _to: to ?? null });
export const listUsers = (p: { search?: string; role?: string; status?: string; limit: number; offset: number }) =>
  rpc<Paged<AdminUserRow>>("admin_list_users", { _search: p.search?.trim() || null, _role: p.role && p.role !== "all" ? p.role : null, _status: p.status && p.status !== "all" ? p.status : null, _limit: p.limit, _offset: p.offset });
export const listReports = (p: { status: string; limit: number; offset: number }) =>
  rpc<ReportsPage>("admin_list_reports", { _status: p.status === "all" ? null : p.status, _limit: p.limit, _offset: p.offset });
export const listActivity = (p: { search?: string; action?: string; target?: string; from?: string; to?: string; severity?: string; outcome?: string; limit: number; offset: number }) =>
  rpc<Paged<AuditEntry>>("admin_activity_log", {
    _search: p.search?.trim() || null, _action: p.action && p.action !== "all" ? p.action : null, _target: p.target && p.target !== "all" ? p.target : null,
    _from: p.from || null, _to: p.to || null, _limit: p.limit, _offset: p.offset,
    _severity: p.severity && p.severity !== "all" ? p.severity : null, _outcome: p.outcome && p.outcome !== "all" ? p.outcome : null,
  });
export const getPlatformSettings = () => rpc<PlatformSettings>("admin_get_platform_settings");
export const getPlatformStatus = () => rpc<PlatformStatus>("get_platform_status");
export const getAiUsage = (hours = 24) => rpc<AiUsage>("admin_ai_usage", { _hours: hours });
export const getBroadcastAudience = (roles: string[]) => rpc<number>("admin_broadcast_audience", { _roles: roles });

// ---- writes (each is one audited database call) -----------------------------------------------------------------------
export const setUserRole = (userId: string, role: AppRoleName, reason?: string) => rpc<{ user_id: string; roles: string[] }>("admin_set_user_role", { _user_id: userId, _role: role, _reason: reason?.trim() || null });
export const removeAdmin = (userId: string, reason: string) => rpc<{ user_id: string; roles: string[]; was_self: boolean }>("admin_remove_admin", { _user_id: userId, _reason: reason });
export const banUser = (userId: string, banned: boolean, reason?: string) => rpc<void>("admin_ban_user", { _user_id: userId, _banned: banned, _reason: reason?.trim() || null });
export const resolveReport = (id: string, status: "reviewed" | "resolved" | "dismissed", note?: string) => rpc<{ id: string; status: string }>("admin_resolve_report", { _report: id, _status: status, _note: note?.trim() || null });
export const setTalentFeatured = (id: string, featured: boolean) => rpc("admin_set_talent_featured", { _talent: id, _featured: featured });
export const deleteTalent = (id: string, reason: string) => rpc<void>("admin_delete_talent", { _talent: id, _reason: reason });
export const setHackathonVerified = (id: string, verified: boolean, reason?: string) => rpc("admin_set_hackathon_verified", { _hackathon: id, _verified: verified, _reason: reason?.trim() || null });
export const updatePlatformSettings = (changes: Partial<Omit<PlatformSettings, "version" | "updated_at" | "updated_by">>, reason: string | undefined, expectedVersion: number) =>
  rpc<PlatformSettings>("admin_update_platform_settings", { _changes: changes, _reason: reason?.trim() || null, _expected_version: expectedVersion });
export const updateAiSettings = (p: { validation_weights?: Record<string, number>; modules?: Record<string, boolean>; match_weights?: Record<string, Record<string, number>>; reason?: string }) =>
  rpc<AiSettings>("admin_update_ai_settings", { _validation_weights: p.validation_weights ?? null, _modules: p.modules ?? null, _match_weights: p.match_weights ?? null, _reason: p.reason?.trim() || null });
export const sendBroadcast = (title: string, body: string, roles: string[], key: string) => rpc<BroadcastResult>("admin_send_broadcast", { _title: title, _body: body, _roles: roles, _key: key });
export const setMyBaseRole = (role: BaseRole) => rpc<void>("set_my_base_role", { _role: role });

export type ContentKind = "post" | "idea" | "short";
export const setContentPublished = (kind: ContentKind, id: string, published: boolean, reason?: string) =>
  rpc<{ id: string; kind: string; is_published: boolean }>("admin_set_content_published", { _kind: kind, _id: id, _published: published, _reason: reason?.trim() || null });
export const deleteContent = (kind: ContentKind, id: string, reason: string) => rpc<void>("admin_delete_content", { _kind: kind, _id: id, _reason: reason });


// ---- Ideas Hub switch ---------------------------------------------------------------------------------------------------
/** The four original modules must always be sent together; ideas_hub is optional and is kept as it was when left out. */
export const CORE_AI_MODULES = ["validation", "strategy", "chat", "match"] as const;

// ---- admin access (grant / suspend / reinstate / revoke) ---------------------------------------------------------------
export type PrivilegeError = "not_authorized" | "confirmation_mismatch" | "step_up_required";
export interface PrivilegeResult { ok: boolean; error?: PrivilegeError | string; user_id?: string }
export interface AdminPerson { id: string; name: string | null; username: string | null; is_banned?: boolean; reason?: string | null; suspended_at?: string | null }
export interface AdminRoster { me: string; admins: AdminPerson[]; suspended: AdminPerson[]; active_admins: number }
export type PrivilegeAction = "grant" | "suspend" | "reinstate" | "revoke";
export const listAdmins = () => rpc<AdminRoster>("admin_list_admins");
export const adminPrivilege = (action: PrivilegeAction, userId: string, confirmUser: string, reason: string) =>
  rpc<PrivilegeResult>(`admin_${action}_admin`, { _user_id: userId, _confirm_user: confirmUser, _reason: reason.trim() });

// ---- lists with server-side search / filter / sort / paging --------------------------------------------------------------
export interface ListQuery { filters: Record<string, string | boolean | null | undefined>; sort: string; dir: "asc" | "desc"; limit: number; offset: number }
const cleanFilters = (f: ListQuery["filters"]) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== "all").map(([k, v]) => [k, typeof v === "boolean" ? String(v) : v]));
export interface HackathonRow {
  id: string; title: string; organizer: string | null; status: string; lifecycle: string; is_verified: boolean; mode: string | null; city: string | null; country: string | null;
  start_date: string | null; end_date: string | null; registration_deadline: string | null; source: string | null; themes: string[]; created_at: string; updated_at: string;
}
export interface TalentRow {
  id: string; user_id: string; name: string | null; username: string | null; avatar_url: string | null; title: string; skills: string[]; availability: string | null;
  work_types: string[]; experience_years: number | null; is_featured: boolean; created_at: string; updated_at: string;
}
export const listHackathons = (q: ListQuery) => rpc<Paged<HackathonRow>>("admin_hackathons_list", { _filters: cleanFilters(q.filters), _sort: q.sort, _dir: q.dir, _limit: q.limit, _offset: q.offset });
export const listTalents = (q: ListQuery) => rpc<Paged<TalentRow>>("admin_talents_list", { _filters: cleanFilters(q.filters), _sort: q.sort, _dir: q.dir, _limit: q.limit, _offset: q.offset });

export interface BulkResult { action: string; requested: number; succeeded: number; failed: number; results: { id: string; ok: boolean; error?: string }[] }
export type HackathonBulkAction = "verify" | "unverify" | "archive" | "restore";
export type TalentBulkAction = "feature" | "unfeature" | "delete";
export const bulkHackathons = (ids: string[], action: HackathonBulkAction, reason?: string) => rpc<BulkResult>("admin_bulk_hackathons", { _ids: ids, _action: action, _reason: reason?.trim() || null });
export const bulkTalents = (ids: string[], action: TalentBulkAction, reason?: string, confirm?: string) => rpc<BulkResult>("admin_bulk_talents", { _ids: ids, _action: action, _reason: reason?.trim() || null, _confirm: confirm ?? null });

// ---- CSV export (pages of at most 1000 rows; the file is assembled in the browser) --------------------------------------
export type ExportDataset = "users" | "activity_log" | "reports" | "hackathons" | "talents" | "learning";
export interface ExportPage { dataset: ExportDataset; columns: string[]; rows: unknown[][]; next: string | null; total: number }
export const exportPage = (dataset: ExportDataset, filters: Record<string, unknown>, after: string | null, limit = 1000) =>
  rpc<ExportPage>("admin_export_page", { _dataset: dataset, _filters: filters, _after: after, _limit: limit });

// ---- email delivery ----------------------------------------------------------------------------------------------------
export interface EmailOverview { waiting: number; by_category: Record<string, number>; last_7_days: Record<string, number>; last_sent_at: string | null; last_claim_at: string | null; last_failure_at: string | null; last_error: string | null }
export const getEmailOverview = () => rpc<EmailOverview>("admin_email_overview");

// ---- content moderation ------------------------------------------------------------------------------------------------
export type ModContentType = "post" | "short" | "comment" | "idea" | "story";
export type ModAction = "hide" | "remove" | "restore" | "dismiss" | "resolve";
export type ModState = "none" | "hidden" | "removed";
export interface ModQueueRow {
  content_type: ModContentType; content_id: string; snippet: string; owner_id: string | null; owner_name: string | null; moderation_status: ModState; moderation_reason: string | null;
  moderated_at: string | null; created_at: string; report_count: number; open_reports: number; latest_report: string | null; latest_reason: string | null;
}
export interface ModItem {
  content_type: ModContentType; content_id: string; owner_id: string | null; owner_name: string | null; body: string | null; moderation_status: ModState; moderation_reason: string | null; created_at: string;
  reports: { id: string; reason: string; details: string | null; status: string; resolution: string | null; created_at: string }[];
  history: { id: string; action: ModAction; reason: string | null; status_before: ModState; status_after: ModState; actor_name: string | null; created_at: string }[];
}
export const listModerationQueue = (q: ListQuery) => rpc<Paged<ModQueueRow>>("admin_moderation_queue", { _filters: cleanFilters(q.filters), _sort: q.sort, _dir: q.dir, _limit: q.limit, _offset: q.offset });
export const getModerationItem = (type: ModContentType, id: string) => rpc<ModItem>("admin_moderation_item", { _type: type, _id: id });
export const moderateContent = (type: ModContentType, id: string, action: ModAction, reason: string, report?: string | null) =>
  rpc<{ ok: boolean; moderation_status: ModState; reports_closed: number }>("admin_moderate_content", { _type: type, _id: id, _action: action, _reason: reason.trim(), _report: report ?? null });


// ---- Match Engine Control -----------------------------------------------------------------------------------------------
export const MENTOR_CRITERIA = ["skill", "domain", "experience", "availability"] as const;
export type MentorCriterion = (typeof MENTOR_CRITERIA)[number];
export interface MatchConfig { mentor: Record<MentorCriterion, number>; idea: { similarity_threshold: number } }
export interface MatchConfigState {
  version: number; config: MatchConfig; updated_at: string | null; updated_by: PersonRef | null; defaults: MatchConfig;
  matches: { stored: number; newest_at: string | null; outdated: number };
}
export interface MatchHistoryRow {
  version: number; kind: "baseline" | "publish" | "rollback" | "change"; config: MatchConfig; previous: MatchConfig | null; from_version: number | null;
  reason: string | null; created_at: string; changed_by: PersonRef | null;
}
export const getMatchConfig = () => rpc<MatchConfigState>("admin_match_config");
export const getMatchHistory = (limit = 20, offset = 0) => rpc<{ total: number; rows: MatchHistoryRow[] }>("admin_match_config_history", { _limit: limit, _offset: offset });
export const publishMatchConfig = (config: MatchConfig, expectedVersion: number, reason: string) =>
  rpc<{ version: number }>("admin_publish_match_config", { _config: config, _expected_version: expectedVersion, _reason: reason.trim() });
export const rollbackMatchConfig = (toVersion: number, expectedVersion: number, reason: string) =>
  rpc<{ version: number }>("admin_rollback_match_config", { _to_version: toVersion, _expected_version: expectedVersion, _reason: reason.trim() });

export interface MentorRank {
  id: string; name: string | null; score: number; rank: number; active_rank?: number | null;
  parts: Record<MentorCriterion, number>; contribution: Record<MentorCriterion, number>; missing: string[];
}
export interface IdeaRank { id: string; title: string | null; score: number; overlap: number; stored: boolean; rank: number; missing: string[] }
export interface MatchPreview {
  simulated: true; type: "mentor" | "idea"; config_version: number | null;
  subject: { id: string; name: string | null; skills: string[]; interests: string[] };
  eligible: number; excluded: Record<string, number>; truncated: boolean;
  active: { config: MatchConfig; ranking: Array<MentorRank | IdeaRank>; would_store?: number };
  proposed: { config: MatchConfig; ranking: Array<MentorRank | IdeaRank>; would_store?: number } | null;
}
export interface MatchRunResult { processed: number; type: string; matches_written: number; computed_at: string; config_version: number | null; offset: number; next_offset: number | null; total_members: number | null }

/** Calls the match-engine function. The function re-checks that the caller is an admin; nothing sent from here is trusted. */
async function matchEngine<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("match-engine", { body });
  if (error) throw new AdminApiError(cleanMessage(error.message));
  const err = (data as { error?: string } | null)?.error;
  if (err) throw new AdminApiError(cleanMessage(err), err === "Admin only" ? "42501" : undefined);
  return data as T;
}
export const previewMatches = (type: "mentor" | "idea", userId: string, proposed?: MatchConfig) => matchEngine<MatchPreview>({ mode: "preview", type, userId, ...(proposed ? { proposed } : {}) });
export const recomputeMatches = (type: "mentor" | "idea", offset = 0) => matchEngine<MatchRunResult>({ type, all: true, offset });

// ---- Realtime Monitor ---------------------------------------------------------------------------------------------------
export const EVENT_CATEGORIES = ["account", "idea", "mentor", "workspace", "learning", "moderation", "email", "security", "system", "admin"] as const;
export const EVENT_SEVERITIES = ["info", "notice", "warning", "critical"] as const;
export const EVENT_STATUSES = ["ok", "failed", "pending"] as const;
export interface MonitorEvent {
  uid: string; id: number; created_at: string; category: string; event: string; severity: (typeof EVENT_SEVERITIES)[number]; status: (typeof EVENT_STATUSES)[number];
  entity_type: string | null; entity_id: string | null; detail: Record<string, unknown> | null; actor?: { id: string; name: string | null } | null;
}
export interface MonitorFilters { category?: string; severity?: string; status?: string; q?: string; from?: string; to?: string }
export interface MonitorPage { rows: MonitorEvent[]; total: number; generated_at: string; from: string; to: string }
export interface MonitorSummary {
  window_hours: number; generated_at: string; recording_since: string | null;
  events: { total: number; by_category: Record<string, number>; failed: number; critical: number };
  registrations: number; ideas_created: number; mentor_activity: number; workspace_activity: number; profile_updates: number;
  signed_in: number | null; email: { waiting: number; failed: number; sender_last_seen: string | null } | null; unavailable: string[];
}
export const getMonitorEvents = (filters: MonitorFilters, limit: number, offset: number) => rpc<MonitorPage>("admin_monitor_events", { _filters: filters, _limit: limit, _offset: offset });
export const getMonitorSummary = (hours: number) => rpc<MonitorSummary>("admin_monitor_summary", { _hours: hours });
