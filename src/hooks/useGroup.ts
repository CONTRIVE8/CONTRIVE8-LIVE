import { useEffect } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { GroupRole, escapeLike, extractLinks } from "@/lib/groupRules";
import { ATTACHMENT_BUCKET } from "@/lib/messageAttachments";
import { MessageCursor, olderThanFilter, oldestCursor } from "@/lib/messagePagination";

import { assertUpload } from "@/lib/uploadPolicy";
export interface MiniProfile {
  id: string;
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
  headline?: string | null;
}

export interface GroupMember {
  user_id: string;
  role: GroupRole;
  member_tag: string | null;
  joined_at: string;
  profile: MiniProfile | null;
}

/** Row-level security silently matches 0 rows when you lack permission; surface that as an error. */
function assertAffected(rows: unknown[] | null, message: string) {
  if (!rows || rows.length === 0) throw new Error(message);
}

/** Resolve user ids to profiles (names, avatars), cached. */
export function useProfilesByIds(ids: string[]) {
  const key = Array.from(new Set(ids)).sort();
  return useQuery({
    queryKey: ["profiles-by-ids", key],
    enabled: key.length > 0,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("id, full_name, username, avatar_url").in("id", key);
      if (error) throw error;
      return new Map((data ?? []).map((p) => [p.id, p as MiniProfile]));
    },
  });
}

// ------------------------------------------------------------------ members
export function useGroupMembers(conversationId: string | null) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const query = useQuery({
    queryKey: ["group-members", conversationId],
    enabled: !!conversationId,
    queryFn: async (): Promise<GroupMember[]> => {
      const { data: rows, error } = await supabase
        .from("conversation_participants")
        .select("user_id, role, member_tag, created_at")
        .eq("conversation_id", conversationId as string);
      if (error) throw error;
      const ids = (rows ?? []).map((r) => r.user_id);
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("id, full_name, username, avatar_url, headline").in("id", ids)
        : { data: [] as MiniProfile[] };
      const byId = new Map((profiles ?? []).map((p) => [p.id, p as MiniProfile]));
      return (rows ?? []).map((r) => ({
        user_id: r.user_id,
        role: (r.role === "admin" ? "admin" : "member") as GroupRole,
        member_tag: r.member_tag,
        joined_at: r.created_at ?? "",
        profile: byId.get(r.user_id) ?? null,
      }));
    },
  });

  // Keep membership, roles and group details live for everyone in the group.
  useEffect(() => {
    if (!conversationId) return;
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ["group-members", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    };
    const channel = supabase
      .channel(`group-${conversationId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_participants", filter: `conversation_id=eq.${conversationId}` }, refresh)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "conversations", filter: `id=eq.${conversationId}` }, refresh)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, queryClient]);

  const changed = () => {
    queryClient.invalidateQueries({ queryKey: ["group-members", conversationId] });
    queryClient.invalidateQueries({ queryKey: ["conversations"] });
    queryClient.invalidateQueries({ queryKey: ["group-events", conversationId] });
  };

  const addMembers = useMutation({
    mutationFn: async (userIds: string[]) => {
      const { error } = await supabase
        .from("conversation_participants")
        .insert(userIds.map((user_id) => ({ conversation_id: conversationId as string, user_id })));
      if (error) throw error;
    },
    onSuccess: changed,
  });

  const removeMember = useMutation({
    mutationFn: async (userId: string) => {
      const { data, error } = await supabase
        .from("conversation_participants").delete()
        .eq("conversation_id", conversationId as string).eq("user_id", userId).select("user_id");
      if (error) throw error;
      assertAffected(data, "You don't have permission to remove this member.");
    },
    onSuccess: changed,
  });

  const setRole = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: GroupRole }) => {
      const { data, error } = await supabase
        .from("conversation_participants").update({ role })
        .eq("conversation_id", conversationId as string).eq("user_id", userId).select("user_id");
      if (error) throw error;
      assertAffected(data, "You don't have permission to change this role.");
    },
    onSuccess: changed,
  });

  const setTag = useMutation({
    mutationFn: async ({ userId, tag }: { userId: string; tag: string | null }) => {
      const { data, error } = await supabase
        .from("conversation_participants").update({ member_tag: tag })
        .eq("conversation_id", conversationId as string).eq("user_id", userId).select("user_id");
      if (error) throw error;
      assertAffected(data, "You don't have permission to edit this tag.");
    },
    onSuccess: changed,
  });

  // Leaving: the database hands ownership over / promotes a successor if needed.
  const leaveGroup = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not authenticated");
      const { error } = await supabase
        .from("conversation_participants").delete()
        .eq("conversation_id", conversationId as string).eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: changed,
  });

  const members = query.data ?? [];
  const me = members.find((m) => m.user_id === user?.id);
  return {
    members,
    myRole: (me?.role ?? "member") as GroupRole,
    isLoading: query.isLoading,
    addMembers, removeMember, setRole, setTag, leaveGroup,
  };
}

// ------------------------------------------------------------ group details
export interface GroupPatch {
  name?: string;
  description?: string | null;
  avatar_url?: string | null;
  only_admins_can_send?: boolean;
  members_can_edit_info?: boolean;
}

const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export function useGroupDetails(conversationId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["conversations"] });
    queryClient.invalidateQueries({ queryKey: ["group-events", conversationId] });
  };

  const updateGroup = useMutation({
    mutationFn: async (patch: GroupPatch) => {
      const { data, error } = await supabase.from("conversations").update(patch).eq("id", conversationId).select("id");
      if (error) throw error;
      assertAffected(data, "You don't have permission to change this group.");
    },
    onSuccess: refresh,
  });

  /** Upload a new group photo, then save it. The UI only changes once the database accepts it. */
  const uploadAvatar = useMutation({
    mutationFn: async (file: File) => {
      if (!user) throw new Error("Not authenticated");
      if (!AVATAR_TYPES.includes(file.type)) throw new Error("Please choose a JPG, PNG, WebP or GIF image.");
      if (file.size > AVATAR_MAX_BYTES) throw new Error("That image is over 5 MB.");
      await assertUpload(file, "avatars");

      // The existing avatars bucket only lets you write into your own folder.
      const ext = (file.name.split(".").pop() || "png").toLowerCase().replace(/[^a-z0-9]/g, "");
      const path = `${user.id}/group-${conversationId}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("avatars").upload(path, file, { upsert: false, contentType: file.type });
      if (upErr) throw upErr;

      const { data: pub } = supabase.storage.from("avatars").getPublicUrl(path);
      const { data, error } = await supabase.from("conversations").update({ avatar_url: pub.publicUrl }).eq("id", conversationId).select("id");
      if (error || !data || data.length === 0) {
        await supabase.storage.from("avatars").remove([path]); // don't leave an orphaned upload
        throw error ?? new Error("You don't have permission to change the group photo.");
      }
    },
    onSuccess: refresh,
  });

  return { updateGroup, uploadAvatar };
}

