import { describe, it, expect } from "vitest";
import { resolveReplyTo, ReplySource } from "./messageReplies";

const msg = (over: Partial<ReplySource> & { id: string }): ReplySource => ({
  content: "hello",
  sender_id: "user-a",
  is_deleted: false,
  sender: { full_name: "Alice" },
  ...over,
});

const index = (...msgs: ReplySource[]) => new Map(msgs.map((m) => [m.id, m]));

describe("resolveReplyTo", () => {
  it("returns null for a normal (non-reply) message - NOT an array or empty object", () => {
    const result = resolveReplyTo(null, index(msg({ id: "1" })));
    expect(result).toBeNull();
    expect(Array.isArray(result)).toBe(false);
  });

  it("treats undefined reply_to_id as not a reply", () => {
    expect(resolveReplyTo(undefined, index(msg({ id: "1" })))).toBeNull();
  });

  it("quotes the original message with its sender's name", () => {
    const result = resolveReplyTo("1", index(msg({ id: "1", content: "lunch?", sender: { full_name: "Bob" } })));
    expect(result).toEqual({
      id: "1",
      content: "lunch?",
      sender_id: "user-a",
      is_deleted: false,
      attachment_type: null,
      attachment_name: null,
      sender_name: "Bob",
    });
  });

  it("flags an original that was deleted for everyone, so the UI can say 'Deleted message'", () => {
    const result = resolveReplyTo("1", index(msg({ id: "1", content: "", is_deleted: true })));
    expect(result?.is_deleted).toBe(true);
    expect(result?.content).toBe("");
  });

  it("returns null when the original isn't available (e.g. deleted for me), without throwing", () => {
    expect(resolveReplyTo("missing", index(msg({ id: "1" })))).toBeNull();
  });

  it("carries attachment info so a quoted photo-only message can be described", () => {
    const result = resolveReplyTo(
      "1",
      index(msg({ id: "1", content: "", attachment_type: "image", attachment_name: "pic.png" })),
    );
    expect(result?.attachment_type).toBe("image");
    expect(result?.attachment_name).toBe("pic.png");
  });

  it("copes with an original whose sender profile is unknown", () => {
    const result = resolveReplyTo("1", index(msg({ id: "1", sender: null })));
    expect(result?.sender_name).toBeNull();
  });

  it("gives each reply the right original when several replies exist", () => {
    const byId = index(msg({ id: "1", content: "one" }), msg({ id: "2", content: "two" }));
    expect(resolveReplyTo("2", byId)?.content).toBe("two");
    expect(resolveReplyTo("1", byId)?.content).toBe("one");
  });
});
