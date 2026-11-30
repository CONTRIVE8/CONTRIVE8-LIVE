import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { type ApplicationRow, type AppStatus, type SubmissionDraft, type SubmissionStatus, bannerPath, documentPath, orgDocumentPath, fileProblem, fromRow, toRow, splitLinks, type ProfileInput } from "@/lib/organizerRules";

import { validateUpload, verifyOrThrow, auditDownload } from "@/lib/uploadPolicy";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any; // the organizer tables and functions are newer than the generated types
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const rand = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random().toString(36).slice(2)}`).replace(/-/g, "").slice(0, 16);
const errText = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message) || "Something went wrong";

/** Public URL of a banner (the bucket is public; the file is only readable by name). */
export const bannerUrl = (path?: string | null) => (path ? supabase.storage.from("hackathon-banners").getPublicUrl(path).data.publicUrl : null);

async function rpc<T = Json>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

export interface OrganizerProfile {
  user_id: string; org_name: string; org_type: string; description: string | null; website: string | null; contact_email: string | null;
  contact_phone: string | null; city: string | null; logo_path: string | null; is_verified: boolean;
  contact_name: string | null; social_links: string[]; previous_events: string | null; supporting_doc_path: string | null; supporting_doc_name: string | null;
}
export interface ProfileState { status: "none" | "incomplete" | "complete" | "verified"; problems: string[] }
export interface HistoryEntry { id: number; created_at: string; actor_role: "organizer" | "admin" | "system"; action: string; from_status: string | null; to_status: string | null; message: string | null; sections: string[]; version: number | null; internal_note?: string | null; actor?: string | null }
export interface DashboardEvent {
  id: string; title: string; status: SubmissionStatus; role: "owner" | "manager"; review_note: string | null; updated_at: string; submitted_at: string | null;
  start_date: string | null; end_date: string | null; registration_deadline: string | null; mode: string; banner_path: string | null; registration_mode: string;
  hackathon_id: string | null; review_sections?: string[]; version?: number; live: boolean; views: number; saves: number; register_clicks: number; applications: number; pending: number;
}
export interface EventStats {
  views: number; saves: number; shares: number; register_clicks: number; by_status: Record<string, number>; solo: number; teams: number; participants: number;
  capacity: number | null; registration_deadline: string | null; registration_open: boolean; results_published: boolean; daily: { day: string; n: number }[];
}
export interface Announcement { id: string; title: string; body: string; created_at: string }
export interface ResultRow { id?: string; rank: number; title: string; winner: string; team_name?: string | null; prize?: string | null; note?: string | null }

// ---- the signed-in person's organizer profile -----------------------------------------------------------------------------------
export function useOrganizerProfile() {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  const q = useQuery({
    queryKey: ["organizer-profile", user?.id], enabled: !!user,
    queryFn: async () => {
      const { data, error } = await db.from("organizer_profiles").select("*").eq("user_id", user!.id).maybeSingle();
      if (error) throw error;
      return (data as OrganizerProfile | null) ?? null;
    },
  });
  /** Saves whatever is filled in (a draft). Completeness is checked when an event is submitted. */
  const save = useMutation({
    mutationFn: async (v: Partial<ProfileInput> & { org_name: string; org_type: string; logo_path?: string | null; supporting_doc_path?: string | null; supporting_doc_name?: string | null }) => {
      const t = (x?: string) => x?.trim() || null;
      const row = { org_name: v.org_name.trim(), org_type: v.org_type, description: t(v.description), website: t(v.website), contact_email: t(v.contact_email), contact_phone: t(v.contact_phone), city: t(v.city),
        contact_name: t(v.contact_name), previous_events: t(v.previous_events), social_links: splitLinks(v.social_links ?? ""),
        ...(v.logo_path !== undefined ? { logo_path: v.logo_path } : {}), ...(v.supporting_doc_path !== undefined ? { supporting_doc_path: v.supporting_doc_path, supporting_doc_name: v.supporting_doc_name ?? null } : {}) };
      const { error } = q.data
        ? await db.from("organizer_profiles").update(row).eq("user_id", user!.id)
        : await db.from("organizer_profiles").insert({ ...row, user_id: user!.id });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["organizer-profile"] }); qc.invalidateQueries({ queryKey: ["organizer-profile-state"] }); toast({ title: "Organizer profile saved" }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't save the profile", description: errText(e) }),
  });
  const state = useQuery({ queryKey: ["organizer-profile-state", user?.id, q.data?.org_name], enabled: !!user && !!q.data, queryFn: () => rpc<ProfileState>("organizer_profile_state") });
  /** Delete my organizer profile. Refused by the database while an event is live. Drafts, past events and history are kept. */
  const deleteProfile = useMutation({
    mutationFn: async () => {
      const r = await rpc<{ pulled_back: number; supporting_doc_path: string | null; logo_path: string | null }>("delete_my_organizer_profile");
      // best effort: remove the private document and logo files from my own folder (the database row is already gone)
      if (r.supporting_doc_path) void supabase.storage.from("hackathon-documents").remove([r.supporting_doc_path]).catch(() => undefined);
      if (r.logo_path) void supabase.storage.from("hackathon-banners").remove([r.logo_path]).catch(() => undefined);
      return r;
    },
    onSuccess: (r) => { for (const k of ["organizer-profile", "organizer-profile-state", "organizer-dashboard"]) qc.invalidateQueries({ queryKey: [k] }); toast({ title: "Organizer profile deleted", description: r.pulled_back ? `${r.pulled_back} event(s) waiting for review were pulled back to drafts.` : "Your drafts and past events are kept." }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't delete the profile", description: errText(e) }),
  });
  const uploadSupportingDocument = async (file: File): Promise<string> => {
    const bad = fileProblem(file, "document") ?? (await validateUpload(file, "hackathon-documents")); if (bad) throw new Error(bad);
    const path = orgDocumentPath(user!.id, rand());
    const { error } = await supabase.storage.from("hackathon-documents").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    await verifyOrThrow("hackathon-documents", path);
    return path;
  };
  return { profile: q.data ?? null, isLoading: q.isLoading, isError: q.isError, error: q.error, save, deleteProfile, state: state.data ?? null, uploadSupportingDocument };
}

/** The decisions and feedback on one event (never the admins' internal notes). */
export function useSubmissionHistory(id?: string) {
  return useQuery({ queryKey: ["organizer-history", id], enabled: !!id, queryFn: () => rpc<HistoryEntry[]>("organizer_submission_history", { _id: id }) });
}

// ---- my hackathons --------------------------------------------------------------------------------------------------------------
export function useMyHostedEvents() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["organizer-dashboard", user?.id], enabled: !!user, queryFn: () => rpc<DashboardEvent[]>("organizer_dashboard") });
  return { events: q.data ?? [], isLoading: q.isLoading, isError: q.isError, error: q.error, refetch: q.refetch };
}

// ---- one submission (draft editing) ---------------------------------------------------------------------------------------------
export interface SubmissionRecord { id: string; status: SubmissionStatus; review_note: string | null; review_sections: string[]; version: number; published_hackathon_id: string | null; owner_id: string; draft: SubmissionDraft }
export function useSubmission(id?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["organizer-submission", id, user?.id], enabled: !!id && !!user,
    queryFn: async (): Promise<SubmissionRecord> => {
      const { data, error } = await db.from("hackathon_submissions").select("*").eq("id", id!).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This hackathon was not found, or you do not have access to it.");
      return { id: data.id, status: data.status, review_note: data.review_note, review_sections: data.review_sections ?? [], version: data.version ?? 0, published_hackathon_id: data.published_hackathon_id, owner_id: data.owner_id, draft: fromRow(data) };
    },
  });
}

export function useSubmissionActions() {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  const refresh = () => { qc.invalidateQueries({ queryKey: ["organizer-dashboard"] }); qc.invalidateQueries({ queryKey: ["organizer-submission"] }); qc.invalidateQueries({ queryKey: ["organizer-history"] }); };
  const fail = (title: string) => (e: unknown) => toast({ variant: "destructive", title, description: errText(e) });

  /** Create (no id) or update a draft. Returns the id. */
  const saveDraft = useMutation({
    mutationFn: async ({ id, draft }: { id?: string; draft: SubmissionDraft }) => {
      const row = toRow(draft);
      if (id) { const { error } = await db.from("hackathon_submissions").update(row).eq("id", id); if (error) throw error; return id; }
      const { data, error } = await db.from("hackathon_submissions").insert(row).select("id").single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: refresh, onError: fail("Couldn't save your draft"),
  });
  const submit = useMutation({
    mutationFn: (id: string) => rpc("submit_hackathon_submission", { _id: id }),
    onSuccess: () => { refresh(); toast({ title: "Submitted for review", description: "We will notify you as soon as an admin decides." }); }, onError: fail("Couldn't submit"),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => rpc("withdraw_hackathon_submission", { _id: id }),
    onSuccess: () => { refresh(); toast({ title: "Pulled back to draft" }); }, onError: fail("Couldn't withdraw"),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("hackathon_submissions").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => { refresh(); toast({ title: "Draft deleted" }); }, onError: fail("Couldn't delete"),
  });
  const uploadBanner = async (file: File): Promise<string> => {
    const bad = fileProblem(file, "banner") ?? (await validateUpload(file, "hackathon-banners")); if (bad) throw new Error(bad);
    const path = bannerPath(user!.id, file.type, rand());
    const { error } = await supabase.storage.from("hackathon-banners").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    await verifyOrThrow("hackathon-banners", path);
    return path;
  };
  const uploadDocument = async (file: File, submissionId: string): Promise<string> => {
    const bad = fileProblem(file, "document") ?? (await validateUpload(file, "hackathon-documents")); if (bad) throw new Error(bad);
    const path = documentPath(user!.id, submissionId, rand());
    const { error } = await supabase.storage.from("hackathon-documents").upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw error;
    await verifyOrThrow("hackathon-documents", path);
    return path;
  };
  const uploadLogo = async (file: File): Promise<string> => uploadBanner(file);
  return { saveDraft, submit, withdraw, remove, uploadBanner, uploadDocument, uploadLogo };
}

/** A short-lived link to the private rules PDF (only people allowed to read it get one). */
export async function documentLink(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("hackathon-documents").createSignedUrl(path, 300);
  if (!error) auditDownload("hackathon-documents", path);
  if (error || !data) throw error ?? new Error("Could not open the document");
  return data.signedUrl;
}

// ---- co-organizers --------------------------------------------------------------------------------------------------------------
export function useEventManagers(submissionId?: string, enabled = true) {
  const qc = useQueryClient(); const { toast } = useToast();
  const key = ["event-managers", submissionId];
  const list = useQuery({ queryKey: key, enabled: !!submissionId && enabled, queryFn: () => rpc<{ user_id: string; full_name: string | null; username: string | null; avatar_url: string | null }[] | null>("list_event_managers", { _submission: submissionId }) });
  const add = useMutation({ mutationFn: (username: string) => rpc("add_event_manager", { _submission: submissionId, _username: username.replace(/^@/, "").trim() }), onSuccess: () => { qc.invalidateQueries({ queryKey: key }); toast({ title: "Co-organizer added" }); }, onError: (e) => toast({ variant: "destructive", title: "Couldn't add them", description: errText(e) }) });
  const remove = useMutation({ mutationFn: (user: string) => rpc("remove_event_manager", { _submission: submissionId, _user: user }), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => toast({ variant: "destructive", title: "Couldn't remove them", description: errText(e) }) });
  return { managers: list.data ?? [], isLoading: list.isLoading, add, remove };
}

// ---- running a live event -------------------------------------------------------------------------------------------------------
export function useEventStats(hackathonId?: string) {
  return useQuery({ queryKey: ["organizer-stats", hackathonId], enabled: !!hackathonId, queryFn: () => rpc<EventStats>("organizer_event_stats", { _hackathon: hackathonId }) });
}
export function useEventApplications(hackathonId?: string) {
  const qc = useQueryClient(); const { toast } = useToast();
  const q = useQuery({ queryKey: ["organizer-applications", hackathonId], enabled: !!hackathonId, queryFn: () => rpc<ApplicationRow[]>("organizer_list_applications", { _hackathon: hackathonId }) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["organizer-applications", hackathonId] }); qc.invalidateQueries({ queryKey: ["organizer-stats", hackathonId] }); qc.invalidateQueries({ queryKey: ["organizer-teams", hackathonId] }); qc.invalidateQueries({ queryKey: ["organizer-dashboard"] }); };
  const review = useMutation({
    mutationFn: ({ ids, status, note }: { ids: string[]; status: AppStatus; note?: string }) => rpc<number>("organizer_review_applications", { _apps: ids, _status: status, _note: note ?? null }),
    onSuccess: (n) => { refresh(); toast({ title: n === 1 ? "Updated 1 application" : `Updated ${n} applications`, description: "Applicants were notified." }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't update", description: errText(e) }),
  });
  return { applications: q.data ?? [], isLoading: q.isLoading, isError: q.isError, error: q.error, refetch: q.refetch, review };
}
export function useEventTeams(hackathonId?: string) {
  return useQuery({ queryKey: ["organizer-teams", hackathonId], enabled: !!hackathonId, queryFn: () => rpc<{ id: string; name: string; size: number; max_size: number; owner: { full_name: string | null; username: string | null } | null; application_status: string | null; members: { full_name: string | null; username: string | null; role: string }[] }[]>("organizer_list_teams", { _hackathon: hackathonId }) });
}
export function useEventControls(hackathonId?: string) {
  const qc = useQueryClient(); const { toast } = useToast();
  const refresh = () => { for (const k of ["organizer-stats", "organizer-dashboard", "hackathon-detail", "hackathon-extras"]) qc.invalidateQueries({ queryKey: [k] }); };
  const fail = (t: string) => (e: unknown) => toast({ variant: "destructive", title: t, description: errText(e) });
  const registration = useMutation({
    mutationFn: (v: { deadline: string | null; open: boolean; capacity: number | null }) => rpc("organizer_update_registration", { _hackathon: hackathonId, _deadline: v.deadline, _open: v.open, _capacity: v.capacity }),
    onSuccess: () => { refresh(); toast({ title: "Registration settings saved" }); }, onError: fail("Couldn't save"),
  });
  const announce = useMutation({
    mutationFn: (v: { title: string; body: string }) => rpc("post_hackathon_announcement", { _hackathon: hackathonId, _title: v.title, _body: v.body }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["hackathon-announcements"] }); toast({ title: "Announcement posted", description: "Registered participants were notified." }); }, onError: fail("Couldn't post"),
  });
  const removeAnnouncement = useMutation({
    mutationFn: (id: string) => rpc("delete_hackathon_announcement", { _id: id }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hackathon-announcements"] }), onError: fail("Couldn't delete"),
  });
  const results = useMutation({
    mutationFn: (v: { rows: ResultRow[]; publish: boolean }) => rpc<number>("set_hackathon_results", { _hackathon: hackathonId, _results: v.rows, _publish: v.publish }),
    onSuccess: (_n, v) => { qc.invalidateQueries({ queryKey: ["hackathon-results"] }); refresh(); toast({ title: v.publish ? "Results published" : "Results saved as a draft" }); }, onError: fail("Couldn't save results"),
  });
  return { registration, announce, removeAnnouncement, results };
}
export function useAnnouncements(hackathonId?: string) {
  return useQuery({ queryKey: ["hackathon-announcements", hackathonId], enabled: !!hackathonId, queryFn: async () => {
    const { data, error } = await db.from("hackathon_announcements").select("id, title, body, created_at").eq("hackathon_id", hackathonId!).order("created_at", { ascending: false }).limit(50);
    if (error) throw error; return (data ?? []) as Announcement[];
  } });
}
export function useResults(hackathonId?: string) {
  return useQuery({ queryKey: ["hackathon-results", hackathonId], enabled: !!hackathonId, queryFn: async () => {
    const { data, error } = await db.from("hackathon_results").select("id, rank, title, winner, team_name, prize, note").eq("hackathon_id", hackathonId!).order("rank").limit(100);
    if (error) throw error; return (data ?? []) as ResultRow[];
  } });
}

// ---- participants ---------------------------------------------------------------------------------------------------------------
export interface HostedDetails {
  hackathon_id: string; organizer_name: string | null; organizer_type: string | null; organizer_description: string | null; organizer_website: string | null; organizer_verified: boolean;
  contact_email: string | null; tagline: string | null; rules: string | null; eligibility_text: string | null; prizes: Json[]; problem_statements: Json[]; faqs: Json[]; schedule: Json[];
  custom_questions: Json[]; registration_mode: "platform" | "external"; registration_open: boolean; banner_path: string | null; document_path: string | null; document_name: string | null; results_published: boolean;
  timezone?: string | null; registration_start?: string | null; results_date?: string | null; country?: string | null; state?: string | null; online_instructions?: string | null;
  accessibility?: string | null; category?: string | null; judging_criteria?: string | null; submission_requirements?: string | null; code_of_conduct?: string | null;
  participation_fee?: string | null; age_restrictions?: string | null; prerequisites?: string | null; prize_terms?: string | null; benefits?: string[] | null; benefits_note?: string | null;
  event_website?: string | null; social_links?: string[] | null;
}
export function useHostedDetails(hackathonId?: string) {
  return useQuery({ queryKey: ["hackathon-extras", hackathonId], enabled: !!hackathonId, queryFn: async () => {
    const { data, error } = await db.from("hackathon_details").select("*").eq("hackathon_id", hackathonId!).maybeSingle();
    if (error) throw error; return (data as HostedDetails | null) ?? null;
  } });
}
export interface MyApplication { id: string; status: AppStatus; team_id: string | null; team_name: string | null; participants: number; reviewer_note: string | null; created_at: string; answers: Record<string, string> }
export function useMyApplication(hackathonId?: string) {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  const key = ["my-application", hackathonId, user?.id];
  const q = useQuery({ queryKey: key, enabled: !!hackathonId && !!user, queryFn: async () => {
    const { data, error } = await db.from("hackathon_applications").select("id, status, team_id, team_name, participants, reviewer_note, created_at, answers").eq("hackathon_id", hackathonId!).neq("status", "withdrawn").order("created_at", { ascending: false }).limit(1);
    if (error) throw error; return ((data ?? [])[0] as MyApplication | undefined) ?? null;
  } });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ["hackathon-participants", hackathonId] }); qc.invalidateQueries({ queryKey: ["notifications"] }); };
  const register = useMutation({
    mutationFn: (v: { teamId?: string | null; answers: Record<string, string>; contact?: string }) => rpc<string>("register_for_hackathon", { _hackathon: hackathonId, _team: v.teamId ?? null, _answers: v.answers, _contact: v.contact?.trim() || null }),
    onSuccess: () => { refresh(); toast({ title: "You are registered", description: "We sent you a confirmation. Track the status on this page." }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't register", description: errText(e) }),
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => rpc("withdraw_hackathon_application", { _app: id }),
    onSuccess: () => { refresh(); toast({ title: "Registration withdrawn" }); }, onError: (e) => toast({ variant: "destructive", title: "Couldn't withdraw", description: errText(e) }),
  });
  return { application: q.data ?? null, isLoading: q.isLoading, isError: q.isError, register, withdraw };
}
/** How many places are taken (only signed-in people can ask; anonymous visitors just see the event). */
export function useParticipantCount(hackathonId?: string) {
  const { user } = useAuth();
  return useQuery({ queryKey: ["hackathon-participants", hackathonId], enabled: !!hackathonId && !!user, queryFn: () => rpc<number>("hackathon_participant_count", { _hackathon: hackathonId }) });
}

// ---- admin ----------------------------------------------------------------------------------------------------------------------
export interface AdminSubmissionRow { reviewer?: { id: string; full_name: string | null } | null; version?: number; end_date?: string | null; id: string; title: string; status: SubmissionStatus; submitted_at: string | null; updated_at: string; start_date: string | null; mode: string; registration_mode: string; hackathon_id: string | null; owner: { id: string; full_name: string | null; username: string | null }; organizer: { name: string | null; type: string | null; verified: boolean } }
export function useAdminSubmissions(status: string, page: number, pageSize = 20, search = "", sort = "newest") {
  return useQuery({ queryKey: ["admin-submissions", status, page, search, sort], queryFn: () => rpc<{ total: number; rows: AdminSubmissionRow[] }>("admin_list_hackathon_submissions", { _status: status, _limit: pageSize, _offset: page * pageSize, _search: search.trim() || null, _sort: sort }) });
}
export interface AdminOrganizerRow { user_id: string; org_name: string; org_type: string; description: string | null; website: string | null; contact_email: string | null; contact_phone: string | null; city: string | null; is_verified: boolean; created_at: string; owner: { full_name: string | null; username: string | null; college: string | null }; events: number; approved_events: number }
export function useAdminOrganizers(filter: string, page: number, pageSize = 20) {
  return useQuery({ queryKey: ["admin-organizers", filter, page], queryFn: () => rpc<{ total: number; rows: AdminOrganizerRow[] }>("admin_list_organizers", { _verified: filter, _limit: pageSize, _offset: page * pageSize }) });
}
export interface AdminOrganizerDetail { organizer: OrganizerProfile & { created_at: string }; problems: string[]; owner: { id: string; full_name: string | null; username: string | null; college: string | null; created_at: string } | null; events: { id: string; title: string; status: SubmissionStatus; start_date: string | null; hackathon_id: string | null; live: boolean }[] }
export function useAdminOrganizer(user?: string | null) {
  return useQuery({ queryKey: ["admin-organizer", user], enabled: !!user, queryFn: () => rpc<AdminOrganizerDetail>("admin_get_organizer", { _user: user }) });
}
export function useAdminSubmission(id?: string | null) {
  return useQuery({ queryKey: ["admin-submission", id], enabled: !!id, queryFn: () => rpc<Json>("admin_get_hackathon_submission", { _id: id }) });
}
export function useAdminSubmissionActions() {
  const qc = useQueryClient(); const { toast } = useToast();
  const refresh = () => { for (const k of ["admin-submissions", "admin-submission", "admin-organizers", "admin-pending-counts", "hackathons", "hackradar"]) qc.invalidateQueries({ queryKey: [k] }); };
  const review = useMutation({
    mutationFn: (v: { id: string; decision: "approve" | "reject" | "request_changes" | "unpublish" | "restore"; note?: string; sections?: string[]; internalNote?: string; verifyOrganizer?: boolean }) =>
      rpc("admin_review_hackathon_submission", { _id: v.id, _decision: v.decision, _note: v.note ?? null, _sections: v.sections ?? [], _internal_note: v.internalNote?.trim() || null, _verify_organizer: v.decision === "approve" && !!v.verifyOrganizer, _banner_base: `${(import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? ""}/storage/v1/object/public/hackathon-banners/` }),
    onSuccess: (_d, v) => { refresh(); toast({ title: { approve: "Approved and published", reject: "Rejected", request_changes: "Changes requested", unpublish: "Suspended", restore: "Restored" }[v.decision], description: "The organizer was notified." }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't complete that", description: errText(e) }),
  });
  const startReview = useMutation({
    mutationFn: (id: string) => rpc("admin_start_hackathon_review", { _id: id }),
    onSuccess: () => { refresh(); toast({ title: "You are reviewing this event" }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't start the review", description: errText(e) }),
  });
  const verifyOrganizer = useMutation({
    mutationFn: (v: { user: string; verified: boolean; note?: string }) => rpc("admin_set_organizer_verified", { _user: v.user, _verified: v.verified, _note: v.note ?? null }),
    onSuccess: (_d, v) => { refresh(); toast({ title: v.verified ? "Organizer verified" : "Verification removed" }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't update", description: errText(e) }),
  });
  const deleteOrganizer = useMutation({
    mutationFn: (v: { user: string; reason: string }) => rpc<{ pulled_back: number }>("admin_delete_organizer", { _user: v.user, _reason: v.reason }),
    onSuccess: (r) => { refresh(); qc.invalidateQueries({ queryKey: ["admin-organizer"] }); toast({ title: "Organizer removed", description: r.pulled_back ? `${r.pulled_back} pending event(s) went back to drafts. The person was told why.` : "The person was told why." }); },
    onError: (e) => toast({ variant: "destructive", title: "Couldn't remove the organizer", description: errText(e) }),
  });
  return { review, verifyOrganizer, startReview, deleteOrganizer };
}
