/**
 * Render tests for the Messages page, with the data hooks mocked. These mount
 * the REAL page (so a broken edit - a hook-order bug, an undefined variable, a
 * mis-wired handler - fails here) and assert the behaviours the messaging
 * upgrade promises.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act, StrictMode } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/test/renderHook"; // enables act()
import type { PendingAttachment } from "@/hooks/useAttachmentComposer";

// jsdom lacks these, and Radix's ScrollArea / scrollIntoView need them.
(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView = vi.fn();
(HTMLElement.prototype as unknown as { hasPointerCapture?: () => boolean }).hasPointerCapture ??= () => false;

const t = vi.hoisted(() => ({
  toast: vi.fn(),
  sendMutateAsync: vi.fn(),
  loadOlder: vi.fn(),
  markRead: vi.fn(),
  deleteMutateAsync: vi.fn(),
  createMutateAsync: vi.fn(),
  refetchConversations: vi.fn(),
  conversationsError: null as unknown,
  conversations: [] as Record<string, unknown>[],
  messageState: { messages: [] as Record<string, unknown>[], hasMore: false, reads: [] as { user_id: string; last_read_at: string | null }[], isLoadingOlder: false },
  composer: {
    pending: null as PendingAttachment | null,
    select: vi.fn(),
    remove: vi.fn(),
    sendWith: vi.fn(),
  },
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: t.toast }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/useSearch", () => ({
  useSearch: () => ({ searchUsers: vi.fn(), users: [], isSearching: false }),
}));
vi.mock("@/hooks/useAttachmentComposer", () => ({ useAttachmentComposer: () => t.composer }));
vi.mock("@/hooks/useAttachmentUrl", () => ({
  useAttachmentUrl: () => ({ data: "https://signed.example/pic.png?token=1", isLoading: false, isError: false, refetch: vi.fn(), isFetching: false }),
}));
vi.mock("@/hooks/useMessages", () => ({
  UNSEND_WINDOW_MS: 24 * 60 * 60 * 1000,
  useConversations: () => ({
    conversations: t.conversations,
    isLoading: false,
    error: t.conversationsError,
    refetch: t.refetchConversations,
    createConversation: { mutateAsync: t.createMutateAsync, isPending: false },
    acceptConversation: { mutate: vi.fn() },
    leaveConversation: { mutate: vi.fn(), mutateAsync: vi.fn() },
  }),
  useMessages: () => ({
    messages: t.messageState.messages,
    hasMore: t.messageState.hasMore,
    isLoadingOlder: t.messageState.isLoadingOlder,
    loadOlder: t.loadOlder,
    jumpToMessage: vi.fn(async () => true),
    reads: t.messageState.reads,
    isLoading: false,
    sendMessage: { mutateAsync: t.sendMutateAsync, isPending: false },
    markMessagesAsRead: { mutate: t.markRead },
    toggleReaction: { mutate: vi.fn() },
    deleteMessage: { mutateAsync: t.deleteMutateAsync, isPending: false },
    deleteMessageForMe: { mutateAsync: vi.fn(), isPending: false },
  }),
  useForwardMessage: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/useGroup", async () => (await import("@/test/mockUseGroup")).useGroupModule);

import { groupState, resetGroupMocks } from "@/test/mockUseGroup";
import Messages from "./Messages";

const now = new Date();
const iso = (minsAgo: number) => new Date(now.getTime() - minsAgo * 60_000).toISOString();

const baseMsg = (over: Record<string, unknown>) => ({
  conversation_id: "conv-1",
  content: "",
  attachment_url: null,
  attachment_type: null,
  attachment_name: null,
  attachment_size: null,
  attachment_mime: null,
  is_read: false,
  is_deleted: false,
  reply_to_id: null,
  reply_to: null,
  forwarded_from_sender_id: null,
  reactions: [],
  sender: { id: "bob", full_name: "Bob", avatar_url: null },
  ...over,
});

const conversation = (over: Record<string, unknown> = {}) => ({
  id: "conv-1",
  created_at: iso(500),
  updated_at: iso(1),
  is_group: false,
  name: null,
  avatar_url: null,
  created_by: "me",
  description: null,
  only_admins_can_send: false,
  members_can_edit_info: false,
  is_accepted: true,
  unread_count: 0,
  participants: [{ id: "bob", full_name: "Bob", username: "bob", avatar_url: null }],
  last_message: undefined,
  ...over,
});

let root: Root;
let container: HTMLDivElement;
function mount(entry?: { startConversationWith: string }, strict = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const tree = (
    <MemoryRouter initialEntries={entry ? [{ pathname: "/dashboard/messages", state: entry }] : ["/dashboard/messages"]}>
      <Messages />
    </MemoryRouter>
  );
  act(() => root.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
}
const text = () => container.textContent ?? "";
const click = (el: Element | null) => act(() => (el as HTMLElement).click());

function typeInto(el: HTMLTextAreaElement, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function pressEnter(el: Element, shiftKey = false) {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true, cancelable: true }));
  });
}

// a mounted page listens on window/document: unmount it so one test never reacts to another test's events
afterEach(() => { try { act(() => root?.unmount()); } catch { /* already unmounted */ } });

