/**
 * Read receipts derived from per-participant read cursors.
 *
 * Each participant has `last_read_at`: they have read every message created at
 * or before that moment. So for a message M sent by S:
 *   - participant P (not S) has read M  <=>  P.last_read_at >= M.created_at
 * Nothing is guessed: a participant whose cursor is null has read nothing, and
 * "delivered" is never claimed because the backend doesn't track it.
 */

export interface ReadCursor {
  user_id: string;
  last_read_at: string | null;
}

export type ReceiptState =
  | { state: "sent" }
  | { state: "partial"; readerIds: string[]; total: number }
  | { state: "read"; readerIds: string[]; total: number };

/** Ids of the participants (other than the sender) who have read the message. */
export function readersOf(
  message: { created_at: string; sender_id: string },
  cursors: ReadCursor[],
): { readerIds: string[]; recipientIds: string[] } {
  const sentAt = new Date(message.created_at).getTime();
  const recipients = cursors.filter((c) => c.user_id !== message.sender_id);
  const readers = recipients.filter(
    (c) => c.last_read_at !== null && new Date(c.last_read_at).getTime() >= sentAt,
  );
  return {
    readerIds: readers.map((c) => c.user_id),
    recipientIds: recipients.map((c) => c.user_id),
  };
}

/**
 * What to show on one of YOUR sent messages.
 *  - nobody has read it            -> "sent"
 *  - some (groups only) have read  -> "partial"
 *  - every recipient has read it   -> "read"
 */
export function receiptFor(
  message: { created_at: string; sender_id: string },
  cursors: ReadCursor[],
): ReceiptState {
  const { readerIds, recipientIds } = readersOf(message, cursors);
  if (recipientIds.length === 0 || readerIds.length === 0) return { state: "sent" };
  if (readerIds.length === recipientIds.length) {
    return { state: "read", readerIds, total: recipientIds.length };
  }
  return { state: "partial", readerIds, total: recipientIds.length };
}
