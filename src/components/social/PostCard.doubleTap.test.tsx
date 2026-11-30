/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ like: vi.fn(), liked: false, user: { id: "u1" } as any }));
vi.mock("@/hooks/usePostActions", () => ({ usePostActions: () => ({ isLiked: h.liked, likesCount: 0, toggleLike: h.like, saved: false, toggleSave: vi.fn(), shareOpen: false, setShareOpen: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: () => null }));
vi.mock("./RepostButton", () => ({ RepostButton: () => null }));
vi.mock("./RepostBanner", () => ({ RepostBanner: () => null }));
vi.mock("./ShareDialog", () => ({ ShareDialog: () => null }));
vi.mock("./LikersDialog", () => ({ LikersDialog: () => null }));
vi.mock("./CommentSection", () => ({ CommentSection: () => <div data-testid="comments">comments</div> }));
vi.mock("./MentionText", () => ({ MentionText: ({ text }: any) => <span>{text}</span> }));
import { PostCard } from "./PostCard";

const post: any = { id: "p1", user_id: "o1", content_type: "image", caption: "Hello founders", description: "More about it", media_url: "https://x/i.jpg", thumbnail_url: null,
  created_at: new Date().toISOString(), likes_count: 0, comments_count: 0, is_liked: false, author: { full_name: "Ann", username: "ann" } };
const show = (p: any = post) => render(<MemoryRouter><PostCard post={p} /></MemoryRouter>);
beforeEach(() => { h.like.mockReset(); h.liked = false; h.user = { id: "u1" }; });
afterEach(cleanup);

describe("Home post: double tap likes the content", () => {
  it("a double tap on the caption likes the post and shows the heart", () => {
    show(); const cap = screen.getByText("Hello founders");
    fireEvent.click(cap); fireEvent.click(cap);
    expect(h.like).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("double-tap-heart")).toBeTruthy();
  });
  it("a double tap on the picture likes the post", () => {
    const { container } = show(); const img = container.querySelector("img[alt]") as HTMLElement;
    fireEvent.click(img); fireEvent.click(img);
    expect(h.like).toHaveBeenCalledTimes(1);
  });
  it("a double tap on the description likes the post too", () => {
    show(); const d = screen.getByText("More about it");
    fireEvent.click(d); fireEvent.click(d);
    expect(h.like).toHaveBeenCalledTimes(1);
  });
  it("one tap alone does not like", () => {
    show(); fireEvent.click(screen.getByText("Hello founders"));
    expect(h.like).not.toHaveBeenCalled();
  });
  it("a double tap on an already-liked post shows the heart but never un-likes it", () => {
    h.liked = true; show(); const cap = screen.getByText("Hello founders");
    fireEvent.click(cap); fireEvent.click(cap);
    expect(h.like).not.toHaveBeenCalled();
    expect(screen.getByTestId("double-tap-heart")).toBeTruthy();
  });
  it("buttons inside the post keep doing their own job (two quick taps on Save do not like)", () => {
    show(); const save = screen.getByRole("button", { name: /save post/i });
    fireEvent.click(save); fireEvent.click(save);
    expect(h.like).not.toHaveBeenCalled();
  });
  it("a signed-out visitor cannot like by double tap", () => {
    h.user = null; show(); const cap = screen.getByText("Hello founders");
    fireEvent.click(cap); fireEvent.click(cap);
    expect(h.like).not.toHaveBeenCalled();
  });
});
