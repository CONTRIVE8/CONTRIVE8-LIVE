import type { InviteResponse } from "@/lib/meetingInvites";
import { useEffect } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { assertUpload, verifyOrThrow, auditDownload } from "@/lib/uploadPolicy";
import {
  friendlyError, type MentorCard, type MentorPerson, type MentorSession, type SlotsAnswer, type AvailabilityOverride, type RequestKind, type RequestStatus, type AvailabilityRule,
} from "@/lib/mentorPlatform";

// The mentor tables and functions are newer than the generated Supabase types (regenerate them after running the migration).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export const MK = "mentor-platform";

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

// ------------------------------------------------------------------------------------------------ types
export interface Directory { total: number; items: MentorCard[]; limit: number; offset: number }
export interface PublicProfile extends MentorCard {
  linkedin_url: string | null; website_url: string | null; is_me: boolean; direct_booking: boolean; allow_group: boolean;
  rating_distribution: Record<string, number>;
  stories: { id: string; title: string; story_type: string; excerpt: string; created_at: string }[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  learning: any[];
  my: { blocked: boolean; pending_guidance: string | null; pending_mentorship: string | null; mentorship_id: string | null };
}
export interface PublicReview { id: string; rating: number; body: string | null; created_at: string; mine: boolean; reviewer: MentorPerson }
export interface MyRequest {
  id: string; kind: RequestKind; subject: string; message: string; area: string | null; project: string | null; intent: string; preferred_format: string | null;
  links: string[]; status: RequestStatus; response: string | null; responded_at: string | null; mentorship_id: string | null; created_at: string; mentor: MentorCard;
}
export interface IncomingRequest extends Omit<MyRequest, "mentor"> {
  requester: MentorPerson & { location: string | null; skills: string[] | null; bio: string | null };
  already_mentoring: boolean;
}
export interface MyMentor {
  mentorship_id: string; status: "active" | "ended"; started_at: string; ended_at: string | null; goals: string | null; mentor: MentorCard;
  next_session: { id: string; starts_at: string; status: string; title: string } | null; sessions_completed: number;
}
export interface Mentee extends MentorPerson {
  mentorship_id: string; status: "active" | "ended"; started_at: string; ended_at: string | null; end_reason: string | null; goals: string | null; project: string | null;
  sessions_completed: number; last_session: string | null; next_session: { id: string; starts_at: string; status: string; title: string } | null;
  open_action_items: number; last_feedback: { at: string; progress: string } | null;
}
export interface StudentOverview {
  active_mentors: number; open_requests: number; answered_requests: number; upcoming_sessions: number; reviews_due: number; shared_resources: number; pending_invites: number;
}
export interface AttentionItem { type: string; reason: string; since: string; link: string; person?: MentorPerson; session_id?: string }
export interface MentorDashboardData {
  stats: {
    active_mentees: number; upcoming_sessions: number; pending_bookings: number; completed_sessions: number; pending_guidance: number; pending_mentorship: number;
    average_rating: number | null; review_count: number; follow_ups: number;
  };
  impact: { hours_mentored: number; people_helped: number; lessons_published: number; learners_reached: number; lesson_completions: number };
  needs_attention: AttentionItem[];
  upcoming: MentorSession[];
  pending_requests: { id: string; kind: RequestKind; subject: string; message: string; created_at: string; requester: MentorPerson }[];
  pending_session_requests: MentorSession[];
  recent_reviews: { id: string; rating: number; body: string | null; created_at: string; reviewer: MentorPerson }[];
  mentees: (MentorPerson & { mentorship_id: string; started_at: string })[];
  settings: { followup_days: number; accepts_guidance: boolean; accepts_mentees: boolean; direct_booking: boolean; has_availability: boolean };
}
export interface FeedbackActionItem { text: string; done?: boolean }
export interface FeedbackEntry {
  id: string; progress: string | null; strengths: string | null; challenges: string | null; next_goals: string | null; action_items: FeedbackActionItem[];
  session_id: string | null; created_at: string; mentee?: MentorPerson; mentor?: MentorPerson; private_notes?: string[];
}
export interface ResourceRow {
  id: string; title: string; description: string | null; kind: "file" | "link"; url: string | null; storage_path: string | null;
  file_name: string | null; mime_type: string | null; size_bytes: number | null; created_at?: string; shared_at?: string;
  shared_with?: MentorPerson[]; mentor?: MentorPerson;
}
export interface MentorSettings {
  bio: string | null; expertise: string[]; specialization: string | null; years_experience: number | null; linkedin_url: string | null; website_url: string | null;
  availability: string; accepts_guidance: boolean; accepts_mentees: boolean; max_active_mentees: number | null; direct_booking: boolean; auto_confirm: boolean;
  session_formats: string[]; session_durations: number[]; default_duration?: number | null; timezone: string; booking_window_days: number; min_notice_hours: number; buffer_minutes: number;
  max_group_size: number; allow_mentee_invites: boolean; followup_days: number;
}
export interface MeetingJoin {
  waiting: boolean; role: "host" | "cohost" | "participant"; status: string; room?: string; identity?: string; name?: string; format?: "video" | "audio";
  starts_at?: string; ends_at?: string; title?: string; can_share?: boolean; is_host?: boolean;
}
export interface SessionChatMessage { id: string; session_id: string; sender_id: string; body: string; created_at: string }

// ------------------------------------------------------------------------------------------------ a tiny mutation helper
function useAct<A, R = unknown>(fn: (a: A) => Promise<R>, opts: { success?: string | ((r: R) => string | null); fail?: string; invalidate?: string[][] } = {}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: [MK] });
      for (const k of opts.invalidate ?? []) qc.invalidateQueries({ queryKey: k });
      const msg = typeof opts.success === "function" ? opts.success(r) : opts.success;
      if (msg) toast({ title: msg });
    },
    onError: (e) => toast({ title: opts.fail ?? "That didn't work", description: friendlyError(e), variant: "destructive" }),
  });
}

