import { useCallback, useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { friendlyError } from "@/lib/mentorPlatform";
import { STORY_CATEGORIES, type StoryStatus } from "@/lib/stories";
import { assertUpload, verifyOrThrow } from "@/lib/uploadPolicy";

// The story tables and functions are newer than the generated types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export const SK = "stories";
export const STORY_BUCKET = "mentor-stories";
export const FEED_PAGE = 12;

export interface StoryAuthor { name: string; username: string | null; avatar_url: string | null; headline: string | null; verified: boolean }
export interface StoryCardData {
  id: string; mentor_id: string; author_user_id: string; author: StoryAuthor;
  title: string; subtitle: string | null; excerpt: string; cover_url: string | null;
  category: string | null; category_label: string | null; tags: string[];
  status: StoryStatus; moderation_status: "none" | "hidden" | "removed"; moderation_reason: string | null;
  published_at: string; created_at: string; updated_at: string; reading_minutes: number;
  likes_count: number; comments_count: number; shares_count: number; views_count: number; is_liked: boolean; is_mine: boolean;
}
export interface StoryFull extends StoryCardData { content: string; content_format: "plain" | "markdown"; source_links: { title: string; url: string }[]; story_type: string }
export interface StoryComment {
  id: string; user_id: string; parent_id: string | null; content: string; created_at: string; edited_at: string | null;
  is_mine: boolean; reply_count: number; is_story_author: boolean; author: { name: string; username: string | null; avatar_url: string | null };
}
export interface MyOverview { published: number; drafts: number; archived: number; views: number; likes: number; comments: number; shares: number; recent: StoryCardData[] }

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args ?? {});
  if (error) throw error;
  return data as T;
}

// -------------------------------------------------------------------------------------------- a "visit" to the feed
/**
 * Every time the person opens Stories & Experiences the feed is asked for with a NEW "as of" time, which is what makes the order fresh
 * (new stories in, stories already read lower down). Coming straight back from reading an article (within 45 s) keeps the same visit, so the list
 * and the scroll position are exactly as they left them. The same applies to a tab that has been in the background for over five minutes.
 */
const KEEP_VISIT_MS = 45_000; const STALE_VISIT_MS = 5 * 60_000;
const lastVisit: { asOf: string; leftAt: number } = { asOf: "", leftAt: 0 };
export function useFeedVisit() {
  const [asOf, setAsOf] = useState(() => {
    if (lastVisit.asOf && Date.now() - lastVisit.leftAt < KEEP_VISIT_MS) return lastVisit.asOf;
    return new Date().toISOString();
  });
  const cur = useRef(asOf); cur.current = asOf;
  useEffect(() => () => { lastVisit.asOf = cur.current; lastVisit.leftAt = Date.now(); }, []);
  const refresh = useCallback(() => setAsOf(new Date().toISOString()), []);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible" && Date.now() - new Date(cur.current).getTime() > STALE_VISIT_MS) setAsOf(new Date().toISOString()); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return { asOf, refresh };
}

// -------------------------------------------------------------------------------------------- reading
export function useStoryCategories() {
  return useQuery({
    queryKey: [SK, "categories"], staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await db.from("story_categories").select("slug, label, sort_order, active").eq("active", true).order("sort_order");
      if (error || !data?.length) return STORY_CATEGORIES;
      return (data as { slug: string; label: string }[]).map((c) => ({ slug: c.slug, label: c.label }));
    },
  });
}