// ----------------------------------------------- personal settings (private)
export function useMemberPrefs(conversationId: string | null) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  const query = useQuery({
    queryKey: ["member-prefs", conversationId],
    enabled: !!conversationId && !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("conversation_member_prefs").select("muted_until, cleared_at")
        .eq("conversation_id", conversationId as string).maybeSingle();
      if (error) throw error;
      return data ?? { muted_until: null, cleared_at: null };
    },
  });

  const setMutedUntil = useMutation({
    mutationFn: async (mutedUntil: string | null) => {
      if (!user || !conversationId) throw new Error("Not authenticated");
      const { error } = await supabase
        .from("conversation_member_prefs")
        .upsert({ conversation_id: conversationId, user_id: user.id, muted_until: mutedUntil, updated_at: new Date().toISOString() },
          { onConflict: "conversation_id,user_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["member-prefs", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["unread-messages"] }); // a muted conversation isn't counted
    },
  });

  // Hides everything up to now from THIS user only; uses the server clock.
  const clearChat = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("clear_conversation", { _conversation_id: conversationId as string });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["member-prefs", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["unread-messages"] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  return { prefs: query.data ?? { muted_until: null, cleared_at: null }, setMutedUntil, clearChat };
}

// -------------------------------------------------------- starred messages
export function useStarredIds() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["starred-ids", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase.from("starred_messages").select("message_id");
      if (error) throw error;
      return new Set((data ?? []).map((r) => r.message_id));
    },
  });
}

export function useToggleStar() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async ({ messageId, starred }: { messageId: string; starred: boolean }) => {
      if (!user) throw new Error("Not authenticated");
      if (starred) {
        const { error } = await supabase.from("starred_messages").delete().eq("message_id", messageId).eq("user_id", user.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("starred_messages").insert({ message_id: messageId, user_id: user.id });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["starred-ids"] });
      queryClient.invalidateQueries({ queryKey: ["starred-messages"] });
    },
  });
}

export interface ListedMessage {
  id: string;
  created_at: string;
  sender_id: string;
  content: string;
  attachment_url: string | null;
  attachment_type: string | null;
  attachment_name: string | null;
  attachment_size: number | null;
}
const LISTED = "id, created_at, sender_id, content, attachment_url, attachment_type, attachment_name, attachment_size";

export function useStarredMessages(conversationId: string) {
  return useQuery({
    queryKey: ["starred-messages", conversationId],
    queryFn: async (): Promise<ListedMessage[]> => {
      const { data: stars, error } = await supabase.from("starred_messages").select("message_id");
      if (error) throw error;
      const ids = (stars ?? []).map((s) => s.message_id);
      if (!ids.length) return [];
      const { data, error: msgError } = await supabase
        .from("messages").select(LISTED)
        .eq("conversation_id", conversationId).eq("is_deleted", false).in("id", ids)
        .order("created_at", { ascending: false });
      if (msgError) throw msgError;
      return (data ?? []) as ListedMessage[];
    },
  });
}

