/**
 * Cursor pagination for message history.
 *
 * Messages are ordered by (created_at, id). Using id as a tie-breaker matters:
 * two messages can share a timestamp (e.g. a multi-forward inserts several rows
 * in one statement), and a created_at-only cursor would skip or repeat them.
 *
 * Cursor values are the raw strings Postgres returned. Never round-trip them
 * through Date - that would drop microseconds and break equality.
 */

export const PAGE_SIZE = 30;

export interface MessageCursor {
  created_at: string;
  id: string;
}

/** PostgREST `or()` filter: rows strictly OLDER than the cursor. */
export function olderThanFilter(c: MessageCursor): string {
  return `created_at.lt.${c.created_at},and(created_at.eq.${c.created_at},id.lt.${c.id})`;
}

/** PostgREST `or()` filter: the cursor row itself and everything NEWER. */
export function fromCursorFilter(c: MessageCursor): string {
  return `created_at.gt.${c.created_at},and(created_at.eq.${c.created_at},id.gte.${c.id})`;
}

/** The oldest row of a page fetched newest-first. */
export function oldestCursor(rowsNewestFirst: MessageCursor[]): MessageCursor | null {
  const last = rowsNewestFirst[rowsNewestFirst.length - 1];
  return last ? { created_at: last.created_at, id: last.id } : null;
}