// ------------------------------------------------------------------------------------------------ student: discover
export function useMentorDirectory(p: { q: string; expertise: string; sort: string; onlyOpen: boolean; page: number; pageSize?: number; minYears?: number }) {
  const size = p.pageSize ?? 12;
  return useQuery({
    queryKey: [MK, "directory", p],
    queryFn: () => rpc<Directory>("mentor_directory", { _q: p.q || null, _expertise: p.expertise === "all" ? null : p.expertise, _sort: p.sort, _only_open: p.onlyOpen, _limit: size, _offset: p.page * size, _min_years: p.minYears || null }),
    placeholderData: keepPreviousData,
  });
}

export function useMentorProfile(id?: string) {
  return useQuery({ queryKey: [MK, "profile", id], enabled: !!id, queryFn: () => rpc<PublicProfile>("mentor_public_profile", { _mentor_id: id }), retry: false });
}
export function useMentorReviewsPublic(id?: string, limit = 10) {
  return useQuery({ queryKey: [MK, "public-reviews", id, limit], enabled: !!id, queryFn: () => rpc<PublicReview[]>("mentor_public_reviews", { _mentor_id: id, _limit: limit, _offset: 0 }) });
}
export function useAvailableSlots(mentorId: string | undefined, from: string, to: string, duration: number, enabled = true) {
  return useQuery({
    queryKey: [MK, "slots", mentorId, from, to, duration], enabled: !!mentorId && enabled,
    queryFn: () => rpc<SlotsAnswer>("mentor_available_slots", { _mentor_id: mentorId, _from: from, _to: to, _duration: duration }),
  });
}

// ------------------------------------------------------------------------------------------------ student: my area
export const useStudentOverview = () => useQuery({ queryKey: [MK, "overview"], queryFn: () => rpc<StudentOverview>("mentor_student_overview") });
export const useMyRequests = () => useQuery({ queryKey: [MK, "my-requests"], queryFn: () => rpc<MyRequest[]>("mentor_my_requests") });
export const useMyMentors = () => useQuery({ queryKey: [MK, "my-mentors"], queryFn: () => rpc<MyMentor[]>("mentor_my_mentors") });
export const useMySessions = (scope: "upcoming" | "pending" | "history") =>
  useQuery({ queryKey: [MK, "sessions", "mentee", scope], queryFn: () => rpc<MentorSession[]>("mentor_sessions_list", { _as: "mentee", _scope: scope }), refetchInterval: 60_000, refetchOnWindowFocus: true });
export const useMyReviews = () =>
  useQuery({ queryKey: [MK, "my-reviews"], queryFn: () => rpc<{ due: MentorSession[]; written: { id: string; rating: number; body: string | null; created_at: string; is_hidden: boolean; mentor: MentorPerson; session_title: string }[] }>("mentor_my_reviews") });