export interface FeedFilters { category: string; q: string; mentorId?: string; tag?: string }
export function useStoryFeed(f: FeedFilters, asOf: string) {
  const { user } = useAuth();
  const q = useInfiniteQuery({
    queryKey: [SK, "feed", user?.id, asOf, f.category, f.q, f.mentorId ?? "", f.tag ?? ""],
    enabled: !!user, initialPageParam: null as unknown, gcTime: 2 * 60_000, staleTime: 60_000, refetchOnWindowFocus: false,
    queryFn: ({ pageParam }) => rpc<{ items: StoryCardData[]; next_cursor: unknown }>("story_feed", {
      _limit: FEED_PAGE, _cursor: pageParam ?? null, _as_of: asOf, _category: f.category === "all" ? null : f.category,
      _q: f.q || null, _mentor: f.mentorId ?? null, _tag: f.tag ?? null,
    }),
    getNextPageParam: (last) => (last.next_cursor ? last.next_cursor : undefined),
  });
  const items = dedupe((q.data?.pages ?? []).flatMap((p) => p.items));
  // remember what was shown, once per visit, so the next visit leads with things this person has not met
  const sent = useRef(new Set<string>());
  useEffect(() => { sent.current = new Set(); }, [asOf]);
  const idsKey = items.map((s) => s.id).join(",");
  useEffect(() => {
    const fresh = items.map((s) => s.id).filter((id) => !sent.current.has(id));
    if (!fresh.length) return;
    fresh.forEach((id) => sent.current.add(id));
    void db.rpc("story_record_impressions", { _ids: fresh.slice(0, 40) }).then(() => undefined, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);
  return { ...q, items };
}
const dedupe = (a: StoryCardData[]) => { const s = new Set<string>(); return a.filter((x) => (s.has(x.id) ? false : (s.add(x.id), true))); };

export function useStory(id?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [SK, "one", id, user?.id], enabled: !!id && !!user, retry: false, staleTime: 30_000,
    queryFn: async () => {
      const s = await rpc<StoryFull | null>("story_get", { _id: id });
      if (!s) throw new Error("This story isn't available. It may have been unpublished or removed.");
      return s;
    },
  });
}

/** Counts one reader once the article is open (not for the author, not for drafts). */
export function useRecordOpen(story?: Pick<StoryFull, "id" | "status" | "is_mine">) {
  const done = useRef<string>("");
  useEffect(() => {
    if (!story || story.status !== "published" || story.is_mine || done.current === story.id) return;
    done.current = story.id;
    void db.rpc("story_record_open", { _id: story.id }).then(() => undefined, () => undefined);
  }, [story]);
}

export function useRelatedStories(id?: string) {
  return useQuery({ queryKey: [SK, "related", id], enabled: !!id, staleTime: 5 * 60_000, queryFn: () => rpc<StoryCardData[]>("story_related", { _id: id, _limit: 4 }) });
}

export function useMyStories(status: "all" | StoryStatus, enabled = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: [SK, "mine", user?.id, status], enabled: enabled && !!user, queryFn: () => rpc<StoryCardData[]>("story_my_list", { _status: status }) });
}
export function useMyOverview(enabled = true) {
  const { user } = useAuth();
  return useQuery({ queryKey: [SK, "overview", user?.id], enabled: enabled && !!user, queryFn: () => rpc<MyOverview>("story_my_overview") });
}

// -------------------------------------------------------------------------------------------- the one place counts are patched
type Patch = (s: StoryCardData) => StoryCardData;
/** Applies `fn` to the story with this id wherever it is cached (feed pages, article, related, my list), and returns the old values for a rollback. */
export function patchStory(qc: QueryClient, id: string, fn: Patch) {
  const snap = qc.getQueriesData({ queryKey: [SK] });
  qc.setQueriesData({ queryKey: [SK] }, (old: unknown) => walk(old, id, fn));
  return () => snap.forEach(([key, data]) => qc.setQueryData(key, data));
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walk(node: any, id: string, fn: Patch): any {
  if (Array.isArray(node)) return node.map((n) => walk(n, id, fn));
  if (node && typeof node === "object") {
    if (node.id === id && typeof node.likes_count === "number" && "title" in node) return fn(node);
    if (node.pages) return { ...node, pages: node.pages.map((p: unknown) => walk(p, id, fn)) };
    if (node.items) return { ...node, items: walk(node.items, id, fn) };
    if (node.recent) return { ...node, recent: walk(node.recent, id, fn) };
  }
  return node;
}

export function useToggleStoryLike() {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: { storyId: string; liked: boolean }) => {
      if (!user) throw new Error("Please sign in first");
      if (a.liked) {
        const { error } = await db.from("likes").delete().eq("user_id", user.id).eq("target_type", "story").eq("target_id", a.storyId);
        if (error) throw error;
      } else {
        const { error } = await db.from("likes").insert({ user_id: user.id, target_type: "story", target_id: a.storyId });
        if (error && error.code !== "23505") throw error;     // a double tap is not an error: the like is already there
      }
    },
    // the heart and the number change at once; they are put back if the server says no
    onMutate: (a) => patchStory(qc, a.storyId, (s) => ({ ...s, is_liked: !a.liked, likes_count: Math.max(0, s.likes_count + (a.liked ? -1 : 1)) })),
    onError: (e, _a, rollback) => { rollback?.(); toast({ title: "Couldn't update your like", description: friendlyError(e), variant: "destructive" }); },
  });
}

