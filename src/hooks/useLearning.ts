import { useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { describeLearningError, fileExt, type LearningType } from "@/lib/learning";
import { validateReport, type ReportCategory } from "@/lib/learningModeration";

import { assertUpload, verifyOrThrow, auditDownload, type UploadBucket } from "@/lib/uploadPolicy";
// The learning tables and functions are newer than the generated Supabase types (regenerate them after running the migration).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const MEDIA_BUCKET = "learning-media";
export const THUMB_BUCKET = "learning-thumbnails";

// ------------------------------------------------------------------------------------------------ types
export interface LearningPerson { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline?: string | null }
export interface LearningCardData {
  id: string; type: LearningType; title: string; description: string; thumbnail_path: string | null;
  duration_minutes: number | null; difficulty: string | null; skills: string[]; topics: string[]; status: string; page_count: number | null;
  category: { id: string; name: string } | null; creator: LearningPerson | null;
  views: number; likes: number; comments: number; saves: number; completions: number; published_at: string | null; is_featured: boolean;
  lesson_count: number | null; question_count: number | null;
  my: { status: string | null; percent: number; position: number; saved: boolean; liked: boolean } | null;
  reason?: string;
  // studio / admin rows
  moderation_status?: string; moderation_reason?: string | null; updated_at?: string; visibility?: string; is_pinned?: boolean;
  changes_completed_at?: string | null; open_reports?: number;
}
export interface LearningChild extends LearningCardData { position: number; section: string | null; is_required: boolean }
export interface LearningAttemptSummary { id: string; started_at: string; submitted_at: string | null; percent: number | null; passed: boolean | null; timed_out: boolean }
export interface LearningSubmission { id: string; body: string; links: string[]; file_path: string | null; status: string; feedback: string | null; created_at: string; updated_at: string }
export interface LearningCertificate { id: string; code: string; title: string; kind: string; score_percent: number | null; issued_at: string; content_id?: string }
export interface ModerationLogEntry {
  id: string; action: string; reason: string | null; created_at: string; actor_id: string | null;
  actor_name?: string | null; report_id?: string | null; from_moderation?: string | null; to_moderation?: string | null; from_status?: string | null; to_status?: string | null;
}
export interface LearningDetail extends LearningCardData {
  visibility: string; allow_comments: boolean; allow_download: boolean; media_path: string | null; captions_path: string | null;
  transcript: string | null; external_url: string | null; body: string | null; data: Record<string, unknown>;
  time_limit_minutes: number | null; passing_percent: number; max_attempts: number | null; category_id: string | null; is_pinned: boolean;
  created_at: string; updated_at: string; is_owner: boolean; is_admin: boolean;
  moderation_status: string | null; moderation_reason: string | null; changes_completed_at?: string | null; changes_completed_note?: string | null;
  children: LearningChild[] | null; certificate: LearningCertificate | null;
  attempts: LearningAttemptSummary[] | null; submission: LearningSubmission | null; moderation_log: ModerationLogEntry[] | null;
}
export interface LearningCategory { id: string; slug: string; name: string; description: string | null; sort_order: number; is_active: boolean }
export interface LearningHome {
  continue: LearningCardData[]; recommended: LearningCardData[]; popular_courses: LearningCardData[]; trending_videos: LearningCardData[];
  new_content: LearningCardData[]; paths: LearningCardData[]; resources: LearningCardData[]; tests: LearningCardData[]; featured: LearningCardData[];
  recent: LearningCardData[]; mentors: (LearningPerson & { content_count: number })[]; categories: { id: string; name: string; count: number }[];
}
export interface LearningFilters {
  q?: string; types?: string[]; category?: string | null; difficulty?: string | null; maxMinutes?: number | null; minMinutes?: number | null;
  creator?: string | null; skill?: string | null; sort?: "recent" | "popular" | "trending" | "title"; limit?: number; offset?: number;
}
export interface QuizQuestion { id: string; section: string | null; kind: "single" | "multiple" | "true_false" | "short"; prompt: string; options: { id: string; text: string }[]; points: number }
export interface QuizPaper {
  attempt_id: string; started_at: string; expires_at: string | null; time_limit_minutes: number | null; passing_percent: number;
  attempts_used: number; max_attempts: number | null; questions: QuizQuestion[];
}
export interface QuizReviewItem {
  question_id: string; section: string | null; kind: string; prompt: string; options: { id: string; text: string }[]; points: number;
  your_answer: unknown; correct: boolean; correct_answer: unknown; explanation: string | null;
}
export interface QuizResult {
  attempt_id: string; content_id: string; title: string; type: string; score: number; max_score: number; percent: number; passed: boolean; timed_out: boolean;
  passing_percent: number; submitted_at: string; review: QuizReviewItem[]; certificate: { id: string; code: string; title: string } | null;
  attempts_used: number; max_attempts: number | null;
}

const toast = (t: ReturnType<typeof useToast>["toast"], e: unknown, title = "Couldn't do that") =>
  t({ variant: "destructive", title, description: describeLearningError((e as { message?: string })?.message) });

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args ?? {});
  if (error) throw error;
  return data as T;
}

