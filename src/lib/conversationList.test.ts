import { describe, it, expect } from "vitest";
import {
  ListConversation, conversationPreview, filterConversations, latestActivity, sortConversations, uniqueById,
} from "./conversationList";

const conv = (over: Partial<ListConversation> & { id: string }): ListConversation => ({
  is_group: false, name: null, created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-01T10:00:00Z",
  is_accepted: true, unread_count: 0, participants: [{ id: "p-" + over.id, full_name: "Person " + over.id, username: "user" + over.id }],
  ...over,
});
const msg = (created_at: string, content = "hi", extra: Record<string, unknown> = {}) => ({ created_at, content, ...extra });

describe("conversationPreview", () => {
  it("says 'No messages yet' only when there is no message at all", () => {
    expect(conversationPreview({ last_message: undefined })).toBe("No messages yet");
  });
  it("shows the text of a message", () => {
    expect(conversationPreview({ last_message: msg("2026-10-02T00:00:00Z", "see you") })).toBe("see you");
  });
  it("shows the shared SeedShort label, never 'No messages yet'", () => {
    expect(conversationPreview({ last_message: msg("2026-10-02T00:00:00Z", "🎬 Shared a SeedShort") })).toBe("Shared a SeedShort");
  });
  it("describes attachments", () => {
    expect(conversationPreview({ last_message: msg("2026-10-02T00:00:00Z", "", { attachment_type: "image" }) })).toBe("Photo");
  });
  it("falls back to 'Sent a message' when a message exists but has nothing to show", () => {
    expect(conversationPreview({ last_message: msg("2026-10-02T00:00:00Z", "", {}) })).toBe("Sent a message");
    expect(conversationPreview({ last_message: msg("2026-10-02T00:00:00Z", "  ", { attachment_type: "audio" }) })).toBe("Sent a message");
  });
  it("shows an unsent message as deleted", () => {
    expect(conversationPreview({ last_message: msg("2026-10-02T00:00:00Z", "", { is_deleted: true }) })).toBe("This message was deleted");
  });
});

describe("ordering", () => {
  it("orders by the latest message, not by when the conversation was created or last touched", () => {
    const older = conv({ id: "a", created_at: "2026-09-01T00:00:00Z", updated_at: "2026-10-09T00:00:00Z", last_message: msg("2026-10-02T00:00:00Z") });
    const newer = conv({ id: "b", created_at: "2026-10-05T00:00:00Z", updated_at: "2026-10-05T00:00:00Z", last_message: msg("2026-10-06T00:00:00Z") });
    const empty = conv({ id: "c", created_at: "2026-10-10T00:00:00Z", updated_at: "2026-10-10T00:00:00Z" });
    expect(sortConversations([older, newer, empty]).map((c) => c.id)).toEqual(["c", "b", "a"]);
  });
  it("uses the creation time for a conversation with no messages yet", () => {
    expect(latestActivity(conv({ id: "x", created_at: "2026-10-03T00:00:00Z", updated_at: "2026-10-03T00:00:00Z" }))).toBe(Date.parse("2026-10-03T00:00:00Z"));
  });
  it("is stable for equal times and does not change its input", () => {
    const list = [conv({ id: "b" }), conv({ id: "a" })];
    expect(sortConversations(list).map((c) => c.id)).toEqual(["a", "b"]);
    expect(list.map((c) => c.id)).toEqual(["b", "a"]);
  });
});

describe("uniqueById", () => {
  it("keeps one row per conversation id", () => {
    expect(uniqueById([{ id: "a" }, { id: "b" }, { id: "a" }]).map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("tabs and search", () => {
  const list = [
    conv({ id: "1", participants: [{ id: "u1", full_name: "BuildZero", username: "buildzero" }], unread_count: 2 }),
    conv({ id: "2", participants: [{ id: "u2", full_name: "Cy Cee", username: "cy" }] }),
    conv({ id: "3", participants: [{ id: "u3", full_name: "Req Uester", username: "req" }], is_accepted: false, unread_count: 1 }),
    conv({ id: "4", is_group: true, name: "Build Crew", participants: [{ id: "u1", full_name: "BuildZero" }, { id: "u2", full_name: "Cy Cee" }] }),
    conv({ id: "5", is_group: true, name: "Build Crew", participants: [{ id: "u1", full_name: "BuildZero" }, { id: "u2", full_name: "Cy Cee" }] }),
  ];
  const ids = (l: ListConversation[]) => l.map((c) => c.id);
  it("All shows accepted chats only", () => expect(ids(filterConversations(list, "all", ""))).toEqual(["1", "2", "4", "5"]));
  it("Unread shows accepted chats with unread messages", () => expect(ids(filterConversations(list, "unread", ""))).toEqual(["1"]));
  it("Requests shows only chats I have not accepted", () => expect(ids(filterConversations(list, "requests", ""))).toEqual(["3"]));
  it("search finds a person once, by name or @username", () => {
    expect(ids(filterConversations(list, "all", "buildzero"))).toEqual(["1"]);
    expect(ids(filterConversations(list, "all", "cy"))).toEqual(["2"]);
  });
  it("search matches group names, and two groups with one name stay two groups", () => {
    expect(ids(filterConversations(list, "all", "crew"))).toEqual(["4", "5"]);
  });
  it("search respects the tab", () => expect(ids(filterConversations(list, "requests", "req"))).toEqual(["3"]));
  it("an empty or blank query shows everything in the tab", () => expect(ids(filterConversations(list, "all", "   "))).toEqual(["1", "2", "4", "5"]));
});