export function useShareStory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { storyId: string; channel: "copy" | "native" | "message" }) => { await rpc("story_record_share", { _id: a.storyId, _channel: a.channel }); },
    onSuccess: (_r, a) => { void qc.invalidateQueries({ queryKey: [SK, "one", a.storyId] }); },
  });
}

// -------------------------------------------------------------------------------------------- comments
const COMMENT_PAGE = 10;
export function useStoryComments(storyId?: string) {
  const { user } = useAuth();
  const q = useInfiniteQuery({
    queryKey: [SK, "comments", storyId, user?.id], enabled: !!storyId && !!user, initialPageParam: null as { at: string; id: string } | null,
    queryFn: ({ pageParam }) => rpc<{ items: StoryComment[]; has_more: boolean }>("story_comments", { _story: storyId, _parent: null, _limit: COMMENT_PAGE, _after: pageParam?.at ?? null, _after_id: pageParam?.id ?? null }),
    getNextPageParam: (last) => (last.has_more && last.items.length ? { at: last.items[last.items.length - 1].created_at, id: last.items[last.items.length - 1].id } : undefined),
  });
  return { ...q, items: (q.data?.pages ?? []).flatMap((p) => p.items) };
}
export function useStoryReplies(storyId: string, parentId: string, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({ queryKey: [SK, "replies", storyId, parentId, user?.id], enabled: enabled && !!user, queryFn: () => rpc<{ items: StoryComment[] }>("story_comments", { _story: storyId, _parent: parentId, _limit: 50 }).then((r) => r.items) });
}

function refreshComments(qc: QueryClient, storyId: string) {
  void qc.invalidateQueries({ queryKey: [SK, "comments", storyId] });
  void qc.invalidateQueries({ queryKey: [SK, "replies", storyId] });
}
export function useAddStoryComment(storyId: string) {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: { content: string; parentId?: string }) => {
      if (!user) throw new Error("Please sign in first");
      const { error } = await db.from("comments").insert({ user_id: user.id, target_type: "story", target_id: storyId, parent_id: a.parentId ?? null, content: a.content.trim() });
      if (error) throw error;
    },
    onSuccess: () => { patchStory(qc, storyId, (s) => ({ ...s, comments_count: s.comments_count + 1 })); refreshComments(qc, storyId); },
    onError: (e) => toast({ title: "Couldn't post your comment", description: friendlyError(e), variant: "destructive" }),
  });
}
export function useEditStoryComment(storyId: string) {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: { id: string; content: string }) => {
      const { error } = await db.from("comments").update({ content: a.content.trim() }).eq("id", a.id).eq("user_id", user?.id);
      if (error) throw error;
    },
    onSuccess: () => refreshComments(qc, storyId),
    onError: (e) => toast({ title: "Couldn't save your edit", description: friendlyError(e), variant: "destructive" }),
  });
}
export function useDeleteStoryComment(storyId: string) {
  const { user } = useAuth(); const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: { id: string; replies: number }) => {
      const { error } = await db.from("comments").delete().eq("id", a.id).eq("user_id", user?.id);
      if (error) throw error;
      return a.replies + 1;
    },
    onSuccess: (removed) => { patchStory(qc, storyId, (s) => ({ ...s, comments_count: Math.max(0, s.comments_count - removed) })); refreshComments(qc, storyId); },
    onError: (e) => toast({ title: "Couldn't delete the comment", description: friendlyError(e), variant: "destructive" }),
  });
}

