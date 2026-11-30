/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { act } from "react";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { resetSoundForTests } from "@/lib/videoSound";

vi.mock("@/hooks/usePostActions", () => ({ usePostActions: () => ({ isLiked: false, likesCount: 0, toggleLike: vi.fn(), saved: false, toggleSave: vi.fn(), shareOpen: false, setShareOpen: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: () => null }));
vi.mock("./RepostButton", () => ({ RepostButton: () => null }));
vi.mock("./RepostBanner", () => ({ RepostBanner: () => null }));
vi.mock("./ShareDialog", () => ({ ShareDialog: () => null }));
vi.mock("./LikersDialog", () => ({ LikersDialog: () => null }));
vi.mock("./CommentSection", () => ({ CommentSection: () => null }));
import { ShortPlayer } from "./ShortPlayer";

const short: any = { id: "s1", creator_id: "c1", video_url: "https://x/v.mp4", thumbnail_url: "https://x/t.jpg", caption: "hi", source: "post", likes_count: 0, comments_count: 0, profiles: { full_name: "Ann" } };
const show = (p: any = {}) => render(<MemoryRouter><ShortPlayer short={short} isActive load="active" {...p} /></MemoryRouter>);
beforeEach(() => {
  resetSoundForTests();
  vi.useFakeTimers();
  (HTMLMediaElement.prototype as any).play = vi.fn().mockResolvedValue(undefined);
  (HTMLMediaElement.prototype as any).pause = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("ShortPlayer", () => {
  it("downloads nothing for a short that is far from the screen (no <video> element)", () => {
    const { container } = show({ isActive: false, load: "none" });
    expect(container.querySelector("video")).toBeNull();
  });
  it("renders the video for the active short, and for the next one only with preload=metadata", () => {
    const { container } = show(); expect(container.querySelector("video")).not.toBeNull(); cleanup();
    const next = show({ isActive: false, load: "next" }); expect(next.container.querySelector("video")?.getAttribute("preload")).toBe("metadata");
  });
  it("reports 'seen' after a moment on screen", () => {
    const onSeen = vi.fn(); show({ onSeen });
    expect(onSeen).not.toHaveBeenCalled(); act(() => { vi.advanceTimersByTime(1500); }); expect(onSeen).toHaveBeenCalledTimes(1);
  });
  it("a video that cannot play shows a real error with 'Try again', not a blank screen", () => {
    const { container } = show(); const v = container.querySelector("video") as HTMLVideoElement; act(() => { v.dispatchEvent(new Event("error")); });
    expect(screen.getByText(/try again/i)).toBeTruthy(); expect(container.querySelector("video")).toBeNull();
  });
  it("has a labelled Pause/Play control", () => {
    show(); expect(screen.getAllByRole("button").some((b) => /^(pause|play)$/i.test(b.getAttribute("aria-label") || ""))).toBe(true);
  });
  it("has the Reels set of buttons: like, comments, share, save, more and the sound button", () => {
    show();
    for (const name of [/^like$/i, /^comments$/i, /^share$/i, /^save$/i, /more options/i, /^(mute|unmute)$/i]) expect(screen.getByRole("button", { name })).toBeTruthy();
  });
  it("starts with the sound ON", () => {
    const { container } = show(); const v = container.querySelector("video") as HTMLVideoElement;
    expect(v.muted).toBe(false);
    expect(screen.getByRole("button", { name: /^mute$/i })).toBeTruthy();
  });
  it("one tap pauses and shows the sound button over a big play mark, like Reels", async () => {
    const { container } = show(); const v = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(v, "paused", { value: false, configurable: true });   // jsdom never really plays
    await act(async () => { v.dispatchEvent(new Event("playing")); });
    fireEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    await act(async () => { vi.advanceTimersByTime(400); });
    expect((HTMLMediaElement.prototype as any).pause).toHaveBeenCalled();
    expect(v.muted).toBe(false);
    expect(screen.getByRole("button", { name: /turn sound off/i })).toBeTruthy();
  });
  it("the centre sound button mutes, and the choice sticks for the next video", async () => {
    const { container } = show(); const v = container.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(v, "paused", { value: false, configurable: true });
    await act(async () => { v.dispatchEvent(new Event("playing")); });
    fireEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    await act(async () => { vi.advanceTimersByTime(400); });
    fireEvent.click(screen.getByRole("button", { name: /turn sound off/i }));
    expect(v.muted).toBe(true);
    cleanup();
    const next = show(); expect((next.container.querySelector("video") as HTMLVideoElement).muted).toBe(true);
  });
  it("shows a progress line along the bottom of the video", () => {
    show(); expect(screen.getByRole("progressbar", { name: /video progress/i })).toBeTruthy();
  });
});