const LK = "learning";

// ------------------------------------------------------------------------------------------------ browse
export function useLearningHome() {
  const { user } = useAuth();
  return useQuery({ queryKey: [LK, "home", user?.id ?? null], queryFn: () => rpc<LearningHome>("learning_home"), staleTime: 60_000 });
}

export function useLearningList(f: LearningFilters, enabled = true) {
  return useQuery({
    queryKey: [LK, "list", f],
    enabled,
    placeholderData: keepPreviousData,
    queryFn: () => rpc<{ items: LearningCardData[]; total: number }>("learning_list", {
      _q: f.q?.trim() || null, _types: f.types?.length ? f.types : null, _category: f.category ?? null, _difficulty: f.difficulty ?? null,
      _max_minutes: f.maxMinutes ?? null, _min_minutes: f.minMinutes ?? null, _creator: f.creator ?? null, _skill: f.skill ?? null,
      _sort: f.sort ?? "recent", _limit: f.limit ?? 24, _offset: f.offset ?? 0,
    }),
  });
}

export function useLearningSearch(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: [LK, "search", term],
    enabled: term.length >= 2,
    placeholderData: keepPreviousData,
    queryFn: () => rpc<{ items: LearningCardData[]; mentors: (LearningPerson & { content_count: number })[]; skills: { name: string; count: number }[] }>("learning_search", { _q: term, _limit: 18 }),
  });
}

export function useLearningItem(id: string | undefined) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [LK, "item", id, user?.id ?? null],
    enabled: !!id,
    queryFn: () => rpc<LearningDetail | null>("learning_get", { _id: id }),
  });
}

export function useRelatedLearning(id: string | undefined) {
  return useQuery({ queryKey: [LK, "related", id], enabled: !!id, queryFn: () => rpc<LearningCardData[]>("learning_related", { _id: id, _limit: 8 }) });
}

export function useRecommendedLearning(limit = 12) {
  const { user } = useAuth();
  return useQuery({ queryKey: [LK, "recommended", user?.id, limit], enabled: !!user, queryFn: () => rpc<LearningCardData[]>("learning_recommendations", { _limit: limit }) });
}

export function useCategories(includeInactive = false) {
  return useQuery({
    queryKey: [LK, "categories", includeInactive],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      let q = db.from("learning_categories").select("*").order("sort_order").order("name");
      if (!includeInactive) q = q.eq("is_active", true);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as LearningCategory[];
    },
  });
}

// ------------------------------------------------------------------------------------------------ my library
export type LibraryKind = "in_progress" | "completed" | "saved" | "liked";
export function useMyLibrary(kind: LibraryKind) {
  const { user } = useAuth();
  return useQuery({ queryKey: [LK, "library", kind, user?.id], enabled: !!user, queryFn: () => rpc<LearningCardData[]>("learning_my_library", { _kind: kind }) });
}
export function useMyCertificates() {
  const { user } = useAuth();
  return useQuery({ queryKey: [LK, "certificates", user?.id], enabled: !!user, queryFn: () => rpc<LearningCertificate[]>("learning_my_library", { _kind: "certificates" }) });
}

export interface HistoryEntry { id: string; action: string; created_at: string; item: LearningCardData }
export function useLearningHistory() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const query = useQuery({ queryKey: [LK, "history", user?.id], enabled: !!user, queryFn: () => rpc<HistoryEntry[]>("learning_history_list", { _limit: 100, _offset: 0 }) });
  const refresh = () => { qc.invalidateQueries({ queryKey: [LK, "history"] }); qc.invalidateQueries({ queryKey: [LK, "home"] }); };
  const removeOne = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("learning_history").delete().eq("id", id); if (error) throw error; },
    onSuccess: refresh, onError: (e) => toast(t, e),
  });
  const clearAll = useMutation({
    mutationFn: async () => { const { error } = await db.from("learning_history").delete().eq("user_id", user!.id); if (error) throw error; },
    onSuccess: () => { refresh(); t({ title: "History cleared", description: "Your progress and saved items are untouched." }); },
    onError: (e) => toast(t, e),
  });
  return { ...query, removeOne, clearAll };
}

