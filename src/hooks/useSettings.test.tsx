import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown> | null>, upserts: [] as { table: string; row: Record<string, unknown>; opts: unknown }[], fail: null as string | null, toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.rows[table] ?? null, error: null }) }) }),
      upsert: async (row: Record<string, unknown>, opts: unknown) => {
        if (h.fail) { const m = h.fail; h.fail = null; return { error: { message: m, code: "42501" } }; }
        h.upserts.push({ table, row, opts }); h.rows[table] = { ...(h.rows[table] ?? {}), ...row }; return { error: null };
      },
    }),
  },
}));

import { useAppearanceSettings, useNotificationPrefs, usePrivacySettings } from "./useSettings";

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (c: QueryClient) => ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider>;
const sleep = (ms = 10) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

beforeEach(() => { vi.clearAllMocks(); h.rows = {}; h.upserts = []; h.fail = null; });

describe("loading", () => {
  it("someone who never saved anything gets the defaults (everything on, public)", async () => {
    const n = renderHook(() => useNotificationPrefs(), { wrapper: wrap(client()) });
    const p = renderHook(() => usePrivacySettings(), { wrapper: wrap(client()) });
    await sleep();
    expect(n.result.current.settings.post_likes).toBe(true);
    expect(n.result.current.saved).toBe(false);
    expect(p.result.current.settings).toMatchObject({ connection_requests: "everyone", message_policy: "everyone", allow_reposts: true });
  });
  it("saved values come back after a reload", async () => {
    h.rows.notification_preferences = { user_id: "me", post_likes: false };
    h.rows.appearance_settings = { user_id: "me", theme: "dark", accent: "rose", density: "compact", animations: false };
    const n = renderHook(() => useNotificationPrefs(), { wrapper: wrap(client()) });
    const a = renderHook(() => useAppearanceSettings(), { wrapper: wrap(client()) });
    await sleep();
    expect(n.result.current.settings).toMatchObject({ post_likes: false, post_comments: true });
    expect(a.result.current.settings).toEqual({ theme: "dark", accent: "rose", density: "compact", animations: false });
    expect(a.result.current.saved).toBe(true);
  });
});
describe("saving", () => {
  it("writes under the SIGNED-IN user's id and shows the change at once", async () => {
    const n = renderHook(() => useNotificationPrefs(), { wrapper: wrap(client()) });
    await sleep();
    await act(async () => { await n.result.current.save({ post_likes: false }); });
    expect(h.upserts).toEqual([{ table: "notification_preferences", row: { user_id: "me", post_likes: false }, opts: { onConflict: "user_id" } }]);
    expect(n.result.current.settings.post_likes).toBe(false);
    expect(n.result.current.saved).toBe(true);
    expect(n.result.current.justSaved).toBe(true);
  });
  it("if the database refuses, the switch goes back and the reason is shown", async () => {
    const p = renderHook(() => usePrivacySettings(), { wrapper: wrap(client()) });
    await sleep();
    h.fail = 'new row violates row-level security policy for table "privacy_settings"';
    await act(async () => { await p.result.current.save({ allow_reposts: false }); });
    await sleep();
    expect(p.result.current.settings.allow_reposts).toBe(true);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You don't have permission to change that." }));
  });
  it("changes are merged, not replaced (flipping one switch keeps the others)", async () => {
    h.rows.privacy_settings = { user_id: "me", message_policy: "connections" };
    const p = renderHook(() => usePrivacySettings(), { wrapper: wrap(client()) });
    await sleep();
    await act(async () => { await p.result.current.save({ allow_reposts: false }); });
    expect(p.result.current.settings).toMatchObject({ message_policy: "connections", allow_reposts: false });
  });
});
