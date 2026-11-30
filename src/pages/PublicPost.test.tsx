/** A shared link: public items open without an account, everything else looks like "not available". */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ user: null as { id: string } | null, loading: false, rows: [] as unknown[], error: null as unknown, rpc: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user, isLoading: h.loading }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => h.rpc(...a) } }));

import PublicPost from "./PublicPost";

const ID = "11111111-2222-3333-4444-555555555555";
const postRow = { id: ID, user_id: "u1", content_type: "text", media_url: null, thumbnail_url: null, caption: "Launching our MVP today", description: null, likes_count: 7, comments_count: 2, created_at: new Date().toISOString(), author_name: "Alice Kumar", author_username: "alice", author_avatar: null, author_headline: "Founder" };
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
const mount = (path: string, kind: "post" | "short" = "post") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/post/:postId" element={<PublicPost kind="post" />} />
      <Route path="/short/:shortId" element={<PublicPost kind="short" />} />
      <Route path="*" element={<Where />} />
    </Routes></MemoryRouter>
  </QueryClientProvider>);

beforeEach(() => {
  vi.clearAllMocks(); h.user = null; h.loading = false; h.rows = [postRow]; h.error = null;
  h.rpc.mockImplementation(async () => ({ data: h.rows, error: h.error }));
});
afterEach(cleanup);

describe("signed-out visitor", () => {
  it("reads a public post and sees who wrote it", async () => {
    mount(`/post/${ID}`);
    expect(await screen.findByText("Launching our MVP today")).toBeTruthy();
    expect(screen.getByText("Alice Kumar")).toBeTruthy();
    expect(h.rpc).toHaveBeenCalledWith("get_public_post", { _id: ID });
  });
  it("is invited to sign in, with a link back to the auth page", async () => {
    mount(`/post/${ID}`);
    await screen.findByText("Launching our MVP today");
    expect(screen.getByText(/Sign in to like, comment, repost or connect with Alice/)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /sign in/i }).every((a) => a.getAttribute("href") === "/auth")).toBe(true);
  });
  it("shows no like / comment / repost BUTTONS to a visitor (counts only)", async () => {
    mount(`/post/${ID}`);
    await screen.findByText("Launching our MVP today");
    expect(screen.queryByRole("button", { name: /like|comment|repost|share|save/i })).toBeNull();
  });
  it("a deleted, private or connections-only post (the database returns nothing) says 'isn't available'", async () => {
    h.rows = [];
    mount(`/post/${ID}`);
    expect(await screen.findByText(/post isn't available/)).toBeTruthy();
    expect(screen.queryByText(/private|connections/i)).toBeNull();   // never says WHY
  });
  it("a malformed id never reaches the database", async () => {
    mount("/post/not-a-uuid");
    expect(await screen.findByText(/post isn't available/)).toBeTruthy();
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it("a network failure offers Retry (not a false 'not found')", async () => {
    h.error = { message: "Failed to fetch" };
    mount(`/post/${ID}`);
    expect(await screen.findByRole("button", { name: "Retry" })).toBeTruthy();
  });
  it("a SeedShort uses its own function and shows the title", async () => {
    h.rows = [{ id: ID, creator_id: "u1", video_url: "https://v/x.mp4", thumbnail_url: null, title: "Pitch in 60s", description: null, category: "tech", likes_count: 1, comments_count: 0, views_count: 10, created_at: new Date().toISOString(), author_name: "Alice Kumar", author_username: "alice", author_avatar: null, author_headline: null }];
    mount(`/short/${ID}`, "short");
    expect(await screen.findByText("Pitch in 60s")).toBeTruthy();
    expect(h.rpc).toHaveBeenCalledWith("get_public_short", { _id: ID });
  });
  it("never shows email or phone", async () => {
    mount(`/post/${ID}`);
    await screen.findByText("Launching our MVP today");
    expect(document.body.textContent).not.toMatch(/@.+\..+|\+\d{6,}|phone|email/i);
  });
});

describe("signed-in person", () => {
  it("is sent straight to the full in-app post", async () => {
    h.user = { id: "me" };
    mount(`/post/${ID}`);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/dashboard/post/${ID}`));
  });
  it("waits for the session to load before deciding (no flash of the public page)", () => {
    h.loading = true;
    mount(`/post/${ID}`);
    expect(screen.queryByText("Launching our MVP today")).toBeNull();
  });
});