// ------------------------------------------------------------------------------------------------ opening, progress
/** Call once when a content page opens: records history + the view and returns where the learner left off. */
export function useOpenLearning(id: string | undefined, enabled: boolean) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!id || !user || !enabled || done.current === id) return;
    done.current = id;
    rpc("learning_open", { _id: id }).then(() => {
      qc.invalidateQueries({ queryKey: [LK, "home"] });
      qc.invalidateQueries({ queryKey: [LK, "library"] });
      qc.invalidateQueries({ queryKey: [LK, "history"] });
    }).catch(() => { /* opening must never block reading */ });
  }, [id, user, enabled, qc]);
}

export function useRecordProgress(id: string) {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: (v: { percent?: number; position?: number; complete?: boolean }) =>
      rpc<{ status: string; percent: number } | null>("learning_record_progress", { _id: id, _percent: v.percent ?? null, _position: v.position ?? null, _complete: v.complete ?? false }),
    onSuccess: (_d, v) => {
      if (v.complete) {
        qc.invalidateQueries({ queryKey: [LK] });
      } else {
        qc.invalidateQueries({ queryKey: [LK, "library"] });
      }
    },
    onError: (e, v) => { if (v.complete) toast(t, e, "Couldn't mark as complete"); },
  });
}

// ------------------------------------------------------------------------------------------------ like / save / report
export function useToggleSave(id: string) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: async (saved: boolean) => {
      if (!user) throw new Error("Sign in to save");
      const q = saved ? db.from("learning_saves").delete().eq("user_id", user.id).eq("content_id", id)
                      : db.from("learning_saves").insert({ user_id: user.id, content_id: id });
      const { error } = await q;
      if (error && error.code !== "23505") throw error;
      return !saved;
    },
    onSuccess: (now) => { qc.invalidateQueries({ queryKey: [LK] }); t({ title: now ? "Saved" : "Removed from saved" }); },
    onError: (e) => toast(t, e),
  });
}

export function useToggleLearningLike(id: string) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: async (liked: boolean) => {
      if (!user) throw new Error("Sign in to like");
      const q = liked ? db.from("likes").delete().eq("user_id", user.id).eq("target_type", "learning").eq("target_id", id)
                      : db.from("likes").insert({ user_id: user.id, target_type: "learning", target_id: id });
      const { error } = await q;
      if (error && error.code !== "23505") throw error;
      return !liked;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [LK] }),
    onError: (e) => toast(t, e),
  });
}

export function useReportLearning(id: string) {
  const { user } = useAuth();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: async (v: { reason: ReportCategory; description?: string }) => {
      if (!user) throw new Error("Sign in to report");
      const invalid = validateReport(v.reason, v.description ?? "");
      if (invalid) throw new Error(invalid);
      // the database validates again (category, own content, duplicates, daily limit) and notifies the admins
      const { error } = await db.from("content_reports").insert({ reporter_id: user.id, content_type: "learning", content_id: id, reason: v.reason, description: v.description?.trim() || null });
      if (error) throw error;
    },
    onSuccess: () => t({ title: "Report sent", description: "A moderator will take a look. Thank you." }),
    onError: (e) => toast(t, e, "Couldn't send the report"),
  });
}

// ------------------------------------------------------------------------------------------------ comments
export interface LearningComment {
  id: string; user_id: string; parent_id: string | null; content: string; created_at: string;
  author: LearningPerson | null; replies: LearningComment[];
}
export function useLearningComments(id: string, enabled = true) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const key = [LK, "comments", id];
  const query = useQuery({
    queryKey: key, enabled,
    queryFn: async () => {
      const { data, error } = await db.from("comments")
        .select("id,user_id,parent_id,content,created_at,author:profiles!comments_user_id_fkey(id,full_name,username,avatar_url,headline)")
        .eq("target_type", "learning").eq("target_id", id).order("created_at", { ascending: true });
      if (error) throw error;
      const rows = (data ?? []) as Omit<LearningComment, "replies">[];
      const top = rows.filter((r) => !r.parent_id).map((r) => ({ ...r, replies: [] as LearningComment[] }));
      const byId = new Map(top.map((r) => [r.id, r]));
      for (const r of rows.filter((x) => x.parent_id)) byId.get(r.parent_id as string)?.replies.push({ ...r, replies: [] });
      return top.reverse();
    },
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: [LK, "item", id] }); };
  const add = useMutation({
    mutationFn: async (v: { content: string; parentId?: string | null }) => {
      if (!user) throw new Error("Sign in to comment");
      const { error } = await db.from("comments").insert({ user_id: user.id, target_type: "learning", target_id: id, content: v.content.trim(), parent_id: v.parentId ?? null });
      if (error) throw error;
    },
    onSuccess: refresh, onError: (e) => toast(t, e, "Couldn't post your comment"),
  });
  const edit = useMutation({
    mutationFn: async (v: { commentId: string; content: string }) => {
      const { error } = await db.from("comments").update({ content: v.content.trim() }).eq("id", v.commentId).eq("user_id", user!.id);
      if (error) throw error;
    },
    onSuccess: refresh, onError: (e) => toast(t, e),
  });
  const remove = useMutation({
    mutationFn: async (commentId: string) => { const { error } = await db.from("comments").delete().eq("id", commentId); if (error) throw error; },
    onSuccess: refresh, onError: (e) => toast(t, e),
  });
  const report = useMutation({
    mutationFn: async (v: { commentId: string; reason: string }) => {
      const { error } = await db.from("content_reports").insert({ reporter_id: user!.id, content_type: "comment", content_id: v.commentId, reason: v.reason });
      if (error) throw error;
    },
    onSuccess: () => t({ title: "Report sent" }), onError: (e) => toast(t, e),
  });
  return { ...query, add, edit, remove, report };
}

