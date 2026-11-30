import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { resolveReplyTo, ReplySource } from "@/lib/messageReplies";
import { ATTACHMENT_BUCKET } from "@/lib/messageAttachments";
import { sortConversations, uniqueById } from "@/lib/conversationList";
import { PAGE_SIZE, MessageCursor, fromCursorFilter, olderThanFilter, oldestCursor } from "@/lib/messagePagination";
import type { UploadedAttachment } from "@/hooks/useAttachmentComposer";

/**
 * How long after sending a user may "Delete for everyone". The REAL limit is
 * enforced in the database (public.message_unsend_window()); this constant
 * only decides when the UI stops offering the option. Keep them in sync.
 */
export const UNSEND_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface MessageReaction {
  id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  user?: {
    id: string;
    full_name: string | null;
    username: string | null;
    avatar_url: string | null;
  } | null;
}

export interface Message {
  id: string;
  conversation_id: string;
  sender_id: string;
  content: string;
  /** Storage PATH inside the private attachments bucket (not a URL). */
  attachment_url: string | null;
  attachment_type: "image" | "file" | "video" | null;
  attachment_name: string | null;
  attachment_size: number | null;
  attachment_mime: string | null;
  /** Legacy shared flag; read state now comes from per-person cursors (see readReceipts). */
  is_read: boolean;
  is_deleted: boolean;
  created_at: string;
  reply_to_id: string | null;
  forwarded_from_sender_id: string | null;
  /** A shared SeedShort / video post: which kind, and the original's id (null id = the original was deleted). */
  shared_kind?: "short" | "post" | null;
  shared_short_id?: string | null;
  shared_post_id?: string | null;
  forwarded_from?: { id: string; full_name: string | null } | null;
  sender?: {
    id: string;
    full_name: string | null;
    username?: string | null;
    avatar_url: string | null;
  };
  /**
   * The message this one replies to, resolved from the already-loaded
   * conversation. null means a reply_to_id exists but the original isn't
   * available to this user (e.g. they deleted it for themselves).
   */
  reply_to?: {
    id: string;
    content: string;
    sender_id: string;
    is_deleted: boolean;
    sender_name: string | null;
  } | null;
  reactions?: MessageReaction[];
}

export interface Conversation {
  id: string;
  created_at: string;
  updated_at: string;
  is_group: boolean;
  name: string | null;
  avatar_url: string | null;
  created_by: string | null;
  description: string | null;
  only_admins_can_send: boolean;
  members_can_edit_info: boolean;
  /** Whether the CURRENT user has accepted this conversation (false = sits under Requests). Groups are always accepted. */
  is_accepted: boolean;
  participants: {
    id: string;
    full_name: string | null;
    username?: string | null;
    avatar_url: string | null;
  }[];
  last_message?: Message;
  unread_count: number;
}

