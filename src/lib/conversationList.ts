import { messagePreview } from "@/lib/messageAttachments";

/** The parts of a conversation the list needs. `Conversation` in useMessages satisfies it. */
export interface ListConversation {
  id: string;
  is_group: boolean;
  name: string | null;
  created_at: string;
  updated_at: string;
  is_accepted: boolean;
  unread_count: number;
  participants: { id: string; full_name: string | null; username?: string | null }[];
  last_message?: {
    created_at: string;
    content: string;
    is_deleted?: boolean;
    attachment_type?: string | null;
    attachment_name?: string | null;
  };
}

export type ConversationFilter = "all" | "unread" | "requests";

const time = (iso: string | undefined | null) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};

/** When the conversation last did something: its newest message, otherwise when it was started. updated_at is not activity (renames and settings touch it). */
export function latestActivity(c: ListConversation): number {
  return c.last_message?.created_at ? time(c.last_message.created_at) : time(c.created_at);
}

/** Newest activity first; equal times keep a stable order by id so the list never shuffles between refreshes. */
export function sortConversations<T extends ListConversation>(list: T[]): T[] {
  return [...list].sort((a, b) => latestActivity(b) - latestActivity(a) || (a.id < b.id ? -1 : 1));
}

/** The same conversation can only be one row: if a refresh ever returns an id twice, the first (newest) wins. */
export function uniqueById<T extends { id: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

/** "No messages yet" only when there truly is nothing; otherwise what the last activity was. */
export function conversationPreview(c: Pick<ListConversation, "last_message">): string {
  if (!c.last_message) return "No messages yet";
  return messagePreview(c.last_message) || "Sent a message";
}

/** Tabs and search. Requests never show under All / Unread; search matches a group's name or a person's name / @username. */
export function filterConversations<T extends ListConversation>(list: T[], filter: ConversationFilter, query: string): T[] {
  const q = query.trim().toLowerCase();
  return list
    .filter((c) => {
      if (filter === "requests") return !c.is_accepted;
      if (!c.is_accepted) return false;
      if (filter === "unread") return c.unread_count > 0;
      return true;
    })
    .filter((c) => {
      if (!q) return true;
      if (c.is_group) return !!c.name?.toLowerCase().includes(q);
      return c.participants.some(
        (p) => !!p.full_name?.toLowerCase().includes(q) || !!p.username?.toLowerCase().includes(q),
      );
    });
}
