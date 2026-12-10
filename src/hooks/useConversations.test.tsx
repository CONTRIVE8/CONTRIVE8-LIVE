/**
 * useConversations against an in-memory fake of the database: one row per person, newest first, previews from real activity,
 * direct chats opened through the database's get-or-create (never inserted by the app), and ONE tidy realtime subscription.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, act } from "@/test/renderHook";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  tables: { conversations: [] as Row[], conversation_participants: [] as Row[], messages: [] as Row[], profiles: [] as Row[] },
  rpc: vi.fn(),
  listRpc: vi.fn(),
  inserts: [] as { table: string; rows: unknown }[],
  channels: [] as { name: string; handlers: (() => void)[]; removed: boolean }[],
  participantQueries: 0,
}));

const compare = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
function builder(table: keyof typeof h.tables) {
  let rows = h.tables[table].slice();
  const order: [string, boolean][] = [];
  let lim: number | null = null;
  let head = false;
  if (table === "conversation_participants") h.participantQueries++;
  const run = () => {
    let out = rows.slice();
    for (const [c, asc] of [...order].reverse()) out.sort((a, b) => compare(a[c], b[c]) * (asc ? 1 : -1));
    if (lim !== null) out = out.slice(0, lim);
    if (table === "messages") return out.map((r) => ({ ...r, sender: { id: r.sender_id, full_name: null, username: null, avatar_url: null } }));
    if (table === "conversation_participants") return out.map((r) => ({ ...r, user: h.tables.profiles.find((p) => p.id === r.user_id) ?? null }));
    return out;
  };
  const api: Record<string, unknown> = {
    select: (_s?: string, o?: { head?: boolean }) => { head = !!o?.head; return api; },
    eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), api),
    neq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] !== v)), api),
    gt: (c: string, v: unknown) => ((rows = rows.filter((r) => String(r[c]) > String(v))), api),
    in: (c: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), api),
    order: (c: string, o: { ascending: boolean }) => (order.push([c, o.ascending]), api),
    limit: (n: number) => ((lim = n), api),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(head ? { data: null, count: run().length, error: null } : { data: run(), error: null }).then(res, rej),
  };
  return api;
}

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => builder(t as keyof typeof h.tables),
    channel: (name: string) => {
      const ch = { name, handlers: [] as (() => void)[], removed: false };
      h.channels.push(ch);
      const api = { on: (_t: string, _f: unknown, cb: () => void) => (ch.handlers.push(cb), api), subscribe: () => api, __ch: ch };
      return api;
    },
    removeChannel: (api: { __ch: { removed: boolean } }) => { api.__ch.removed = true; },
    rpc: (name: string, ...a: unknown[]) => (name === "conversation_list" ? h.listRpc(name, ...a) : h.rpc(name, ...a)),
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));

import { useConversations } from "./useMessages";

const profile = (id: string, name: string) => ({ id, full_name: name, username: name.toLowerCase(), avatar_url: null });
const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { ...renderHook(() => useConversations(), { wrapper }), client };
};
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

// Stand-in for the server's conversation_list(): same output shape, built from the fake tables.
// The SQL itself is verified against the real database, not here.
function fakeConversationList() {
  const items = h.tables.conversation_participants
    .filter((m) => m.user_id === "me")
    .map((m) => {
      const conv = h.tables.conversations.find((c) => c.id === m.conversation_id) as Row;
      const msgs = h.tables.messages
        .filter((x) => x.conversation_id === conv.id)
        .sort((a, b) => compare(b.created_at, a.created_at));
      const last = msgs[0];
      return {
        ...conv,
        is_accepted: m.is_accepted,
        participants: h.tables.conversation_participants
          .filter((p) => p.conversation_id === conv.id && p.user_id !== "me")
          .map((p) => h.tables.profiles.find((x) => x.id === p.user_id))
          .filter(Boolean),
        last_message: last ? { ...last, sender: { id: last.sender_id, full_name: null, username: null, avatar_url: null } } : null,
        unread_count: msgs.filter((x) => x.sender_id !== "me" && !x.is_deleted && (!m.last_read_at || String(x.created_at) > String(m.last_read_at))).length,
      };
    });
  return { items, total: items.length, limit: 100, offset: 0, has_more: false };
}

beforeEach(() => {
  h.rpc.mockReset(); h.listRpc.mockReset(); h.listRpc.mockImplementation(async () => ({ data: fakeConversationList(), error: null }));
  h.inserts = []; h.channels = []; h.participantQueries = 0;
  h.tables.profiles = [profile("bz", "BuildZero"), profile("cy", "Cy")];
  h.tables.conversations = [
    { id: "c-bz", created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-05T10:00:00Z", is_group: false, name: null },
    { id: "c-cy", created_at: "2026-10-02T10:00:00Z", updated_at: "2026-10-06T10:00:00Z", is_group: false, name: null },
    { id: "c-new", created_at: "2026-10-07T10:00:00Z", updated_at: "2026-10-07T10:00:00Z", is_group: false, name: null },
  ];
  h.tables.profiles.push(profile("nu", "Newbie"));
  h.tables.conversation_participants = [
    { conversation_id: "c-bz", user_id: "me", is_accepted: true, last_read_at: "2026-10-05T10:00:00Z" },
    { conversation_id: "c-bz", user_id: "bz", is_accepted: true, last_read_at: null },
    { conversation_id: "c-cy", user_id: "me", is_accepted: true, last_read_at: null },
    { conversation_id: "c-cy", user_id: "cy", is_accepted: true, last_read_at: null },
    { conversation_id: "c-new", user_id: "me", is_accepted: true, last_read_at: null },
    { conversation_id: "c-new", user_id: "nu", is_accepted: false, last_read_at: null },
  ];
  h.tables.messages = [
    { id: "m1", conversation_id: "c-bz", sender_id: "me", content: "hello", created_at: "2026-10-05T10:00:00Z", is_deleted: false },
    { id: "m2", conversation_id: "c-bz", sender_id: "me", content: "🎬 Shared a SeedShort", created_at: "2026-10-09T10:00:00Z", is_deleted: false, shared_kind: "short" },
    { id: "m3", conversation_id: "c-cy", sender_id: "cy", content: "ping", created_at: "2026-10-08T10:00:00Z", is_deleted: false },
  ];
});

describe("useConversations - the list", () => {
  it("has one entry per person, newest activity first, with real previews", async () => {
    const { result } = setup();
    await settle();
    const list = result.current.conversations;
    expect(list.map((c) => c.id)).toEqual(["c-bz", "c-cy", "c-new"]); // BuildZero shared at the 9th, Cy wrote on the 8th, Newbie has nothing
    expect(new Set(list.map((c) => c.participants[0]?.id)).size).toBe(list.length);
    expect(list[0].last_message?.content).toBe("🎬 Shared a SeedShort");
    expect(list[2].last_message).toBeUndefined(); // the only chat that is truly empty
    expect(list[1].unread_count).toBe(1);
    expect(list[2].is_accepted).toBe(true);
  });

  it("does not let an old empty record's time outrank a newer message", async () => {
    h.tables.conversations[0].updated_at = "2026-09-01T00:00:00Z";
    h.tables.conversations[2].updated_at = "2026-10-10T00:00:00Z"; // an empty chat touched later still sorts by its creation
    const { result } = setup();
    await settle();
    expect(result.current.conversations[0].id).toBe("c-bz");
  });
});

describe("useConversations - opening a chat", () => {
  it("asks the database for the pair's conversation and never inserts a direct one itself", async () => {
    h.rpc.mockResolvedValue({ data: "c-bz", error: null });
    const { result } = setup();
    await settle();
    let created: { id: string } | undefined;
    await act(async () => { created = await result.current.createConversation.mutateAsync(["bz"]); });
    expect(created).toEqual({ id: "c-bz" });
    expect(h.rpc).toHaveBeenCalledWith("get_or_create_direct_conversation", { _other: "bz" });
  });

  it("two taps at the same moment make one request and get the same chat", async () => {
    let release: (v: unknown) => void = () => {};
    h.rpc.mockImplementation(() => new Promise((r) => { release = r; }));
    const { result } = setup();
    await settle();
    let a: { id: string } | undefined, b: { id: string } | undefined;
    await act(async () => {
      const p1 = result.current.createConversation.mutateAsync(["bz"]);
      const p2 = result.current.createConversation.mutateAsync({ participantIds: ["bz"] });
      await new Promise((r) => setTimeout(r, 20)); // both taps are in flight before the server answers
      release({ data: "c-bz", error: null });
      [a, b] = await Promise.all([p1, p2]);
    });
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(a?.id).toBe("c-bz");
    expect(b?.id).toBe("c-bz");
  });

  it("opening it again later asks again (the server decides, nothing is cached as 'new')", async () => {
    h.rpc.mockResolvedValue({ data: "c-bz", error: null });
    const { result } = setup();
    await settle();
    await act(async () => { await result.current.createConversation.mutateAsync(["bz"]); });
    await act(async () => { await result.current.createConversation.mutateAsync(["bz"]); });
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });

  it("shows the server's reason when the person is not accepting messages", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "This person is not accepting messages from you" } });
    const { result } = setup();
    await settle();
    let err: Error | undefined;
    await act(async () => { await result.current.createConversation.mutateAsync(["bz"]).catch((e: Error) => { err = e; }); });
    expect(err?.message).toContain("not accepting messages");
  });

  it("refuses to open a chat with yourself or with nobody", async () => {
    const { result } = setup();
    await settle();
    const errors: Error[] = [];
    await act(async () => { await result.current.createConversation.mutateAsync(["me"]).catch((e: Error) => { errors.push(e); }); });
    await act(async () => { await result.current.createConversation.mutateAsync([]).catch((e: Error) => { errors.push(e); }); });
    expect(errors).toHaveLength(2);
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe("useConversations - realtime", () => {
  it("subscribes once, cleans up on unmount, and does not leave a second subscription after remount", async () => {
    const first = setup();
    await settle();
    expect(h.channels).toHaveLength(1);
    first.unmount();
    expect(h.channels[0].removed).toBe(true);
    const second = setup();
    await settle();
    expect(h.channels.filter((c) => !c.removed)).toHaveLength(1);
    second.unmount();
    expect(h.channels.every((c) => c.removed)).toBe(true);
  });

  it("a burst of events refreshes the list once, and never adds an entry", async () => {
    const { result } = setup();
    await settle();
    const before = h.listRpc.mock.calls.length;
    h.tables.messages.push({ id: "m9", conversation_id: "c-cy", sender_id: "cy", content: "second", created_at: "2026-10-11T10:00:00Z", is_deleted: false });
    await act(async () => { h.channels[0].handlers.forEach((cb) => { for (let i = 0; i < 5; i++) cb(); }); await new Promise((r) => setTimeout(r, 400)); });
    // the whole burst triggers exactly one conversation_list call
    expect(h.listRpc.mock.calls.length - before).toBe(1);
    expect(result.current.conversations).toHaveLength(3);
    expect(result.current.conversations[0].id).toBe("c-cy"); // the new message moved it to the top
    expect(result.current.conversations[0].unread_count).toBe(2);
  });
});
