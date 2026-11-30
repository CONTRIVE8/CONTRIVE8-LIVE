/** /dashboard/post/:postId - where a mention notification leads. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({ q: { data: null as unknown, isLoading: false, isError: false, refetch: vi.fn() }, requested: [] as (string | undefined)[] }));
vi.mock("@/hooks/usePost", () => ({ usePost: (id?: string) => { h.requested.push(id); return h.q; } }));
vi.mock("@/components/social/PostCard", () => ({
  PostCard: ({ post, defaultShowComments }: { post: { id: string; caption: string }; defaultShowComments?: boolean }) =>
    <article data-testid="post" data-comments={String(!!defaultShowComments)}>{post.caption}</article>,
}));

import PostView from "./PostView";

const ID = "123e4567-e89b-12d3-a456-426614174000";
let root: Root;
const mount = (url: string) => { const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
  act(() => root.render(<MemoryRouter initialEntries={[url]}><Routes><Route path="/dashboard/post/:postId" element={<PostView />} /></Routes></MemoryRouter>)); };
const body = () => document.body.textContent ?? "";
const post = () => document.body.querySelector('[data-testid="post"]') as HTMLElement | null;

beforeEach(() => { vi.clearAllMocks(); document.body.innerHTML = ""; h.requested = []; Object.assign(h.q, { data: null, isLoading: false, isError: false }); });

describe("the single post page", () => {
  it("shows the post itself", () => {
    h.q.data = { id: ID, caption: "Great discussion with @BuildZero" };
    mount(`/dashboard/post/${ID}`);
    expect(post()?.textContent).toBe("Great discussion with @BuildZero");
    expect(h.requested).toContain(ID);
  });
  it("opens with the comments showing when arriving from a mention in a comment (?comments=1)", () => {
    h.q.data = { id: ID, caption: "x" };
    mount(`/dashboard/post/${ID}?comments=1`);
    expect(post()?.getAttribute("data-comments")).toBe("true");
  });
  it("comments stay closed otherwise", () => {
    h.q.data = { id: ID, caption: "x" };
    mount(`/dashboard/post/${ID}`);
    expect(post()?.getAttribute("data-comments")).toBe("false");
  });
  it("a post you may not see (or that was deleted) says so - without revealing which", () => {
    h.q.data = null;
    mount(`/dashboard/post/${ID}`);
    expect(post()).toBeNull();
    expect(body()).toContain("This post isn't available");
    expect(Array.from(document.querySelectorAll("a")).find((a) => a.textContent === "Go to Home")?.getAttribute("href")).toBe("/dashboard/feed");
  });
  it("a malformed id never reaches the database", () => {
    mount("/dashboard/post/not-a-uuid");
    expect(h.requested.every((r) => r === undefined)).toBe(true);
    expect(body()).toContain("This post isn't available");
  });
  it("shows a loading state, then an error with a working Retry", async () => {
    h.q.isLoading = true; mount(`/dashboard/post/${ID}`);
    expect(document.body.querySelector('[aria-busy="true"]')).not.toBeNull();
    document.body.innerHTML = ""; h.q.isLoading = false; h.q.isError = true; mount(`/dashboard/post/${ID}`);
    await act(async () => { (Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Retry") as HTMLElement).click(); });
    expect(h.q.refetch).toHaveBeenCalled();
  });
});