export const useResourcesSharedWithMe = () => useQuery({ queryKey: [MK, "shared-resources"], queryFn: () => rpc<ResourceRow[]>("mentor_resources_shared_with_me") });
export const useFeedbackForMe = () => useQuery({ queryKey: [MK, "feedback", "me"], queryFn: () => rpc<FeedbackEntry[]>("mentor_feedback_list", { _mentee_id: null }) });

export function useCreateRequest() {
  return useAct((a: { mentorId: string; kind: RequestKind; subject: string; message: string; area?: string; project?: string; intent: string; format?: string; links?: string[] }) =>
    rpc<string>("mentor_create_request", { _mentor_id: a.mentorId, _kind: a.kind, _subject: a.subject, _message: a.message, _area: a.area || null, _project: a.project || null, _intent: a.intent, _format: a.format || null, _links: a.links ?? [] }),
    { success: "Request sent", fail: "Could not send the request" });
}
export const useWithdrawRequest = () => useAct((id: string) => rpc("mentor_withdraw_request", { _request_id: id }), { success: "Request withdrawn" });
export const useEndMentorship = () => useAct((a: { id: string; reason?: string }) => rpc("mentor_end_mentorship", { _mentorship_id: a.id, _reason: a.reason || null }), { success: "Mentorship ended" });
export const useSetGoals = () => useAct((a: { id: string; goals: string }) => rpc("mentor_set_mentorship_goals", { _mentorship_id: a.id, _goals: a.goals }), { success: "Goals saved" });
export function useBookSession() {
  return useAct((a: { mentorId: string; startsAt: string; duration: number; title: string; agenda?: string; format: "video" | "audio" }) =>
    rpc<{ id: string; status: string }>("mentor_book_session", { _mentor_id: a.mentorId, _starts_at: a.startsAt, _duration: a.duration, _title: a.title, _agenda: a.agenda || null, _format: a.format }),
    { success: "Request sent. The mentor will approve or decline it, and you will be notified.", fail: "Could not send the request" });
}
export const useSubmitReview = () => useAct((a: { sessionId: string; rating: number; body?: string }) => rpc<string>("mentor_submit_review", { _session_id: a.sessionId, _rating: a.rating, _body: a.body || null }), { success: "Thanks for your review" });
export const useReportReview = () => useAct((a: { id: string; reason: string }) => rpc("mentor_report_review", { _review_id: a.id, _reason: a.reason }), { success: "Report sent to the team" });

// ------------------------------------------------------------------------------------------------ mentor
export const useMentorDashboard = () => useQuery({ queryKey: [MK, "dashboard"], queryFn: () => rpc<MentorDashboardData>("mentor_dashboard") });
export const useIncomingRequests = (kind?: RequestKind, status?: string) =>
  useQuery({ queryKey: [MK, "incoming", kind ?? "all", status ?? "all"], queryFn: () => rpc<IncomingRequest[]>("mentor_incoming_requests", { _kind: kind ?? null, _status: status ?? null }) });
export const useMyMentees = (q: string, status: string) =>
  useQuery({ queryKey: [MK, "mentees", q, status], queryFn: () => rpc<Mentee[]>("mentor_my_mentees", { _q: q || null, _status: status }) });
export const useHostedSessions = (scope: "upcoming" | "pending" | "history") =>
  useQuery({ queryKey: [MK, "sessions", "mentor", scope], queryFn: () => rpc<MentorSession[]>("mentor_sessions_list", { _as: "mentor", _scope: scope }), refetchInterval: 60_000, refetchOnWindowFocus: true });
export const useReceivedReviews = () =>
  useQuery({ queryKey: [MK, "received-reviews"], queryFn: () => rpc<{ rating: number | null; count: number; distribution: Record<string, number>; items: { id: string; rating: number; body: string | null; created_at: string; session_title: string; reviewer: MentorPerson }[] }>("mentor_received_reviews") });
export const useMenteeFeedback = (menteeId?: string) =>
  useQuery({ queryKey: [MK, "feedback", "mentee", menteeId], enabled: !!menteeId, queryFn: () => rpc<FeedbackEntry[]>("mentor_feedback_list", { _mentee_id: menteeId }) });
export const useMyResources = () => useQuery({ queryKey: [MK, "my-resources"], queryFn: () => rpc<ResourceRow[]>("mentor_my_resources") });
export const useBlocks = () => useQuery({ queryKey: [MK, "blocks"], queryFn: () => rpc<(MentorPerson & { reason: string | null; created_at: string })[]>("mentor_list_blocks") });
export const useAvailability = () => useQuery({ queryKey: [MK, "availability"], queryFn: () => rpc<{ settings: MentorSettings; rules: AvailabilityRule[] }>("mentor_get_availability") });

