import { describe, it, expect } from "vitest";
import {
  canAddMembers, canRemoveMember, canPromote, canDemote, canEditGroupInfo, canSendMessages,
  canEditTags, canManagePermissions, canViewActivity, muteUntilFor, isMuted, muteLabel,
  extractLinks, escapeLike, describeEvent, buildChatExport, Actor,
} from "./groupRules";

const owner: Actor = { id: "owner", role: "admin" };
const admin: Actor = { id: "admin", role: "admin" };
const member: Actor = { id: "member", role: "member" };
const OWNER = "owner";

// These mirror sections 17-20 of the database test suite.
describe("who may do what (mirrors the database rules)", () => {
  it("only admins add members, edit tags, change permissions or see activity", () => {
    for (const f of [canAddMembers, canEditTags, canManagePermissions, canViewActivity]) {
      expect(f(admin)).toBe(true);
      expect(f(owner)).toBe(true);
      expect(f(member)).toBe(false);
    }
  });

  it("admins may remove ordinary members", () => {
    expect(canRemoveMember(admin, member, OWNER)).toBe(true);
    expect(canRemoveMember(owner, member, OWNER)).toBe(true);
  });
  it("an admin cannot remove another admin, but the owner can", () => {
    expect(canRemoveMember(admin, { id: "admin2", role: "admin" }, OWNER)).toBe(false);
    expect(canRemoveMember(owner, admin, OWNER)).toBe(true);
  });
  it("nobody can remove the owner, and ordinary members remove nobody", () => {
    expect(canRemoveMember(admin, owner, OWNER)).toBe(false);
    expect(canRemoveMember(owner, owner, OWNER)).toBe(false);
    expect(canRemoveMember(member, { id: "m2", role: "member" }, OWNER)).toBe(false);
  });
  it("you cannot 'remove' yourself - leaving is a separate action", () => {
    expect(canRemoveMember(admin, admin, OWNER)).toBe(false);
  });

  it("any admin may promote an ordinary member; members promote nobody", () => {
    expect(canPromote(admin, member)).toBe(true);
    expect(canPromote(member, { id: "m2", role: "member" })).toBe(false);
    expect(canPromote(admin, admin)).toBe(false); // already an admin
  });

  it("only the owner can demote an admin, though an admin may step down", () => {
    expect(canDemote(owner, admin, OWNER)).toBe(true);
    expect(canDemote(admin, { id: "admin2", role: "admin" }, OWNER)).toBe(false);
    expect(canDemote(admin, admin, OWNER)).toBe(true); // stepping down
    expect(canDemote(member, admin, OWNER)).toBe(false);
  });
  it("the owner can never be demoted, not even by themselves", () => {
    expect(canDemote(owner, owner, OWNER)).toBe(false);
    expect(canDemote(admin, owner, OWNER)).toBe(false);
  });

  it("members edit group info only when the group allows it", () => {
    expect(canEditGroupInfo(member, false)).toBe(false);
    expect(canEditGroupInfo(member, true)).toBe(true);
    expect(canEditGroupInfo(admin, false)).toBe(true);
  });
  it("members send messages unless posting is restricted to admins", () => {
    expect(canSendMessages(member, false)).toBe(true);
    expect(canSendMessages(member, true)).toBe(false);
    expect(canSendMessages(admin, true)).toBe(true);
  });
});

describe("mute", () => {
  const now = new Date("2026-10-04T12:00:00Z");
  it("computes the end of a timed mute", () => {
    expect(muteUntilFor("8h", now)).toBe("2026-10-04T20:00:00.000Z");
    expect(muteUntilFor("1w", now)).toBe("2026-10-11T12:00:00.000Z");
  });
  it("'always' is stored as infinity", () => expect(muteUntilFor("always", now)).toBe("infinity"));
  it("is muted until the time passes", () => {
    expect(isMuted("2026-10-04T13:00:00Z", now)).toBe(true);
    expect(isMuted("2026-10-04T11:59:59Z", now)).toBe(false); // expired
    expect(isMuted("infinity", now)).toBe(true);
    expect(isMuted(null, now)).toBe(false);
    expect(isMuted(undefined, now)).toBe(false);
  });
  it("labels the state", () => {
    expect(muteLabel(null, now)).toBe("On");
    expect(muteLabel("infinity", now)).toBe("Muted");
    expect(muteLabel("2026-10-04T11:00:00Z", now)).toBe("On"); // expired
    expect(muteLabel("2026-10-05T11:00:00Z", now)).toMatch(/^Muted until/);
  });
});