beforeEach(() => {
  vi.clearAllMocks();
  resetGroupMocks();
  document.body.innerHTML = "";
  t.conversations = [conversation()];
  t.conversationsError = null;
  t.createMutateAsync.mockResolvedValue({ id: "conv-1" });
  t.messageState = { messages: [], hasMore: false, reads: [], isLoadingOlder: false };
  t.composer.pending = null;
  t.composer.select.mockReturnValue(null);
  t.sendMutateAsync.mockResolvedValue({});
  t.loadOlder.mockResolvedValue(undefined);
});

describe("Messages page", () => {
  it("mounts with an empty conversation without crashing", () => {
    mount();
    expect(container.querySelector("textarea")).not.toBeNull();
    expect(text()).toContain("Bob");
  });

  it("describes an attachment-only last message in the conversation list", () => {
    t.conversations = [conversation({ last_message: baseMsg({ id: "m", sender_id: "bob", created_at: iso(2), attachment_type: "image", attachment_url: "x" }) })];
    mount();
    expect(text()).toContain("Photo");
  });

  it("shows a day separator, text messages, and an attachment from the signed URL", () => {
    t.messageState.messages = [
      baseMsg({ id: "1", sender_id: "bob", created_at: iso(20), content: "hello there" }),
      baseMsg({ id: "2", sender_id: "bob", created_at: iso(10), content: "", attachment_url: "conv-1/bob/x-pic.png", attachment_type: "image", attachment_name: "pic.png", attachment_size: 5000 }),
    ];
    mount();
    expect(container.querySelector('[role="separator"]')?.getAttribute("aria-label")).toBe("Today");
    expect(text()).toContain("hello there");
    const img = container.querySelector('img[alt="pic.png"]');
    expect(img?.getAttribute("src")).toBe("https://signed.example/pic.png?token=1");
  });

  it("does not render an empty text paragraph for attachment-only messages", () => {
    t.messageState.messages = [
      baseMsg({ id: "2", sender_id: "bob", created_at: iso(10), attachment_url: "conv-1/bob/x.png", attachment_type: "image", attachment_name: "x.png" }),
    ];
    mount();
    // message text is rendered in <p class="whitespace-pre-wrap">; there must be none
    expect(container.querySelectorAll("p.whitespace-pre-wrap").length).toBe(0);
    expect(container.querySelector('img[alt="x.png"]')).not.toBeNull(); // ...but the attachment IS shown
  });

  it("control: a message WITH a caption renders both the attachment and the text", () => {
    t.messageState.messages = [
      baseMsg({ id: "2", sender_id: "bob", created_at: iso(10), content: "look at this", attachment_url: "conv-1/bob/x.png", attachment_type: "image", attachment_name: "x.png" }),
    ];
    mount();
    expect(container.querySelectorAll("p.whitespace-pre-wrap").length).toBe(1);
    expect(text()).toContain("look at this");
    expect(container.querySelector('img[alt="x.png"]')).not.toBeNull();
  });

  it("shows 'This message was deleted' for an unsent message and no attachment", () => {
    t.messageState.messages = [
      baseMsg({ id: "3", sender_id: "bob", created_at: iso(5), is_deleted: true, attachment_url: null, attachment_type: null }),
    ];
    mount();
    expect(text()).toContain("This message was deleted");
    expect(container.querySelector("img")).toBeNull();
  });

  describe("read receipts on my own messages", () => {
    const mine = baseMsg({ id: "9", sender_id: "me", created_at: iso(30), content: "did you see this?", sender: { id: "me", full_name: "Me", avatar_url: null } });

    it("shows a single tick (sent) when the other person has not read it", () => {
      t.messageState.messages = [mine];
      t.messageState.reads = [{ user_id: "me", last_read_at: null }, { user_id: "bob", last_read_at: null }];
      mount();
      expect(container.querySelector('[aria-label="Sent"]')).not.toBeNull();
      expect(container.querySelector('[aria-label="Seen"]')).toBeNull();
    });

    it("shows 'Seen' once their read cursor passes the message", () => {
      t.messageState.messages = [mine];
      t.messageState.reads = [{ user_id: "me", last_read_at: null }, { user_id: "bob", last_read_at: iso(1) }];
      mount();
      expect(container.querySelector('[aria-label="Seen"]')).not.toBeNull();
    });

    it("in a group, says exactly who has seen it", () => {
      t.conversations = [conversation({
        is_group: true, name: "Team",
        participants: [
          { id: "bob", full_name: "Bob", username: "bob", avatar_url: null },
          { id: "carol", full_name: "Carol", username: "carol", avatar_url: null },
        ],
      })];
      t.messageState.messages = [mine];
      t.messageState.reads = [
        { user_id: "me", last_read_at: null },
        { user_id: "bob", last_read_at: iso(1) },
        { user_id: "carol", last_read_at: null },
      ];
      mount();
      expect(container.querySelector('[aria-label="Seen by Bob"]')).not.toBeNull();
      expect(container.querySelector('[aria-label="Seen by everyone"]')).toBeNull();
    });

    it("never shows ticks on someone else's message", () => {
      t.messageState.messages = [baseMsg({ id: "4", sender_id: "bob", created_at: iso(5), content: "hi" })];
      mount();
      expect(container.querySelector('[aria-label="Sent"]')).toBeNull();
      expect(container.querySelector('[aria-label="Seen"]')).toBeNull();
    });
  });

  describe("history pagination", () => {
    it("offers 'Load earlier messages' only when there is more, and loads on click", async () => {
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "recent" })];
      t.messageState.hasMore = true;
      mount();
      const btn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Load earlier messages"));
      expect(btn).toBeTruthy();
      await act(async () => btn!.click());
      expect(t.loadOlder).toHaveBeenCalledTimes(1);
    });

    it("hides the control when everything is loaded", () => {
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "recent" })];
      t.messageState.hasMore = false;
      mount();
      expect(text()).not.toContain("Load earlier messages");
    });

    it("tells the user when loading older messages fails, instead of failing silently", async () => {
      t.loadOlder.mockRejectedValue(new Error("network down"));
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "recent" })];
      t.messageState.hasMore = true;
      mount();
      const btn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("Load earlier messages"));
      await act(async () => btn!.click());
      expect(t.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "network down" }));
    });
  });

  describe("composer", () => {
    const textarea = () => container.querySelector("textarea") as HTMLTextAreaElement;

    it("Enter sends the message", async () => {
      mount();
      typeInto(textarea(), "hello bob");
      await act(async () => pressEnter(textarea()));
      expect(t.sendMutateAsync).toHaveBeenCalledWith({ content: "hello bob", replyToId: null });
    });

    it("Shift+Enter does NOT send (it makes a new line)", async () => {
      mount();
      typeInto(textarea(), "line one");
      await act(async () => pressEnter(textarea(), true));
      expect(t.sendMutateAsync).not.toHaveBeenCalled();
    });

    it("does not send an empty or whitespace-only message", async () => {
      mount();
      typeInto(textarea(), "   ");
      await act(async () => pressEnter(textarea()));
      expect(t.sendMutateAsync).not.toHaveBeenCalled();
    });

    it("mashing Enter sends exactly ONE message while the first is in flight", async () => {
      let release!: () => void;
      t.sendMutateAsync.mockImplementation(() => new Promise<void>((res) => (release = res)));
      mount();
      typeInto(textarea(), "once only");
      await act(async () => {
        pressEnter(textarea());
        pressEnter(textarea());
        pressEnter(textarea());
      });
      expect(t.sendMutateAsync).toHaveBeenCalledTimes(1);
      await act(async () => release());
    });

    it("keeps the draft and shows an error when sending fails", async () => {
      t.sendMutateAsync.mockRejectedValue(new Error("offline"));
      mount();
      typeInto(textarea(), "important draft");
      await act(async () => pressEnter(textarea()));
      expect(t.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "offline" }));
      expect(textarea().value).toBe("important draft");
    });

    it("clears the box after a successful send", async () => {
      mount();
      typeInto(textarea(), "sent ok");
      await act(async () => pressEnter(textarea()));
      expect(textarea().value).toBe("");
    });

    it("shows a rejected attachment's reason and stages nothing", () => {
      t.composer.select.mockReturnValue("This file type isn't supported.");
      mount();
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      const file = new File(["x"], "virus.exe", { type: "application/x-msdownload" });
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      act(() => void input.dispatchEvent(new Event("change", { bubbles: true })));
      expect(t.composer.select).toHaveBeenCalledWith(file);
      expect(t.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "This file type isn't supported." }));
    });

    it("the attach button opens the file chooser, and the input only accepts allowed types", () => {
      mount();
      const input = container.querySelector('input[type="file"]') as HTMLInputElement;
      const clickSpy = vi.spyOn(input, "click");
      const attach = container.querySelector('button[aria-label^="Attach"]') as HTMLButtonElement;
      click(attach);
      expect(clickSpy).toHaveBeenCalled();
      const accept = input.getAttribute("accept") ?? "";
      expect(accept).toContain("image/png");
      expect(accept).toContain("application/pdf");
      expect(accept).not.toContain("svg");
      expect(accept).not.toContain("exe");
    });

    it("shows the staged attachment with its name, and sending it goes through the upload flow", async () => {
      t.composer.pending = {
        file: new File(["x"], "report.pdf", { type: "application/pdf" }),
        kind: "file", previewUrl: null, status: "ready", progress: 0, error: null,
      };
      t.composer.sendWith.mockImplementation(async (send: (a: unknown) => Promise<void>) => {
        await send({ path: "conv-1/me/u-report.pdf", name: "report.pdf", size: 1, mime: "application/pdf", kind: "file" });
        return "sent";
      });
      mount();
      expect(text()).toContain("report.pdf");

      const sendBtn = container.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
      expect(sendBtn).not.toBeNull(); // visible with an attachment even when the text box is empty
      await act(async () => sendBtn.click());

      expect(t.composer.sendWith).toHaveBeenCalledTimes(1);
      expect(t.sendMutateAsync).toHaveBeenCalledWith({
        content: "",
        replyToId: null,
        attachment: { path: "conv-1/me/u-report.pdf", name: "report.pdf", size: 1, mime: "application/pdf", kind: "file" },
      });
    });

    it("disables Send and Attach while an upload is in progress, and shows its progress", () => {
      t.composer.pending = {
        file: new File(["x"], "big.mp4", { type: "video/mp4" }),
        kind: "video", previewUrl: "blob:p", status: "uploading", progress: 0.42, error: null,
      };
      mount();
      expect((container.querySelector('button[aria-label="Send message"]') as HTMLButtonElement).disabled).toBe(true);
      expect((container.querySelector('button[aria-label^="Attach"]') as HTMLButtonElement).disabled).toBe(true);
      expect(text()).toContain("42%");
      expect(container.querySelector('button[aria-label="Cancel upload"]')).not.toBeNull();
    });

    it("shows the failure reason with Retry and Remove when an upload failed", () => {
      t.composer.pending = {
        file: new File(["x"], "doc.pdf", { type: "application/pdf" }),
        kind: "file", previewUrl: null, status: "error", progress: 0, error: "Network error - check your connection and try again.",
      };
      mount();
      expect(text()).toContain("Network error");
      expect(text()).toContain("Retry");
      click(container.querySelector('button[aria-label="Remove attachment"]'));
      expect(t.composer.remove).toHaveBeenCalledTimes(1);
    });
  });

  describe("read tracking", () => {
    it("marks the conversation read when open and there are incoming messages", () => {
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "hi" })];
      mount();
      expect(t.markRead).toHaveBeenCalled();
    });

    it("does NOT mark read when the only messages are mine", () => {
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "me", created_at: iso(5), content: "hi", sender: { id: "me", full_name: "Me", avatar_url: null } })];
      mount();
      expect(t.markRead).not.toHaveBeenCalled();
    });

    it("marks up to the newest incoming message that was shown (so one arriving mid-request stays unread)", () => {
      t.messageState.messages = [
        baseMsg({ id: "1", sender_id: "bob", created_at: iso(9), content: "first" }),
        baseMsg({ id: "2", sender_id: "bob", created_at: iso(5), content: "newest" }),
        baseMsg({ id: "3", sender_id: "me", created_at: iso(1), content: "mine", sender: { id: "me", full_name: "Me", avatar_url: null } }),
      ];
      mount();
      expect(t.markRead).toHaveBeenCalledWith({ upTo: iso(5) });
    });

    it("does NOT mark read when the person has scrolled up and is not looking at the newest messages", () => {
      const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
      Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return this.hasAttribute("data-radix-scroll-area-viewport") ? 3000 : 0; } });
      try {
        t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "hi" })];
        mount();
        expect(t.markRead).not.toHaveBeenCalled();
      } finally { if (desc) Object.defineProperty(HTMLElement.prototype, "scrollHeight", desc); else delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight; }
    });

    it("does NOT mark read while the tab is hidden", () => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      try {
        t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "hi" })];
        mount();
        expect(t.markRead).not.toHaveBeenCalled();
      } finally { Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true }); }
    });

    it("coming back to the tab is not enough: it waits for a real interaction, then marks read", () => {
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "hi" })];
      mount();
      expect(t.markRead).toHaveBeenCalledTimes(1);
      t.markRead.mockClear();
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });   // tab hidden then shown again
      expect(t.markRead).not.toHaveBeenCalled();
      act(() => { window.dispatchEvent(new Event("pointerdown")); });          // the person clicks / types / scrolls
      expect(t.markRead).toHaveBeenCalledTimes(1);
    });

    it("opening the Messages page with no conversation selected reads nothing", () => {
      t.messageState.messages = [];
      mount();
      expect(t.markRead).not.toHaveBeenCalled();
    });

    it("does NOT mark a message REQUEST read (the banner promises they won't know you've seen it)", () => {
      t.conversations = [conversation({ is_accepted: false })];
      t.messageState.messages = [baseMsg({ id: "1", sender_id: "bob", created_at: iso(5), content: "hi" })];
      mount();
      expect(t.markRead).not.toHaveBeenCalled();
    });
  });

  describe("group chats", () => {
    const group = (over: Record<string, unknown> = {}) =>
      conversation({
        is_group: true, name: "Founders", description: "We build things",
        participants: [
          { id: "bob", full_name: "Bob", username: "bob", avatar_url: null },
          { id: "carol", full_name: "Carol", username: "carol", avatar_url: null },
        ],
        ...over,
      });
    const groupMember = (id: string, name: string, role: "admin" | "member") =>
      ({ user_id: id, role, member_tag: null, joined_at: "", profile: { id, full_name: name, username: name.toLowerCase(), avatar_url: null } });

    it("the group header shows the description and opens Group Info when clicked", () => {
      t.conversations = [group()];
      groupState.members = [groupMember("me", "Me", "admin"), groupMember("bob", "Bob", "member"), groupMember("carol", "Carol", "member")];
      groupState.myRole = "admin";
      mount();
      const header = container.querySelector('button[aria-label^="Open group info"]') as HTMLButtonElement;
      expect(header).not.toBeNull();
      expect(header.textContent).toContain("We build things");
      click(header);
      expect(text()).toContain("Group info");
      expect(text()).toContain("Group · 3 members");
      expect(container.querySelector("textarea")).toBeNull(); // the chat is replaced by the panel
    });

    it("falls back to the member count when there is no description", () => {
      t.conversations = [group({ description: null })];
      mount();
      expect((container.querySelector('button[aria-label^="Open group info"]') as HTMLElement).textContent).toContain("3 members");
    });

    it("an ordinary member cannot type when posting is restricted to admins", () => {
      t.conversations = [group({ only_admins_can_send: true })];
      groupState.myRole = "member";
      mount();
      expect(container.querySelector("textarea")).toBeNull();
      expect(container.querySelector('[role="status"]')?.textContent).toContain("Only admins can send messages");
    });

    it("an admin can still type when posting is restricted", () => {
      t.conversations = [group({ only_admins_can_send: true })];
      groupState.myRole = "admin";
      mount();
      expect(container.querySelector("textarea")).not.toBeNull();
    });

    it("everyone can type when posting is open", () => {
      t.conversations = [group({ only_admins_can_send: false })];
      groupState.myRole = "member";
      mount();
      expect(container.querySelector("textarea")).not.toBeNull();
    });

    it("a 1:1 chat has no group menu and is never affected by group posting rules", () => {
      t.conversations = [conversation({ only_admins_can_send: true })]; // flag is meaningless outside groups
      groupState.myRole = "member";
      mount();
      expect(container.querySelector('button[aria-label="Group actions"]')).toBeNull();
      expect(container.querySelector('button[aria-label^="Open group info"]')).toBeNull();
      expect(container.querySelector("textarea")).not.toBeNull();
    });

    it("the group header menu is present for groups", () => {
      t.conversations = [group()];
      mount();
      expect(container.querySelector('button[aria-label="Group actions"]')).not.toBeNull();
    });
  });
});

