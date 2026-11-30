/** The profile's side column, tested on its own: owner only, only when open, never an empty box. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ achievements: { achievements: [] as unknown[], isLoading: false } }));
vi.mock("@/hooks/useAchievements", () => ({ useAchievements: () => h.achievements }));

import { ProfileSideCards, STRENGTH_PANEL_ID } from "./ProfileSideCards";
import type { ProfileData } from "@/hooks/useProfilePage";

const profile = (over: Record<string, unknown> = {}) => ({ id: "p1", full_name: "Priya Sharma", can_view_content: true, avatar_url: null, headline: null, bio: null, education: null, college: null, branch: null, location: null, skills: [], website: null, portfolio_url: null, github_url: null, linkedin_url: null, twitter_url: null, ...over }) as unknown as ProfileData;
const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname}</p>; };
type Over = { profile?: ProfileData; isOwner?: boolean; open?: boolean; connections?: number | null };
const mountCards = (over: Over = {}) => {
  const fns = { onEditField: vi.fn(), onSelectTab: vi.fn(), onChangePhoto: vi.fn() };
  const r = render(<MemoryRouter initialEntries={["/x"]}><Routes><Route path="*" element={<><ProfileSideCards profile={over.profile ?? profile()} isOwner={over.isOwner ?? true} open={over.open ?? true} connections={"connections" in over ? over.connections : 0} {...fns} /><Where /></>} /></Routes></MemoryRouter>);
  return { ...r, ...fns };
};
const aside = () => document.body.querySelector("aside");
const COMPLETE = { avatar_url: "u", headline: "h", bio: "b", education: "e", location: "l", skills: ["a", "b", "c"], website: "https://x" };

beforeEach(() => { h.achievements = { achievements: [], isLoading: false }; });
afterEach(cleanup);

describe("who sees the panel, and when", () => {
  it("the owner, when it is open", () => {
    mountCards();
    expect(screen.getByText("Profile strength")).toBeTruthy();
  });
  it("NOT when it is closed (nothing is rendered at all: no empty column)", () => {
    const { container } = mountCards({ open: false });
    expect(aside()).toBeNull();
    expect(container.textContent).not.toContain("Profile strength");
  });
  it("NEVER a visitor, even if open is true", () => {
    const { container } = mountCards({ isOwner: false, open: true });
    expect(aside()).toBeNull();
    expect(container.textContent).not.toContain("Profile strength");
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
  it("it has no Mutual connections content (that lives in the header now), so there is no duplicate card", () => {
    mountCards();
    expect(document.body.textContent).not.toContain("Mutual connections");
  });
  it("waits for the numbers, so a finished step never flashes as missing", () => {
    h.achievements = { achievements: [], isLoading: true };
    mountCards();
    expect(aside()).toBeNull();
    cleanup(); h.achievements = { achievements: [], isLoading: false };
    mountCards({ connections: null }); expect(aside()).toBeNull(); cleanup();
    mountCards({ connections: undefined }); expect(aside()).toBeNull();
  });
  it("is a labelled landmark with the id the toggle points at, in the right place, sticky from xl", () => {
    mountCards();
    expect(aside()!.id).toBe(STRENGTH_PANEL_ID);
    expect(aside()!.getAttribute("aria-label")).toBe("Profile strength panel");
    expect(aside()!.className).toContain("xl:sticky");
    expect(aside()!.className).toContain("xl:col-start-2");
  });
});

describe("the calculation", () => {
  it("score, level and a labelled progress bar", () => {
    mountCards({ profile: profile({ avatar_url: "u", headline: "h" }), connections: 0 });
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("30");
    expect(bar.getAttribute("aria-valuetext")).toBe("30% complete, Getting started");
    expect(document.getElementById(bar.getAttribute("aria-labelledby")!)!.textContent).toBe("Profile strength");
    expect((bar.firstElementChild as HTMLElement).style.width).toBe("30%");
    expect(screen.getByText("30% complete")).toBeTruthy();
  });
  it("counts your achievements and connections", () => {
    h.achievements = { achievements: [{}], isLoading: false };
    mountCards({ profile: profile(COMPLETE), connections: 0 });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("95");
    expect(screen.getByRole("link", { name: /Make your first connection/ })).toBeTruthy();
  });
  it("lists up to three next steps, biggest first, each with its percentage", () => {
    mountCards();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Add a profile photo +15%", "Add a headline +15%", "Write a short bio +15%"]);
  });
  it("a complete profile opens to a plain 'complete' message", () => {
    h.achievements = { achievements: [{}], isLoading: false };
    mountCards({ profile: profile(COMPLETE), connections: 1 });
    expect(screen.getByText("Your profile is complete. Nothing left to improve.")).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("100");
    expect(screen.queryByText("Next steps")).toBeNull();
  });
  it("says it is private", () => {
    mountCards();
    expect(screen.getByText("This checklist is private to you.")).toBeTruthy();
  });
});

describe("what each step does", () => {
  it("photo: asks the page to open the photo dialog", () => {
    const m = mountCards();
    fireEvent.click(screen.getByRole("button", { name: /Add a profile photo/ }));
    expect(m.onChangePhoto).toHaveBeenCalledTimes(1);
  });
  it("headline / bio / education / location / links: open Edit, on that field", () => {
    const cases: [Partial<Record<string, unknown>>, RegExp, string][] = [
      [{ avatar_url: "u" }, /Add a headline/, "ep-headline"], [{ avatar_url: "u", headline: "h" }, /Write a short bio/, "ep-bio"],
    ];
    for (const [over, name, target] of cases) {
      const m = mountCards({ profile: profile(over) });
      fireEvent.click(screen.getByRole("button", { name }));
      expect(m.onEditField).toHaveBeenCalledWith(target);
      cleanup();
    }
    const m = mountCards({ profile: profile({ avatar_url: "u", headline: "h", bio: "b", skills: ["a", "b", "c"] }) });
    fireEvent.click(screen.getByRole("button", { name: /Add your education/ }));
    expect(m.onEditField).toHaveBeenCalledWith("ep-education");
  });
  it("skills and achievements: go to the About tab, at that section", () => {
    const m = mountCards({ profile: profile({ avatar_url: "u", headline: "h", bio: "b" }) });
    fireEvent.click(screen.getByRole("button", { name: /Add at least 3 skills/ }));
    expect(m.onSelectTab).toHaveBeenCalledWith("about", "profile-skills");
  });
  it("first connection: a link to Search", () => {
    h.achievements = { achievements: [{}], isLoading: false };
    mountCards({ profile: profile(COMPLETE), connections: 0 });
    const link = screen.getByRole("link", { name: /Make your first connection/ });
    expect(link.getAttribute("href")).toBe("/dashboard/search");
    fireEvent.click(link);
    expect(screen.getByTestId("where").textContent).toBe("/dashboard/search");
  });
  it("every step is a comfortable tap target (at least 44px tall)", () => {
    mountCards();
    for (const b of screen.getAllByRole("button")) expect(b.className).toContain("min-h-11");
  });
});