// ------------------------------------------------------------------------------------------------ quizzes, tests, projects
export function useQuizRunner(contentId: string) {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const start = useMutation({
    mutationFn: () => rpc<QuizPaper>("learning_start_attempt", { _content: contentId }),
    onError: (e) => toast(t, e, "Couldn't start"),
  });
  const submit = useMutation({
    mutationFn: (v: { attemptId: string; answers: Record<string, unknown> }) => rpc<QuizResult>("learning_submit_attempt", { _attempt: v.attemptId, _answers: v.answers }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [LK] }),
    onError: (e) => toast(t, e, "Couldn't submit"),
  });
  return { start, submit };
}
export function useAttemptResult(attemptId: string | null) {
  return useQuery({ queryKey: [LK, "attempt", attemptId], enabled: !!attemptId, queryFn: () => rpc<QuizResult>("learning_attempt_result", { _attempt: attemptId }) });
}

export function useSubmitProject(contentId: string) {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: (v: { body: string; links: string[]; filePath?: string | null }) =>
      rpc("learning_submit_project", { _content: contentId, _body: v.body, _links: v.links, _file_path: v.filePath ?? null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: [LK] }); t({ title: "Submitted", description: "Your mentor will review it." }); },
    onError: (e) => toast(t, e, "Couldn't submit"),
  });
}

// ------------------------------------------------------------------------------------------------ media (private bucket -> signed URLs)
export function useMediaUrl(path: string | null | undefined, opts: { bucket?: string; download?: string } = {}) {
  const bucket = opts.bucket ?? MEDIA_BUCKET;
  return useQuery({
    queryKey: [LK, "media", bucket, path, opts.download ?? null],
    enabled: !!path,
    staleTime: 50 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path as string, 3600, opts.download ? { download: opts.download } : undefined);
      if (error || !data) throw error ?? new Error("Couldn't load the file");
      auditDownload(bucket, path as string);
      return data.signedUrl;
    },
  });
}
export const thumbnailUrl = (path: string | null | undefined): string | null =>
  path ? supabase.storage.from(THUMB_BUCKET).getPublicUrl(path).data.publicUrl : null;

// ------------------------------------------------------------------------------------------------ Studio (mentors)
/**
 * Can this person create learning content? The quick signals (mentor/admin role, profile flag) answer at once; when they
 * don't, the database is asked, because the cached profile can be stale right after an admin approves a mentor. The
 * database makes the real decision either way (RLS + guard trigger), this only decides what the page shows.
 */
export function useLearningCreatorStatus(): { isCreator: boolean; isLoading: boolean } {
  const { user, profile, role } = useAuth();
  const quick = role === "admin" || role === "mentor" || !!(profile as { is_mentor?: boolean } | null)?.is_mentor;
  const check = useQuery({
    queryKey: [LK, "is-creator", user?.id],
    enabled: !!user && !quick,
    staleTime: 60_000,
    queryFn: async () => !!(await rpc<boolean>("learning_is_creator", { _u: user?.id })),
  });
  if (quick) return { isCreator: true, isLoading: false };
  return { isCreator: check.data === true, isLoading: !!user && check.isLoading };
}
export function useIsLearningCreator() {
  return useLearningCreatorStatus().isCreator;
}

