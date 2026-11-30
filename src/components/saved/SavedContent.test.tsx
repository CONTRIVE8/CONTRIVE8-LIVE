/** The unified Saved screen against an in-memory database shaped like the real one (real hooks, real component). */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { act } from "react";
import { render, screen, waitFor, cleanup } from "@/test/dom";
import { createFakeSupabase, type Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({ fake: null as unknown, toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: (t: string) => (h.fake as { supabase: { from: (t: string) => unknown } }).supabase.from(t) } }));

import { SavedContent } from "./SavedContent";

let db: Record<string, Row[]>;
beforeEach(() => {
  cleanup(); vi.clearAllMocks();
  db = {
    saved_posts: [
      { id: "s1", user_id: "me", target_type: "post", target_id: "p-img", created_at: "2026-10-01" },
      { id: "s2", user_id: "me", target_type: "short", target_id: "sh1", created_at: "2026-10-02" },
      { id: "s3", user_id: "me", target_type: "post", target_id: "p-vid", created_at: "2026-10-03" },
      { id: "s4", user_id: "other", target_type: "post", target_id: "p-secret", created_at: "2026-10-04" },
      { id: "s5", user_id: "me", target_type: "short", target_id: "gone", created_at: "2026-10-05" },
    ],
    posts: [
      { id: "p-img", content_type: "image", media_url: "https://cdn/a.jpg", thumbnail_url: null, caption: "Hackathon photo" },
      { id: "p-vid", content_type: "video", media_url: "https://cdn/v.mp4", thumbnail_url: "https://cdn/v.jpg", caption: "Demo video" },
      { id: "p-secret", content_type: "image", media_url: "https://cdn/s.jpg", thumbnail_url: null, caption: "Not mine" },
    ],
    shorts: [{ id: "sh1", title: "My reel", thumbnail_url: "https://cdn/r.jpg" }],
    saved_collections: [{ id: "c1", name: "Hacks", created_at: "2026-10-01" }],
    saved_collection_items: [{ collection_id: "c1", saved_id: "s2" }],
  };
  h.fake = createFakeSupabase(db);
});

const mount = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><MemoryRouter><SavedContent /></MemoryRouter></QueryClientProvider>);
};
const tile = (re: RegExp) => screen.queryByLabelText(re);
const tab = (name: string) => screen.getByRole("tab", { name });

describe("Saved screen", () => {
  it("All shows everything saved from Home AND SeedShorts, with real thumbnails, and nothing from another user", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    expect(tile(/Open Post: Hackathon photo/)).toBeTruthy();
    expect(tile(/Open Reel: Demo video/)).toBeTruthy(); // a video post is a reel, same as in SeedShorts
    expect(tile(/Not mine/)).toBeNull();
    const srcs = [...document.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    expect(srcs).toEqual(expect.arrayContaining(["https://cdn/a.jpg", "https://cdn/v.jpg", "https://cdn/r.jpg"]));
    expect(document.body.textContent).toContain("1 saved item is no longer available");
  });
  it("tiles open the original", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    expect(tile(/Open Reel: My reel/)!.getAttribute("href")).toBe("/dashboard/short/sh1");
    expect(tile(/Open Reel: Demo video/)!.getAttribute("href")).toBe("/dashboard/post/p-vid");
    expect(tile(/Open Post: Hackathon photo/)!.getAttribute("href")).toBe("/dashboard/post/p-img");
  });
  it("Reels and Posts filter the same data", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    await act(async () => { tab("Reels").click(); });
    expect(tile(/Open Post/)).toBeNull();
    expect(tile(/Open Reel: My reel/)).toBeTruthy();
    await act(async () => { tab("Posts").click(); });
    expect(tile(/Open Reel/)).toBeNull();
    expect(tile(/Open Post: Hackathon photo/)).toBeTruthy();
  });
  it("has no Audio or Series tab (the app has no such content)", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    expect(screen.queryByRole("tab", { name: "Audio" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Series" })).toBeNull();
    expect(document.body.textContent).toContain("Reels and posts");
    expect(screen.getByLabelText("New collection")).toBeTruthy();
  });
  it("unsave removes the same saved_posts record both feeds read, and only mine", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    await act(async () => { screen.getByLabelText("Remove My reel from saved").click(); });
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeNull());
    expect(db.saved_posts.map((r) => r.id)).toEqual(["s1", "s3", "s4", "s5"]);
  });
  it("a refused unsave puts the tile back and says so", async () => {
    const f = h.fake as { failNext: Record<string, string | null> };
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    f.failNext["saved_posts:delete"] = "denied";
    await act(async () => { screen.getByLabelText("Remove My reel from saved").click(); });
    await waitFor(() => expect(h.toast).toHaveBeenCalled());
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
  });
  it("Collections lists each collection and opens the items assigned to it", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    await act(async () => { tab("Collections").click(); });
    const open = [...document.querySelectorAll("ul[aria-label=Collections] button")][0] as HTMLButtonElement;
    expect(open.textContent).toContain("Hacks");
    expect(open.textContent).toContain("1 item");
    await act(async () => { open.click(); });
    expect(tile(/Open Reel: My reel/)).toBeTruthy();
    expect(tile(/Open Post/)).toBeNull();
  });
  it("Manage selects tiles and unsaves them together", async () => {
    mount();
    await waitFor(() => expect(tile(/Open Reel: My reel/)).toBeTruthy());
    await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Manage")!.click(); });
    await act(async () => { screen.getByLabelText(/Select Post: Hackathon photo/).click(); });
    await act(async () => { screen.getByLabelText(/Select Reel: Demo video/).click(); });
    expect(document.body.textContent).toContain("2 selected");
    await act(async () => { [...document.querySelectorAll("button")].find((b) => b.textContent === "Unsave")!.click(); });
    await waitFor(() => expect(db.saved_posts.map((r) => r.id)).toEqual(["s2", "s4", "s5"]));
  });
});
