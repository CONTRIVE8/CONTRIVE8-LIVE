/** Home and SeedShorts read the SAME like record for a video post (target_type 'post'). */
import { describe, it, expect, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@/test/renderHook";
import { waitFor } from "@/test/dom";
import { createFakeSupabase } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => (h.fake as { supabase: { from: (t: string) => unknown } }).supabase.from(t) } }));
import { useShorts } from "./useShorts";

describe("SeedShorts liked state", () => {
  it("a video post liked in Home shows liked in SeedShorts; a short is read under 'short'; other users' likes are ignored", async () => {
    h.fake = createFakeSupabase({
      shorts: [{ id: "s1", creator_id: "u", video_url: "v", title: "Short", is_published: true, created_at: "2026-10-01", category: "tech" },
               { id: "s2", creator_id: "u", video_url: "v", title: "Short2", is_published: true, created_at: "2026-09-01", category: "tech" }],
      posts: [{ id: "p1", user_id: "u", content_type: "video", media_url: "v", caption: "Video", is_published: true, created_at: "2026-10-02", likes_count: 1 },
              { id: "p2", user_id: "u", content_type: "video", media_url: "v", caption: "Video2", is_published: true, created_at: "2026-08-01", likes_count: 0 }],
      likes: [{ user_id: "me", target_type: "post", target_id: "p1" }, { user_id: "me", target_type: "short", target_id: "s1" }, { user_id: "other", target_type: "post", target_id: "p2" }],
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useShorts(), { wrapper: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider> });
    await waitFor(() => expect(result.current.shorts?.length).toBe(4));
    const liked = Object.fromEntries(result.current.shorts!.map((s) => [s.id, !!s.is_liked]));
    expect(liked).toEqual({ p1: true, s1: true, s2: false, p2: false });
  });
});
