/** The minimum shape needed to quote a message. */
export interface ReplySource {
  id: string;
  content: string;
  sender_id: string;
  is_deleted: boolean;
  attachment_type?: string | null;
  attachment_name?: string | null;
  sender?: { full_name?: string | null } | null;
}

export interface ResolvedReply {
  id: string;
  content: string;
  sender_id: string;
  is_deleted: boolean;
  attachment_type: string | null;
  attachment_name: string | null;
  sender_name: string | null;
}

/**
 * Work out what a reply should quote, using messages already loaded for the
 * conversation.
 *
 * Returns `null` both when the message isn't a reply at all and when it is a
 * reply whose original isn't available to this user (e.g. they deleted it
 * for themselves) - callers tell those apart via `reply_to_id`.
 *
 * Never returns an array. (The database self-join this replaced could, which
 * made every message look like a reply.)
 */
export function resolveReplyTo(
  replyToId: string | null | undefined,
  byId: Map<string, ReplySource>,
): ResolvedReply | null {
  if (!replyToId) return null;
  const original = byId.get(replyToId);
  if (!original) return null;
  return {
    id: original.id,
    content: original.content,
    sender_id: original.sender_id,
    is_deleted: original.is_deleted,
    attachment_type: original.attachment_type ?? null,
    attachment_name: original.attachment_name ?? null,
    sender_name: original.sender?.full_name ?? null,
  };
}