export function useMyContent(status?: string | null) {
  const { user } = useAuth();
  return useQuery({ queryKey: [LK, "mine", status ?? "all", user?.id], enabled: !!user, queryFn: () => rpc<LearningCardData[]>("learning_my_content", { _status: status ?? null }) });
}
export interface CreatorStats {
  totals: { drafts: number; published: number; unpublished: number; archived: number; views: number; likes: number; comments: number; saves: number; completions: number };
  learners: number; pending_reviews: number; top: LearningCardData[];
}
export function useCreatorStats(enabled = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: [LK, "creator-stats", user?.id], enabled: !!user && enabled, queryFn: () => rpc<CreatorStats>("learning_creator_stats") });
}

export interface ContentDraft {
  type: LearningType; title: string; description: string; category_id: string | null; topics: string[]; skills: string[];
  difficulty: string | null; duration_minutes: number | null; visibility: "public" | "unlisted"; allow_comments: boolean; allow_download: boolean;
  thumbnail_path: string | null; media_path: string | null; captions_path: string | null; transcript: string | null; page_count: number | null;
  external_url: string | null; body: string | null; data: Record<string, unknown>;
  time_limit_minutes: number | null; passing_percent: number; max_attempts: number | null;
}
export const EMPTY_DRAFT = (type: LearningType): ContentDraft => ({
  type, title: "", description: "", category_id: null, topics: [], skills: [], difficulty: null, duration_minutes: null, visibility: "public",
  allow_comments: true, allow_download: false, thumbnail_path: null, media_path: null, captions_path: null, transcript: null, page_count: null,
  external_url: null, body: null, data: {}, time_limit_minutes: null, passing_percent: 60, max_attempts: null,
});

export function useContentMutations() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: [LK] });
  const create = useMutation({
    mutationFn: async (draft: ContentDraft) => {
      const { data, error } = await db.from("learning_content").insert({ ...draft, creator_id: user!.id }).select("id").single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: refresh, onError: (e) => toast(t, e, "Couldn't save"),
  });
  const update = useMutation({
    mutationFn: async (v: { id: string; patch: Partial<ContentDraft> & { status?: string } }) => {
      const { error } = await db.from("learning_content").update(v.patch).eq("id", v.id);
      if (error) throw error;
    },
    onSuccess: refresh, onError: (e) => toast(t, e, "Couldn't save"),
  });
  const setStatus = useMutation({
    mutationFn: async (v: { id: string; status: "draft" | "published" | "unpublished" | "archived" }) => {
      const { error } = await db.from("learning_content").update({ status: v.status }).eq("id", v.id);
      if (error) throw error;
      return v.status;
    },
    onSuccess: (s) => { refresh(); t({ title: s === "published" ? "Published" : s === "archived" ? "Archived" : s === "unpublished" ? "Unpublished" : "Moved to drafts" }); },
    onError: (e) => toast(t, e, "Couldn't change status"),
  });
  const removeDraft = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("learning_content").delete().eq("id", id).eq("status", "draft"); if (error) throw error; },
    onSuccess: () => { refresh(); t({ title: "Draft deleted" }); }, onError: (e) => toast(t, e),
  });
  const duplicate = useMutation({
    mutationFn: async (id: string) => {
      const { data: src, error } = await db.from("learning_content").select("*").eq("id", id).single();
      if (error) throw error;
      const copy = { ...EMPTY_DRAFT(src.type) } as ContentDraft;
      (Object.keys(copy) as (keyof ContentDraft)[]).forEach((k) => { if (src[k] !== undefined) (copy as unknown as Record<string, unknown>)[k] = src[k]; });
      copy.title = `${src.title} (copy)`.slice(0, 160);
      const { data: ins, error: e2 } = await db.from("learning_content").insert({ ...copy, creator_id: user!.id }).select("id").single();
      if (e2) throw e2;
      const newId = ins.id as string;
      if (src.type === "quiz" || src.type === "test") {
        const { data: qs } = await db.from("learning_questions").select("*").eq("content_id", id).order("position");
        for (const q of qs ?? []) {
          const { data: k } = await db.from("learning_question_keys").select("*").eq("question_id", q.id).maybeSingle();
          const { data: nq, error: e3 } = await db.from("learning_questions").insert({ content_id: newId, section: q.section, position: q.position, kind: q.kind, prompt: q.prompt, options: q.options, points: q.points }).select("id").single();
          if (e3) throw e3;
          if (k) await db.from("learning_question_keys").insert({ question_id: nq.id, correct: k.correct, accepted: k.accepted, explanation: k.explanation });
        }
      } else if (src.type === "course" || src.type === "path") {
        const { data: ls } = await db.from("learning_links").select("*").eq("parent_id", id);
        for (const l of ls ?? []) await db.from("learning_links").insert({ parent_id: newId, child_id: l.child_id, position: l.position, section: l.section, is_required: l.is_required });
      }
      return newId;
    },
    onSuccess: () => { refresh(); t({ title: "Duplicated as a draft" }); }, onError: (e) => toast(t, e, "Couldn't duplicate"),
  });
  return { create, update, setStatus, removeDraft, duplicate };
}