export function useConversations() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userId = user?.id;

  const { data: conversations, isLoading, error, refetch } = useQuery({
    queryKey: ["conversations", user?.id],
    queryFn: async () => {
      if (!user) return [];

      // Get user's conversations (including whether THIS user has
      // accepted it yet - drives the Requests tab)
      const { data: participations, error: partError } = await supabase
        .from("conversation_participants")
        .select("conversation_id, is_accepted, last_read_at")
        .eq("user_id", user.id);

      if (partError) throw partError;
      if (!participations?.length) return [];

      const conversationIds = participations.map((p) => p.conversation_id);
      const acceptedMap = new Map(participations.map((p) => [p.conversation_id, p.is_accepted]));
      const lastReadMap = new Map(participations.map((p) => [p.conversation_id, p.last_read_at]));

      // Get conversation details with participants
      const { data: convData, error: convError } = await supabase
        .from("conversations")
        .select("*")
        .in("id", conversationIds)
        .order("updated_at", { ascending: false });

      if (convError) throw convError;

      // Get participants and last message for each conversation
      const conversationsWithDetails = await Promise.all(
        (convData || []).map(async (conv) => {
          // Get participants (excluding current user)
          const { data: participants } = await supabase
            .from("conversation_participants")
            .select(`
              user:profiles!conversation_participants_user_id_fkey(id, full_name, username, avatar_url)
            `)
            .eq("conversation_id", conv.id)
            .neq("user_id", user.id);

          // Get last message
          const { data: messages } = await supabase
            .from("messages")
            .select(`
              *,
              sender:profiles!messages_sender_id_fkey(id, full_name, username, avatar_url)
            `)
            .eq("conversation_id", conv.id)
            .order("created_at", { ascending: false })
            .limit(1);

          // Unread = messages from others newer than MY read cursor. This is
          // per-person, so one member opening a group chat no longer marks
          // it read for everybody else. Unsent messages don't count.
          let unreadQuery = supabase
            .from("messages")
            .select("*", { count: "exact", head: true })
            .eq("conversation_id", conv.id)
            .eq("is_deleted", false)
            .neq("sender_id", user.id);
          const lastRead = lastReadMap.get(conv.id);
          if (lastRead) unreadQuery = unreadQuery.gt("created_at", lastRead);
          const { count } = await unreadQuery;

          return {
            ...conv,
            participants: participants?.map((p) => p.user).filter(Boolean) || [],
            last_message: messages?.[0] || undefined,
            unread_count: count || 0,
            is_accepted: acceptedMap.get(conv.id) ?? true,
          } as Conversation;
        })
      );

      // newest activity first (a chat with a fresh message is never ranked by an older record's time)
      return sortConversations(uniqueById(conversationsWithDetails));
    },
    enabled: !!user,
  });

  // One request per person at a time: a double click, a double-fired effect or two tabs' worth of taps share the same call.
  const openingRef = useRef(new Map<string, Promise<{ id: string }>>());

  const createConversation = useMutation({
    mutationFn: async (
      input: string[] | { participantIds: string[]; isGroup?: boolean; name?: string },
    ): Promise<{ id: string }> => {
      if (!user) throw new Error("Not authenticated");

      const participantIds = Array.isArray(input) ? input : input.participantIds;
      const isGroup = Array.isArray(input) ? false : !!input.isGroup;
      const name = Array.isArray(input) ? undefined : input.name;

      if (!isGroup) {
        // A direct chat is never "created" by the app: the database finds the pair's conversation or makes it, under a lock
        // (get_or_create_direct_conversation), so opening, composing and sharing always land in the same one.
        const others = [...new Set(participantIds.filter((id) => id && id !== user.id))];
        if (others.length !== 1) throw new Error("Choose one person to message");
        const other = others[0];
        const inFlight = openingRef.current.get(other);
        if (inFlight) return inFlight;
        const call = (async () => {
          const { data, error } = await (supabase as unknown as {
            rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
          }).rpc("get_or_create_direct_conversation", { _other: other });
          if (error) throw new Error(error.message);
          if (!data) throw new Error("Couldn't open the conversation");
          return { id: data as string };
        })();
        openingRef.current.set(other, call);
        try {
          return await call;
        } finally {
          openingRef.current.delete(other);
        }
      }

      // Groups: always a new, separate conversation. created_by must be set here: RLS on conversation_participants only
      // allows adding people to a conversation you're already a member of, OR one you just created.
      const { data: conversation, error: convError } = await supabase
        .from("conversations")
        .insert({
          created_by: user.id,
          is_group: true,
          name: name ?? "New Group",
        })
        .select()
        .single();

      if (convError) throw convError;

      const allParticipants = [...new Set([user.id, ...participantIds])];

      const { error: partError } = await supabase
        .from("conversation_participants")
        .insert(
          allParticipants.map((userId) => ({
            conversation_id: conversation.id,
            user_id: userId,
            is_accepted: true,
          }))
        );

      if (partError) throw partError;

      return conversation;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const acceptConversation = useMutation({
    mutationFn: async (conversationId: string) => {
      if (!user) throw new Error("Not authenticated");
      const { error } = await supabase
        .from("conversation_participants")
        .update({ is_accepted: true })
        .eq("conversation_id", conversationId)
        .eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const leaveConversation = useMutation({
    mutationFn: async (conversationId: string) => {
      if (!user) throw new Error("Not authenticated");
      const { error } = await supabase
        .from("conversation_participants")
        .delete()
        .eq("conversation_id", conversationId)
        .eq("user_id", user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const addParticipants = useMutation({
    mutationFn: async ({ conversationId, userIds }: { conversationId: string; userIds: string[] }) => {
      const { error } = await supabase
        .from("conversation_participants")
        .insert(userIds.map((userId) => ({ conversation_id: conversationId, user_id: userId })));
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  // Real-time: ONE channel for this person. Any message they can see (new, unsent) or a change to their own membership
  // (accepted on another device, left, added) refreshes the list once; bursts are coalesced into a single refetch.
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { refetch(); }, 250);
    };
    const channel = supabase
      .channel(`conversations-list-${userId}`)
      // Realtime only delivers rows this person may see, so no filter is needed on messages.
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversation_participants", filter: `user_id=eq.${userId}` }, refresh)
      .subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [userId, refetch]);

  return {
    conversations: conversations || [],
    isLoading,
    error,
    refetch,
    createConversation,
    acceptConversation,
    leaveConversation,
    addParticipants,
  };
}

export function useMessages(conversationId: string | null) {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  // History is windowed, not fully loaded: we hold a cursor (the oldest message
  // currently shown) and always fetch "everything from the cursor onwards", so
  // new activity can never open a gap and old pages load on demand. Refs (not
  // state) keep the cursor stable across the refetches realtime triggers.
  const cursorRef = useRef<MessageCursor | null>(null);
  const hasMoreRef = useRef(true);
  const windowConversationRef = useRef<string | null>(null);
  const loadingOlderRef = useRef(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);

  const MAX_WINDOW = 1000; // PostgREST's default max rows per request

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["messages", conversationId],
    queryFn: async () => {
      if (!conversationId) return { messages: [] as Message[], hasMore: false };

      if (windowConversationRef.current !== conversationId) {
        windowConversationRef.current = conversationId;
        cursorRef.current = null;
        hasMoreRef.current = true;
      }

      const columns = `
        *,
        sender:profiles!messages_sender_id_fkey(id, full_name, username, avatar_url)
      `;

      // Newest-first so that, if a very long window ever exceeds the server's
      // row cap, it is the OLDEST rows that are cut - never the newest.
      let query = supabase
        .from("messages")
        .select(columns)
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (cursorRef.current) {
        query = query.or(fromCursorFilter(cursorRef.current)).limit(MAX_WINDOW);
      } else {
        query = query.limit(PAGE_SIZE);
      }

      const { data: page, error: pageError } = await query;
      if (pageError) throw pageError;

      const newestFirst = page ?? [];
      const rows = newestFirst.slice().reverse();

      if (!cursorRef.current) {
        cursorRef.current = oldestCursor(newestFirst);
        hasMoreRef.current = newestFirst.length === PAGE_SIZE;
      } else if (newestFirst.length === MAX_WINDOW) {
        cursorRef.current = oldestCursor(newestFirst);
        hasMoreRef.current = true;
      }

      const messageIds = rows.map((m) => m.id);
      const { data: reactions } = messageIds.length
        ? await supabase.from("message_reactions").select("*").in("message_id", messageIds)
        : { data: [] as MessageReaction[] };

      // Replies may quote a message older than the loaded window; fetch just
      // those originals (RLS still applies, so ones hidden from this user
      // simply don't come back).
      const loadedIds = new Set(messageIds);
      const missingOriginalIds = Array.from(
        new Set(rows.map((m) => m.reply_to_id).filter((id): id is string => !!id && !loadedIds.has(id))),
      );
      const { data: extraOriginals } = missingOriginalIds.length
        ? await supabase
            .from("messages")
            .select("id, content, sender_id, is_deleted, attachment_type, attachment_name, sender:profiles!messages_sender_id_fkey(full_name)")
            .in("id", missingOriginalIds)
        : { data: [] };

      // One lookup supplies identities for "who reacted" and for
      // forwarded-message attribution.
      const profileIds = new Set<string>();
      for (const r of reactions ?? []) profileIds.add(r.user_id);
      for (const m of rows) {
        if (m.forwarded_from_sender_id) profileIds.add(m.forwarded_from_sender_id);
      }
      const { data: profileRows } = profileIds.size
        ? await supabase
            .from("profiles")
            .select("id, full_name, username, avatar_url")
            .in("id", Array.from(profileIds))
        : { data: [] as { id: string; full_name: string | null; username: string | null; avatar_url: string | null }[] };
      const profileById = new Map((profileRows ?? []).map((p) => [p.id, p]));

      const reactionsByMessage = new Map<string, MessageReaction[]>();
      for (const r of reactions ?? []) {
        const list = reactionsByMessage.get(r.message_id) ?? [];
        list.push({ ...r, user: profileById.get(r.user_id) ?? null });
        reactionsByMessage.set(r.message_id, list);
      }

      // Resolve each reply's original from loaded data rather than a database
      // self-join (PostgREST can resolve a self-referencing embed in the wrong
      // direction and return "messages that reply to me").
      const messageById = new Map<string, ReplySource>();
      for (const m of rows) messageById.set(m.id, m as unknown as ReplySource);
      for (const o of extraOriginals ?? []) messageById.set(o.id, o as unknown as ReplySource);

      const messages = rows.map((m) => ({
        ...m,
        reactions: reactionsByMessage.get(m.id) ?? [],
        forwarded_from: m.forwarded_from_sender_id
          ? profileById.get(m.forwarded_from_sender_id) ?? null
          : null,
        reply_to: resolveReplyTo(m.reply_to_id, messageById),
      })) as unknown as Message[];

      return { messages, hasMore: hasMoreRef.current };
    },
    enabled: !!conversationId,
  });

  /** Load the next page of older messages (if any). */
  const loadOlder = useCallback(async () => {
    const cursor = cursorRef.current;
    if (!conversationId || !cursor || !hasMoreRef.current || loadingOlderRef.current) return;

    loadingOlderRef.current = true;
    setIsLoadingOlder(true);
    try {
      const { data: older, error: olderError } = await supabase
        .from("messages")
        .select("id, created_at")
        .eq("conversation_id", conversationId)
        .or(olderThanFilter(cursor))
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(PAGE_SIZE);
      if (olderError) throw olderError;

      const next = oldestCursor(older ?? []);
      if (next) cursorRef.current = next;
      hasMoreRef.current = (older?.length ?? 0) === PAGE_SIZE;
      await queryClient.refetchQueries({ queryKey: ["messages", conversationId] });
    } finally {
      loadingOlderRef.current = false;
      setIsLoadingOlder(false);
    }
  }, [conversationId, queryClient]);

  /**
   * Make sure a specific message is loaded (used when jumping to the original
   * of a reply). Resolves false if it doesn't exist or isn't visible to this
   * user (e.g. they deleted it for themselves).
   */
  const jumpToMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!conversationId) return false;
      const current = queryClient.getQueryData<{ messages: Message[] }>(["messages", conversationId]);
      if (current?.messages.some((m) => m.id === messageId)) return true;

      const { data: target } = await supabase
        .from("messages")
        .select("id, created_at")
        .eq("id", messageId)
        .eq("conversation_id", conversationId)
        .maybeSingle();
      if (!target) return false;

      // Not in the window, so it's older than the cursor: widen the window to
      // start at it.
      cursorRef.current = { created_at: target.created_at, id: target.id };
      hasMoreRef.current = true;
      await queryClient.refetchQueries({ queryKey: ["messages", conversationId] });
      return true;
    },
    [conversationId, queryClient],
  );

  // Everyone's read cursor in this conversation (drives per-message receipts).
  const { data: reads } = useQuery({
    queryKey: ["conversation-reads", conversationId],
    queryFn: async () => {
      if (!conversationId) return [] as { user_id: string; last_read_at: string | null }[];
      const { data: cursors, error: readsError } = await supabase
        .from("conversation_participants")
        .select("user_id, last_read_at")
        .eq("conversation_id", conversationId);
      if (readsError) throw readsError;
      return cursors ?? [];
    },
    enabled: !!conversationId,
  });

  const sendMessage = useMutation({
    mutationFn: async ({
      content,
      replyToId,
      attachment,
    }: {
      content: string;
      replyToId?: string | null;
      attachment?: UploadedAttachment;
    }) => {
      if (!user || !conversationId) throw new Error("Not authenticated or no conversation");

      const { data: inserted, error: insertError } = await supabase
        .from("messages")
        .insert({
          conversation_id: conversationId,
          sender_id: user.id,
          content,
          reply_to_id: replyToId || null,
          // The database verifies this path is a file the sender uploaded to
          // THIS conversation (and rejects anything else, e.g. external URLs).
          attachment_url: attachment?.path ?? null,
          attachment_type: attachment?.kind ?? null,
          attachment_name: attachment?.name ?? null,
          attachment_size: attachment?.size ?? null,
          attachment_mime: attachment?.mime ?? null,
        })
        .select()
        .single();

      if (insertError) throw insertError;

      return inserted;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  // Advances MY read cursor on the server's clock, up to the newest message the person was actually shown (so a message that lands
  // while the call is in flight stays unread). It never moves the cursor backwards and can only touch the caller's own row.
  // The sidebar badge and this chat's unread count drop immediately (rolled back if the save fails) and are then re-read from the database.
  const markMessagesAsRead = useMutation({
    mutationFn: async (vars?: { upTo?: string | null }) => {
      if (!user || !conversationId) return;
      const { error: rpcError } = await supabase.rpc("mark_conversation_read", {
        _conversation_id: conversationId,
        ...(vars?.upTo ? { _up_to: vars.upTo } : {}),
      });
      if (rpcError) throw rpcError;
    },
    onMutate: async () => {
      const convKey = ["conversations", user?.id];
      const badgeKey = ["unread-messages", user?.id];
      const convs = queryClient.getQueryData<Conversation[]>(convKey);
      const badge = queryClient.getQueryData<number>(badgeKey);
      const here = convs?.find((c) => c.id === conversationId)?.unread_count ?? 0;
      if (here > 0) {
        queryClient.setQueryData<Conversation[]>(convKey, (old) => old?.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c)));
        if (badge !== undefined) queryClient.setQueryData<number>(badgeKey, Math.max(0, badge - here));
      }
      return { convs, badge, changed: here > 0 };
    },
    onError: (_e, _v, ctx) => {
      if (!ctx?.changed) return;
      queryClient.setQueryData(["conversations", user?.id], ctx.convs);
      queryClient.setQueryData(["unread-messages", user?.id], ctx.badge);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      queryClient.invalidateQueries({ queryKey: ["conversation-reads", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["unread-messages"] }); // reconcile with the database
    },
  });

  // Delete for everyone. The database enforces sender identity and the time
  // window and wipes the text/attachment metadata; afterwards the stored file
  // is removed too (only the uploader may delete it - storage policy).
  const deleteMessage = useMutation({
    mutationFn: async ({ messageId, attachmentPath }: { messageId: string; attachmentPath?: string | null }) => {
      if (!user) throw new Error("Not authenticated");
      const { error: updateError } = await supabase
        .from("messages")
        .update({ is_deleted: true, content: "" })
        .eq("id", messageId)
        .eq("sender_id", user.id);
      if (updateError) throw updateError;

      if (attachmentPath) {
        try {
          await supabase.storage.from(ATTACHMENT_BUCKET).remove([attachmentPath]);
        } catch {
          /* the message no longer references it, so it is unreachable regardless */
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const deleteMessageForMe = useMutation({
    mutationFn: async (messageId: string) => {
      if (!user) throw new Error("Not authenticated");
      const { error: hideError } = await supabase
        .from("message_user_deletions")
        .insert({ message_id: messageId, user_id: user.id });
      if (hideError) throw hideError;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });

  const toggleReaction = useMutation({
    mutationFn: async ({ messageId, emoji }: { messageId: string; emoji: string }) => {
      if (!user) throw new Error("Not authenticated");

      const { data: existing } = await supabase
        .from("message_reactions")
        .select("id")
        .eq("message_id", messageId)
        .eq("user_id", user.id)
        .eq("emoji", emoji)
        .maybeSingle();

      if (existing) {
        const { error: delError } = await supabase.from("message_reactions").delete().eq("id", existing.id);
        if (delError) throw delError;
      } else {
        const { error: addError } = await supabase
          .from("message_reactions")
          .insert({ message_id: messageId, user_id: user.id, emoji });
        if (addError) throw addError;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages", conversationId] });
    },
  });

  // Real-time: new messages, unsends (UPDATE), reactions, and other people's
  // read cursors. (The tables must be in the realtime publication - see the
  // 3H migration.)
  useEffect(() => {
    if (!conversationId) return;

    const channel = supabase
      .channel(`messages-${conversationId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        () => {
          refetch();
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        () => {
          refetch();
        },
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "message_reactions" }, () => {
        refetch();
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "conversation_participants",
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          queryClient.invalidateQueries({ queryKey: ["conversation-reads", conversationId] });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, refetch, queryClient]);

  return {
    messages: data?.messages ?? [],
    hasMore: data?.hasMore ?? false,
    isLoadingOlder,
    loadOlder,
    jumpToMessage,
    reads: reads ?? [],
    isLoading,
    error,
    refetch,
    sendMessage,
    markMessagesAsRead,
    toggleReaction,
    deleteMessage,
    deleteMessageForMe,
  };
}

/**
 * Forward a message into one or more conversations the current user belongs
 * to. Each forward is a NEW message sent by the current user (RLS verifies
 * sender = auth.uid() and membership of the destination), carrying the
 * original author's id for attribution. Deleted messages cannot be forwarded.
 */
export function useForwardMessage() {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({
      content,
      originalSenderId,
      conversationIds,
    }: {
      content: string;
      originalSenderId: string;
      conversationIds: string[];
    }) => {
      if (!user) throw new Error("Not authenticated");
      if (!content.trim()) throw new Error("There is nothing to forward");
      if (conversationIds.length === 0) throw new Error("Choose at least one conversation");

      const { error } = await supabase.from("messages").insert(
        conversationIds.map((conversation_id) => ({
          conversation_id,
          sender_id: user.id,
          content,
          forwarded_from_sender_id: originalSenderId,
        })),
      );
      if (error) throw error;

    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages"] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
  });
}
