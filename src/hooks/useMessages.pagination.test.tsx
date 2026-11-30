/**
 * Behaviour of useMessages' windowed history against an in-memory fake of the
 * database. This is the logic where chat apps classically drop or duplicate
 * messages, so it is tested hard, including identical timestamps.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, act } from "@/test/renderHook";

// ---------- in-memory fake of the bits of PostgREST/Supabase the hook uses ----------
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: { messages: [] as Row[], message_reactions: [] as Row[], profiles: [] as Row[], conversation_participants: [] as Row[] },
}));

/** Split "a,and(b,c),d" on top-level commas only. */
function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
function cond(expr: string): (r: Row) => boolean {
  if (expr.startsWith("and(")) {
    const parts = splitTop(expr.slice(4, -1)).map(cond);
    return (r) => parts.every((p) => p(r));
  }
  const [col, op, ...rest] = expr.split(".");
  const val = rest.join(".");
  const ops: Record<string, (a: string, b: string) => boolean> = {
    lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b, eq: (a, b) => a === b,
  };
  return (r) => ops[op](String(r[col]), val);
}

interface QueryResult { data: Row[]; error: null }
interface Builder {
  select: () => Builder;
  eq: (c: string, v: unknown) => Builder;
  neq: (c: string, v: unknown) => Builder;
  in: (c: string, vs: unknown[]) => Builder;
  or: (f: string) => Builder;
  order: (c: string, o: { ascending: boolean }) => Builder;
  limit: (n: number) => Builder;
  maybeSingle: () => Promise<{ data: Row | null; error: null }>;
  then: (res?: (v: QueryResult) => unknown, rej?: (e: unknown) => unknown) => Promise<unknown>;
}

const compare = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

function builder(table: keyof typeof db.tables): Builder {
  let rows = db.tables[table].slice();
  const order: [string, boolean][] = [];
  let lim: number | null = null;
  const run = () => {
    let out = rows.slice();
    for (const [col, asc] of [...order].reverse()) {
      out.sort((a, b) => compare(a[col], b[col]) * (asc ? 1 : -1));
    }
    // JS sort is stable, so applying keys last-to-first yields a multi-key order.
    if (lim !== null) out = out.slice(0, lim);
    return out.map((r) => (table === "messages" ? { ...r, sender: { id: r.sender_id, full_name: `User ${r.sender_id}`, username: null, avatar_url: null } } : r));
  };
  const api: Builder = {
    select: () => api,
    eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), api),
    neq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] !== v)), api),
    in: (c: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[c]))), api),
    or: (f: string) => { const parts = splitTop(f).map(cond); rows = rows.filter((r) => parts.some((p) => p(r))); return api; },
    order: (c: string, o: { ascending: boolean }) => (order.push([c, o.ascending]), api),
    limit: (n: number) => ((lim = n), api),
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (res, rej) => Promise.resolve<QueryResult>({ data: run(), error: null }).then(res, rej),
  };
  return api;
}

interface Channel { on: () => Channel; subscribe: () => Channel }

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (t: string) => builder(t as keyof typeof db.tables),
    channel: () => { const c: Channel = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => {},
    rpc: vi.fn(async () => ({ error: null })),
    storage: { from: () => ({ remove: vi.fn(async () => ({})) }) },
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));

import { useMessages } from "./useMessages";

// ---------- test data ----------
const CONV = "conv-A";
/** 100 messages; every group of 4 shares ONE timestamp (like a batch insert). */
function seed(n: number, conv = CONV, startIndex = 1): Row[] {
  return Array.from({ length: n }, (_, i) => {
    const k = startIndex + i;
    const sec = String(Math.floor(k / 4)).padStart(4, "0"); // 4 messages per second
    return {
      id: `id-${String(k).padStart(4, "0")}`,
      conversation_id: conv,
      sender_id: k % 2 ? "bob" : "me",
      content: `message ${k}`,
      created_at: `2026-10-04T10:${sec.slice(0, 2)}:${sec.slice(2)}.123456+00:00`,
      is_deleted: false, reply_to_id: null, forwarded_from_sender_id: null, attachment_url: null,
    };
  });
}
const ids = (m: { id: string }[]) => m.map((x) => x.id);
const expectedIds = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `id-${String(from + i).padStart(4, "0")}`);

function setup(conversationId: string | null = CONV) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const hook = renderHook(({ id }: { id: string | null }) => useMessages(id), { initialProps: { id: conversationId }, wrapper });
  return { ...hook, client };
}
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); };

beforeEach(() => {
  db.tables.messages = seed(100);
  db.tables.message_reactions = [];
  db.tables.profiles = [];
  db.tables.conversation_participants = [];
});