export const useRespondRequest = () =>
  useAct((a: { id: string; action: "respond" | "accept" | "decline" | "close"; response?: string }) => rpc("mentor_respond_request", { _request_id: a.id, _action: a.action, _response: a.response || null }),
    { success: (r) => (r ? "Saved" : "Saved"), fail: "Could not update the request" });
export const useDecideSession = () => useAct((a: { id: string; action: "confirm" | "decline"; note?: string }) => rpc("mentor_decide_session", { _session_id: a.id, _action: a.action, _note: a.note || null }), { success: (_r) => "Updated" });
export const useCancelSession = () => useAct((a: { id: string; reason?: string }) => rpc("mentor_cancel_session", { _session_id: a.id, _reason: a.reason || null }), { success: "Session cancelled" });
export const useRescheduleSession = () => useAct((a: { id: string; startsAt: string }) => rpc("mentor_reschedule_session", { _session_id: a.id, _new_starts_at: a.startsAt }), { success: "Session moved" });
export const useScheduleSession = () =>
  useAct((a: { menteeId: string; startsAt: string; duration: number; title: string; agenda?: string; format: "video" | "audio" }) =>
    rpc("mentor_schedule_session", { _mentee_id: a.menteeId, _starts_at: a.startsAt, _duration: a.duration, _title: a.title, _agenda: a.agenda || null, _format: a.format }), { success: "Session scheduled" });
export const useSaveFeedback = () =>
  useAct((a: { menteeId: string; progress: string; strengths: string; challenges: string; nextGoals: string; actionItems: string[]; privateNote?: string; sessionId?: string | null }) =>
    rpc<string>("mentor_save_feedback", { _mentee_id: a.menteeId, _progress: a.progress, _strengths: a.strengths, _challenges: a.challenges, _next_goals: a.nextGoals, _action_items: a.actionItems.map((text) => ({ text, done: false })), _private_note: a.privateNote || null, _session_id: a.sessionId ?? null }),
    { success: "Feedback saved" });
export const useToggleActionItem = () => useAct((a: { id: string; index: number; done: boolean }) => rpc("mentor_toggle_action_item", { _feedback_id: a.id, _index: a.index, _done: a.done }));
export const useSaveResource = () =>
  useAct((a: { id?: string | null; title: string; description?: string; kind: "file" | "link"; url?: string | null; storagePath?: string | null; fileName?: string | null; mimeType?: string | null; sizeBytes?: number | null; menteeIds: string[] }) =>
    rpc<string>("mentor_save_resource", { _id: a.id ?? null, _title: a.title, _description: a.description ?? null, _kind: a.kind, _url: a.url ?? null, _storage_path: a.storagePath ?? null, _file_name: a.fileName ?? null, _mime_type: a.mimeType ?? null, _size_bytes: a.sizeBytes ?? null, _mentee_ids: a.menteeIds }),
    { success: "Resource saved" });
export const useDeleteResource = () => useAct((id: string) => rpc("mentor_delete_resource", { _id: id }), { success: "Resource deleted" });
export const useBlockUser = () => useAct((a: { userId: string; reason?: string }) => rpc("mentor_block_user", { _user_id: a.userId, _reason: a.reason || null }), { success: "User blocked" });
export const useUnblockUser = () => useAct((userId: string) => rpc("mentor_unblock_user", { _user_id: userId }), { success: "User unblocked" });
export const useOverrides = () => useQuery({ queryKey: [MK, "overrides"], queryFn: () => rpc<AvailabilityOverride[]>("mentor_list_overrides") });
export const useAddOverride = () =>
  useAct((a: { kind: "extra" | "block"; from: string; to?: string | null; start?: string | null; end?: string | null; note?: string }) =>
    rpc<{ id: string; affected_sessions: number }>("mentor_add_override", { _kind: a.kind, _from: a.from, _to: a.to || null, _start: a.start || null, _end: a.end || null, _note: a.note || null }),
    { success: (r) => (r?.affected_sessions ? `Saved. ${r.affected_sessions} session${r.affected_sessions === 1 ? "" : "s"} already agreed in that time stay as they are.` : "Saved"), fail: "Could not save" });
