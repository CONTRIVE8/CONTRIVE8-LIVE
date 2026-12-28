import { profilePath } from "@/lib/profileRules";
import { useCallback, Fragment, useState, useEffect, useRef } from "react";
import { useLocation, Link } from "react-router-dom";
import { MessageSquare, Send, Search, MoreVertical, Paperclip, Smile, Check, CheckCheck, Plus, Loader2, ArrowLeft, PenSquare, Users, UserPlus, LogOut, Copy, Trash2, Forward, X, Star, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/errors";
import { EmojiPicker } from "@/components/messages/EmojiPicker";
import { ForwardMessageDialog } from "@/components/messages/ForwardMessageDialog";
import { DeleteMessageDialog } from "@/components/messages/DeleteMessageDialog";
import { ReactionDetailsDialog } from "@/components/messages/ReactionDetailsDialog";
import { MessageAttachment } from "@/components/messages/MessageAttachment";
import { SharedReelCard } from "@/components/messages/SharedReelCard";
import { legacyReelRef, reelRefFromMessage } from "@/lib/sharedContent";
import { appBaseUrl } from "@/lib/appUrl";
import { AttachmentPreview } from "@/components/messages/AttachmentPreview";
import { useAttachmentComposer } from "@/hooks/useAttachmentComposer";
import { GroupInfoPanel, GroupView } from "@/components/messages/group/GroupInfoPanel";
import { ConfirmDialog, MuteDialog } from "@/components/messages/group/GroupDialogs";
import { useGroupMembers, useStarredIds, useToggleStar } from "@/hooks/useGroup";
import { canSendMessages } from "@/lib/groupRules";
import { ATTACHMENT_ACCEPT, messagePreview } from "@/lib/messageAttachments";
import { receiptFor } from "@/lib/readReceipts";
import { dayLabel, startsNewDay } from "@/lib/messageDates";
import { cn } from "@/lib/utils";
import { useConversations, useMessages, UNSEND_WINDOW_MS } from "@/hooks/useMessages";
import { useSearch } from "@/hooks/useSearch";
import { useAuth } from "@/contexts/AuthContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatDistanceToNow } from "date-fns";
import { conversationPreview, filterConversations, uniqueById } from "@/lib/conversationList";
import { devError } from "@/lib/logger";

export default function Messages() {
  const { user } = useAuth();
  const location = useLocation();
  const isMobile = useIsMobile();
  const { conversations, isLoading: conversationsLoading, error: conversationsError, refetch: refetchConversations, createConversation, acceptConversation, leaveConversation } = useConversations();
  const [conversationFilter, setConversationFilter] = useState<"all" | "unread" | "requests">("all");
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const { messages, hasMore, isLoadingOlder, loadOlder, jumpToMessage, reads, isLoading: messagesLoading, sendMessage, markMessagesAsRead, toggleReaction, deleteMessage, deleteMessageForMe } = useMessages(selectedConversationId);
  const attachmentComposer = useAttachmentComposer(selectedConversationId);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  const loadOlderFailedRef = useRef(false);

  // ---- Group info, per-person settings, stars ------------------------------
  const [groupPanel, setGroupPanel] = useState<GroupView | null>(null);
  const [headerDialog, setHeaderDialog] = useState<null | "mute" | "exit">(null);
  const { data: starredIds } = useStarredIds();
  const toggleStar = useToggleStar();
  const { toast } = useToast();
  const [menuOpenFor, setMenuOpenFor] = useState<string | null>(null);
  const [forwardingMessage, setForwardingMessage] = useState<typeof messages[0] | null>(null);
  const [deletingMessage, setDeletingMessage] = useState<typeof messages[0] | null>(null);
  const [emojiPickerFor, setEmojiPickerFor] = useState<string | null>(null);
  const [reactionDetailsFor, setReactionDetailsFor] = useState<string | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [composerEmojiOpen, setComposerEmojiOpen] = useState(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A half-written reply belongs to the conversation it was started in; an open group panel does too.
  useEffect(() => {
    setReplyingToMessage(null);
    setGroupPanel(null);
    setHeaderDialog(null);
  }, [selectedConversationId]);
  const [replyingToMessage, setReplyingToMessage] = useState<typeof messages[0] | null>(null);
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);
  const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
  const [newMessage, setNewMessage] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showNewConversation, setShowNewConversation] = useState(false);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [selectedGroupUserIds, setSelectedGroupUserIds] = useState<string[]>([]);
  const [userSearchQuery, setUserSearchQuery] = useState("");
  const { searchUsers, users: searchedUsers, isSearching } = useSearch();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const selectedConversation = conversations.find(c => c.id === selectedConversationId);
  const openGroupId = selectedConversation?.is_group ? selectedConversation.id : null;
  const { myRole, leaveGroup } = useGroupMembers(openGroupId);
  const canPost = !selectedConversation?.is_group
    || canSendMessages({ id: user?.id ?? "", role: myRole }, selectedConversation.only_admins_can_send);

  // On mobile, don't auto-select
  useEffect(() => {
    if (!isMobile && conversations.length > 0 && !selectedConversationId) {
      setSelectedConversationId(conversations[0].id);
    }
  }, [conversations, selectedConversationId, isMobile]);

  // ---- Read tracking -------------------------------------------------
  // A conversation is marked read only while it is open, the tab is visible AND the person is looking at the newest messages
  // (scrolled to the bottom) - opening the Messages page alone, or having another chat selected, never reads anything. Coming back
  // to the tab is not enough either: after the tab was hidden, it waits for a real interaction (click, key, scroll, touch).
  // The cursor moves up to the newest incoming message that was shown, so a message that lands mid-request stays unread.
  // A message request is NOT marked read until accepted - that is what the banner "they won't know you've seen it" promises.
  const latestIncoming = [...messages].reverse().find((m) => m.sender_id !== user?.id && !m.is_deleted);
  const latestIncomingId = latestIncoming?.id;
  const latestIncomingAt = latestIncoming?.created_at;
  const markReadRef = useRef(markMessagesAsRead.mutate);
  markReadRef.current = markMessagesAsRead.mutate;
  const canMarkRead = !!selectedConversationId && !!latestIncomingId && selectedConversation?.is_accepted !== false;
  const engagedRef = useRef(typeof document === "undefined" || document.visibilityState === "visible");
  const tryMarkRead = () => {
    if (!canMarkRead || document.visibilityState !== "visible" || !engagedRef.current) return;
    const viewport = messagesEndRef.current?.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    const atBottom = viewport ? viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 120 : true;
    if (atBottom) markReadRef.current({ upTo: latestIncomingAt });
  };
  const tryMarkReadRef = useRef(tryMarkRead);
  tryMarkReadRef.current = tryMarkRead;

  useEffect(() => { tryMarkReadRef.current(); }, [canMarkRead, selectedConversationId, latestIncomingId]);

  useEffect(() => {
    const onVisibility = () => {
      engagedRef.current = false; // hidden or just shown: wait for the person to actually do something
    };
    const onInteract = () => {
      if (engagedRef.current) return;
      engagedRef.current = true;
      tryMarkReadRef.current();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, onInteract, { passive: true }));
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      events.forEach((e) => window.removeEventListener(e, onInteract));
    };
  }, []);

  // Scrolling down to the newest messages counts as seeing them.
  useEffect(() => {
    if (!canMarkRead) return;
    const viewport = messagesEndRef.current?.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    if (!viewport) return;
    let raf = 0;
    const onScroll = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { engagedRef.current = true; tryMarkReadRef.current(); }); };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => { cancelAnimationFrame(raf); viewport.removeEventListener("scroll", onScroll); };
  }, [canMarkRead, selectedConversationId]);

  // ---- Scrolling -----------------------------------------------------
  const getViewport = () =>
    messagesEndRef.current?.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;

  // Jump to the bottom when a conversation opens; afterwards only follow NEW
  // messages (always for your own, and for others' only if you're already near
  // the bottom). Loading older history or a reaction refetch must not yank you
  // away from where you are reading.
  const lastMessage = messages[messages.length - 1];
  const lastMessageId = lastMessage?.id;
  const prevLastIdRef = useRef<string | undefined>(undefined);
  const prevConversationRef = useRef<string | null>(null);

  useEffect(() => {
    if (!lastMessageId) return;
    const conversationChanged = prevConversationRef.current !== selectedConversationId;
    const isNewTail = prevLastIdRef.current !== lastMessageId;
    prevConversationRef.current = selectedConversationId;
    prevLastIdRef.current = lastMessageId;

    if (conversationChanged) {
      messagesEndRef.current?.scrollIntoView({ behavior: "auto" });
      return;
    }
    if (!isNewTail) return;
    const viewport = getViewport();
    const nearBottom = viewport
      ? viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 200
      : true;
    if (lastMessage?.sender_id === user?.id || nearBottom) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [lastMessageId, lastMessage?.sender_id, user?.id, selectedConversationId]);

  // Load older messages (keeping your place on screen).
  const handleLoadOlder = async () => {
    const anchorId = messages[0]?.id;
    try {
      await loadOlder();
      loadOlderFailedRef.current = false;
    } catch (e) {
      loadOlderFailedRef.current = true;
      toast({
        variant: "destructive",
        title: "Couldn't load earlier messages",
        description: e instanceof Error ? e.message : "Please try again.",
      });
      return;
    }
    if (anchorId) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document.getElementById(`msg-${anchorId}`)?.scrollIntoView({ block: "start" }),
        ),
      );
    }
  };
  const handleLoadOlderRef = useRef(handleLoadOlder);
  handleLoadOlderRef.current = handleLoadOlder;

  // ...and load them automatically when you scroll up to the top.
  useEffect(() => {
    if (!hasMore || messagesLoading) return;
    const viewport = getViewport();
    if (!viewport) return;
    const onScroll = () => {
      if (viewport.scrollTop < 80 && !loadOlderFailedRef.current) handleLoadOlderRef.current();
    };
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, [hasMore, messagesLoading, selectedConversationId]);

  // The composer grows with its text (up to a few lines).
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [newMessage, selectedConversationId]);

  useEffect(() => {
    if (userSearchQuery.length >= 2) {
      searchUsers(userSearchQuery);
    }
  }, [userSearchQuery, searchUsers]);

  const filteredConversations = filterConversations(uniqueById(conversations), conversationFilter, searchQuery);

  const requestsCount = conversations.filter((c) => !c.is_accepted).length;

  const handleSendMessage = async () => {
    if (!selectedConversationId) return;
    const text = newMessage.trim();
    const hasAttachment = !!attachmentComposer.pending;
    if (!text && !hasAttachment) return;
    // Rapid clicks / Enter-mashing must not create duplicate messages.
    if (sendingRef.current) return;
    sendingRef.current = true;

    try {
      if (hasAttachment) {
        const outcome = await attachmentComposer.sendWith(async (attachment) => {
          await sendMessage.mutateAsync({
            content: text,
            replyToId: replyingToMessage?.id ?? null,
            attachment,
          });
        });
        if (outcome === "sent") {
          setNewMessage("");
          setReplyingToMessage(null);
        } else if (outcome === "failed") {
          toast({
            variant: "destructive",
            title: "Couldn't send attachment",
            description: "Your message is still here - use Retry on the attachment.",
          });
        }
      } else {
        await sendMessage.mutateAsync({ content: text, replyToId: replyingToMessage?.id ?? null });
        setNewMessage("");
        setReplyingToMessage(null);
      }
    } catch (error) {
      // The draft stays in the box so nothing the user typed is lost.
      toast({
        variant: "destructive",
        title: "Couldn't send message",
        description: errorMessage(error, "Check your connection and try again."),
      });
    } finally {
      sendingRef.current = false;
    }
  };

  const handleAttachmentChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow choosing the same file again later
    if (!file) return;
    const problem = attachmentComposer.select(file);
    if (problem) toast({ variant: "destructive", title: "Can't attach that file", description: problem });
  };

  const handleStartConversation = useCallback(async (userId: string) => {
    try {
      const conversation = await createConversation.mutateAsync([userId]);
      setSelectedConversationId(conversation.id);
      setShowNewConversation(false);
      setUserSearchQuery("");
    } catch (error) {
      devError("Failed to create conversation:", error);
      // e.g. "This person is not accepting messages from you" (their privacy setting), or a network problem
      toast({ variant: "destructive", title: "Couldn't start the chat", description: errorMessage(error, "Check your connection and try again.") });
    }
  }, [createConversation, toast]);

  // Handle route state for auto-starting a conversation. Each navigation is handled once (the effect can run twice, e.g. in
  // StrictMode or when the router replaces the state), and the server reuses the pair's existing chat anyway.
  const handledStartRef = useRef<string | null>(null);
  useEffect(() => {
    const state = location.state as { startConversationWith?: string } | null;
    if (state?.startConversationWith) {
      const key = `${location.key}:${state.startConversationWith}`;
      if (handledStartRef.current === key) return;
      handledStartRef.current = key;
      handleStartConversation(state.startConversationWith);
      // Clear the state to prevent re-triggering
      window.history.replaceState({}, document.title);
    }
  }, [location.state, location.key, handleStartConversation]);

  const toggleGroupUser = (userId: string) => {
    setSelectedGroupUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const handleCreateGroup = async () => {
    if (!groupName.trim() || selectedGroupUserIds.length < 2) return;
    try {
      const conversation = await createConversation.mutateAsync({
        participantIds: selectedGroupUserIds,
        isGroup: true,
        name: groupName.trim(),
      });
      setSelectedConversationId(conversation.id);
      setShowNewGroup(false);
      setGroupName("");
      setSelectedGroupUserIds([]);
      setUserSearchQuery("");
    } catch (error) {
      devError("Failed to create group:", error);
    }
  };

  const canUnsend = (message: typeof messages[0]) =>
    message.sender_id === user?.id &&
    Date.now() - new Date(message.created_at).getTime() <= UNSEND_WINDOW_MS;

  const scrollToMessage = async (messageId: string) => {
    let el = document.getElementById(`msg-${messageId}`);
    if (!el) {
      // The original may be older than what's loaded - fetch it, then look again.
      const available = await jumpToMessage(messageId);
      if (!available) {
        toast({ title: "The original message isn't available" });
        return;
      }
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      el = document.getElementById(`msg-${messageId}`);
    }
    if (!el) {
      toast({ title: "The original message isn't available" });
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setHighlightedMessageId(messageId);
    setTimeout(() => setHighlightedMessageId(null), 1500);
  };

  const startLongPress = (message: typeof messages[0]) => {
    if (message.is_deleted) return;
    cancelLongPress();
    longPressTimer.current = setTimeout(() => setMenuOpenFor(message.id), 500);
  };

  function cancelLongPress() {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  const handleDeleteForMe = async (message: typeof messages[0]) => {
    try {
      await deleteMessageForMe.mutateAsync(message.id);
      if (replyingToMessage?.id === message.id) setReplyingToMessage(null);
      setDeletingMessage(null);
      toast({ title: "Message deleted for you" });
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Couldn't delete message",
        description: e instanceof Error ? e.message : "Please try again.",
      });
    }
  };

  const handleDeleteForEveryone = async (message: typeof messages[0]) => {
    try {
      await deleteMessage.mutateAsync({ messageId: message.id, attachmentPath: message.attachment_url });
      setDeletingMessage(null);
      toast({ title: "Message deleted for everyone" });
    } catch (e) {
      // The database enforces the unsend window and sender identity, so
      // surface its reason (e.g. "The unsend window ... has expired").
      toast({
        variant: "destructive",
        title: "Couldn't delete for everyone",
        description: e instanceof Error ? e.message : "Please try again.",
      });
    }
  };

  const renderMessageActions = (message: typeof messages[0]) => {
    if (message.is_deleted) return null;
    const isOwn = message.sender_id === user?.id;
    const hasText = message.content.trim().length > 0;
    return (
      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity flex items-center gap-0.5 pb-1">
        <button
          onClick={() => setReactionPickerFor(reactionPickerFor === message.id ? null : message.id)}
          className="p-1 rounded-full hover:bg-muted text-muted-foreground"
          title="React"
          aria-label="React to message"
        >
          <Smile className="h-3.5 w-3.5" />
        </button>
        <DropdownMenu
          open={menuOpenFor === message.id}
          onOpenChange={(open) => setMenuOpenFor(open ? message.id : null)}
        >
          <DropdownMenuTrigger asChild>
            <button
              className="p-1 rounded-full hover:bg-muted text-muted-foreground"
              title="More"
              aria-label="Message options"
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={isOwn ? "end" : "start"}>
            <DropdownMenuItem onClick={() => setReplyingToMessage(message)}>
              <ArrowLeft className="h-4 w-4 mr-2 rotate-180" />
              Reply
            </DropdownMenuItem>
            {hasText && (
              <DropdownMenuItem
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(message.content);
                    toast({ title: "Copied to clipboard" });
                  } catch {
                    toast({ variant: "destructive", title: "Couldn't copy message" });
                  }
                }}
              >
                <Copy className="h-4 w-4 mr-2" />
                Copy
              </DropdownMenuItem>
            )}
            {hasText && !message.attachment_url && (
              <DropdownMenuItem onClick={() => setForwardingMessage(message)}>
                <Forward className="h-4 w-4 mr-2" />
                Forward
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={() =>
                toggleStar.mutate(
                  { messageId: message.id, starred: !!starredIds?.has(message.id) },
                  { onError: (e) => toast({ variant: "destructive", title: "Couldn't update the star", description: e instanceof Error ? e.message : "Try again." }) },
                )
              }
            >
              <Star className="h-4 w-4 mr-2" />
              {starredIds?.has(message.id) ? "Unstar" : "Star"}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={() => setDeletingMessage(message)}
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  const getInitials = (name: string | null) => {
    if (!name) return "U";
    return name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2);
  };

  const getParticipantName = (conv: typeof conversations[0]) => {
    if (conv.is_group) return conv.name || "Group";
    const otherParticipants = conv.participants.filter(p => p.id !== user?.id);
    if (otherParticipants.length === 0) return "Unknown";
    if (otherParticipants.length === 1) return otherParticipants[0].full_name || "User";
    return `${otherParticipants[0].full_name || "User"} +${otherParticipants.length - 1}`;
  };

  const showChatOnMobile = isMobile && selectedConversationId;
  const showListOnMobile = isMobile && !selectedConversationId;

  // New Conversation Dialog
  const newConversationDialog = (
    <Dialog open={showNewConversation} onOpenChange={setShowNewConversation}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="shrink-0">
          <PenSquare className="h-5 w-5" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Start a Conversation</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <Input
            placeholder="Search for users..."
            value={userSearchQuery}
            onChange={(e) => setUserSearchQuery(e.target.value)}
          />
          <ScrollArea className="max-h-80">
            {isSearching ? (
              <div className="flex justify-center py-4">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : searchedUsers.length > 0 ? (
              <div className="space-y-2">
                {uniqueById(searchedUsers).filter(u => u.id !== user?.id).map((searchedUser) => (
                  <button
                    key={searchedUser.id}
                    onClick={() => handleStartConversation(searchedUser.id)}
                    className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-muted/50 transition-colors text-left"
                  >
                    <Avatar className="h-10 w-10">
                      <AvatarImage src={searchedUser.avatar_url || undefined} />
                      <AvatarFallback>{getInitials(searchedUser.full_name)}</AvatarFallback>
                    </Avatar>
                    <div>
                      <p className="font-medium">{searchedUser.full_name || "User"}</p>
                      <p className="text-sm text-muted-foreground">{searchedUser.username ? `@${searchedUser.username}` : "CONTRIVE8 member"}</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : userSearchQuery.length >= 2 ? (
              <p className="text-center text-muted-foreground py-4">No users found</p>
            ) : (
              <p className="text-center text-muted-foreground py-4">Type to search for users</p>
            )}
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  );

  // New Group Dialog
  const newGroupDialog = (
    <Dialog
      open={showNewGroup}
      onOpenChange={(open) => {
        setShowNewGroup(open);
        if (!open) {
          setGroupName("");
          setSelectedGroupUserIds([]);
          setUserSearchQuery("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon" className="shrink-0" title="New group">
          <Users className="h-5 w-5" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New Group</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <Input
            placeholder="Group name"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
          />
          <Input
            placeholder="Search for people to add..."
            value={userSearchQuery}
            onChange={(e) => setUserSearchQuery(e.target.value)}
          />
          {selectedGroupUserIds.length > 0 && (
            <p className="text-xs text-muted-foreground">{selectedGroupUserIds.length} selected (min. 2)</p>
          )}
          <ScrollArea className="max-h-72">
            {isSearching ? (
              <div className="flex justify-center py-4">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : searchedUsers.length > 0 ? (
              <div className="space-y-2">
                {searchedUsers.filter(u => u.id !== user?.id).map((searchedUser) => {
                  const isSelected = selectedGroupUserIds.includes(searchedUser.id);
                  return (
                    <button
                      key={searchedUser.id}
                      onClick={() => toggleGroupUser(searchedUser.id)}
                      className={cn(
                        "w-full flex items-center gap-3 p-3 rounded-lg hover:bg-muted/50 transition-colors text-left",
                        isSelected && "bg-primary/10"
                      )}
                    >
                      <Avatar className="h-10 w-10">
                        <AvatarImage src={searchedUser.avatar_url || undefined} />
                        <AvatarFallback>{getInitials(searchedUser.full_name)}</AvatarFallback>
                      </Avatar>
                      <div className="flex-1">
                        <p className="font-medium">{searchedUser.full_name || "User"}</p>
                        <p className="text-sm text-muted-foreground">{searchedUser.username ? `@${searchedUser.username}` : "CONTRIVE8 member"}</p>
                      </div>
                      {isSelected && <Check className="h-5 w-5 text-primary" />}
                    </button>
                  );
                })}
              </div>
            ) : userSearchQuery.length >= 2 ? (
              <p className="text-center text-muted-foreground py-4">No users found</p>
            ) : (
              <p className="text-center text-muted-foreground py-4">Type to search for people to add</p>
            )}
          </ScrollArea>
          <Button
            className="w-full"
            disabled={!groupName.trim() || selectedGroupUserIds.length < 2 || createConversation.isPending}
            onClick={handleCreateGroup}
          >
            {createConversation.isPending ? (
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            ) : (
              <UserPlus className="h-4 w-4 mr-2" />
            )}
            Create Group
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );

  // Conversation list panel
  const conversationList = (
    <div className={cn(
      "border-r border-border flex flex-col bg-card",
      isMobile ? "w-full" : "w-80 shrink-0"
    )}>
      {/* List Header */}
      <div className="p-4 border-b border-border flex items-center justify-between gap-2">
        <h2 className="font-semibold text-foreground text-lg">Messages</h2>
        <div className="flex items-center gap-1">
          {newGroupDialog}
          {newConversationDialog}
        </div>
      </div>
      {/* Search */}
      <div className="p-3 border-b border-border">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10 bg-muted/50 border-0"
          />
        </div>
      </div>
      {/* Filter tabs */}
      <div className="flex items-center gap-1 px-3 py-2 border-b border-border">
        {([
          { key: "all", label: "All" },
          { key: "unread", label: "Unread" },
          { key: "requests", label: `Requests${requestsCount > 0 ? ` (${requestsCount})` : ""}` },
        ] as const).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setConversationFilter(tab.key)}
            className={cn(
              "px-3 py-1 rounded-full text-xs font-medium transition-colors",
              conversationFilter === tab.key
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {/* Conversations */}
      <ScrollArea className="flex-1">
        {conversationsLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : conversationsError && conversations.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-muted-foreground" role="alert">
            <p>Couldn't load your conversations.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => refetchConversations?.()}>Try again</Button>
          </div>
        ) : filteredConversations.length > 0 ? (
          filteredConversations.map((conversation) => (
            <div
              key={conversation.id}
              onClick={() => setSelectedConversationId(conversation.id)}
              role="button"
              tabIndex={0}
              className={cn(
                "w-full px-4 py-3 flex items-center gap-3 hover:bg-muted/50 transition-colors text-left cursor-pointer",
                selectedConversationId === conversation.id && "bg-muted"
              )}
            >
              <Avatar className="h-14 w-14 shrink-0">
                {conversation.is_group ? (
                  <>
                    <AvatarImage src={conversation.avatar_url || undefined} />
                    <AvatarFallback className="bg-primary/10 text-primary">
                      <Users className="h-6 w-6" />
                    </AvatarFallback>
                  </>
                ) : (
                  <>
                    <AvatarImage src={conversation.participants[0]?.avatar_url || undefined} />
                    <AvatarFallback className="bg-primary/10 text-primary">
                      {getInitials(conversation.participants[0]?.full_name || null)}
                    </AvatarFallback>
                  </>
                )}
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className={cn(
                    "text-sm truncate",
                    conversation.unread_count > 0 ? "font-semibold text-foreground" : "font-medium text-foreground"
                  )}>
                    {getParticipantName(conversation)}
                  </span>
                  <span className="text-xs text-muted-foreground shrink-0">
                    {conversation.last_message?.created_at
                      ? formatDistanceToNow(new Date(conversation.last_message.created_at), { addSuffix: true })
                      : ""}
                  </span>
                </div>
                <div className="flex items-center gap-2 mt-0.5">
                  <p className={cn(
                    "text-sm truncate flex-1",
                    conversation.unread_count > 0 ? "text-foreground font-medium" : "text-muted-foreground"
                  )}>
                    {conversationPreview(conversation)}
                  </p>
                  {conversation.unread_count > 0 && (
                    <span data-testid="conversation-unread" aria-label={`${conversation.unread_count} unread ${conversation.unread_count === 1 ? "message" : "messages"}`}
                      className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-none text-primary-foreground">
                      {conversation.unread_count > 99 ? "99+" : conversation.unread_count}
                    </span>
                  )}
                </div>
                {!conversation.is_accepted && (
                  <div className="flex items-center gap-2 mt-2">
                    <Button
                      size="sm"
                      className="h-7 text-xs flex-1"
                      onClick={(e) => {
                        e.stopPropagation();
                        acceptConversation.mutate(conversation.id);
                      }}
                    >
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs flex-1"
                      onClick={(e) => {
                        e.stopPropagation();
                        leaveConversation.mutate(conversation.id);
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))
        ) : (
          <div className="p-6 text-center text-muted-foreground">
            <MessageSquare className="h-8 w-8 mx-auto mb-2 opacity-50" />
            <p className="text-sm">No conversations yet</p>
            <Button
              variant="link"
              className="mt-2 text-sm"
              onClick={() => setShowNewConversation(true)}
            >
              Start a new conversation
            </Button>
          </div>
        )}
      </ScrollArea>
    </div>
  );

  // Chat area panel
  const chatArea = selectedConversation ? (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Chat Header */}
      <div className="h-[60px] px-4 border-b border-border flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          {isMobile && (
            <Button variant="ghost" size="icon" onClick={() => setSelectedConversationId(null)} className="shrink-0 -ml-2">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          )}
          {selectedConversation.is_group ? (
            <button
              type="button"
              onClick={() => setGroupPanel("info")}
              className="flex items-center gap-3 rounded-lg px-1 py-0.5 text-left hover:bg-muted/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring min-w-0"
              aria-label={`Open group info for ${getParticipantName(selectedConversation)}`}
            >
              <Avatar className="h-9 w-9 shrink-0">
                <AvatarImage src={selectedConversation.avatar_url || undefined} />
                <AvatarFallback className="bg-primary/10 text-primary text-xs">
                  <Users className="h-4 w-4" />
                </AvatarFallback>
              </Avatar>
              <span className="min-w-0">
                <span className="block font-semibold text-foreground text-sm truncate">{getParticipantName(selectedConversation)}</span>
                <span className="block text-xs text-muted-foreground truncate">
                  {selectedConversation.description
                    ? selectedConversation.description
                    : `${selectedConversation.participants.length + 1} members`}
                </span>
              </span>
            </button>
          ) : (
            <>
              <Link to={profilePath({ id: selectedConversation.participants[0]?.id, username: selectedConversation.participants[0]?.username })}>
                <Avatar className="h-8 w-8 hover:opacity-80 transition-opacity">
                  <AvatarImage src={selectedConversation.participants[0]?.avatar_url || undefined} />
                  <AvatarFallback className="bg-primary/10 text-primary text-xs">
                    {getInitials(selectedConversation.participants[0]?.full_name || null)}
                  </AvatarFallback>
                </Avatar>
              </Link>
              <Link
                to={profilePath({ id: selectedConversation.participants[0]?.id, username: selectedConversation.participants[0]?.username })}
                className="font-semibold text-foreground text-sm hover:text-primary transition-colors"
              >
                {getParticipantName(selectedConversation)}
              </Link>
            </>
          )}
        </div>
        <div className="flex items-center gap-1">
          {selectedConversation.is_group && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Group actions">
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setGroupPanel("info")}><Info className="h-4 w-4 mr-2" />Group info</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setGroupPanel("search")}><Search className="h-4 w-4 mr-2" />Search messages</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setHeaderDialog("mute")}><Smile className="h-4 w-4 mr-2" />Notifications</DropdownMenuItem>
                <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setHeaderDialog("exit")}>
                  <LogOut className="h-4 w-4 mr-2" />Exit group
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {!selectedConversation.is_group && !selectedConversation.is_accepted && (
        <div className="px-4 py-2 bg-muted/50 border-b border-border flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Message request - they won't know you've seen it until you accept.</p>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" className="h-7 text-xs" onClick={() => acceptConversation.mutate(selectedConversation.id)}>
              Accept
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={async () => {
                await leaveConversation.mutateAsync(selectedConversation.id);
                setSelectedConversationId(null);
              }}
            >
              Delete
            </Button>
          </div>
        </div>
      )}

      {/* Messages */}
      <ScrollArea className="flex-1 p-4">
        {messagesLoading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length > 0 ? (
          <div className="space-y-3">
            {hasMore && (
              <div className="flex justify-center py-1">
                <Button variant="ghost" size="sm" onClick={handleLoadOlder} disabled={isLoadingOlder}>
                  {isLoadingOlder && <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />}
                  Load earlier messages
                </Button>
              </div>
            )}
            {messages.map((message, index) => {
              const showDay = startsNewDay(messages[index - 1]?.created_at, message.created_at);
              const reactionGroups = (message.reactions ?? []).reduce<Record<string, number>>((acc, r) => {
                acc[r.emoji] = (acc[r.emoji] ?? 0) + 1;
                return acc;
              }, {});
              const myReactionEmojis = (message.reactions ?? [])
                .filter((r) => r.user_id === user?.id)
                .map((r) => r.emoji);

              return (
                <Fragment key={message.id}>
                {showDay && (
                  <div className="flex justify-center py-1" role="separator" aria-label={dayLabel(message.created_at)}>
                    <span className="rounded-full bg-muted px-3 py-0.5 text-[11px] font-medium text-muted-foreground">
                      {dayLabel(message.created_at)}
                    </span>
                  </div>
                )}
                <div
                  id={`msg-${message.id}`}
                  className={cn(
                    "group flex gap-2 items-end rounded-lg transition-colors duration-500",
                    message.sender_id === user?.id ? "justify-end" : "justify-start",
                    highlightedMessageId === message.id && "bg-primary/10"
                  )}
                >
                  {message.sender_id !== user?.id && (
                    <Link to={profilePath({ id: message.sender_id, username: message.sender?.username })}>
                      <Avatar className="h-7 w-7 shrink-0 hover:opacity-80 transition-opacity">
                        <AvatarImage src={message.sender?.avatar_url || undefined} />
                        <AvatarFallback className="bg-primary/10 text-primary text-xs">
                          {getInitials(message.sender?.full_name || null)}
                        </AvatarFallback>
                      </Avatar>
                    </Link>
                  )}

                  {message.sender_id === user?.id && renderMessageActions(message)}

                  <div
                    className="relative max-w-[70%]"
                    onContextMenu={(e) => {
                      if (message.is_deleted) return;
                      e.preventDefault();
                      setMenuOpenFor(message.id);
                    }}
                    onTouchStart={() => startLongPress(message)}
                    onTouchEnd={cancelLongPress}
                    onTouchMove={cancelLongPress}
                  >
                    {reactionPickerFor === message.id && (
                      <div className="absolute -top-10 left-0 bg-popover border border-border rounded-full shadow-lg px-2 py-1 flex items-center gap-1 z-10">
                        {QUICK_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            onClick={() => {
                              toggleReaction.mutate({ messageId: message.id, emoji });
                              setReactionPickerFor(null);
                            }}
                            className="text-base transition-transform"
                          >
                            {emoji}
                          </button>
                        ))}
                        <button
                          onClick={() => {
                            setReactionPickerFor(null);
                            setEmojiPickerFor(message.id);
                          }}
                          className="h-6 w-6 rounded-full bg-muted text-sm text-muted-foreground hover:bg-muted/70"
                          aria-label="More emojis"
                          title="More emojis"
                        >
                          +
                        </button>
                      </div>
                    )}
                    <div
                      className={cn(
                        "rounded-lg px-4 py-2",
                        message.sender_id === user?.id
                          ? "bg-primary text-primary-foreground rounded-br-sm"
                          : "bg-muted rounded-bl-sm"
                      )}
                    >
                      {selectedConversation.is_group && message.sender_id !== user?.id && (
                        <Link
                          to={profilePath({ id: message.sender_id, username: message.sender?.username })}
                          className="text-xs font-semibold text-primary hover:underline block mb-0.5"
                        >
                          {message.sender?.full_name || "User"}
                        </Link>
                      )}
                      {!message.is_deleted && message.forwarded_from_sender_id && (
                        <p className="text-[11px] italic opacity-70 mb-0.5 flex items-center gap-1">
                          <Forward className="h-3 w-3" />
                          Forwarded{message.forwarded_from?.full_name ? ` from ${message.forwarded_from.full_name}` : ""}
                        </p>
                      )}
                      {!message.is_deleted && message.reply_to_id && (
                        message.reply_to ? (
                          <div
                            role="button"
                            tabIndex={0}
                            title="Go to original message"
                            onClick={() => message.reply_to && scrollToMessage(message.reply_to.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && message.reply_to) scrollToMessage(message.reply_to.id);
                            }}
                            className={cn(
                              "cursor-pointer text-xs rounded-lg px-2 py-1 mb-1 border-l-2 hover:opacity-90",
                              message.sender_id === user?.id
                                ? "bg-primary-foreground/10 border-primary-foreground/40"
                                : "bg-background/50 border-primary/40"
                            )}
                          >
                            <p className="font-semibold truncate">
                              {message.reply_to.sender_id === user?.id ? "You" : message.reply_to.sender_name || "User"}
                            </p>
                            <p className="truncate opacity-80">
                              {message.reply_to.is_deleted ? (
                                <span className="italic">Deleted message</span>
                              ) : (
                                messagePreview(message.reply_to)
                              )}
                            </p>
                          </div>
                        ) : (
                          <div className="text-xs rounded-lg px-2 py-1 mb-1 border-l-2 border-muted-foreground/30 bg-background/30 italic opacity-70">
                            Original message unavailable
                          </div>
                        )
                      )}
                      {message.is_deleted ? (
                        <p className="text-sm italic opacity-70">This message was deleted</p>
                      ) : (
                        <>
                          {message.attachment_url && message.attachment_type && (
                            <div className={cn(message.content.trim() && "mb-1.5")}>
                              <MessageAttachment
                                path={message.attachment_url}
                                type={message.attachment_type}
                                name={message.attachment_name}
                                size={message.attachment_size}
                                isOwn={message.sender_id === user?.id}
                              />
                            </div>
                          )}
                          {(() => {
                            // A structured shared SeedShort; or an OLD text message whose link points at one of our reels (shown as a card when it resolves).
                            const structured = reelRefFromMessage(message);
                            const hosts = [new URL(appBaseUrl() || "https://n-contriver.vercel.app").host, "n-contriver.vercel.app"];
                            const legacy = structured.ref || structured.unavailable ? null : legacyReelRef(message.content, hosts);
                            const isReel = !!structured.ref || structured.unavailable || !!legacy;
                            const text = legacy ? legacy.rest : message.content;
                            // the label stored for a bare share ("🎬 Shared a SeedShort") is the card itself, so it is not repeated as text
                            const showText = text.trim() && !(isReel && /^(\u{1F3AC}\s*)?Shared a SeedShort$/u.test(text.trim()));
                            return (
                              <>
                                {isReel && <div className={cn(showText && "mb-1.5")}><SharedReelCard reel={structured.ref ?? legacy?.ref ?? null} unavailable={structured.unavailable} isOwn={message.sender_id === user?.id} /></div>}
                                {showText && <p className="text-sm whitespace-pre-wrap break-words">{text}</p>}
                              </>
                            );
                          })()}
                        </>
                      )}
                      <div className={cn(
                        "flex items-center gap-1 mt-0.5",
                        message.sender_id === user?.id ? "justify-end" : "justify-start"
                      )}>
                        <span className={cn(
                          "text-[10px]",
                          message.sender_id === user?.id ? "text-primary-foreground/60" : "text-muted-foreground"
                        )}>
                          {formatDistanceToNow(new Date(message.created_at), { addSuffix: true })}
                        </span>
                        {starredIds?.has(message.id) && <Star className="h-3 w-3 fill-current opacity-80" aria-label="Starred" />}
                        {message.sender_id === user?.id && !message.is_deleted && (() => {
                          const receipt = receiptFor(message, reads);
                          const nameOf = (id: string) =>
                            selectedConversation.participants.find((p) => p.id === id)?.full_name || "Someone";
                          if (receipt.state === "sent") {
                            return <Check className="h-3 w-3 text-primary-foreground/60" aria-label="Sent" />;
                          }
                          if (receipt.state === "partial") {
                            const who = `Seen by ${receipt.readerIds.map(nameOf).join(", ")}`;
                            return (
                              <span title={who} aria-label={who}>
                                <CheckCheck className="h-3 w-3 text-primary-foreground/60" />
                              </span>
                            );
                          }
                          const label = selectedConversation.is_group ? "Seen by everyone" : "Seen";
                          return (
                            <span title={label} aria-label={label}>
                              <CheckCheck className="h-3 w-3 text-primary" />
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                    {!message.is_deleted && Object.keys(reactionGroups).length > 0 && (
                      <div className={cn(
                        "flex flex-wrap gap-1 mt-1",
                        message.sender_id === user?.id ? "justify-end" : "justify-start"
                      )}>
                        {Object.entries(reactionGroups).map(([emoji, count]) => (
                          <button
                            key={emoji}
                            onClick={() => setReactionDetailsFor(message.id)}
                            title="See who reacted"
                            className={cn(
                              "text-xs rounded-full px-2 py-0.5 border flex items-center gap-1",
                              myReactionEmojis.includes(emoji)
                                ? "bg-primary/10 border-primary/40"
                                : "bg-muted border-border"
                            )}
                          >
                            <span>{emoji}</span>
                            {count > 1 && <span className="text-muted-foreground">{count}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {message.sender_id !== user?.id && renderMessageActions(message)}
                </div>
                </Fragment>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-muted-foreground">
            <p className="text-sm">No messages yet. Start the conversation!</p>
          </div>
        )}
      </ScrollArea>

      {/* Message Input */}
      {canPost ? (
      <div className="border-t border-border shrink-0">
        {replyingToMessage && (
          <div className="flex items-center gap-2 px-3 pt-2">
            <div className="flex-1 min-w-0 bg-muted rounded-lg px-3 py-1.5 border-l-2 border-primary">
              <p className="text-xs font-semibold truncate">
                Replying to {replyingToMessage.sender_id === user?.id ? "yourself" : replyingToMessage.sender?.full_name || "User"}
              </p>
              <p className="text-xs text-muted-foreground truncate">{messagePreview(replyingToMessage)}</p>
            </div>
            <button
              onClick={() => setReplyingToMessage(null)}
              className="shrink-0 p-1.5 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Cancel reply"
              title="Cancel reply"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {attachmentComposer.pending && (
          <AttachmentPreview
            pending={attachmentComposer.pending}
            onRemove={attachmentComposer.remove}
            onRetry={handleSendMessage}
          />
        )}
        <div className="p-3 flex items-end gap-2">
          <input
            ref={attachmentInputRef}
            type="file"
            accept={ATTACHMENT_ACCEPT}
            className="hidden"
            onChange={handleAttachmentChosen}
            aria-hidden="true"
            tabIndex={-1}
          />
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0 h-9 w-9"
            aria-label="Attach a photo, video or document"
            title="Attach a photo, video or document"
            onClick={() => attachmentInputRef.current?.click()}
            disabled={
              attachmentComposer.pending?.status === "uploading" || attachmentComposer.pending?.status === "sending"
            }
          >
            <Paperclip className="h-4 w-4" />
          </Button>
          <Textarea
            ref={composerRef}
            rows={1}
            placeholder="Message..."
            aria-label="Write a message"
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter inserts a new line. Ignore Enter while an
              // IME is composing (e.g. when typing in Hindi/Japanese/Chinese).
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleSendMessage();
              }
            }}
            className="flex-1 min-h-9 max-h-[120px] resize-none bg-muted/50 border-0 rounded-lg py-2 leading-5"
          />
          <Popover open={composerEmojiOpen} onOpenChange={setComposerEmojiOpen}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" className="shrink-0 h-9 w-9" aria-label="Add emoji">
                <Smile className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-auto p-2">
              <EmojiPicker onSelect={(emoji) => setNewMessage((prev) => prev + emoji)} />
            </PopoverContent>
          </Popover>
          {(newMessage.trim() || attachmentComposer.pending) && (
            <Button
              size="icon"
              className="shrink-0 h-9 w-9 rounded-full"
              onClick={handleSendMessage}
              aria-label="Send message"
              disabled={
                sendMessage.isPending ||
                attachmentComposer.pending?.status === "uploading" ||
                attachmentComposer.pending?.status === "sending"
              }
            >
              {sendMessage.isPending ||
              attachmentComposer.pending?.status === "uploading" ||
              attachmentComposer.pending?.status === "sending" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          )}
        </div>
      </div>
      ) : (
        <div className="border-t border-border shrink-0 px-4 py-3 text-center text-sm text-muted-foreground" role="status">
          Only admins can send messages to this group.
        </div>
      )}
    </div>
  ) : (
    <div className="flex-1 flex items-center justify-center text-muted-foreground">
      <div className="text-center">
        <MessageSquare className="h-16 w-16 mx-auto mb-4 opacity-30" />
        <p className="text-lg font-medium text-foreground">Your Messages</p>
        <p className="text-sm mt-1">Send private messages to friends and groups</p>
        <Button className="mt-4" onClick={() => setShowNewConversation(true)}>
          Send Message
        </Button>
      </div>
    </div>
  );

  const rightPane =
    groupPanel && selectedConversation?.is_group ? (
      <div className="flex-1 min-w-0 flex flex-col min-h-0">
        <GroupInfoPanel
          key={selectedConversation.id}
          conversation={selectedConversation}
          initialView={groupPanel}
          onBack={() => setGroupPanel(null)}
          onExited={() => {
            setGroupPanel(null);
            setSelectedConversationId(null);
          }}
          onJumpToMessage={(id) => {
            setGroupPanel(null);
            setTimeout(() => scrollToMessage(id), 200);
          }}
        />
      </div>
    ) : (
      chatArea
    );

  return (
    <div className="h-[calc(100vh-3.5rem)] flex bg-background">
      {/* Mobile: show list OR chat */}
      {isMobile ? (
        showChatOnMobile ? rightPane : conversationList
      ) : (
        <>
          {conversationList}
          {rightPane}
        </>
      )}

      {selectedConversation?.is_group && (
        <>
          <MuteDialog open={headerDialog === "mute"} onOpenChange={(o) => !o && setHeaderDialog(null)} conversationId={selectedConversation.id} />
          <ConfirmDialog
            open={headerDialog === "exit"} onOpenChange={(o) => !o && setHeaderDialog(null)} destructive confirmLabel="Exit group"
            title={`Exit “${selectedConversation.name || "Group"}”?`}
            description="You'll stop receiving messages and lose access to the group's future messages. Earlier messages stay with the group."
            onConfirm={async () => {
              await leaveGroup.mutateAsync();
              toast({ title: "You left the group" });
              setSelectedConversationId(null);
            }}
          />
        </>
      )}

      <ForwardMessageDialog
        open={!!forwardingMessage}
        onOpenChange={(open) => !open && setForwardingMessage(null)}
        message={
          forwardingMessage
            ? {
                content: forwardingMessage.content,
                sender_id: forwardingMessage.sender_id,
                senderName: forwardingMessage.sender?.full_name,
              }
            : null
        }
        conversations={conversations}
        currentUserId={user?.id}
      />

      <DeleteMessageDialog
        open={!!deletingMessage}
        onOpenChange={(open) => !open && setDeletingMessage(null)}
        isOwn={deletingMessage?.sender_id === user?.id}
        canUnsend={!!deletingMessage && canUnsend(deletingMessage)}
        pending={deleteMessage.isPending || deleteMessageForMe.isPending}
        onDeleteForMe={() => deletingMessage && handleDeleteForMe(deletingMessage)}
        onDeleteForEveryone={() => deletingMessage && handleDeleteForEveryone(deletingMessage)}
      />

      <ReactionDetailsDialog
        open={!!reactionDetailsFor}
        onOpenChange={(open) => !open && setReactionDetailsFor(null)}
        reactions={messages.find((m) => m.id === reactionDetailsFor)?.reactions ?? []}
        currentUserId={user?.id}
        onRemoveOwn={(emoji) => {
          if (reactionDetailsFor) toggleReaction.mutate({ messageId: reactionDetailsFor, emoji });
        }}
      />

      <Dialog open={!!emojiPickerFor} onOpenChange={(open) => !open && setEmojiPickerFor(null)}>
        <DialogContent className="w-auto max-w-fit">
          <DialogHeader>
            <DialogTitle>React with an emoji</DialogTitle>
          </DialogHeader>
          <EmojiPicker
            onSelect={(emoji) => {
              if (emojiPickerFor) toggleReaction.mutate({ messageId: emojiPickerFor, emoji });
              setEmojiPickerFor(null);
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