// ---------------------------------------------------------- search in chat
export function useConversationSearch(conversationId: string, term: string) {
  const q = term.trim();
  return useQuery({
    queryKey: ["conversation-search", conversationId, q],
    enabled: q.length >= 2,
    queryFn: async (): Promise<ListedMessage[]> => {
      const { data, error } = await supabase
        .from("messages").select(LISTED)
        .eq("conversation_id", conversationId).eq("is_deleted", false)
        .ilike("content", `%${escapeLike(q)}%`)
        .order("created_at", { ascending: false }).limit(40);
      if (error) throw error;
      return (data ?? []) as ListedMessage[];
    },
  });
}

// ------------------------------------------------- shared media / links / docs
export type MediaTab = "media" | "links" | "docs";
const MEDIA_PAGE = 24;

export interface SharedLink { url: string; messageId: string; senderId: string; createdAt: string }

export function useGroupMediaCounts(conversationId: string) {
  return useQuery({
    queryKey: ["group-media-counts", conversationId],
    queryFn: async () => {
      const base = () =>
        supabase.from("messages").select("id", { count: "exact", head: true })
          .eq("conversation_id", conversationId).eq("is_deleted", false);
      const [media, docs, links] = await Promise.all([
        base().in("attachment_type", ["image", "video"]),
        base().eq("attachment_type", "file"),
        base().ilike("content", "%http%"),
      ]);
      return { media: media.count ?? 0, docs: docs.count ?? 0, links: links.count ?? 0 };
    },
  });
}

export function useGroupMedia(conversationId: string, tab: MediaTab) {
  return useInfiniteQuery({
    queryKey: ["group-media", conversationId, tab],
    initialPageParam: null as MessageCursor | null,
    queryFn: async ({ pageParam }) => {
      let q = supabase.from("messages").select(LISTED)
        .eq("conversation_id", conversationId).eq("is_deleted", false)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(MEDIA_PAGE);
      if (tab === "media") q = q.in("attachment_type", ["image", "video"]);
      else if (tab === "docs") q = q.eq("attachment_type", "file");
      else q = q.ilike("content", "%http%");
      if (pageParam) q = q.or(olderThanFilter(pageParam));
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data ?? []) as ListedMessage[];
      return { rows, next: rows.length === MEDIA_PAGE ? oldestCursor(rows) : null };
    },
    getNextPageParam: (last) => last.next,
  });
}

export function linksFromMessages(rows: ListedMessage[]): SharedLink[] {
  return rows.flatMap((m) =>
    extractLinks(m.content).map((url) => ({ url, messageId: m.id, senderId: m.sender_id, createdAt: m.created_at })),
  );
}

/** Signed URLs for a batch of private attachment paths (one request). */
export function useSignedUrls(paths: string[]) {
  const key = Array.from(new Set(paths)).sort();
  return useQuery({
    queryKey: ["signed-urls", key],
    enabled: key.length > 0,
    staleTime: 50 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(ATTACHMENT_BUCKET).createSignedUrls(key, 3600);
      if (error) throw error;
      return new Map((data ?? []).flatMap((d) => (d.signedUrl && d.path ? [[d.path, d.signedUrl] as const] : [])));
    },
  });
}

// ----------------------------------------------------------------- storage
export function useGroupStorage(conversationId: string) {
  return useQuery({
    queryKey: ["group-storage", conversationId],
    queryFn: async () => {
      const { data: usage, error } = await supabase.rpc("group_storage_usage", { _conversation_id: conversationId });
      if (error) throw error;
      const { data: large, error: largeError } = await supabase
        .from("messages").select(LISTED)
        .eq("conversation_id", conversationId).eq("is_deleted", false).not("attachment_url", "is", null)
        .order("attachment_size", { ascending: false, nullsFirst: false }).limit(15);
      if (largeError) throw largeError;
      return { usage: usage ?? [], largest: (large ?? []) as ListedMessage[] };
    },
  });
}

// ---------------------------------------------------------------- activity
export interface GroupEvent {
  id: string;
  created_at: string;
  actor_id: string | null;
  target_user_id: string | null;
  event_type: string;
  metadata: Record<string, unknown>;
}

export function useGroupEvents(conversationId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["group-events", conversationId],
    enabled,
    queryFn: async (): Promise<GroupEvent[]> => {
      const { data, error } = await supabase
        .from("group_events").select("id, created_at, actor_id, target_user_id, event_type, metadata")
        .eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as GroupEvent[];
    },
  });
}

/** Delete one of YOUR OWN attachments for everyone (the database enforces ownership and the unsend window), then free its file. */
export function useDeleteOwnAttachment(conversationId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: async ({ messageId, path }: { messageId: string; path: string | null }) => {
      if (!user) throw new Error("Not authenticated");
      const { data, error } = await supabase
        .from("messages").update({ is_deleted: true, content: "" })
        .eq("id", messageId).eq("sender_id", user.id).select("id");
      if (error) throw error;
      assertAffected(data, "You can only delete your own files.");
      if (path) {
        try { await supabase.storage.from(ATTACHMENT_BUCKET).remove([path]); } catch { /* unreachable once unreferenced */ }
      }
    },
    onSuccess: () => {
      for (const key of ["group-storage", "group-media", "group-media-counts", "messages", "conversations"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}