describe("extractLinks", () => {
  it("finds http and https links, once each, without trailing punctuation", () => {
    expect(extractLinks("see https://a.com/x, and (http://b.org/y). again https://a.com/x!")).toEqual([
      "https://a.com/x", "http://b.org/y",
    ]);
  });
  it("ignores dangerous or non-web schemes", () => {
    expect(extractLinks("javascript:alert(1) data:text/html,hi ftp://x.com file:///etc/passwd")).toEqual([]);
  });
  it("returns nothing for plain text", () => expect(extractLinks("no links here")).toEqual([]));
  it("keeps query strings and fragments", () => {
    expect(extractLinks("go to https://x.com/p?a=1&b=2#top now")).toEqual(["https://x.com/p?a=1&b=2#top"]);
  });
});

describe("escapeLike", () => {
  it("escapes wildcard characters so searches match literally", () => {
    expect(escapeLike("100%")).toBe("100\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("a\\b")).toBe("a\\\\b");
    expect(escapeLike("plain")).toBe("plain");
  });
});

describe("describeEvent", () => {
  const names: Record<string, string> = { a: "Alice", b: "Bob", c: "Carol" };
  const nameOf = (id: string | null) => (id ? names[id] ?? "Someone" : "Someone");
  const ev = (event_type: string, actor_id: string | null, target_user_id: string | null, metadata: Record<string, unknown> = {}) =>
    ({ event_type, actor_id, target_user_id, metadata });

  it("describes membership changes", () => {
    expect(describeEvent(ev("member_added", "a", "b"), nameOf)).toBe("Alice added Bob");
    expect(describeEvent(ev("member_removed", "a", "c"), nameOf)).toBe("Alice removed Carol");
    expect(describeEvent(ev("member_left", "b", "b"), nameOf)).toBe("Bob left the group");
  });
  it("describes role changes, including stepping down", () => {
    expect(describeEvent(ev("admin_promoted", "a", "b"), nameOf)).toBe("Alice made Bob an admin");
    expect(describeEvent(ev("admin_demoted", "a", "b"), nameOf)).toBe("Alice removed Bob as admin");
    expect(describeEvent(ev("admin_demoted", "b", "b"), nameOf)).toBe("Bob stepped down as admin");
  });
  it("describes group edits", () => {
    expect(describeEvent(ev("name_changed", "a", null, { from: "Old", to: "New" }), nameOf)).toBe("Alice renamed the group from “Old” to “New”");
    expect(describeEvent(ev("description_changed", "a", null), nameOf)).toBe("Alice changed the group description");
    expect(describeEvent(ev("avatar_changed", "a", null), nameOf)).toBe("Alice changed the group photo");
    expect(describeEvent(ev("group_created", "a", null), nameOf)).toBe("Alice created the group");
  });
  it("describes tags and permissions", () => {
    expect(describeEvent(ev("tag_changed", "a", "b", { tag: "Designer" }), nameOf)).toBe("Alice set Bob's tag to “Designer”");
    expect(describeEvent(ev("tag_changed", "a", "b", { tag: null }), nameOf)).toBe("Alice cleared Bob's tag");
    expect(describeEvent(ev("settings_changed", "a", null, { only_admins_can_send: true, members_can_edit_info: false }), nameOf))
      .toBe("Alice changed group permissions: only admins can send messages, only admins can edit group info");
  });
  it("copes with a system action (no actor) and an unknown event", () => {
    expect(describeEvent(ev("admin_promoted", null, "b"), nameOf)).toBe("A member made Bob an admin");
    expect(describeEvent(ev("something_new", "a", null), nameOf)).toBe("Alice updated the group");
  });
});

describe("buildChatExport", () => {
  const nameOf = (id: string) => (id === "a" ? "Alice" : "Bob");
  const m = (over: Record<string, unknown>) => ({
    created_at: "2026-10-04T10:00:00Z", sender_id: "a", content: "hi", is_deleted: false, ...over,
  });
  const fmt = (iso: string) => iso.slice(0, 16).replace("T", " ");

  it("writes one readable line per message with the sender's name", () => {
    const out = buildChatExport([m({}), m({ sender_id: "b", content: "hello", created_at: "2026-10-04T10:05:00Z" })], nameOf, { title: "Team", formatTime: fmt });
    expect(out).toContain("Chat export: Team");
    expect(out).toContain("[2026-10-04 10:00] Alice: hi");
    expect(out).toContain("[2026-10-04 10:05] Bob: hello");
  });
  it("leaves unsent messages out entirely and never leaks their content", () => {
    const out = buildChatExport([m({ content: "secret", is_deleted: true }), m({ content: "kept" })], nameOf, { title: "T", formatTime: fmt });
    expect(out).not.toContain("secret");
    expect(out).toContain("kept");
    expect(out).toContain("1 messages");
  });
  it("lists attachments by name only, never a private link", () => {
    const out = buildChatExport([m({ content: "", attachment_type: "file", attachment_name: "cv.pdf" })], nameOf, { title: "T", formatTime: fmt });
    expect(out).toContain("[file: cv.pdf]");
    expect(out).not.toMatch(/https?:/);
  });
  it("handles an empty chat", () => {
    expect(buildChatExport([], nameOf, { title: "T" })).toContain("0 messages");
  });
});