/** Uploads a file under <my id>/<content id>/<random>.<ext>; returns the storage path. */
export function useUploadLearningFile() {
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (v: { file: File; bucket?: string; folder?: string }) => {
      if (!user) throw new Error("Sign in to upload");
      const bucket = v.bucket ?? MEDIA_BUCKET;
      await assertUpload(v.file, bucket as UploadBucket);
      const path = `${v.folder ?? user.id}/${crypto.randomUUID()}.${fileExt(v.file.name)}`;
      const { error } = await supabase.storage.from(bucket).upload(path, v.file, { contentType: v.file.type, upsert: false, cacheControl: "3600" });
      if (error) throw error;
      await verifyOrThrow(bucket, path);
      return path;
    },
  });
}

export interface QuestionRow {
  id?: string; kind: QuizQuestion["kind"]; prompt: string; section: string | null; points: number; options: { id: string; text: string }[];
  correct: unknown; accepted: string[]; explanation: string;
}
export function useQuestions(contentId: string | undefined) {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const query = useQuery({
    queryKey: [LK, "questions", contentId], enabled: !!contentId,
    queryFn: async () => {
      const { data: qs, error } = await db.from("learning_questions").select("*").eq("content_id", contentId).order("position").order("created_at");
      if (error) throw error;
      const ids = (qs ?? []).map((q: { id: string }) => q.id);
      const { data: ks } = ids.length ? await db.from("learning_question_keys").select("*").in("question_id", ids) : { data: [] };
      const byId = new Map<string, { correct: unknown; accepted: string[]; explanation: string | null }>((ks ?? []).map((k: { question_id: string; correct: unknown; accepted: string[]; explanation: string | null }) => [k.question_id, k]));
      return (qs ?? []).map((q: QuestionRow & { id: string }) => ({ ...q, correct: byId.get(q.id)?.correct ?? null, accepted: byId.get(q.id)?.accepted ?? [], explanation: byId.get(q.id)?.explanation ?? "" })) as (QuestionRow & { id: string })[];
    },
  });
  const save = useMutation({
    mutationFn: async (v: { q: QuestionRow; position: number }) => {
      const base = { content_id: contentId, section: v.q.section, position: v.position, kind: v.q.kind, prompt: v.q.prompt.trim(), options: v.q.options, points: v.q.points };
      let id = v.q.id;
      if (id) { const { error } = await db.from("learning_questions").update(base).eq("id", id); if (error) throw error; }
      else { const { data, error } = await db.from("learning_questions").insert(base).select("id").single(); if (error) throw error; id = data.id; }
      const key = { question_id: id, correct: v.q.correct ?? null, accepted: v.q.accepted, explanation: v.q.explanation.trim() || null };
      const { error: e2 } = await db.from("learning_question_keys").upsert(key, { onConflict: "question_id" });
      if (e2) throw e2;
      return id as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [LK, "questions", contentId] }), onError: (e) => toast(t, e, "Couldn't save the question"),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("learning_questions").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => qc.invalidateQueries({ queryKey: [LK, "questions", contentId] }), onError: (e) => toast(t, e),
  });
  return { ...query, save, remove };
}

export interface LinkRow { child_id: string; position: number; section: string | null; is_required: boolean; child: LearningCardData | null }
export function useContainerItems(parentId: string | undefined) {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const query = useQuery({
    queryKey: [LK, "links", parentId], enabled: !!parentId,
    queryFn: async () => {
      const { data, error } = await db.from("learning_links").select("child_id,position,section,is_required,child:learning_content!learning_links_child_id_fkey(id,title,type,status,duration_minutes)").eq("parent_id", parentId).order("position");
      if (error) throw error;
      return (data ?? []) as unknown as LinkRow[];
    },
  });
  const setItems = useMutation({
    mutationFn: async (items: { child_id: string; section: string | null; is_required: boolean }[]) => {
      const { error: de } = await db.from("learning_links").delete().eq("parent_id", parentId);
      if (de) throw de;
      if (items.length) {
        const { error } = await db.from("learning_links").insert(items.map((it, i) => ({ parent_id: parentId, child_id: it.child_id, position: i + 1, section: it.section, is_required: it.is_required })));
        if (error) throw error;
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: [LK, "links", parentId] }), onError: (e) => toast(t, e, "Couldn't save the items"),
  });
  return { ...query, setItems };
}

