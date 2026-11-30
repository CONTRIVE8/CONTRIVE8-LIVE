/** Like / Save / Share behave the same on Home and SeedShorts: signed in, once at a time, instant, and honest about failure. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { renderHook } from "@/test/renderHook";

const h = vi.hoisted(() => ({ user: { id: "me" } as { id: string } | null, toast: vi.fn(), like: vi.fn(), save: vi.fn(), saved: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useLikes", () => ({ useLike: () => ({ toggleLike: { mutateAsync: h.like } }) }));
vi.mock("@/hooks/useSavedPosts", () => ({ useSavedPosts: () => ({ isSaved: () => h.saved, toggleSave: h.save }) }));

import { usePostActions } from "./usePostActions";

const wrap = () => { const c = new QueryClient(); return { c, w: ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={c}>{children}</QueryClientProvider> }; };
const mount = (over: Partial<Parameters<typeof usePostActions>[0]> = {}) => {
  const { c, w } = wrap();
  return { c, ...renderHook((p: Parameters<typeof usePostActions>[0]) => usePostActions(p), { wrapper: w, initialProps: { kind: "post", id: "p1", liked: false, likes: 3, ...over } as Parameters<typeof usePostActions>[0] }) };
};
const deferred = () => { let res!: () => void, rej!: (e: unknown) => void; const p = new Promise<void>((a, b) => { res = a; rej = b; }); return { p, res, rej }; };

beforeEach(() => { vi.clearAllMocks(); h.user = { id: "me" }; h.saved = false; h.like.mockResolvedValue(true); h.save.mockResolvedValue(undefined); });

describe("like", () => {
  it("updates the heart and count immediately, then calls the database once", async () => {
    const d = deferred(); h.like.mockReturnValue(d.p);
    const { result } = mount();
    let run!: Promise<void>;
    act(() => { run = result.current.toggleLike(); });
    expect(result.current.isLiked).toBe(true);
    expect(result.current.likesCount).toBe(4);
    expect(result.current.likePending).toBe(true);
    await act(async () => { d.res(); await run; });
    expect(h.like).toHaveBeenCalledTimes(1);
    expect(h.like).toHaveBeenCalledWith({ targetId: "p1", targetType: "post", isLiked: false });
    expect(result.current.likePending).toBe(false);
  });
  it("a second click while the first is still running is ignored (no double like)", async () => {
    const d = deferred(); h.like.mockReturnValue(d.p);
    const { result } = mount();
    let run!: Promise<void>;
    act(() => { run = result.current.toggleLike(); });
    await act(async () => { await result.current.toggleLike(); });
    expect(h.like).toHaveBeenCalledTimes(1);
    await act(async () => { d.res(); await run; });
  });
  it("un-liking sends isLiked:true and takes one off the count", async () => {
    const { result } = mount({ liked: true, likes: 5 });
    await act(async () => { await result.current.toggleLike(); });
    expect(h.like).toHaveBeenCalledWith({ targetId: "p1", targetType: "post", isLiked: true });
    expect(result.current.isLiked).toBe(false);
    expect(result.current.likesCount).toBe(4);
  });
  it("goes back and says why when the database refuses", async () => {
    h.like.mockRejectedValue({ message: "permission denied" });
    const { result } = mount();
    await act(async () => { await result.current.toggleLike(); });
    expect(result.current.isLiked).toBe(false);
    expect(result.current.likesCount).toBe(3);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "permission denied" }));
  });
  it("the count never goes below zero", async () => {
    const { result } = mount({ liked: true, likes: 0 });
    await act(async () => { await result.current.toggleLike(); });
    expect(result.current.likesCount).toBe(0);
  });
  it("without an account it asks the person to sign in and does nothing else", async () => {
    h.user = null;
    const { result } = mount();
    await act(async () => { await result.current.toggleLike(); });
    expect(h.like).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sign in required" }));
    expect(result.current.canAct).toBe(false);
  });
  it("follows the server when the feed refetches", () => {
    const { result, rerender } = mount();
    rerender({ kind: "post", id: "p1", liked: true, likes: 9 });
    expect(result.current.isLiked).toBe(true);
    expect(result.current.likesCount).toBe(9);
  });
  it("works for SeedShorts too", async () => {
    const { result } = mount({ kind: "short", id: "s1" });
    await act(async () => { await result.current.toggleLike(); });
    expect(h.like).toHaveBeenCalledWith({ targetId: "s1", targetType: "short", isLiked: false });
  });
});

describe("save", () => {
  it("saves once, even if tapped twice quickly", async () => {
    const d = deferred(); h.save.mockReturnValue(d.p);
    const { result } = mount();
    let run!: Promise<void>;
    act(() => { run = result.current.toggleSave(); });
    await act(async () => { await result.current.toggleSave(); });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save).toHaveBeenCalledWith("p1", "post");
    await act(async () => { d.res(); await run; });
    expect(result.current.savePending).toBe(false);
  });
  it("flips the cached saved set immediately and puts it back if saving fails", async () => {
    const d = deferred(); h.save.mockReturnValue(d.p);
    const { result, c } = mount();
    c.setQueryData(["saved-post-ids", "me"], { posts: new Set<string>(), shorts: new Set<string>() });
    let run!: Promise<void>;
    act(() => { run = result.current.toggleSave(); });
    expect((c.getQueryData(["saved-post-ids", "me"]) as { posts: Set<string> }).posts.has("p1")).toBe(true);
    await act(async () => { d.rej(new Error("nope")); await run; });
    expect((c.getQueryData(["saved-post-ids", "me"]) as { posts: Set<string> }).posts.has("p1")).toBe(false);
  });
  it("without an account it asks the person to sign in", async () => {
    h.user = null;
    const { result } = mount();
    await act(async () => { await result.current.toggleSave(); });
    expect(h.save).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sign in required" }));
  });
});

describe("share", () => {
  it("opens and closes the share dialog", () => {
    const { result } = mount();
    expect(result.current.shareOpen).toBe(false);
    act(() => result.current.openShare());
    expect(result.current.shareOpen).toBe(true);
    act(() => result.current.setShareOpen(false));
    expect(result.current.shareOpen).toBe(false);
  });
});
