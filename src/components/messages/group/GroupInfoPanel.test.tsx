/**
 * What each role can see and do in Group Info, and what every button actually
 * calls. (The database tests prove the rules are ENFORCED; these prove the UI
 * only offers what a user is allowed to do and wires each action correctly.)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView = vi.fn();

const h = vi.hoisted(() => ({ toast: vi.fn(), insert: vi.fn(), navigateToMessage: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/useSearch", () => ({ useSearch: () => ({ searchUsers: vi.fn(), users: [], isSearching: false }) }));
vi.mock("@/hooks/useNavigateToMessage", () => ({ useNavigateToMessage: () => ({ navigateToMessage: h.navigateToMessage }) }));
vi.mock("@/hooks/useMessages", () => ({ UNSEND_WINDOW_MS: 24 * 3600 * 1000 }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { from: () => ({ insert: h.insert }), storage: { from: () => ({ createSignedUrl: vi.fn() }) } },
}));
vi.mock("@/hooks/useGroup", async () => (await import("@/test/mockUseGroup")).useGroupModule);

import { GroupInfoPanel, GroupView } from "./GroupInfoPanel";
import { groupState, resetGroupMocks, spies } from "@/test/mockUseGroup";
import type { Conversation } from "@/hooks/useMessages";
import type { GroupMember } from "@/hooks/useGroup";

const member = (id: string, name: string, role: "admin" | "member", extra: Partial<GroupMember> = {}): GroupMember => ({
  user_id: id, role, member_tag: null, joined_at: "2026-01-01T00:00:00Z",
  profile: { id, full_name: name, username: name.toLowerCase(), avatar_url: null }, ...extra,
});

const conv = (over: Partial<Conversation> = {}): Conversation => ({
  id: "conv-1", created_at: "", updated_at: "", is_group: true, name: "Founders", avatar_url: null, created_by: "me",
  description: "We build things", only_admins_can_send: false, members_can_edit_info: false, is_accepted: true,
  participants: [], unread_count: 0, ...over,
} as Conversation);

let root: Root;
const onBack = vi.fn(), onExited = vi.fn(), onJump = vi.fn();
function mount(c: Conversation, initialView?: GroupView) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root.render(<MemoryRouter><GroupInfoPanel conversation={c} initialView={initialView} onBack={onBack} onExited={onExited} onJumpToMessage={onJump} /></MemoryRouter>));
}
const body = () => document.body.textContent ?? "";
const all = (sel: string) => Array.from(document.body.querySelectorAll(sel)) as HTMLElement[];
const byText = (text: string, sel = 'button, [role="menuitem"]') => all(sel).find((e) => e.textContent?.replace(/\s+/g, " ").trim() === text || e.textContent?.includes(text) && e.textContent.trim().length < text.length + 12);
const byLabel = (label: string) => document.body.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
const click = async (el: Element | null | undefined) => { expect(el, "element to click").toBeTruthy(); await act(async () => (el as HTMLElement).click()); };
const openMenu = (trigger: Element | null) => act(() => { trigger?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const type = (el: HTMLInputElement, v: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});

const standardMembers = () => [
  member("me", "Me", "admin"), member("bob", "Bob", "member"), member("carol", "Carol", "admin"), member("dave", "Dave", "member"),
];

beforeEach(() => {
  vi.clearAllMocks();
  resetGroupMocks();
  document.body.innerHTML = "";
  groupState.members = standardMembers();
  groupState.myRole = "admin";
});

describe("Group info - identity", () => {
  it("shows the name, the member count and the description", () => {
    mount(conv());
    expect(body()).toContain("Founders");
    expect(body()).toContain("Group · 4 members");
    expect(body()).toContain("We build things");
  });

  it("opens the member list when the member count is clicked", async () => {
    mount(conv());
    await click(byText("Group · 4 members"));
    expect(body()).toContain("4 members");
    expect(body()).toContain("You");
    expect(body()).toContain("Carol");
  });

  it("the back button goes back to the chat", async () => {
    mount(conv());
    await click(byLabel("Back"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe("Group info - what each role is offered", () => {
  it("an ADMIN sees edit controls, admin settings and the activity log", () => {
    mount(conv());
    expect(byText("Edit name and description")).toBeTruthy();
    expect(byLabel("Change group photo")).toBeTruthy();
    expect(byLabel("Only admins can send messages")).toBeTruthy();
    expect(byLabel("Members can edit group info")).toBeTruthy();
    expect(byText("Review group activity")).toBeTruthy();
  });

  it("an ordinary MEMBER sees none of the admin controls", () => {
    groupState.myRole = "member";
    mount(conv());
    expect(byText("Edit name and description")).toBeFalsy();
    expect(byLabel("Change group photo")).toBeFalsy();
    expect(byLabel("Only admins can send messages")).toBeFalsy();
    expect(byLabel("Members can edit group info")).toBeFalsy();
    expect(byText("Review group activity")).toBeFalsy();
    expect(body()).not.toContain("Admin settings");
  });

  it("a member still gets the personal options", () => {
    groupState.myRole = "member";
    mount(conv());
    for (const label of ["Notifications", "Starred messages", "Search in conversation", "Export chat", "Clear chat", "Report group", "Exit group"]) {
      expect(byText(label), label).toBeTruthy();
    }
  });

  it("a member can edit info (but not admin settings) when the group allows it", () => {
    groupState.myRole = "member";
    mount(conv({ members_can_edit_info: true }));
    expect(byText("Edit name and description")).toBeTruthy();
    expect(byLabel("Change group photo")).toBeTruthy();
    expect(byLabel("Only admins can send messages")).toBeFalsy();
  });

  it("a member cannot add a description when the group doesn't allow editing", () => {
    groupState.myRole = "member";
    mount(conv({ description: null }));
    expect(byText("Add group description")).toBeFalsy();
  });

  it("an admin changing a permission switch sends exactly that change", async () => {
    mount(conv());
    await click(byLabel("Only admins can send messages"));
    expect(spies.updateGroup).toHaveBeenCalledWith({ only_admins_can_send: true });
    await click(byLabel("Members can edit group info"));
    expect(spies.updateGroup).toHaveBeenCalledWith({ members_can_edit_info: true });
  });
});

describe("Members list", () => {
  const open = async (c = conv()) => { mount(c); await click(byText("Group · 4 members")); };

  it("puts you first and marks the owner and admins", async () => {
    await open();
    const rows = all("li").map((li) => li.textContent ?? "");
    expect(rows[0]).toContain("You");
    expect(rows[0]).toContain("Group owner");
    expect(rows.find((r) => r.includes("Carol"))).toContain("Group admin");
    expect(rows.find((r) => r.includes("Bob"))).not.toContain("Group");
  });

  it("searches by name and by @username", async () => {
    await open();
    await click(byLabel("Search members"));
    const input = byLabel("Search members") as HTMLInputElement;
    const field = document.body.querySelector('input[aria-label="Search members"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    await type(field, "bo");
    expect(all("li").map((l) => l.textContent).join(" ")).toContain("Bob");
    expect(all("li").map((l) => l.textContent).join(" ")).not.toContain("Dave");
    await type(field, "@dav");
    expect(all("li").map((l) => l.textContent).join(" ")).toContain("Dave");
    expect(all("li").map((l) => l.textContent).join(" ")).not.toContain("Bob");
    await type(field, "zzz");
    expect(body()).toContain("No members match");
  });

  it("only an admin is offered 'Add members' and 'View member changes'", async () => {
    await open();
    expect(byText("Add members")).toBeTruthy();
    expect(byText("View member changes")).toBeTruthy();
    document.body.innerHTML = "";
    groupState.myRole = "member";
    await open();
    expect(byText("Add members")).toBeFalsy();
    expect(byText("View member changes")).toBeFalsy();
  });

  it("the OWNER can promote a member, edit a tag and remove them", async () => {
    await open();
    await openMenu(byLabel("Actions for Bob"));
    const items = all('[role="menuitem"]').map((i) => i.textContent);
    expect(items).toEqual(expect.arrayContaining(["View profile", "Message Bob", "Make group admin", "Edit member tag", "Remove from group"]));
  });

  it("the owner can dismiss or remove ANOTHER admin", async () => {
    await open();
    await openMenu(byLabel("Actions for Carol"));
    const items = all('[role="menuitem"]').map((i) => i.textContent);
    expect(items).toContain("Dismiss as admin");
    expect(items).toContain("Remove from group");
    expect(items).not.toContain("Make group admin");
  });

  it("a NON-owner admin cannot dismiss or remove the owner or another admin", async () => {
    groupState.members = [member("me", "Me", "admin"), member("carol", "Carol", "admin"), member("erin", "Erin", "admin"), member("bob", "Bob", "member")];
    await open(conv({ created_by: "carol" }));
    for (const who of ["Carol", "Erin"]) {
      document.body.querySelectorAll('[role="menu"]').forEach((m) => m.remove());
      await openMenu(byLabel(`Actions for ${who}`));
      const items = all('[role="menuitem"]').map((i) => i.textContent);
      expect(items, who).not.toContain("Remove from group");
      expect(items, who).not.toContain("Dismiss as admin");
    }
    document.body.querySelectorAll('[role="menu"]').forEach((m) => m.remove());
    await openMenu(byLabel("Actions for Bob"));
    expect(all('[role="menuitem"]').map((i) => i.textContent)).toContain("Remove from group"); // ordinary members: yes
  });

  it("an ordinary member can only view profiles and message people", async () => {
    groupState.myRole = "member";
    await open();
    await openMenu(byLabel("Actions for Bob"));
    expect(all('[role="menuitem"]').map((i) => i.textContent)).toEqual(["View profile", "Message Bob"]);
  });

  it("'Make group admin' calls the role change for that person", async () => {
    await open();
    await openMenu(byLabel("Actions for Bob"));
    await click(byText("Make group admin", '[role="menuitem"]'));
    expect(spies.setRole).toHaveBeenCalledWith({ userId: "bob", role: "admin" });
  });

  it("removing a member asks first, and only then removes them", async () => {
    await open();
    await openMenu(byLabel("Actions for Bob"));
    await click(byText("Remove from group", '[role="menuitem"]'));
    expect(body()).toContain("Remove Bob?");
    expect(spies.removeMember).not.toHaveBeenCalled();
    await click(byText("Remove", 'button'));
    expect(spies.removeMember).toHaveBeenCalledWith("bob");
  });

  it("cancelling the removal does nothing", async () => {
    await open();
    await openMenu(byLabel("Actions for Bob"));
    await click(byText("Remove from group", '[role="menuitem"]'));
    await click(byText("Cancel", 'button'));
    expect(spies.removeMember).not.toHaveBeenCalled();
  });

  it("'Message' starts a conversation with that person", async () => {
    await open();
    await openMenu(byLabel("Actions for Dave"));
    await click(byText("Message Dave", '[role="menuitem"]'));
    expect(h.navigateToMessage).toHaveBeenCalledWith("dave");
  });
});

describe("Clear chat, exit group, mute, report", () => {
  it("clear chat states exactly what it does, and only clears after confirming", async () => {
    mount(conv());
    await click(byText("Clear chat"));
    expect(body()).toContain("from your view only");
    expect(body()).toContain("you stay in the group");
    expect(spies.clearChat).not.toHaveBeenCalled();
    // the confirm button inside the dialog
    const confirm = all('[role="dialog"] button').find((b) => b.textContent === "Clear chat");
    await click(confirm);
    expect(spies.clearChat).toHaveBeenCalledTimes(1);
    expect(onExited).not.toHaveBeenCalled(); // clearing never removes you
  });

  it("exit group warns an admin about the hand-over, then leaves and closes the chat", async () => {
    mount(conv());
    await click(byText("Exit group"));
    expect(body()).toContain("last admin");
    expect(spies.leaveGroup).not.toHaveBeenCalled();
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Exit group"));
    expect(spies.leaveGroup).toHaveBeenCalledTimes(1);
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it("an ordinary member isn't told about admin hand-over", async () => {
    groupState.myRole = "member";
    mount(conv());
    await click(byText("Exit group"));
    expect(body()).not.toContain("last admin");
  });

  it("cancelling exit keeps you in the group", async () => {
    mount(conv());
    await click(byText("Exit group"));
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Cancel"));
    expect(spies.leaveGroup).not.toHaveBeenCalled();
    expect(onExited).not.toHaveBeenCalled();
  });

  it("mute stores an end time ~8 hours away", async () => {
    mount(conv());
    await click(all("button").find((b) => b.textContent?.trim().startsWith("Notifications") && !b.getAttribute("aria-label")));
    const before = Date.now();
    await click(byText("Mute for 8 hours"));
    const stored = spies.setMutedUntil.mock.calls[0][0] as string;
    const delta = new Date(stored).getTime() - before;
    expect(delta).toBeGreaterThan(7.9 * 3600_000);
    expect(delta).toBeLessThan(8.1 * 3600_000);
  });

  it("'always' is stored as infinity, and unmuting stores null", async () => {
    mount(conv());
    await click(all("button").find((b) => b.textContent?.trim().startsWith("Notifications") && !b.getAttribute("aria-label")));
    await click(byText("Mute for always"));
    expect(spies.setMutedUntil).toHaveBeenCalledWith("infinity");
    document.body.innerHTML = "";
    groupState.prefs = { muted_until: "infinity", cleared_at: null };
    mount(conv());
    await click(all("button").find((b) => b.textContent?.trim().startsWith("Notifications") && !b.getAttribute("aria-label")));
    await click(byText("Turn notifications back on"));
    expect(spies.setMutedUntil).toHaveBeenCalledWith(null);
  });

  it("only offers 'turn back on' when actually muted", async () => {
    mount(conv());
    await click(all("button").find((b) => b.textContent?.trim().startsWith("Notifications") && !b.getAttribute("aria-label")));
    expect(byText("Turn notifications back on")).toBeFalsy();
  });

  it("reporting a group files a 'group' report through the existing moderation table", async () => {
    h.insert.mockResolvedValue({ error: null });
    mount(conv());
    await click(byText("Report group"));
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Send report"));
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({
      reporter_id: "me", content_type: "group", content_id: "conv-1", reason: "Spam or scam",
    }));
  });

  it("a failed report shows the reason and does not claim success", async () => {
    h.insert.mockResolvedValue({ error: new Error("You can only report a group you are a member of") });
    mount(conv());
    await click(byText("Report group"));
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Send report"));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You can only report a group you are a member of" }));
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Report sent" }));
  });
});

describe("Other screens", () => {
  it("starred messages: explains when empty, and jumps to a message when picked", async () => {
    mount(conv());
    await click(byText("Starred messages"));
    expect(body()).toContain("No starred messages yet");
    document.body.innerHTML = "";
    groupState.starredMessages = [{ id: "m1", created_at: "2026-10-04T10:00:00Z", sender_id: "bob", content: "remember this", attachment_url: null, attachment_type: null, attachment_name: null, attachment_size: null }];
    mount(conv());
    await click(byText("Starred messages"));
    expect(body()).toContain("remember this");
    await click(all("button").find((b) => b.textContent?.includes("remember this")));
    expect(onJump).toHaveBeenCalledWith("m1");
  });

  it("manage storage shows a clearly-labelled ESTIMATE and a per-kind breakdown", async () => {
    groupState.storage = { usage: [{ kind: "image", items: 3, bytes: 3 * 1024 * 1024 }], largest: [] };
    mount(conv());
    expect(body()).toContain("~3.0 MB");
    await click(byText("Manage storage", 'button'));
    expect(body()).toContain("Estimate");
    expect(body()).toContain("Photos");
    expect(body()).toContain("3.0 MB");
  });

  it("storage only offers deletion for files you sent, within the unsend window", async () => {
    const recent = new Date(Date.now() - 3600_000).toISOString();
    const old = new Date(Date.now() - 3 * 24 * 3600_000).toISOString();
    const f = (id: string, sender: string, at: string, name: string) => ({ id, created_at: at, sender_id: sender, content: "", attachment_url: `c/${sender}/${name}`, attachment_type: "file", attachment_name: name, attachment_size: 5000 });
    groupState.storage = { usage: [{ kind: "file", items: 3, bytes: 15000 }], largest: [f("1", "me", recent, "mine-recent.pdf"), f("2", "me", old, "mine-old.pdf"), f("3", "bob", recent, "bobs.pdf")] };
    mount(conv(), "storage");
    expect(byLabel("Delete mine-recent.pdf for everyone")).toBeTruthy();
    expect(byLabel("Delete mine-old.pdf for everyone")).toBeFalsy();
    expect(byLabel("Delete bobs.pdf for everyone")).toBeFalsy();
    expect(body()).toContain("Too old to delete for everyone");
    expect(body()).toContain("Only the sender can delete this");
  });

  it("activity history describes events in plain language", () => {
    groupState.events = [{ id: "e1", created_at: "2026-10-04T10:00:00Z", actor_id: "me", target_user_id: "bob", event_type: "member_added", metadata: {} }];
    mount(conv(), "activity");
    expect(body()).toContain("Only group admins can see this history");
    expect(body()).toContain("added");
  });

  it("shared media shows the total across media, links and docs", () => {
    groupState.counts = { media: 5, links: 2, docs: 1 };
    mount(conv());
    expect(body()).toContain("8"); // 5 + 2 + 1
    expect(byText("Links (2)")).toBeTruthy();
    expect(byText("Docs (1)")).toBeTruthy();
  });
});