/** Everything a course/path can contain: my own items (any status) + published items from others. */
export function usePickableContent(kind: "course" | "path", search: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [LK, "pickable", kind, search, user?.id], enabled: !!user,
    queryFn: async () => {
      const exclude = kind === "course" ? ["course", "path"] : ["path"];
      let q = db.from("learning_content").select("id,title,type,status,creator_id,duration_minutes").not("type", "in", `(${exclude.join(",")})`).in("status", ["draft", "published", "unpublished"]).order("updated_at", { ascending: false }).limit(40);
      if (search.trim()) q = q.ilike("title", `%${search.trim().replace(/[%_]/g, "")}%`);
      const { data, error } = await q;
      if (error) throw error;
      return ((data ?? []) as { id: string; title: string; type: string; status: string; creator_id: string; duration_minutes: number | null }[])
        .filter((r) => r.creator_id === user!.id || r.status === "published");
    },
  });
}

export interface SubmissionRow { id: string; body: string; links: string[]; file_path: string | null; status: string; feedback: string | null; created_at: string; updated_at: string; student: LearningPerson }
export function useSubmissions(contentId: string | undefined) {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const query = useQuery({ queryKey: [LK, "submissions", contentId], enabled: !!contentId, queryFn: () => rpc<SubmissionRow[]>("learning_list_submissions", { _content: contentId }) });
  const review = useMutation({
    mutationFn: (v: { id: string; status: "accepted" | "needs_changes"; feedback: string }) => rpc("learning_review_submission", { _id: v.id, _status: v.status, _feedback: v.feedback }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: [LK, "submissions", contentId] }); qc.invalidateQueries({ queryKey: [LK, "creator-stats"] }); t({ title: "Review sent" }); },
    onError: (e) => toast(t, e),
  });
  return { ...query, review };
}

