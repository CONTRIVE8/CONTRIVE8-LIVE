/** Reading a conversation: the cursor call, the instant badge drop, and the rollback if the save fails. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>, client: null as unknown as import("@tanstack/react-query").QueryClient }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { useMessages } from "./useMessages";

const sleep = (ms = 5) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
async function until(cond: () => boolean, ms = 2000) { const s = Date.now(); while (!cond()) { if (Date.now() - s > ms) throw new Error("timed out"); await sleep(); } }
const wrap = () => { const c = new QueryClient({ defaultOptions: { queries: { retry: false } } }); h.client = c; return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>; };
const conv = (id: string, unread: number) => ({ id, unread_count: unread, participants: [], is_accepted: true });

beforeEach(() => {
  h.db = { messages: [], message_reactions: [], conversation_participants: [], profiles: [] };
  h.fake = createFakeSupabase(h.db);
});

describe("marking a conversation read", () => {
  it("sends the conversation and the time of the newest message that was shown", async () => {
    h.fake.rpcs["mark_conversation_read"] = () => null;
    const { result } = renderHook(() => useMessages("c1"), { wrapper: wrap() });
    await sleep(20);
    await act(async () => { result.current.markMessagesAsRead.mutate({ upTo: "2026-11-01T10:07:00.123456+00:00" }); });
    await until(() => h.fake.supabase.rpc.mock.calls.some((c) => c[0] === "mark_conversation_read"));
    expect(h.fake.supabase.rpc).toHaveBeenCalledWith("mark_conversation_read", { _conversation_id: "c1", _up_to: "2026-11-01T10:07:00.123456+00:00" });
  });
  it("without a time it still works (the server uses its own clock)", async () => {
    h.fake.rpcs["mark_conversation_read"] = () => null;
    const { result } = renderHook(() => useMessages("c1"), { wrapper: wrap() });
    await sleep(20);
    await act(async () => { result.current.markMessagesAsRead.mutate(undefined); });
    await until(() => h.fake.supabase.rpc.mock.calls.some((c) => c[0] === "mark_conversation_read"));
    expect(h.fake.supabase.rpc).toHaveBeenCalledWith("mark_conversation_read", { _conversation_id: "c1" });
  });
  it("only THIS conversation's messages leave the badge; the others stay", async () => {
    let unreadInDb = 9;
    h.fake.rpcs["mark_conversation_read"] = () => { unreadInDb = 4; return null; };
    h.fake.rpcs["unread_message_count"] = () => unreadInDb;
    const { result } = renderHook(() => useMessages("c1"), { wrapper: wrap() });
    h.client.setQueryData(["conversations", "me"], [conv("c1", 5), conv("c2", 4)]);
    h.client.setQueryData(["unread-messages", "me"], 9);
    await act(async () => { result.current.markMessagesAsRead.mutate({}); });
    // instant: 9 - 5 = 4, and c1 is 0 while c2 is untouched
    expect(h.client.getQueryData(["unread-messages", "me"])).toBe(4);
    const convs = h.client.getQueryData<{ id: string; unread_count: number }[]>(["conversations", "me"])!;
    expect(convs.find((c) => c.id === "c1")!.unread_count).toBe(0);
    expect(convs.find((c) => c.id === "c2")!.unread_count).toBe(4);
  });
  it("if saving fails, the badge and the conversation go back to what they were", async () => {
    h.fake.rpcs["mark_conversation_read"] = () => { throw new Error("offline"); };
    const { result } = renderHook(() => useMessages("c1"), { wrapper: wrap() });
    h.client.setQueryData(["conversations", "me"], [conv("c1", 5), conv("c2", 4)]);
    h.client.setQueryData(["unread-messages", "me"], 9);
    h.client.setDefaultOptions({ queries: { retry: false, staleTime: Infinity } }); // so the reconcile refetch cannot hide the rollback
    await act(async () => { result.current.markMessagesAsRead.mutate({}); });
    await until(() => result.current.markMessagesAsRead.isError);
    expect(h.client.getQueryData(["unread-messages", "me"])).toBe(9);
    expect(h.client.getQueryData<{ id: string; unread_count: number }[]>(["conversations", "me"])!.find((c) => c.id === "c1")!.unread_count).toBe(5);
  });
});
