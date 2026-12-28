import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({ q: {} as Record<string, unknown> }));
vi.mock("@/hooks/useSharedReels", () => ({ useSharedReel: () => h.q }));
import { SharedReelCard } from "./SharedReelCard";

const ID = "84000000-0000-4000-8000-000000000001";
const reel = { kind: "short" as const, id: ID };
function mount(ui: JSX.Element) {
  const el = document.createElement("div"); document.body.appendChild(el);
  act(() => createRoot(el).render(<MemoryRouter><Routes><Route path="/" element={ui} /><Route path="/dashboard/short/:id" element={<div>SHORT PAGE</div>} /></Routes></MemoryRouter>));
  return el;
}
beforeEach(() => { document.body.innerHTML = ""; });

describe("shared reel card", () => {
  it("shows poster, creator, caption and SeedShorts label, with no <video>, and opens the original", async () => {
    h.q = { isLoading: false, isError: false, data: { kind: "short", id: ID, title: "Pitch in 60s", thumbnail_url: "https://x/t.jpg", creator_id: "c", creator_name: "Ann", creator_username: "ann", creator_avatar: null } };
    const el = mount(<SharedReelCard reel={reel} />);
    expect(el.textContent).toContain("@ann");
    expect(el.textContent).toContain("Pitch in 60s");
    expect(el.textContent).toContain("SeedShorts");
    expect(el.querySelector("video")).toBeNull();
    expect((el.querySelector("img") as HTMLImageElement).src).toContain("https://x/t.jpg");
    const a = el.querySelector("a") as HTMLAnchorElement;
    expect(a.getAttribute("href")).toBe(`/dashboard/short/${ID}`);
    await act(async () => { a.click(); });
    expect(document.body.textContent).toContain("SHORT PAGE");
  });
  it("falls back to a gradient when there is no safe thumbnail", () => {
    h.q = { isLoading: false, isError: false, data: { kind: "short", id: ID, title: "t", thumbnail_url: "javascript:alert(1)", creator_id: "c", creator_name: "Ann", creator_username: null, creator_avatar: null } };
    expect(mount(<SharedReelCard reel={reel} />).querySelector("img")).toBeNull();
  });
  it("deleted / private originals show 'no longer available'", () => {
    h.q = { isLoading: false, isError: false, data: null };
    expect(mount(<SharedReelCard reel={reel} />).textContent).toContain("no longer available");
    document.body.innerHTML = "";
    expect(mount(<SharedReelCard reel={null} unavailable />).textContent).toContain("no longer available");
  });
  it("loading and error states", () => {
    h.q = { isLoading: true };
    expect(mount(<SharedReelCard reel={reel} />).querySelector('[aria-busy="true"]')).toBeTruthy();
    document.body.innerHTML = "";
    const refetch = vi.fn(); h.q = { isLoading: false, isError: true, refetch };
    const el = mount(<SharedReelCard reel={reel} />);
    act(() => { (el.querySelector("button") as HTMLElement).click(); });
    expect(refetch).toHaveBeenCalled();
  });
});