// ------------------------------------------------------------------------------------------------ Admin
export interface AdminOverview {
  by_status: Record<string, number>; by_type: Record<string, number>; mentors: number; learners: number; completions: number; certificates: number;
  comments: number; open_reports: number; top: LearningCardData[]; recent_actions: (ModerationLogEntry & { content_id: string })[];
}
export function useAdminOverview() { return useQuery({ queryKey: [LK, "admin-overview"], queryFn: () => rpc<AdminOverview>("learning_admin_overview") }); }
export function useAdminList(f: { q?: string; status?: string | null; type?: string | null; moderation?: string | null; reported?: boolean; offset?: number; limit?: number }) {
  return useQuery({
    queryKey: [LK, "admin-list", f], placeholderData: keepPreviousData,
    queryFn: () => rpc<{ total: number; items: LearningCardData[] }>("learning_admin_list", { _q: f.q?.trim() || null, _status: f.status ?? null, _type: f.type ?? null, _limit: f.limit ?? 30, _offset: f.offset ?? 0, _moderation: f.moderation ?? null, _reported: !!f.reported }),
  });
}
export interface AdminQuestion { id: string; position: number; section: string | null; kind: "single" | "multiple" | "true_false" | "short"; prompt: string; options: { id: string; text: string }[]; points: number; correct: unknown; accepted: string[]; explanation: string | null }
export interface AdminLearningDetail extends LearningDetail {
  creator_status: { is_mentor: boolean | null; is_banned: boolean | null } | null;
  questions: AdminQuestion[] | null;
  attachments: { media_path?: string; captions_path?: string; thumbnail_path?: string };
  submission_count: number; attempt_count: number;
  reports?: { id: string; reason: string; description: string | null; status: string; resolution: string | null; created_at: string; reporter: LearningPerson | null; reviewed_by: string | null }[];
}
/** Admin only: the complete item in any status, including quiz answer keys (the database refuses everyone else). */
export function useAdminLearningItem(id: string | undefined) {
  return useQuery({ queryKey: [LK, "admin-item", id], enabled: !!id, queryFn: () => rpc<AdminLearningDetail | null>("learning_admin_get", { _id: id }) });
}
export type ModerateAction = "request_changes" | "hide" | "reject" | "restore" | "resolve" | "dismiss_report" | "archive" | "feature" | "unfeature" | "pin" | "unpin";
export function useModerate() {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: (v: { id: string; action: ModerateAction; reason?: string; report?: string | null }) => rpc("learning_moderate", { _content: v.id, _action: v.action, _reason: v.reason ?? null, _report: v.report ?? null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: [LK] }); t({ title: "Done" }); },
    onError: (e) => toast(t, e, "Couldn't complete that"),
  });
}
export function useCategoryAdmin() {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: [LK, "categories"] });
  const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50);
  const create = useMutation({
    mutationFn: async (v: { name: string; description?: string; sort_order: number }) => {
      const { error } = await db.from("learning_categories").insert({ name: v.name.trim(), slug: slugify(v.name), description: v.description?.trim() || null, sort_order: v.sort_order });
      if (error) throw error;
    }, onSuccess: refresh, onError: (e) => toast(t, e),
  });
  const update = useMutation({
    mutationFn: async (v: { id: string; patch: Partial<Pick<LearningCategory, "name" | "description" | "sort_order" | "is_active">> }) => {
      const { error } = await db.from("learning_categories").update(v.patch).eq("id", v.id);
      if (error) throw error;
    }, onSuccess: refresh, onError: (e) => toast(t, e),
  });
  return { create, update };
}
export interface AdminReport {
  id: string; reason: string; description: string | null; status: string; resolution: string | null; created_at: string; resolved_at: string | null;
  reporter: LearningPerson | null; other_reports: number;
  content: { id: string; title: string; type: string; status: string; moderation_status: string; changes_completed_at: string | null; creator: LearningPerson | null } | null;
}
/** The admin report queue. Reads and decisions both go through the database functions (no direct table access). */
export function useLearningReports(status: "pending" | "all") {
  return useQuery({
    queryKey: [LK, "reports", status],
    queryFn: () => rpc<{ counts: Record<string, number>; total: number; items: AdminReport[] }>("learning_admin_reports", { _status: status, _limit: 100, _offset: 0 }),
  });
}
/** Mentor: "I've made the requested changes" (the admins are told). */
export function useMarkChangesDone() {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  return useMutation({
    mutationFn: (v: { id: string; note?: string }) => rpc("learning_mark_changes_done", { _content: v.id, _note: v.note?.trim() || null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: [LK] }); t({ title: "Marked as done", description: "The moderators have been told." }); },
    onError: (e) => toast(t, e, "Couldn't update"),
  });
}
export interface AdminComment { id: string; content: string; created_at: string; target_id: string; author: LearningPerson | null; item: { id: string; title: string } | null }
export function useAdminComments() {
  const qc = useQueryClient();
  const { toast: t } = useToast();
  const query = useQuery({
    queryKey: [LK, "admin-comments"],
    queryFn: async () => {
      const { data, error } = await db.from("comments").select("id,content,created_at,target_id,author:profiles!comments_user_id_fkey(id,full_name,username,avatar_url)").eq("target_type", "learning").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      const rows = (data ?? []) as AdminComment[];
      const ids = Array.from(new Set(rows.map((r) => r.target_id)));
      const { data: items } = ids.length ? await db.from("learning_content").select("id,title").in("id", ids) : { data: [] };
      const m = new Map<string, { id: string; title: string }>((items ?? []).map((i: { id: string; title: string }) => [i.id, i]));
      return rows.map((r) => ({ ...r, item: m.get(r.target_id) ?? null }));
    },
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("comments").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => { qc.invalidateQueries({ queryKey: [LK, "admin-comments"] }); t({ title: "Comment removed" }); }, onError: (e) => toast(t, e),
  });
  return { ...query, remove };
}
export interface AdminMentorRow extends LearningPerson { is_banned: boolean; total: number; published: number; views: number; completions: number }
export function useAdminMentors() {
  return useQuery({
    queryKey: [LK, "admin-mentors"],
    queryFn: async () => {
      const [{ data: ps, error }, { data: cs }] = await Promise.all([
        db.from("profiles").select("id,full_name,username,avatar_url,headline,is_banned").eq("is_mentor", true).limit(500),
        db.from("learning_content").select("creator_id,status,views_count,completions_count").neq("status", "deleted").limit(5000),
      ]);
      if (error) throw error;
      const agg = new Map<string, { total: number; published: number; views: number; completions: number }>();
      for (const c of (cs ?? []) as { creator_id: string; status: string; views_count: number; completions_count: number }[]) {
        const a = agg.get(c.creator_id) ?? { total: 0, published: 0, views: 0, completions: 0 };
        a.total++; if (c.status === "published") a.published++; a.views += c.views_count; a.completions += c.completions_count;
        agg.set(c.creator_id, a);
      }
      return ((ps ?? []) as (LearningPerson & { is_banned: boolean })[]).map((p) => ({ ...p, ...(agg.get(p.id) ?? { total: 0, published: 0, views: 0, completions: 0 }) })) as AdminMentorRow[];
    },
  });
}
export interface AdminLearnerRow extends LearningPerson { started: number; completed: number; certificates: number; last_active: string }
export function useAdminLearners(q: string) {
  return useQuery({ queryKey: [LK, "admin-learners", q], placeholderData: keepPreviousData, queryFn: () => rpc<AdminLearnerRow[]>("learning_admin_learners", { _q: q.trim() || null, _limit: 60 }) });
}