export const useRemoveOverride = () => useAct((id: string) => rpc("mentor_remove_override", { _id: id }), { success: "Removed" });
export const useProposeTime = () =>
  useAct((a: { id: string; startsAt: string; note?: string }) => rpc("mentor_propose_time", { _session_id: a.id, _new_starts_at: a.startsAt, _note: a.note || null }), { success: "Suggestion sent", fail: "Could not suggest that time" });
export const useRespondProposal = () =>
  useAct((a: { id: string; accept: boolean; note?: string }) => rpc("mentor_respond_proposal", { _session_id: a.id, _accept: a.accept, _note: a.note || null }),
    { success: (_r) => "Saved", fail: "Could not answer" });

/** Mentor booking activity arrives as notifications; when one lands, reload the booking screens. A 60 second refetch covers a missed event. */
export function useMentorLiveSync() {
  const { user } = useAuth();
  const qc = useQueryClient();
  useEffect(() => {
    if (!user) return;
    const ch = supabase.channel(`mentor-live-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` }, (p) => {
        const t = (p.new as { type?: string } | undefined)?.type;
        if (!t || t.startsWith("mentor")) qc.invalidateQueries({ queryKey: [MK] });
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [user, qc]);
}

export const useSaveAvailability = () => useAct((rules: AvailabilityRule[]) => rpc("mentor_save_availability", { _rules: rules }), { success: "Availability saved" });

// ------------------------------------------------------------------------------------------------ persistent availability status
export type AvailabilityStatus = "available" | "unavailable";
export interface AvailabilityStatusAnswer { availability: AvailabilityStatus; updated_at: string | null }
/** The mentor's own saved status, read from the database. It is never derived from the date and never reset by the app. */
export const useAvailabilityStatus = (enabled = true) => useQuery({
  queryKey: [MK, "availability-status"], enabled, staleTime: 60_000,
  queryFn: () => rpc<AvailabilityStatusAnswer>("mentor_availability_status"),
});
/** An explicit act by the mentor; the only way the status changes. It leaves the settings form's unsaved edits alone. */
export function useSetAvailabilityStatus() {
  const qc = useQueryClient();
  const { toast } = useToast();
  return useMutation({
    mutationFn: (status: AvailabilityStatus) => rpc<AvailabilityStatusAnswer>("mentor_set_availability_status", { _status: status }),
    onSuccess: (r) => {
      qc.setQueryData([MK, "availability-status"], r);
      // everything else that shows the status (profile, dashboard, directory, booking flow) re-reads it; the settings form's own query is left alone so unsaved edits survive
      qc.invalidateQueries({ queryKey: [MK], predicate: (q) => q.queryKey[1] !== "availability" && q.queryKey[1] !== "availability-status" });
      qc.invalidateQueries({ queryKey: ["my-mentor-profile"] });
      toast({ title: "Your availability status has been updated successfully." });
    },
    onError: (e) => toast({ title: "Your status was not changed", description: friendlyError(e), variant: "destructive" }),
  });
}

export function useSaveMentorSettings() {
  const { user } = useAuth();
  // availability is deliberately not part of this save: it changes only through useSetAvailabilityStatus (the column is closed to direct writes)
  return useAct(async (patch: Partial<Omit<MentorSettings, "availability">>) => {
    // The mentors table lets a verified mentor update only their own public columns; a trigger validates every value.
    const { error } = await db.from("mentors").update(patch).eq("user_id", user?.id);
    if (error) throw error;
  }, { success: "Settings saved" });
}

// ------------------------------------------------------------------------------------------------ sessions: detail, room
/** `poll`: inside the live meeting room also re-read every 45 s and after a reconnect, so a missed realtime event never leaves the host without a pending request. */
export const useSession = (id?: string, opts: { poll?: boolean } = {}) => useQuery({ queryKey: [MK, "session", id], enabled: !!id, retry: false, refetchInterval: opts.poll ? 45_000 : false, refetchOnReconnect: true, queryFn: () => rpc<MentorSession>("mentor_session_get", { _session_id: id }) });
export const useInvitees = (sessionId: string | undefined, q: string) =>
  useQuery({ queryKey: [MK, "invitees", sessionId, q], enabled: !!sessionId && q.trim().length >= 2, queryFn: () => rpc<MentorPerson[]>("mentor_search_invitees", { _session_id: sessionId, _q: q }) });
/** No automatic success toast: the dialog reports each person's real outcome from the server's answer. */
export const useInviteToSession = () => useAct((a: { sessionId: string; userIds: string[] }) => rpc<InviteResponse>("mentor_session_invite", { _session_id: a.sessionId, _user_ids: a.userIds }));
/** The mentor's meeting settings: how many attendees, and who may invite. Anything left undefined stays as it is. */
export const useSessionSettings = () => useAct(
  (a: { sessionId: string; capacity?: number; allowInvites?: boolean; allowInviteRequests?: boolean }) =>
    rpc("mentor_session_settings", { _session_id: a.sessionId, _capacity: a.capacity ?? null, _allow_invites: a.allowInvites ?? null, _allow_invite_requests: a.allowInviteRequests ?? null }),
  { success: "Meeting settings saved" });
export const useManageSession = () =>
  useAct((a: { sessionId: string; userId: string | null; action: "accept" | "decline" | "cancel" | "approve" | "reject" | "remove" | "cohost" | "admit" | "share_on" | "share_off" }) =>
    rpc("mentor_session_manage", { _session_id: a.sessionId, _user_id: a.userId, _action: a.action }));
export const useLeaveMeeting = () => useAct((sessionId: string) => rpc("mentor_meeting_leave", { _session_id: sessionId }));
export const useEndMeeting = () => useAct((sessionId: string) => rpc("mentor_meeting_end", { _session_id: sessionId }), { success: "Meeting ended for everyone" });
export const joinMeeting = (sessionId: string) => rpc<MeetingJoin>("mentor_meeting_join", { _session_id: sessionId });
export const sendSessionMessage = (sessionId: string, body: string) => rpc<string>("mentor_session_send_message", { _session_id: sessionId, _body: body });

/** The session chat: loads history, then listens for new messages in real time. */
export function useSessionChat(sessionId: string | undefined, enabled: boolean) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: [MK, "chat", sessionId], enabled: !!sessionId && enabled,
    queryFn: async () => {
      const { data, error } = await db.from("mentor_session_messages").select("id, session_id, sender_id, body, created_at").eq("session_id", sessionId).order("created_at").limit(300);
      if (error) throw error;
      return data as SessionChatMessage[];
    },
  });
  useEffect(() => {
    if (!sessionId || !enabled) return;
    const ch = supabase.channel(`mentor-chat-${sessionId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "mentor_session_messages", filter: `session_id=eq.${sessionId}` }, (payload) => {
        qc.setQueryData<SessionChatMessage[]>([MK, "chat", sessionId], (old) => {
          const m = payload.new as SessionChatMessage;
          return old?.some((x) => x.id === m.id) ? old : [...(old ?? []), m];
        });
      }).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [sessionId, enabled, qc]);
  return query;
}

// ------------------------------------------------------------------------------------------------ resources: private storage
export const RESOURCE_BUCKET = "mentor-resources";
export async function uploadResourceFile(path: string, file: File, onProgress?: (pct: number) => void): Promise<void> {
  // supabase-js has no progress events for uploads, so report start and finish honestly instead of faking a bar.
  await assertUpload(file, "mentor-resources");
  onProgress?.(5);
  const { error } = await supabase.storage.from(RESOURCE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  await verifyOrThrow(RESOURCE_BUCKET, path);
  onProgress?.(100);
}
export async function removeResourceFile(path: string): Promise<void> {
  await supabase.storage.from(RESOURCE_BUCKET).remove([path]);
}
/** A short-lived link to a private file. Only the owner and the mentees it was shared with can get one. */
export async function resourceSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(RESOURCE_BUCKET).createSignedUrl(path, 120);
  if (!error) auditDownload(RESOURCE_BUCKET, path);
  if (error || !data?.signedUrl) throw error ?? new Error("Could not open this file");
  return data.signedUrl;
}

// ------------------------------------------------------------------------------------------------ admin
export interface ReportedReview { review_id: string; rating: number; body: string | null; is_hidden: boolean; hidden_reason: string | null; reports: number; last_reason: string; created_at: string; mentor: MentorPerson; reviewer: MentorPerson }
export const useReportedReviews = () => useQuery({ queryKey: [MK, "reported-reviews"], queryFn: () => rpc<ReportedReview[]>("admin_list_reported_mentor_reviews") });
export const useSetReviewHidden = () => useAct((a: { id: string; hidden: boolean; reason?: string }) => rpc("admin_set_mentor_review_hidden", { _review_id: a.id, _hidden: a.hidden, _reason: a.reason || null }), { success: "Review updated" });
