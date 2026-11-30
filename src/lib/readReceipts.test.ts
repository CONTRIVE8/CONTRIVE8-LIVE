import { describe, it, expect } from "vitest";
import { readersOf, receiptFor, ReadCursor } from "./readReceipts";

const ME = "me";
const msg = { sender_id: ME, created_at: "2026-10-04T12:00:00.000+00:00" };
const cur = (user_id: string, last_read_at: string | null): ReadCursor => ({ user_id, last_read_at });

describe("receiptFor - one-to-one", () => {
  it("is 'sent' while the other person has not read it", () => {
    expect(receiptFor(msg, [cur(ME, null), cur("bob", null)])).toEqual({ state: "sent" });
  });

  it("is 'sent' if they last read BEFORE this message was sent", () => {
    expect(receiptFor(msg, [cur("bob", "2026-10-04T11:59:59.000+00:00")])).toEqual({ state: "sent" });
  });

  it("is 'read' once their cursor reaches the message", () => {
    const r = receiptFor(msg, [cur(ME, null), cur("bob", "2026-10-04T12:00:05.000+00:00")]);
    expect(r).toEqual({ state: "read", readerIds: ["bob"], total: 1 });
  });

  it("counts a cursor exactly equal to the send time as read", () => {
    expect(receiptFor(msg, [cur("bob", msg.created_at)]).state).toBe("read");
  });
});

describe("receiptFor - groups", () => {
  const group = (bob: string | null, carol: string | null) => [
    cur(ME, "2026-10-04T13:00:00.000+00:00"), // the sender's own cursor must never count as a reader
    cur("bob", bob),
    cur("carol", carol),
  ];
  const AFTER = "2026-10-04T12:30:00.000+00:00";

  it("is 'partial' when only some members have read it, and says who", () => {
    expect(receiptFor(msg, group(AFTER, null))).toEqual({ state: "partial", readerIds: ["bob"], total: 2 });
  });

  it("is 'read' only when EVERY recipient has read it", () => {
    expect(receiptFor(msg, group(AFTER, AFTER))).toEqual({ state: "read", readerIds: ["bob", "carol"], total: 2 });
  });

  it("is 'sent' when nobody has", () => {
    expect(receiptFor(msg, group(null, null)).state).toBe("sent");
  });

  it("never counts the sender as a reader of their own message", () => {
    expect(readersOf(msg, group(null, null)).readerIds).toEqual([]);
    expect(readersOf(msg, group(null, null)).recipientIds).toEqual(["bob", "carol"]);
  });

  it("a member who reads LATER does not retroactively change an earlier message's other readers", () => {
    const early = { sender_id: ME, created_at: "2026-10-04T10:00:00.000+00:00" };
    const late = { sender_id: ME, created_at: "2026-10-04T12:45:00.000+00:00" };
    const cursors = group("2026-10-04T12:30:00.000+00:00", null);
    expect(receiptFor(early, cursors).state).toBe("partial"); // bob read it
    expect(receiptFor(late, cursors).state).toBe("sent"); // bob's cursor is before this one
  });
});

describe("edge cases", () => {
  it("is 'sent' when the conversation has no other participants", () => {
    expect(receiptFor(msg, [cur(ME, null)])).toEqual({ state: "sent" });
    expect(receiptFor(msg, [])).toEqual({ state: "sent" });
  });
});
