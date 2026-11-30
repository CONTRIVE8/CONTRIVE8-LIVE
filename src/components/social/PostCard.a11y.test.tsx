/** Every control on a post card has a name a screen reader (or voice control) can use, and toggles say their state. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ me: "author", saved: false, toggleLike: vi.fn(() => Promise.resolve()), toggleSave: vi.fn(() => Promise.resolve()) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: h.me } }) }));
vi.mock("@/hooks/useLikes", () => ({ useLike: () => ({ toggleLike: { mutateAsync: h.toggleLike } }) }));
vi.mock("@/hooks/useSavedPosts", () => ({ useSavedPosts: () => ({ isSaved: () => h.saved, toggleSave: h.toggleSave }) }));
vi.mock("./CommentSection", () => ({ CommentSection: () => <div>comments section</div> }));
vi.mock("./ShareDialog", () => ({ ShareDialog: () => null }));
vi.mock("./LikersDialog", () => ({ LikersDialog: () => null }));
vi.mock("./RepostButton", () => ({ RepostButton: ({ kind, id }: { kind: string; id: string }) => <button aria-label="Repost" data-kind={kind} data-id={id}>repost</button> }));
vi.mock("./RepostBanner", () => ({ RepostBanner: () => null }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: ({ userId }: { userId: string }) => <button>Connect:{userId}</button> }));
vi.mock("./MentionText", () => ({ MentionText: ({ text }: { text: string }) => <span>{text}</span> }));

import { PostCard } from "./PostCard";
import type { Post } from "@/hooks/usePosts";

const post = (over: Record<string, unknown> = {}) => ({
  id: "p1", user_id: "author", content: "Shipped a feature", content_type: "text", media_url: null, likes_count: 3, comments_count: 1, shares_count: 0,
  created_at: new Date().toISOString(), is_liked: false, author: { id: "author", full_name: "Alice Kumar", username: "alice", avatar_url: null, headline: null }, ...over,
}) as unknown as Post;
const show = (p: Post, onDelete?: (id: string) => void) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PostCard post={p} onDelete={onDelete} /></MemoryRouter></QueryClientProvider>);
const nameOf = (el: Element) => el.getAttribute("aria-label") ?? (el.textContent ?? "").trim();

beforeEach(() => { vi.clearAllMocks(); h.me = "viewer"; h.saved = false; });
afterEach(cleanup);

describe("post card controls have names", () => {
  it("like, comments, share and save are all named", () => {
    show(post());
    expect(screen.getByRole("button", { name: "Like" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "1 comment" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Share post" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save post" })).toBeTruthy();
  });
  it("Repost sits in the action row itself (not only inside Share), pointing at this post", () => {
    show(post());
    const b = screen.getByRole("button", { name: "Repost" });
    expect(b.getAttribute("data-kind")).toBe("post");
    expect(b.getAttribute("data-id")).toBe("p1");
  });
  it("other people's posts offer Connect for the author; your own post does not", () => {
    show(post());
    expect(screen.getByRole("button", { name: "Connect:author" })).toBeTruthy();
    cleanup(); h.me = "author";
    show(post());
    expect(screen.queryByRole("button", { name: "Connect:author" })).toBeNull();
  });
  it("NO button on the card is nameless", () => {
    h.me = "author";
    const { container } = show(post(), vi.fn());
    const nameless = Array.from(container.querySelectorAll("button")).filter((b) => nameOf(b) === "");
    expect(nameless.map((b) => b.outerHTML.slice(0, 80))).toEqual([]);
  });
  it("the owner's options menu button is named", () => {
    h.me = "author";
    show(post(), vi.fn());
    expect(screen.getByRole("button", { name: "Post options" })).toBeTruthy();
  });
  it("other people don't get an options menu", () => {
    show(post(), vi.fn());
    expect(screen.queryByRole("button", { name: "Post options" })).toBeNull();
  });
  it("the comment count is pluralised", () => {
    show(post({ comments_count: 5 }));
    expect(screen.getByRole("button", { name: "5 comments" })).toBeTruthy();
    cleanup();
    show(post({ comments_count: 0 }));
    expect(screen.getByRole("button", { name: "0 comments" })).toBeTruthy();
  });
});

describe("toggles announce their state", () => {
  it("Like becomes Unlike and reports pressed", () => {
    show(post());
    const like = screen.getByRole("button", { name: "Like" });
    expect(like.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(like);
    const unlike = screen.getByRole("button", { name: "Unlike" });
    expect(unlike.getAttribute("aria-pressed")).toBe("true");
  });
  it("a post you already liked starts as Unlike / pressed", () => {
    show(post({ is_liked: true }));
    expect(screen.getByRole("button", { name: "Unlike" }).getAttribute("aria-pressed")).toBe("true");
  });
  it("Save reflects a saved post", () => {
    h.saved = true;
    show(post());
    const b = screen.getByRole("button", { name: "Remove from saved" });
    expect(b.getAttribute("aria-pressed")).toBe("true");
  });
  it("an unsaved post says Save and is not pressed", () => {
    show(post());
    expect(screen.getByRole("button", { name: "Save post" }).getAttribute("aria-pressed")).toBe("false");
  });
  it("the comments button reports whether the comments are open", () => {
    show(post());
    const c = screen.getByRole("button", { name: "1 comment" });
    expect(c.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(c);
    expect(screen.getByRole("button", { name: "1 comment" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("comments section")).toBeTruthy();
  });
});

describe("the labels don't change what the buttons do", () => {
  it("Like still likes", () => {
    show(post());
    fireEvent.click(screen.getByRole("button", { name: "Like" }));
    expect(h.toggleLike).toHaveBeenCalledTimes(1);
  });
  it("Save still saves", () => {
    show(post());
    fireEvent.click(screen.getByRole("button", { name: "Save post" }));
    expect(h.toggleSave).toHaveBeenCalledWith("p1", "post");
  });
});