describe("useMessages - windowed history", () => {
  it("opens with only the newest page, oldest-first, and knows there is more", async () => {
    const { result } = setup();
    await settle();
    expect(ids(result.current.messages)).toEqual(expectedIds(71, 100)); // newest 30, ascending
    expect(result.current.hasMore).toBe(true);
  });

  it("loading older pages walks all the way back with NO gaps and NO duplicates", async () => {
    const { result } = setup();
    await settle();
    for (let i = 0; i < 3; i++) {
      await act(async () => { await result.current.loadOlder(); });
      await settle();
    }
    const all = ids(result.current.messages);
    expect(all).toEqual(expectedIds(1, 100)); // every message, once, in order
    expect(new Set(all).size).toBe(100);
    expect(result.current.hasMore).toBe(false);
  });

  it("stops cleanly when there is nothing older (extra calls are harmless)", async () => {
    const { result } = setup();
    await settle();
    for (let i = 0; i < 6; i++) { await act(async () => { await result.current.loadOlder(); }); await settle(); }
    expect(ids(result.current.messages)).toEqual(expectedIds(1, 100));
    expect(result.current.hasMore).toBe(false);
  });

  it("a new message appears at the end WITHOUT disturbing what's already loaded", async () => {
    const { result } = setup();
    await settle();
    await act(async () => { await result.current.loadOlder(); });
    await settle();
    expect(result.current.messages.length).toBe(60);

    db.tables.messages.push(...seed(1, CONV, 101));
    await act(async () => { await result.current.refetch(); });
    await settle();
    expect(ids(result.current.messages)).toEqual(expectedIds(41, 101));
  });

  it("MORE than a page of new messages while you're reading opens no gap", async () => {
    const { result } = setup();
    await settle();
    expect(result.current.messages.length).toBe(30);

    db.tables.messages.push(...seed(45, CONV, 101)); // 45 new > one page of 30
    await act(async () => { await result.current.refetch(); });
    await settle();
    // all 30 originally shown AND all 45 new ones are present, contiguous
    expect(ids(result.current.messages)).toEqual(expectedIds(71, 145));
  });

  it("jumpToMessage widens the window to include a far-back message", async () => {
    const { result } = setup();
    await settle();
    expect(ids(result.current.messages)).not.toContain("id-0005");
    let found = false;
    await act(async () => { found = await result.current.jumpToMessage("id-0005"); });
    await settle();
    expect(found).toBe(true);
    expect(ids(result.current.messages)).toContain("id-0005");
    expect(ids(result.current.messages)).toEqual(expectedIds(5, 100)); // contiguous from the target onward
  });

  it("jumpToMessage reports false for a message that doesn't exist or isn't visible", async () => {
    const { result } = setup();
    await settle();
    let found = true;
    await act(async () => { found = await result.current.jumpToMessage("id-9999"); });
    expect(found).toBe(false);
    expect(result.current.messages.length).toBe(30); // window untouched
  });

  it("jumpToMessage is a no-op (true) for a message already on screen", async () => {
    const { result } = setup();
    await settle();
    let found = false;
    await act(async () => { found = await result.current.jumpToMessage("id-0090"); });
    expect(found).toBe(true);
    expect(result.current.messages.length).toBe(30);
  });

  it("resolves a reply to a message far OUTSIDE the loaded window", async () => {
    db.tables.messages[99].reply_to_id = "id-0002"; // newest message replies to a very old one
    const { result } = setup();
    await settle();
    const newest = result.current.messages[result.current.messages.length - 1];
    expect(ids(result.current.messages)).not.toContain("id-0002"); // not loaded...
    expect(newest.reply_to).toMatchObject({ id: "id-0002", content: "message 2" }); // ...but still quoted
  });

  it("a reply to a message the user can't see quotes nothing rather than crashing", async () => {
    db.tables.messages = db.tables.messages.filter((m) => m.id !== "id-0002"); // hidden from this user
    db.tables.messages[98].reply_to_id = "id-0002";
    const { result } = setup();
    await settle();
    const withReply = result.current.messages.find((m) => m.reply_to_id === "id-0002")!;
    expect(withReply.reply_to).toBeNull();
  });

  it("switching conversation starts that conversation at ITS newest page (cursor is reset)", async () => {
    db.tables.messages.push(...seed(50, "conv-B", 1000));
    const { result, rerender } = setup(CONV);
    await settle();
    await act(async () => { await result.current.loadOlder(); });
    await settle();
    expect(result.current.messages.length).toBe(60);

    rerender({ id: "conv-B" });
    await settle();
    expect(result.current.messages.every((m) => m.conversation_id === "conv-B")).toBe(true);
    expect(result.current.messages.length).toBe(30);
    expect(ids(result.current.messages)).toEqual(expectedIds(1020, 1049));
  });

  it("a short conversation loads fully and reports nothing more to load", async () => {
    db.tables.messages = seed(7);
    const { result } = setup();
    await settle();
    expect(result.current.messages.length).toBe(7);
    expect(result.current.hasMore).toBe(false);
  });

  it("an empty conversation yields no messages and no errors", async () => {
    db.tables.messages = [];
    const { result } = setup();
    await settle();
    expect(result.current.messages).toEqual([]);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("does nothing without a conversation selected", async () => {
    const { result } = setup(null);
    await settle();
    expect(result.current.messages).toEqual([]);
    await act(async () => { await result.current.loadOlder(); });
    expect(result.current.messages).toEqual([]);
  });
});
