/**
 * Skills, Achievements and the Talent card, driven like a user would: type, click, confirm.
 * The hooks are the REAL ones, running against an in-memory database, so what is saved is what is checked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { createFakeSupabase, Row } from "@/test/fakeSupabase";

const h = vi.hoisted(() => ({
  fake: null as unknown as ReturnType<typeof import("@/test/fakeSupabase").createFakeSupabase>, db: {} as Record<string, Row[]>,
  toast: vi.fn(), updateProfile: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, updateProfile: h.updateProfile }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/integrations/supabase/client", () => ({ get supabase() { return h.fake.supabase; } }));

import { SkillsSection } from "./SkillsSection";
import { AchievementsSection } from "./AchievementsSection";
import { TalentSection } from "./TalentSection";
import type { ProfileData } from "@/hooks/useProfilePage";

const profileOf = (over: Record<string, unknown> = {}) => ({ id: "me", full_name: "Mia", skills: [], ...over }) as unknown as ProfileData;
function show(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
}
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  h.db = { profile_achievements: [], talents: [] };
  h.fake = createFakeSupabase(h.db);
  h.updateProfile.mockResolvedValue({ error: null });
});
afterEach(cleanup);

// ===================================================================================================
describe("Skills & Expertise: visitor", () => {
  it("sees the skills but no controls", () => {
    show(<SkillsSection profile={profileOf({ skills: ["Python", "React"] })} isOwner={false} />);
    expect(screen.getByText("Python")).toBeTruthy();
    expect(screen.getByText("React")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("sees nothing at all (not even a heading) when there are no skills", () => {
    const { container } = show(<SkillsSection profile={profileOf({ skills: [] })} isOwner={false} />);
    expect(container.textContent).toBe("");
  });
  it("copes with missing or odd data", () => {
    const { container } = show(<SkillsSection profile={profileOf({ skills: null })} isOwner={false} />);
    expect(container.textContent).toBe("");
  });
});

describe("Skills & Expertise: owner", () => {
  const owner = (skills: string[] = ["Python", "React"]) => show(<SkillsSection profile={profileOf({ skills })} isOwner />);
  const startEditing = () => fireEvent.click(screen.getByRole("button", { name: /Edit skills/ }));

  it("with none yet, offers to add some", () => {
    owner([]);
    expect(screen.getByText(/List the skills you bring/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add skills" }));
    expect(screen.getByLabelText("Add a skill")).toBeTruthy();
  });
  it("shows no per-skill controls until you choose Edit", () => {
    owner();
    expect(screen.queryByLabelText("Remove Python")).toBeNull();
    startEditing();
    expect(screen.getByLabelText("Remove Python")).toBeTruthy();
    expect(screen.getByLabelText("Edit Python")).toBeTruthy();
  });
  it("Done leaves edit mode", () => {
    owner(); startEditing();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByLabelText("Add a skill")).toBeNull();
  });
  it("adds a skill and saves the whole list to the profile", async () => {
    owner(); startEditing();
    type(screen.getByLabelText("Add a skill"), "Go");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ skills: ["Python", "React", "Go"] }));
    await waitFor(() => expect((screen.getByLabelText("Add a skill") as HTMLInputElement).value).toBe(""));
  });
  it("Enter adds, too", async () => {
    owner(); startEditing();
    const input = screen.getByLabelText("Add a skill");
    type(input, "Rust"); fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ skills: ["Python", "React", "Rust"] }));
  });
  it("a pasted list adds several at once", async () => {
    owner(); startEditing();
    type(screen.getByLabelText("Add a skill"), "Go, Rust; SQL");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ skills: ["Python", "React", "Go", "Rust", "SQL"] }));
  });
  it("Add is disabled until something is typed", () => {
    owner(); startEditing();
    expect((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("a duplicate (any capitalisation) is refused with a message and nothing is saved", async () => {
    owner(); startEditing();
    type(screen.getByLabelText("Add a skill"), "python");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already on your list/);
    expect(h.updateProfile).not.toHaveBeenCalled();
  });
  it("the message goes away when you start typing again", async () => {
    owner(); startEditing();
    const input = screen.getByLabelText("Add a skill");
    type(input, "python"); fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await screen.findByText(/already on your list/);
    type(input, "pyth");
    expect(screen.queryByText(/already on your list/)).toBeNull();
  });
  it("refuses a 31st skill", async () => {
    owner(Array.from({ length: 30 }, (_, i) => `skill${i}`)); startEditing();
    type(screen.getByLabelText("Add a skill"), "one more");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/up to 30/);
    expect(screen.getByText("30/30")).toBeTruthy();
    expect(h.updateProfile).not.toHaveBeenCalled();
  });
  it("removes a skill", async () => {
    owner(); startEditing();
    fireEvent.click(screen.getByLabelText("Remove Python"));
    await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ skills: ["React"] }));
  });
  it("renames a skill", async () => {
    owner(); startEditing();
    fireEvent.click(screen.getByLabelText("Edit Python"));
    const input = screen.getByLabelText("Rename Python") as HTMLInputElement;
    expect(input.value).toBe("Python");
    type(input, "Python 3"); fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(h.updateProfile).toHaveBeenCalledWith({ skills: ["Python 3", "React"] }));
  });
  it("renaming onto another skill is refused", async () => {
    owner(); startEditing();
    fireEvent.click(screen.getByLabelText("Edit Python"));
    const input = screen.getByLabelText("Rename Python");
    type(input, "react"); fireEvent.keyDown(input, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toMatch(/already on your list/);
    expect(h.updateProfile).not.toHaveBeenCalled();
  });
  it("Escape cancels a rename without saving", () => {
    owner(); startEditing();
    fireEvent.click(screen.getByLabelText("Edit Python"));
    const input = screen.getByLabelText("Rename Python");
    type(input, "Changed"); fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("Rename Python")).toBeNull();
    expect(screen.getByText("Python")).toBeTruthy();
    expect(h.updateProfile).not.toHaveBeenCalled();
  });
  it("if saving fails: says why, and the list goes back to what is really saved", async () => {
    h.updateProfile.mockResolvedValue({ error: new Error("network down") });
    owner(); startEditing();
    type(screen.getByLabelText("Add a skill"), "Go");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "network down" })));
    expect(screen.queryByText("Go", { selector: "li *, li" })).toBeNull();
    expect((screen.getByLabelText("Add a skill") as HTMLInputElement).value).toBe("Go"); // what you typed is kept
  });
  it("shows the new skill immediately, while the save is still in flight", async () => {
    let finish: (v: { error: null }) => void = () => undefined;
    h.updateProfile.mockReturnValue(new Promise((r) => { finish = r; }));
    owner(); startEditing();
    type(screen.getByLabelText("Add a skill"), "Go");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Go", { selector: "li *, li" })).toBeTruthy();
    finish({ error: null });
  });
  it("saves only the skills (never any contact field)", async () => {
    owner(); startEditing();
    type(screen.getByLabelText("Add a skill"), "Go");
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(h.updateProfile).toHaveBeenCalled());
    expect(Object.keys(h.updateProfile.mock.calls[0][0])).toEqual(["skills"]);
  });
});

// ===================================================================================================
describe("Achievements", () => {
  const ach = (over: Row = {}) => ({ id: "a1", user_id: "me", title: "Won the hackathon", description: "1st of 400", achieved_on: "2026-03-15", url: "https://example.com/win", created_at: "2026-03-16T00:00:00Z", ...over });
  const owner = () => show(<AchievementsSection profile={profileOf()} isOwner />);
  const visitor = () => show(<AchievementsSection profile={profileOf({ id: "someone" })} isOwner={false} />);
  const dialog = () => within(screen.getByRole("dialog"));

  it("lists achievements newest first, with date, description and a link", async () => {
    h.db.profile_achievements.push(ach({ id: "old", title: "Older", achieved_on: "2024-01-10", url: null, description: null }), ach());
    visitor_for_me();
    await screen.findByText("Won the hackathon");
    const titles = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(titles[0]).toContain("Won the hackathon");
    expect(titles[1]).toContain("Older");
    expect(screen.getByText("March 2026")).toBeTruthy();
    expect(screen.getByText("1st of 400")).toBeTruthy();
    expect((screen.getByRole("link", { name: /View link/ }) as HTMLAnchorElement).href).toBe("https://example.com/win");
  });
  function visitor_for_me() { show(<AchievementsSection profile={profileOf({ id: "me" })} isOwner={false} />); }

  it("opens a link safely (new tab, no opener) and never a javascript: link", async () => {
    h.db.profile_achievements.push(ach({ url: "javascript:alert(1)" }), ach({ id: "a2", title: "Second", url: "github.com/me" }));
    visitor_for_me();
    await screen.findByText("Second");
    const links = screen.getAllByRole("link") as HTMLAnchorElement[];
    expect(links).toHaveLength(1);
    expect(links[0].href).toBe("https://github.com/me");
    expect(links[0].rel).toContain("noopener");
    expect(links[0].target).toBe("_blank");
  });
  it("a visitor gets no add, edit or delete controls", async () => {
    h.db.profile_achievements.push(ach({ user_id: "someone" }));
    visitor();
    await screen.findByText("Won the hackathon");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("a visitor sees nothing when the person has no achievements", async () => {
    const { container } = visitor();
    await waitFor(() => expect(container.textContent).toBe(""));
  });
  it("shows a loading state first", () => {
    const { container } = owner();
    expect(container.querySelector('[class*="animate-pulse"]')).toBeTruthy();
  });
  it("if loading fails, says so and lets you try again", async () => {
    h.fake.failNext["profile_achievements:select"] = "boom";
    owner();
    expect(await screen.findByText(/Couldn't load achievements/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Add a win, an award/)).toBeTruthy();
  });

  it("owner with none: invites them to add the first", async () => {
    owner();
    expect(await screen.findByText(/Add a win, an award/)).toBeTruthy();
  });
  it("an empty form is refused with a clear message and nothing is saved", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    fireEvent.click(dialog().getByRole("button", { name: "Add achievement" }));
    expect((await dialog().findByRole("alert")).textContent).toBe("Give it a title.");
    expect(h.db.profile_achievements).toHaveLength(0);
  });
  it("adds an achievement: saved under the owner, dialog closes, list updates", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText("Title"), "  Shipped v1  ");
    type(dialog().getByLabelText(/Date/), "2026-02-01");
    type(dialog().getByLabelText(/Link/), "example.com/v1");
    type(dialog().getByLabelText(/Description/), "First public release");
    fireEvent.click(dialog().getByRole("button", { name: "Add achievement" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.db.profile_achievements[0]).toMatchObject({ user_id: "me", title: "Shipped v1", achieved_on: "2026-02-01", url: "https://example.com/v1", description: "First public release" });
    expect(await screen.findByText("Shipped v1")).toBeTruthy();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Achievement added" }));
  });
  it("the date picker can't pick a future day, and typing one is refused", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    const date = dialog().getByLabelText(/Date/) as HTMLInputElement;
    expect(date.max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    type(dialog().getByLabelText("Title"), "x");
    type(date, "2999-01-01");
    fireEvent.click(dialog().getByRole("button", { name: "Add achievement" }));
    expect((await dialog().findByRole("alert")).textContent).toMatch(/future/);
    expect(h.db.profile_achievements).toHaveLength(0);
  });
  it("a javascript: link is refused", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText("Title"), "x");
    type(dialog().getByLabelText(/Link/), "javascript:alert(1)");
    fireEvent.click(dialog().getByRole("button", { name: "Add achievement" }));
    expect((await dialog().findByRole("alert")).textContent).toMatch(/valid web link/);
    expect(h.db.profile_achievements).toHaveLength(0);
  });
  it("shows every problem at once, and clears one when you fix it", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText(/Link/), "nope:x");
    fireEvent.click(dialog().getByRole("button", { name: "Add achievement" }));
    expect((await dialog().findAllByRole("alert")).length).toBe(2);
    type(dialog().getByLabelText("Title"), "Fixed");
    expect(dialog().getAllByRole("alert").length).toBe(1);
  });
  it("counts the description characters", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText(/Description/), "hello");
    expect(dialog().getByText("5/500")).toBeTruthy();
  });
  it("Cancel closes without saving", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText("Title"), "Draft");
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.db.profile_achievements).toHaveLength(0);
  });
  it("a fresh Add dialog is empty even after an earlier one was cancelled", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText("Title"), "Draft");
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Add achievement" }));
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("");
  });
  it("if saving fails, the dialog stays open with everything you typed, and the reason is shown", async () => {
    owner();
    fireEvent.click(await screen.findByRole("button", { name: "Add achievement" }));
    type(dialog().getByLabelText("Title"), "Important");
    h.fake.failNext["profile_achievements:insert"] = "You can list up to 50 achievements";
    fireEvent.click(dialog().getByRole("button", { name: "Add achievement" }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You can list up to 50 achievements" })));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("Important");
  });

  it("edits an existing one: the form is pre-filled and the change is saved", async () => {
    h.db.profile_achievements.push(ach());
    owner();
    fireEvent.click(await screen.findByLabelText("Edit Won the hackathon"));
    expect((dialog().getByLabelText("Title") as HTMLInputElement).value).toBe("Won the hackathon");
    expect((dialog().getByLabelText(/Date/) as HTMLInputElement).value).toBe("2026-03-15");
    type(dialog().getByLabelText("Title"), "Won the national hackathon");
    fireEvent.click(dialog().getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.db.profile_achievements[0].title).toBe("Won the national hackathon");
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Achievement updated" }));
  });
  it("can clear the optional parts when editing", async () => {
    h.db.profile_achievements.push(ach());
    owner();
    fireEvent.click(await screen.findByLabelText("Edit Won the hackathon"));
    type(dialog().getByLabelText(/Link/), ""); type(dialog().getByLabelText(/Description/), ""); type(dialog().getByLabelText(/Date/), "");
    fireEvent.click(dialog().getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.db.profile_achievements[0]).toMatchObject({ url: null, description: null, achieved_on: null });
  });

  it("deleting asks first; confirming removes it", async () => {
    h.db.profile_achievements.push(ach());
    owner();
    fireEvent.click(await screen.findByLabelText("Delete Won the hackathon"));
    expect(h.db.profile_achievements).toHaveLength(1);
    expect(screen.getByText(/will be removed from your profile/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.db.profile_achievements).toHaveLength(0));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Achievement deleted" }));
  });
  it("cancelling the confirmation keeps it", async () => {
    h.db.profile_achievements.push(ach());
    owner();
    fireEvent.click(await screen.findByLabelText("Delete Won the hackathon"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText(/will be removed/)).toBeNull());
    expect(h.db.profile_achievements).toHaveLength(1);
  });

  it("at the 50 limit: Add is disabled and the reason is shown", async () => {
    for (let i = 0; i < 50; i++) h.db.profile_achievements.push(ach({ id: `a${i}`, title: `Item ${i}`, achieved_on: "2026-01-01" }));
    owner();
    await screen.findByText("Item 0");
    expect((screen.getByRole("button", { name: /^Add$/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/reached the limit of 50/)).toBeTruthy();
  });
});

// ===================================================================================================
describe("Talent profile card", () => {
  const talent = (over: Row = {}) => ({ id: "t1", user_id: "me", title: "Full-stack builder", skills: ["React", "Supabase"], experience_years: 3, availability: "available", bio: "I build things", updated_at: "2026-02-01", expected_salary_min: 90000, expected_salary_max: 150000, resume_url: "https://private/resume.pdf", ...over });

  it("shows the title, availability, experience, skills and a link to the full profile", async () => {
    h.db.talents.push(talent());
    show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    expect(await screen.findByText("Full-stack builder")).toBeTruthy();
    expect(screen.getByText("Available · 3 years of experience")).toBeTruthy();
    expect(screen.getByText("React")).toBeTruthy();
    expect(screen.getByText("I build things")).toBeTruthy();
    expect((screen.getByRole("link", { name: "View Talent profile" }) as HTMLAnchorElement).getAttribute("href")).toBe("/dashboard/talent/t1");
  });
  it("never shows salary, resume or private links", async () => {
    h.db.talents.push(talent());
    const { container } = show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    await screen.findByText("Full-stack builder");
    expect(container.textContent).not.toMatch(/salary|resume|90000|150000|private/i);
  });
  it("the owner's link says 'Open my Talent profile'", async () => {
    h.db.talents.push(talent());
    show(<TalentSection profile={profileOf({ id: "me" })} isOwner />);
    expect(await screen.findByRole("link", { name: "Open my Talent profile" })).toBeTruthy();
  });
  it("singular wording for one year, and nothing about experience when unknown", async () => {
    h.db.talents.push(talent({ experience_years: 1, availability: "open" }));
    const { unmount } = show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    expect(await screen.findByText("Open to opportunities · 1 year of experience")).toBeTruthy();
    unmount(); cleanup();
    h.db.talents[0] = talent({ experience_years: null, availability: null });
    show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    await screen.findByText("Full-stack builder");
    expect(screen.queryByText(/experience/)).toBeNull();
  });
  it("shows at most 8 skills, then '+N more'", async () => {
    h.db.talents.push(talent({ skills: Array.from({ length: 11 }, (_, i) => `Skill${i}`) }));
    show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    await screen.findByText("Skill0");
    expect(screen.getByText("+3 more")).toBeTruthy();
    expect(screen.queryByText("Skill8")).toBeNull();
  });
  it("a visitor sees nothing when there is no Talent profile", async () => {
    const { container } = show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    await waitFor(() => expect(container.querySelector('[class*="animate-pulse"]')).toBeNull());
    expect(container.textContent).toBe("");
  });
  it("the owner with none is invited to create one", async () => {
    show(<TalentSection profile={profileOf({ id: "me" })} isOwner />);
    const link = await screen.findByRole("link", { name: /Create Talent profile/ });
    expect(link.getAttribute("href")).toBe("/dashboard/talents");
  });
  it("asks only for the safe columns", async () => {
    h.db.talents.push(talent());
    show(<TalentSection profile={profileOf({ id: "me" })} isOwner={false} />);
    await screen.findByText("Full-stack builder");
    expect(h.fake.calls.find((c) => c.table === "talents")!.cols).toBe("id, title, skills, experience_years, availability, bio, resume_uploaded_at, resume_name");
  });
});