describe("Messages page - one entry per conversation", () => {
  const rowText = () => Array.from(container.querySelectorAll('[role="button"][tabindex="0"]')).map((r) => r.textContent ?? "");
  const tab = (label: RegExp) => Array.from(container.querySelectorAll("button")).find((b) => label.test(b.textContent ?? "")) ?? null;

  it("shows a person once, with the SeedShort preview, never 'No messages yet' for a chat that has content", () => {
    t.conversations = [
      conversation({ id: "c-bz", participants: [{ id: "bz", full_name: "BuildZero", username: "buildzero", avatar_url: null }],
        last_message: baseMsg({ id: "m", conversation_id: "c-bz", sender_id: "me", created_at: iso(3), content: "🎬 Shared a SeedShort" }) }),
      conversation({ id: "c-cy", participants: [{ id: "cy", full_name: "Cy Cee", username: "cy", avatar_url: null }] }),
    ];
    mount();
    const rows = rowText();
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.includes("BuildZero"))).toHaveLength(1);
    expect(rows.find((r) => r.includes("BuildZero"))).toContain("Shared a SeedShort");
    expect(rows.find((r) => r.includes("BuildZero"))).not.toContain("No messages yet");
    expect(rows.find((r) => r.includes("Cy Cee"))).toContain("No messages yet"); // only the chat that is truly empty
  });

  it("says 'Sent a message' when a message exists but has nothing to show", () => {
    t.conversations = [conversation({ last_message: baseMsg({ id: "m", sender_id: "bob", created_at: iso(2), content: "", attachment_type: "audio" }) })];
    mount();
    expect(rowText()).toHaveLength(1);
    expect(rowText()[0]).toContain("Sent a message");
    expect(rowText()[0]).not.toContain("No messages yet");
  });

  it("All, Unread and Requests each show the right chats, without repeats", () => {
    t.conversations = [
      conversation({ id: "c1", unread_count: 2, participants: [{ id: "u1", full_name: "Una Unread", username: "una", avatar_url: null }] }),
      conversation({ id: "c2", participants: [{ id: "u2", full_name: "Rea Read", username: "rea", avatar_url: null }] }),
      conversation({ id: "c3", is_accepted: false, unread_count: 1, participants: [{ id: "u3", full_name: "Req Uest", username: "req", avatar_url: null }] }),
    ];
    mount();
    expect(rowText()).toHaveLength(2); // the request is not in All
    expect(rowText()[0]).toContain("Una Unread");
    expect(rowText()[1]).toContain("Rea Read");
    click(tab(/^Unread/));
    expect(rowText()).toHaveLength(1);
    expect(rowText()[0]).toContain("Una Unread");
    click(tab(/^Requests/));
    expect(rowText()).toHaveLength(1);
    expect(rowText()[0]).toContain("Req Uest");
    click(tab(/^All/));
    expect(rowText()).toHaveLength(2);
  });

  it("search returns one result per matching person", () => {
    t.conversations = [
      conversation({ id: "c1", participants: [{ id: "bz", full_name: "BuildZero", username: "buildzero", avatar_url: null }] }),
      conversation({ id: "c2", participants: [{ id: "cy", full_name: "Cy Cee", username: "cy", avatar_url: null }] }),
    ];
    mount();
    const input = container.querySelector('input[placeholder="Search..."]') as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "build");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(rowText()).toHaveLength(1);
    expect(rowText()[0]).toContain("BuildZero");
  });

  it("opening a chat from a profile asks for the conversation once, even when the effect runs twice", async () => {
    t.conversations = [conversation({ id: "conv-1" })];
    mount({ startConversationWith: "bob" }, true);
    await act(async () => { await Promise.resolve(); });
    expect(t.createMutateAsync).toHaveBeenCalledTimes(1);
    expect(t.createMutateAsync).toHaveBeenCalledWith(["bob"]);
  });

  it("shows a retry when the list cannot be loaded, and retries", () => {
    t.conversations = [];
    t.conversationsError = new Error("network");
    mount();
    expect(text()).toContain("Couldn't load your conversations");
    click(Array.from(container.querySelectorAll("button")).find((b) => /Try again/.test(b.textContent ?? "")) ?? null);
    expect(t.refetchConversations).toHaveBeenCalledTimes(1);
  });
});