// -------------------------------------------------------------------------------------------- writing (mentor)
export interface StorySaveInput {
  id?: string; mentorId: string; title: string; subtitle: string; content: string; category: string; tags: string[];
  cover_url: string | null; source_links: { title: string; url: string }[]; status: StoryStatus;
}
export function useSaveStory() {
  const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: StorySaveInput): Promise<{ id: string }> => {
      const row = {
        title: a.title.trim(), subtitle: a.subtitle.trim() || null, content: a.content, category: a.category, tags: a.tags, cover_url: a.cover_url || null,
        source_links: a.source_links, content_format: "markdown", status: a.status, story_type: "insight",
      };
      if (a.id) {
        const { error } = await db.from("mentor_stories").update(row).eq("id", a.id);
        if (error) throw error;
        return { id: a.id };
      }
      const { data, error } = await db.from("mentor_stories").insert({ ...row, mentor_id: a.mentorId }).select("id").single();
      if (error) throw error;
      return { id: data.id as string };
    },
    onSuccess: (r, a) => {
      void qc.invalidateQueries({ queryKey: [SK, "mine"] }); void qc.invalidateQueries({ queryKey: [SK, "overview"] }); void qc.invalidateQueries({ queryKey: [SK, "one", r.id] });
      toast({ title: a.status === "published" ? (a.id ? "Story updated" : "Story published") : a.status === "archived" ? "Story archived" : "Draft saved" });
    },
    onError: (e) => toast({ title: "Couldn't save the story", description: friendlyError(e), variant: "destructive" }),
  });
}

export function useSetStoryStatus() {
  const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: { id: string; status: StoryStatus }) => {
      const { error } = await db.from("mentor_stories").update({ status: a.status }).eq("id", a.id);
      if (error) throw error;
    },
    onSuccess: (_r, a) => {
      void qc.invalidateQueries({ queryKey: [SK, "mine"] }); void qc.invalidateQueries({ queryKey: [SK, "overview"] }); void qc.invalidateQueries({ queryKey: [SK, "one", a.id] });
      toast({ title: a.status === "published" ? "Story published" : a.status === "archived" ? "Story archived" : "Moved to drafts" });
    },
    onError: (e) => toast({ title: "Couldn't change the story", description: friendlyError(e), variant: "destructive" }),
  });
}

export function useDeleteStory() {
  const qc = useQueryClient(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (id: string) => { const { error } = await db.from("mentor_stories").delete().eq("id", id); if (error) throw error; },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [SK] }); toast({ title: "Story deleted" }); },
    onError: (e) => toast({ title: "Couldn't delete the story", description: friendlyError(e), variant: "destructive" }),
  });
}

/** Uploads a cover or an inline image into the signed-in mentor's own folder (type, size and content are checked here and again by the server). */
export function useUploadStoryImage() {
  const { user } = useAuth();
  return useMutation({
    mutationFn: async (file: File): Promise<string> => {
      if (!user) throw new Error("Please sign in first");
      await assertUpload(file, STORY_BUCKET);
      const ext = (file.name.split(".").pop() || (file.type.split("/")[1] ?? "png")).toLowerCase().replace("jpeg", "jpg");
      const path = `${user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await supabase.storage.from(STORY_BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
      if (error) throw error;
      await verifyOrThrow(STORY_BUCKET, path);
      return supabase.storage.from(STORY_BUCKET).getPublicUrl(path).data.publicUrl;
    },
  });
}

// -------------------------------------------------------------------------------------------- reporting
export const REPORT_REASONS = ["Spam or advertising", "Harassment or hate", "Misleading or false", "Inappropriate content", "Something else"];
export function useReportContent() {
  const { user } = useAuth(); const { toast } = useToast();
  return useMutation({
    mutationFn: async (a: { type: "story" | "comment"; id: string; reason: string; details?: string }) => {
      if (!user) throw new Error("Please sign in first");
      const { error } = await db.from("content_reports").insert({ reporter_id: user.id, content_type: a.type, content_id: a.id, reason: a.reason, description: a.details?.trim() || null });
      if (error) throw error;
    },
    onSuccess: () => toast({ title: "Thanks, we'll take a look", description: "Reports are reviewed by the moderators. The author isn't told who reported." }),
    onError: (e) => toast({ title: "Couldn't send the report", description: friendlyError(e), variant: "destructive" }),
  });
}
