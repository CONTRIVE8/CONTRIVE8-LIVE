/**
 * The unified profile page: ONE page, owner view vs visitor view decided by
 * currentUser.id === profile.id. (The database tests prove the rules are
 * enforced; these prove the page only offers what each person may do and that
 * every button calls the right thing.)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
Element.prototype.scrollIntoView = vi.fn();

const h = vi.hoisted(() => ({
  toast: vi.fn(), navigateToMessage: vi.fn(), signOut: vi.fn(), updateProfile: vi.fn(), checkUsername: vi.fn(), refetch: vi.fn(),
  imageStart: vi.fn(), imageClear: vi.fn(), report: vi.fn(), unsavePost: vi.fn(), unsaveIdea: vi.fn(), unsaveLearning: vi.fn(), unsaveHackathon: vi.fn(),
  s: {
    me: "me-id",
    data: { profile: null as unknown, isLoading: false, isError: false, notFound: false },
    counts: { posts: 134, connections: 172 } as { posts: number; connections: number | null } | undefined,
    connState: "NONE",
    connList: [] as { id: string; full_name: string; username: string | null; avatar_url: null; headline: string | null }[],
    reposts: [] as { id: string; created_at: string; caption: string | null; kind: string; post: { id: string } }[],
    posts: [] as { id: string }[],
    hasImage: false,
    liked: [] as unknown[], commented: [] as unknown[],
    savedPosts: [] as { id: string }[], savedShorts: [] as { id: string; title: string; thumbnail_url: string | null }[],
    savedHackathons: [] as Record<string, unknown>[], savedLearning: { items: [] as Record<string, unknown>[], unavailable: 0 },
    savedIdeas: { ideas: [] as { id: string; title: string; description: string; domain: string; ownerName?: string; savedAt?: string }[], unavailable: 0 },
    achievements: [] as { id: string; user_id: string; title: string; description: string | null; achieved_on: string | null; url: string | null; created_at: string }[],
    mutual: null as null | { total: number; people: { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null }[] },
    mutualList: null as null | { total: number; people: { id: string; full_name: string | null; username: string | null; avatar_url: string | null; headline: string | null }[] },
    mutualArgs: [] as unknown[][],
    talent: null as null | { id: string; title: string; skills: string[]; experience_years: number | null; availability: string | null; bio: string | null },
  },
  conn: { send: vi.fn(), accept: vi.fn(), ignore: vi.fn(), cancel: vi.fn(), disconnect: vi.fn() },
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: h.s.me }, profile: { phone: "" }, signOut: h.signOut, updateProfile: h.updateProfile, checkUsernameAvailable: h.checkUsername }),
}));
const mutation = () => ({ mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false });
vi.mock("@/hooks/useAchievements", () => ({ useAchievements: () => ({ achievements: h.s.achievements, isLoading: false, isError: false, refetch: vi.fn(), add: mutation(), update: mutation(), remove: mutation() }) }));
vi.mock("@/hooks/useMutualConnections", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useMutualConnections")>()),
  useMutualPreview: (...a: unknown[]) => { h.s.mutualArgs.push(a); return { data: h.s.mutual }; },
  useMutualList: () => ({ data: h.s.mutualList ? { pages: [h.s.mutualList] } : undefined, isLoading: false, isError: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn() }),
}));
vi.mock("@/hooks/useProfileTalent", () => ({ useProfileTalent: () => ({ data: h.s.talent, isLoading: false }) }));
vi.mock("@/hooks/useNavigateToMessage", () => ({ useNavigateToMessage: () => ({ navigateToMessage: h.navigateToMessage }) }));
vi.mock("@/hooks/useProfilePage", () => ({
  useProfileData: () => ({ ...h.s.data, refetch: h.refetch }),
  useProfileCounts: () => ({ data: h.s.counts, isLoading: false }),
  RequestLookupError: class RequestLookupError extends Error {},
  useConnectionActions: () => ({ state: h.s.connState, isLoading: false, isBusy: false, ...h.conn }),
  useConnectionList: () => ({ data: { pages: [h.s.connList] }, isLoading: false, isError: false, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), refetch: vi.fn() }),
  useProfileImage: () => ({ hasImage: h.s.hasImage, currentUrl: h.s.hasImage ? "https://x/old.png" : null, start: h.imageStart, clear: h.imageClear }),
  useReportProfile: () => ({ mutateAsync: h.report }),
}));
const q = (data: unknown) => ({ data, isLoading: false, isError: false, refetch: vi.fn() });
vi.mock("@/hooks/useProfileActivity", () => ({
  useLikedItems: () => q(h.s.liked), useCommentedItems: () => q(h.s.commented), useSavedIdeas: () => q(h.s.savedIdeas),
  useUnsaveIdea: () => ({ mutate: h.unsaveIdea, isPending: false }),
  useSavedLearning: () => q(h.s.savedLearning ?? { items: [], unavailable: 0 }), useUnsaveLearning: () => ({ mutate: h.unsaveLearning, isPending: false }),
}));
vi.mock("@/hooks/useHackRadar", () => ({
  useSavedHackathons: () => q(h.s.savedHackathons ?? []), useToggleSave: () => ({ mutate: h.unsaveHackathon, isPending: false }),
}));
vi.mock("@/hooks/useLearning", () => ({ thumbnailUrl: (p: string | null) => (p ? `https://cdn/${p}` : null) }));
vi.mock("@/hooks/useSavedPosts", () => ({ useSavedPosts: () => ({ savedPosts: h.s.savedPosts, savedShorts: h.s.savedShorts, isLoading: false, unsavePost: { mutate: h.unsavePost, isPending: false } }) }));
// the unified Saved screen has its own tests (SavedContent.test.tsx); here it only has to be the thing the Saved Content sub-tab shows
vi.mock("@/components/saved/SavedContent", () => ({ SavedContent: () => (
  <div data-testid="saved-screen">{[...h.s.savedPosts, ...h.s.savedShorts].map((x: { id: string; title?: string }) => <span key={x.id}>{x.title ?? `post ${x.id}`}</span>)}</div>) }));
vi.mock("@/hooks/usePosts", () => ({ usePosts: () => ({ posts: h.s.posts, isLoading: false, error: null, refetch: vi.fn(), deletePost: { mutate: vi.fn() } }) }));
vi.mock("@/hooks/useShorts", () => ({ useShorts: () => ({ shorts: [], isLoading: false }) }));
vi.mock("@/hooks/useReposts", () => ({ useUserReposts: () => ({ data: h.s.reposts ?? [], isLoading: false, isError: false, refetch: vi.fn() }) }));
vi.mock("@/components/social/RepostButton", () => ({ RepostButton: () => <button>repost</button> }));
vi.mock("@/components/social/PostCard", () => ({ PostCard: ({ post }: { post: { id: string } }) => <div data-testid="post">post {post.id}</div> }));
vi.mock("@/components/social/CreatePostModal", () => ({ CreatePostModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">composer open</div> : null) }));
vi.mock("@tanstack/react-query", async (orig) => ({ ...(await orig<typeof import("@tanstack/react-query")>()), useQuery: () => ({ data: 12 }), useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));

import ProfilePage from "./ProfilePage";

const profile = (over: Record<string, unknown> = {}) => ({
  id: "alice-id", full_name: "Aditya Pandey", username: "adityapandey", avatar_url: null, cover_url: null,
  headline: "Data Science Student | Builder | Innovator", profile_visibility: "public", is_verified: false, is_mentor: false, is_talent: false,
  created_at: "2026-01-15T00:00:00Z", can_view_content: true, bio: "I build things", location: "Lucknow", education: "B.Tech", college: "SRMCEM",
  branch: "CSE", skills: ["python"], interests: ["AI"], tech_stack: null, website: null, linkedin_url: null, github_url: null, twitter_url: null, portfolio_url: null,
  ...over,
});

import { useLocation } from "react-router-dom";
const Where = () => <output data-testid="where">{useLocation().pathname}</output>;

let root: Root;
function mount(opts: { owner?: boolean; entry?: string; profileOver?: Record<string, unknown> } = {}) {
  const { owner = false, entry = "/dashboard/profile/@adityapandey", profileOver } = opts;
  h.s.data.profile = profile({ id: owner ? h.s.me : "alice-id", ...profileOver });
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root.render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/dashboard/profile" element={<><ProfilePage /><Where /></>} />
        <Route path="/dashboard/profile/:handle" element={<><ProfilePage /><Where /></>} />
        <Route path="/dashboard/user/:userId" element={<><ProfilePage byId /><Where /></>} />
        <Route path="*" element={<div>elsewhere</div>} />
      </Routes>
    </MemoryRouter>,
  ));
}
const body = () => document.body.textContent ?? "";
const all = (sel: string) => Array.from(document.body.querySelectorAll(sel)) as HTMLElement[];
const btn = (text: string) => all('button, [role="menuitem"], a').find((e) => e.textContent?.trim() === text);
const label = (l: string) => document.body.querySelector(`[aria-label="${l}"]`) as HTMLElement | null;
const click = async (el: Element | null | undefined) => { expect(el, "element to click").toBeTruthy(); await act(async () => (el as HTMLElement).click()); };
const openMenu = (el: Element | null) => act(() => { el?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const typeInto = (el: HTMLInputElement, v: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const tabNames = () => all('[role="tab"]').map((t) => t.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
  Object.assign(h.s, { me: "me-id", counts: { posts: 134, connections: 172 }, connState: "NONE", connList: [], posts: [], reposts: [], hasImage: false, liked: [], commented: [], savedPosts: [], savedShorts: [], savedIdeas: { ideas: [], unavailable: 0 }, savedHackathons: [], savedLearning: { items: [], unavailable: 0 } });
  Object.assign(h.s.data, { profile: null, isLoading: false, isError: false, notFound: false });
  h.s.achievements = []; h.s.talent = null; h.s.mutual = null; h.s.mutualList = null; h.s.mutualArgs = []; window.localStorage.clear();
  h.updateProfile.mockResolvedValue({ error: null });
  h.checkUsername.mockResolvedValue(true);
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
  (navigator as unknown as { share?: unknown }).share = undefined;
});

describe("identity and metrics (both views)", () => {
  it("shows Full Name, @username and the headline", () => {
    mount();
    expect(body()).toContain("Aditya Pandey");
    expect(body()).toContain("@adityapandey");
    expect(body()).toContain("Data Science Student | Builder | Innovator");
    expect(body()).toContain("SRMCEM");
  });
  it("shows ONLY Posts and Connections, with the numbers from the database", () => {
    mount();
    const metrics = all("header button").filter((b) => /^(\d|–)/.test(b.textContent ?? ""));
    expect(metrics.map((m) => m.textContent)).toEqual(["134Posts", "172Connections"]);
    expect(body()).not.toMatch(/followers|following|projects/i);
  });
  it("HIDES the Connections number (shows no '0' either) when the person keeps their connections private", () => {
    h.s.counts = { posts: 134, connections: null };
    mount();
    const metrics = all("header button").filter((b) => /^(\d|–)/.test(b.textContent ?? ""));
    expect(metrics.map((m) => m.textContent)).toEqual(["134Posts"]);
    expect(body()).not.toContain("Connections");
  });
  it("shows a dash rather than inventing a number when counts are unavailable", () => {
    h.s.counts = undefined;
    mount();
    expect(all("button").some((b) => b.textContent === "–Posts")).toBe(true);
  });
  it("clicking Posts opens the Posts tab", async () => {
    mount({ entry: "/dashboard/profile/@adityapandey?tab=about" });
    await click(all("button").find((b) => b.textContent === "134Posts"));
    expect(all('[role="tab"]').find((x) => x.getAttribute("aria-selected") === "true")?.textContent).toBe("Posts");
  });
  it("clicking Connections opens the list, and every person links to their own profile", async () => {
    h.s.connList = [{ id: "c1", full_name: "Carol", username: "carol_c", avatar_url: null, headline: "Designer" }, { id: "c2", full_name: "No Handle", username: null, avatar_url: null, headline: null }];
    mount();
    await click(all("button").find((b) => b.textContent === "172Connections"));
    const links = all('[role="dialog"] a');
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/dashboard/profile/@carol_c", "/dashboard/user/c2"]);
    expect(body()).toContain("@carol_c");
  });
});

describe("OWNER view", () => {
  it("offers Edit profile, Share and More - and none of the visitor actions", () => {
    mount({ owner: true });
    expect(btn("Edit profile")).toBeTruthy();
    expect(btn("Share")).toBeTruthy();
    expect(label("More actions")).toBeTruthy();
    for (const v of ["Connect", "Message", "Accept", "Ignore", "Request sent", "Connected"]) expect(btn(v), v).toBeFalsy();
  });
  it("can change the profile photo and cover", () => {
    mount({ owner: true });
    expect(label("Change profile photo")).toBeTruthy();
    expect(label("Edit cover photo")).toBeTruthy();
  });
  it("has NO profile-views card, and nothing is left in its place", () => {
    mount({ owner: true });
    expect(body()).not.toMatch(/profile views?|last 30 days|only you can see this/i);
    // nothing empty is left behind: every block in the page grid has content (the side column only exists when it has a card)
    const grid = document.body.querySelector('[role="tablist"]')!.parentElement!;
    for (const child of Array.from(grid.children)) expect(child.textContent?.trim() || child.querySelector("svg,button,input,img"), child.className).toBeTruthy();
  });
  it("has the post composer, which opens the existing composer", async () => {
    mount({ owner: true });
    await click(btn("Share your ideas, progress, achievements or thoughts..."));
    expect(body()).toContain("composer open");
  });
  it("owner empty state invites them to post", () => {
    mount({ owner: true });
    expect(body()).toContain("No posts yet");
    expect(body()).toContain("Share your ideas, progress or innovation journey.");
  });
  it("More menu: copy link, Privacy, settings and sign out", async () => {
    mount({ owner: true });
    await openMenu(label("More actions"));
    const items = all('[role="menuitem"]').map((i) => i.textContent);
    expect(items).toEqual(expect.arrayContaining(["Copy profile link", "Privacy", "Profile settings", "Sign out"]));
    expect(items).not.toContain("Report profile");
  });
  it("Sign out really signs out", async () => {
    mount({ owner: true });
    await openMenu(label("More actions"));
    await click(btn("Sign out"));
    expect(h.signOut).toHaveBeenCalled();
  });
  it("Privacy opens the privacy dialog and switching it saves the setting", async () => {
    mount({ owner: true });
    await openMenu(label("More actions"));
    await click(btn("Privacy"));
    expect(body()).toContain("Anyone on CONTRIVE8 can see your profile");
    await click(label("Private profile"));
    expect(h.updateProfile).toHaveBeenCalledWith({ profile_visibility: "private" });
  });
});

describe("Edit profile", () => {
  const open = async () => { mount({ owner: true }); await click(btn("Edit profile")); };
  const field = (id: string) => document.body.querySelector(`#${id}`) as HTMLInputElement;

  it("opens pre-filled with the current details", async () => {
    await open();
    expect(field("ep-name").value).toBe("Aditya Pandey");
    expect(field("ep-username").value).toBe("adityapandey");
    expect(field("ep-college").value).toBe("SRMCEM");
  });
  it("cannot be saved without a name", async () => {
    await open();
    await typeInto(field("ep-name"), "   ");
    expect((all('[role="dialog"] button').find((b) => b.textContent === "Save") as HTMLButtonElement).disabled).toBe(true);
  });
  it("saves the edits, trimming and clearing empty fields", async () => {
    await open();
    await typeInto(field("ep-headline"), "  New headline  ");
    await typeInto(field("ep-branch"), "");
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Save"));
    expect(h.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ full_name: "Aditya Pandey", username: "adityapandey", headline: "New headline", branch: null }));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Profile updated successfully" }));
  });
  it("refuses a username that is taken, and doesn't let you save", async () => {
    h.checkUsername.mockResolvedValue(false);
    vi.useFakeTimers();
    await open();
    await typeInto(field("ep-username"), "someone_else");
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    vi.useRealTimers();
    expect(body()).toContain("That username is taken");
    expect((all('[role="dialog"] button').find((b) => b.textContent === "Save") as HTMLButtonElement).disabled).toBe(true);
  });
  it("accepts an available username and normalises it to lowercase", async () => {
    vi.useFakeTimers();
    await open();
    await typeInto(field("ep-username"), "New_Name");
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    vi.useRealTimers();
    expect(h.checkUsername).toHaveBeenCalledWith("new_name");
    expect(body()).toContain("Available");
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Save"));
    expect(h.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ username: "new_name" }));
  });
  it("rejects an invalid username without even asking the server", async () => {
    vi.useFakeTimers();
    await open();
    await typeInto(field("ep-username"), "a b");
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    vi.useRealTimers();
    expect(h.checkUsername).not.toHaveBeenCalled();
    expect(body()).toContain("lowercase letters, numbers");
  });
  it("shows the reason when saving fails and does not claim success", async () => {
    h.updateProfile.mockResolvedValue({ error: new Error("database says no") });
    await open();
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Save"));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "database says no" }));
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Profile updated" }));
  });
});

describe("VISITOR view", () => {
  it("never offers owner controls", () => {
    mount();
    for (const v of ["Edit profile"]) expect(btn(v), v).toBeFalsy();
    expect(label("Change profile photo")).toBeFalsy();
    expect(label("Edit cover photo")).toBeFalsy();
    expect(body()).not.toContain("profile views");
    expect(btn("Share your ideas, progress, achievements or thoughts...")).toBeFalsy(); // no composer on someone else's profile
  });
  it("sees only Posts, SeedShorts and About - and ?tab=saved just lands on Posts", () => {
    mount({ entry: "/dashboard/profile/@adityapandey?tab=saved" });
    expect(tabNames()).toEqual(["Posts", "Reposts", "SeedShorts", "About"]);
    expect(all('[role="tab"]').find((t) => t.getAttribute("aria-selected") === "true")?.textContent).toBe("Posts");
  });
  it("More menu: copy link and Report - no owner options", async () => {
    mount();
    await openMenu(label("More actions"));
    const items = all('[role="menuitem"]').map((i) => i.textContent);
    expect(items).toEqual(["Copy profile link", "Report profile"]);
  });
  it("Report opens a dialog (and is never shown on your own profile)", async () => {
    mount();
    await openMenu(label("More actions"));
    await click(btn("Report profile"));
    expect(body()).toContain("Report this profile");
  });

  describe.each([
    ["NONE", ["Connect", "Message"], ["Accept", "Ignore", "Request sent", "Connected"]],
    ["REQUEST_SENT", ["Request sent", "Message"], ["Connect", "Accept", "Connected"]],
    ["REQUEST_RECEIVED", ["Accept", "Ignore", "Message"], ["Connect", "Request sent", "Connected"]],
    ["CONNECTED", ["Connected", "Message"], ["Connect", "Accept", "Request sent"]],
  ])("connection state %s", (state, shown, hidden) => {
    beforeEach(() => { h.s.connState = state; h.s.posts = [{ id: "p1" }]; });
    it(`offers ${shown.join(" + ")}`, () => {
      mount();
      for (const s of shown) expect(btn(s) || label(`${s}. Options`), s).toBeTruthy();
      for (const s of hidden) expect(btn(s) || label(`${s}. Options`), `not ${s}`).toBeFalsy();
    });
    it("still shows the public posts - connection never gates public content", () => {
      mount();
      expect(all('[data-testid="post"]').length).toBe(1);
      expect(body()).not.toMatch(/connect to (view|see|unlock)/i);
      expect(body()).not.toMatch(/send a connection request to/i);
    });
    it("still shows the Posts, SeedShorts and About tabs", () => {
      mount();
      expect(tabNames()).toEqual(["Posts", "Reposts", "SeedShorts", "About"]);
    });
  });

  it("Connect sends a request", async () => { mount(); await click(btn("Connect")); expect(h.conn.send).toHaveBeenCalledTimes(1); });
  it("Accept and Ignore act on the incoming request", async () => {
    h.s.connState = "REQUEST_RECEIVED";
    mount();
    await click(btn("Accept")); expect(h.conn.accept).toHaveBeenCalledTimes(1);
    await click(btn("Ignore")); expect(h.conn.ignore).toHaveBeenCalledTimes(1);
  });
  it("Message opens the existing messaging flow for that person", async () => {
    mount();
    await click(btn("Message"));
    expect(h.navigateToMessage).toHaveBeenCalledWith("alice-id");
  });
  it("a sent request can be withdrawn", async () => {
    h.s.connState = "REQUEST_SENT";
    mount();
    await openMenu(label("Request sent. Options"));
    await click(btn("Withdraw request"));
    expect(h.conn.cancel).toHaveBeenCalledTimes(1);
  });
  it("removing a connection asks first, and only then does it", async () => {
    h.s.connState = "CONNECTED";
    mount();
    await openMenu(label("Connected. Options"));
    await click(btn("Remove connection"));
    expect(body()).toContain("Remove Aditya Pandey from your connections?");
    expect(h.conn.disconnect).not.toHaveBeenCalled();
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Remove connection"));
    expect(h.conn.disconnect).toHaveBeenCalledTimes(1);
  });
  it("does not add a second toast of its own: the existing connection actions already show success and errors", async () => {
    h.conn.send.mockRejectedValue(new Error("You can ask again after 7 days."));
    mount();
    await click(btn("Connect"));
    expect(h.toast).not.toHaveBeenCalled(); // the shared mutation shows the reason; the page must not repeat it
  });
  it("but does report when the request it was asked to act on has vanished", async () => {
    const { RequestLookupError } = await import("@/hooks/useProfilePage");
    h.s.connState = "REQUEST_RECEIVED";
    h.conn.accept.mockRejectedValue(new RequestLookupError("That request is no longer pending."));
    mount();
    await click(btn("Accept"));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "That request is no longer pending." }));
  });
  it("visitor empty state for posts", () => {
    mount();
    expect(body()).toContain("No public posts yet");
  });
});

describe("Share", () => {
  it("copies a link that resolves to this profile and confirms", async () => {
    mount();
    await click(btn("Share"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/dashboard/profile/@adityapandey`);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Profile link copied" }));
  });
  it("uses the native share sheet where there is one", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    (navigator as unknown as { share: unknown }).share = share;
    mount();
    await click(btn("Share"));
    expect(share).toHaveBeenCalledWith({ title: "Aditya Pandey on CONTRIVE8", url: `${window.location.origin}/dashboard/profile/@adityapandey` });
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });
  it("Copy profile link in More works too", async () => {
    mount();
    await openMenu(label("More actions"));
    await click(btn("Copy profile link"));
    expect(navigator.clipboard.writeText).toHaveBeenCalled();
  });
});

describe("PRIVATE profile viewed by someone who isn't connected", () => {
  it("shows the identity card and a clear notice, but no tabs or content", () => {
    mount({ profileOver: { can_view_content: false, bio: null, profile_visibility: "private" } });
    expect(body()).toContain("Aditya Pandey");
    expect(body()).toContain("@adityapandey");
    expect(body()).toContain("This profile is private");
    expect(document.body.querySelector('[role="tablist"]')).toBeNull();
    expect(all('[data-testid="post"]').length).toBe(0);
  });
  it("still lets them Connect and Message", async () => {
    mount({ profileOver: { can_view_content: false } });
    expect(btn("Connect")).toBeTruthy();
    expect(btn("Message")).toBeTruthy();
  });
  it("the owner of a private profile still sees all their own tabs", () => {
    mount({ owner: true, profileOver: { profile_visibility: "private", can_view_content: true } });
    expect(tabNames()).toEqual(expect.arrayContaining(["Posts", "About"]));
  });
});

describe("loading, errors and not found", () => {
  it("shows a skeleton while loading, not half a profile", () => {
    h.s.data.isLoading = true;
    mount();
    expect(document.body.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(body()).not.toContain("Aditya Pandey");
  });
  it("shows an error with a working Retry", async () => {
    h.s.data.isError = true;
    mount();
    expect(body()).toContain("Couldn't load this profile");
    await click(btn("Retry"));
    expect(h.refetch).toHaveBeenCalled();
  });
  it("shows 'Profile not found' for an unknown handle", () => {
    h.s.data.notFound = true; h.s.data.profile = null;
    const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
    act(() => root.render(<MemoryRouter initialEntries={["/dashboard/profile/@nobody"]}><Routes><Route path="/dashboard/profile/:handle" element={<ProfilePage />} /></Routes></MemoryRouter>));
    expect(body()).toContain("Profile not found");
    expect(btn("Search people")).toBeTruthy();
  });
});

describe("Reposts tab", () => {
  const tabBtn = () => all('[role="tab"]').find((t) => t.textContent === "Reposts");
  it("sits right after Posts, for the owner and for visitors", () => {
    for (const owner of [true, false]) { mount({ owner }); expect(tabNames().slice(0, 2)).toEqual(["Posts", "Reposts"]); }
  });
  it("owner with no reposts: a clear empty state that points to Home", async () => {
    mount({ owner: true });
    await click(tabBtn());
    expect(body()).toContain("No reposts yet");
  });
  it("a visitor's empty state does not suggest they repost", async () => {
    mount({ owner: false });
    await click(tabBtn());
    expect(body()).toContain("No reposts to show");
    expect(body()).not.toContain("Browse Home");
  });
  it("each repost says who reposted, shows their thoughts, and renders the ORIGINAL post (not a copy)", async () => {
    h.s.reposts = [{ id: "r1", created_at: "2026-10-01T00:00:00Z", caption: "Worth a read", kind: "post", post: { id: "orig-1" } }];
    mount({ owner: true });
    await click(tabBtn());
    expect(body()).toContain("You reposted");
    expect(body()).toContain("Worth a read");
    expect(body()).toContain("post orig-1");
    h.s.reposts = [];
  });
  it("on someone else's profile it names them", async () => {
    h.s.reposts = [{ id: "r1", created_at: "2026-10-01T00:00:00Z", caption: null, kind: "post", post: { id: "orig-2" } }];
    mount({ owner: false });
    await click(tabBtn());
    expect(body()).toMatch(/reposted/);
    expect(body()).not.toContain("You reposted");
    h.s.reposts = [];
  });
});

describe("no dead tabs", () => {
  it("every tab that is offered opens real content", async () => {
    mount({ owner: true });
    for (const t of all('[role="tab"]')) {
      await click(t);
      const panel = document.body.querySelector('[role="tabpanel"]');
      expect(panel?.textContent?.trim().length, `${t.textContent} tab has content`).toBeGreaterThan(0);
    }
  });
  it("About: shows details, with Show more for a long bio", async () => {
    mount({ profileOver: { bio: "x".repeat(400) } });
    await click(all('[role="tab"]').find((t) => t.textContent === "About"));
    expect(body()).toContain("SRMCEM");
    expect(btn("Show more")).toBeTruthy();
    await click(btn("Show more"));
    expect(btn("Show less")).toBeTruthy();
  });
  it("About never renders a javascript: link", async () => {
    mount({ profileOver: { website: "javascript:alert(1)", github_url: "github.com/alice" } });
    await click(all('[role="tab"]').find((t) => t.textContent === "About"));
    const hrefs = all('[role="tabpanel"] a').map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["https://github.com/alice"]);
  });

});

const AVATAR = "https://x/storage/v1/object/public/avatars/alice/avatar-1.png";
const COVER = "https://x/storage/v1/object/public/avatars/alice/cover-1.png";
const dialogs = () => all('[role="dialog"]');

describe("profile photo viewer", () => {
  it("clicking the photo opens the full-size viewer showing the whole image (never cropped)", async () => {
    mount({ profileOver: { avatar_url: AVATAR } });
    await click(label("View Aditya Pandey's profile photo"));
    const img = document.body.querySelector('[role="dialog"] img') as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(AVATAR);
    expect(img.className).toContain("object-contain");
    expect(img.className).not.toContain("object-cover");
  });
  it("works on someone else's profile too (a visitor can view the photo)", async () => {
    mount({ owner: false, profileOver: { avatar_url: AVATAR } });
    await click(label("View Aditya Pandey's profile photo"));
    expect(document.body.querySelector('[role="dialog"] img')?.getAttribute("src")).toBe(AVATAR);
  });
  it("the camera opens the UPLOAD flow, not the viewer", async () => {
    mount({ owner: true, profileOver: { avatar_url: AVATAR } });
    await click(label("Change profile photo"));
    expect(body()).toContain("Change profile photo");
    expect(label("Close photo")).toBeNull();
    expect(document.body.querySelector('[role="dialog"] img[src="' + AVATAR + '"]')).toBeNull();
  });
  it("the camera and the photo are separate controls (a camera click can't reach the viewer)", () => {
    mount({ owner: true, profileOver: { avatar_url: AVATAR } });
    expect(label("View Aditya Pandey's profile photo")!.contains(label("Change profile photo"))).toBe(false);
  });
  it("the close button closes it and leaves the profile exactly as it was", async () => {
    mount({ profileOver: { avatar_url: AVATAR } });
    await click(all('[role="tab"]').find((x) => x.textContent === "About"));
    await click(label("View Aditya Pandey's profile photo"));
    expect(dialogs().length).toBe(1);
    await click(label("Close photo"));
    expect(dialogs().length).toBe(0);
    expect(body()).toContain("Aditya Pandey");
    expect(all('[role="tab"]').find((x) => x.getAttribute("aria-selected") === "true")?.textContent).toBe("About");
  });
  it("Escape closes it", async () => {
    mount({ profileOver: { avatar_url: AVATAR } });
    await click(label("View Aditya Pandey's profile photo"));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialogs().length).toBe(0);
  });
  it("is keyboard reachable: the photo is a real button, and the dialog is labelled", async () => {
    mount({ profileOver: { avatar_url: AVATAR } });
    expect(label("View Aditya Pandey's profile photo")!.tagName).toBe("BUTTON");
    await click(label("View Aditya Pandey's profile photo"));
    expect(dialogs()[0].getAttribute("aria-labelledby")).toBeTruthy();
    expect(body()).toContain("Aditya Pandey's profile photo");
  });
  it("a profile without a photo has nothing to open (no dead click)", async () => {
    mount();
    const b = document.body.querySelector('button[aria-label$="has no profile photo"]') as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await click(b);
    expect(dialogs().length).toBe(0);
  });
});

describe("cover photo", () => {
  it("the owner gets an Edit cover control; opening it starts the cover flow", async () => {
    mount({ owner: true });
    await click(label("Edit cover photo"));
    expect(body()).toContain("Change cover photo");
    expect(body()).toContain("up to 8 MB");
  });
  it("a visitor never gets the control", () => {
    mount();
    expect(label("Edit cover photo")).toBeNull();
    expect(label("Change profile photo")).toBeNull();
  });
  it("keeps the flat colour block when there is no cover, and shows the image when there is", () => {
    mount();
    const header = document.body.querySelector("header")!;
    expect(header.querySelector(".bg-primary\\/40")).not.toBeNull();
    expect(header.querySelector(`img[src="${COVER}"]`)).toBeNull();
    document.body.innerHTML = "";
    mount({ profileOver: { cover_url: COVER } });
    expect(document.body.querySelector("header")!.querySelector(`img[src="${COVER}"]`)).not.toBeNull();
    expect(document.body.querySelector("header")!.querySelector(".bg-primary\\/40")).not.toBeNull(); // fallback stays underneath
  });
});

describe("Share uses the canonical username link", () => {
  it("on your own /dashboard/profile page it still shares the @username address", async () => {
    mount({ owner: true, entry: "/dashboard/profile" });
    await click(btn("Share"));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/dashboard/profile/@adityapandey`);
  });
  it("follows the current origin (never a hard-coded host)", async () => {
    mount();
    await click(btn("Share"));
    const url = (navigator.clipboard.writeText as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    expect(url.startsWith(window.location.origin)).toBe(true);
    expect(url).not.toMatch(/vercel|supabase/);
  });
  it("is visible to visitors as well as the owner", () => {
    mount();
    expect(btn("Share")).toBeTruthy();
    document.body.innerHTML = "";
    mount({ owner: true });
    expect(btn("Share")).toBeTruthy();
  });
});

describe("one profile page: old addresses lead to the canonical one", () => {
  it("/dashboard/user/<id> redirects to /dashboard/profile/@username", async () => {
    mount({ entry: "/dashboard/user/123e4567-e89b-12d3-a456-426614174000" });
    await act(async () => undefined);
    expect(document.body.querySelector('[data-testid="where"]')?.textContent).toBe("/dashboard/profile/@adityapandey");
    expect(body()).toContain("Aditya Pandey");
  });
  it("keeps ?tab= through the redirect", async () => {
    mount({ entry: "/dashboard/user/123e4567-e89b-12d3-a456-426614174000?tab=about" });
    await act(async () => undefined);
    expect(all('[role="tab"]').find((x) => x.getAttribute("aria-selected") === "true")?.textContent).toBe("About");
  });
  it("a profile with no username stays on the id address (no redirect loop)", async () => {
    mount({ entry: "/dashboard/user/123e4567-e89b-12d3-a456-426614174000", profileOver: { username: null } });
    await act(async () => undefined);
    expect(document.body.querySelector('[data-testid="where"]')?.textContent).toBe("/dashboard/user/123e4567-e89b-12d3-a456-426614174000");
  });
});

describe("your private activity tabs (owner only)", () => {
  it("the owner is offered Liked, Commented and Saved - each opens real content", async () => {
    mount({ owner: true });
    for (const name of ["Liked", "Commented", "Saved"]) {
      const tab = all('[role="tab"]').find((x) => x.textContent === name);
      expect(tab, name).toBeTruthy();
      await click(tab);
      expect(document.body.querySelector('[role="tabpanel"]')?.textContent?.trim().length, name).toBeGreaterThan(0);
    }
  });
  it("shows the owner's real liked items", async () => {
    h.s.liked = [{ id: "l1", target_type: "idea", target_id: "i1", created_at: "2026-10-01T00:00:00Z", content: { title: "Solar for farms", domain: "Energy" } }];
    mount({ owner: true, entry: "/dashboard/profile?tab=liked" });
    expect(body()).toContain("Solar for farms");
    expect(body()).toContain("Energy");
  });
  it("a VISITOR is offered none of them, even if they type the address", () => {
    for (const tab of ["liked", "commented", "saved_content", "saved_ideas", "saved", "following", "projects"]) {
      document.body.innerHTML = "";
      mount({ entry: `/dashboard/profile/@adityapandey?tab=${tab}` });
      expect(tabNames()).toEqual(["Posts", "Reposts", "SeedShorts", "About"]);
      expect(all('[role="tab"]').find((x) => x.getAttribute("aria-selected") === "true")?.textContent).toBe("Posts");
    }
    expect(body()).not.toMatch(/No saved (content|ideas) yet/);
  });
});

describe("report", () => {
  const send = async () => {
    mount();
    await openMenu(label("More actions"));
    await click(btn("Report profile"));
    await click(all('[role="dialog"] button').find((b) => b.textContent === "Send report"));
  };
  it("files the report for THIS profile with the chosen reason", async () => {
    h.report.mockResolvedValue(undefined);
    await send();
    expect(h.report).toHaveBeenCalledWith({ profileId: "alice-id", reason: "Pretending to be someone else", details: "" });
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Report sent" }));
  });
  it("a duplicate report shows the reason and does NOT claim success", async () => {
    h.report.mockRejectedValue(new Error("You've already reported this profile. Our team is reviewing it."));
    await send();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive", description: "You've already reported this profile. Our team is reviewing it." }));
    expect(h.toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Report sent" }));
  });
});

describe("Edit profile: links and phone", () => {
  const open = async () => { mount({ owner: true }); await click(btn("Edit profile")); };
  const field = (id: string) => document.body.querySelector(`#${id}`) as HTMLInputElement;
  const save = () => all('[role="dialog"] button').find((b) => b.textContent === "Save") as HTMLButtonElement;
  it("rejects a javascript: link and blocks saving", async () => {
    await open();
    await typeInto(field("ep-website"), "javascript:alert(1)");
    expect(body()).toContain("Enter a valid web link");
    expect(save().disabled).toBe(true);
  });
  it("adds https:// to a bare link and saves it normalised", async () => {
    await open();
    await typeInto(field("ep-github_url"), "github.com/aditya");
    await click(save());
    expect(h.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ github_url: "https://github.com/aditya" }));
  });
  it("clearing a link saves null", async () => {
    await open();
    await typeInto(field("ep-linkedin_url"), "");
    await click(save());
    expect(h.updateProfile).toHaveBeenCalledWith(expect.objectContaining({ linkedin_url: null }));
  });
  it("refuses a phone number with letters", async () => {
    await open();
    await typeInto(field("ep-phone"), "call me");
    expect(save().disabled).toBe(true);
  });
  it("the phone field says it is never shown on the profile", async () => {
    await open();
    expect(body()).toContain("never shown on your profile");
  });
});

describe("final profile structure", () => {
  const OWNER_TABS = ["Posts", "Reposts", "SeedShorts", "About", "Liked", "Commented", "Saved"];
  it("the owner's tabs are exactly: Posts, Reposts, SeedShorts, About, Liked, Commented, Saved", () => {
    mount({ owner: true });
    expect(tabNames()).toEqual(OWNER_TABS);
  });
  it("there is no Projects tab, Following tab, Following count or Follow button - for owner or visitor", () => {
    for (const owner of [true, false]) {
      document.body.innerHTML = "";
      mount({ owner });
      expect(tabNames()).not.toContain("Projects");
      expect(tabNames()).not.toContain("Following");
      expect(btn("Follow")).toBeFalsy();
      expect(btn("Unfollow")).toBeFalsy();
      expect(body()).not.toMatch(/\bfollow(ing|ers)?\b/i);
    }
  });
  it("the old ?tab=saved link opens Saved (Saved Content) for the owner", () => {
    mount({ owner: true, entry: "/dashboard/profile?tab=saved" });
    expect(all('[role="tab"]').find((x) => x.getAttribute("aria-selected") === "true")?.textContent).toBe("Saved");
  });
  it("old ?tab=projects / ?tab=following links open Posts instead of a blank page", () => {
    for (const tab of ["projects", "following"]) {
      document.body.innerHTML = "";
      mount({ owner: true, entry: `/dashboard/profile?tab=${tab}` });
      expect(all('[role="tab"]').find((x) => x.getAttribute("aria-selected") === "true")?.textContent).toBe("Posts");
    }
  });
  it("Connections still works: it opens the real connections list", async () => {
    h.s.connList = [{ id: "c1", full_name: "Carol", username: "carol_c", avatar_url: null, headline: null }];
    mount({ owner: true });
    await click(all("button").find((b) => b.textContent === "172Connections"));
    expect(all('[role="dialog"] a').map((a) => a.getAttribute("href"))).toEqual(["/dashboard/profile/@carol_c"]);
  });
});

describe("Saved Content (Home + SeedShorts) and Saved Ideas (Idea Hub) are separate", () => {
  const POST = { id: "post-1" };
  const SHORT = { id: "short-1", title: "My saved short", thumbnail_url: null };
  const IDEA = { id: "11111111-1111-4111-8111-111111111111", title: "Solar for farms", description: "Cheap irrigation", domain: "Energy" };
  const tab = (name: string) => all('[role="tab"]').find((x) => x.textContent === name);

  it("Saved Content shows saved Home posts AND saved SeedShorts", async () => {
    h.s.savedPosts = [POST]; h.s.savedShorts = [SHORT];
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_content" });
    expect(all('[data-testid="saved-screen"]').length).toBe(1);
    expect(body()).toContain("post post-1");
    expect(body()).toContain("My saved short");
  });
  it("Saved Content NEVER shows Idea Hub ideas", async () => {
    h.s.savedPosts = [POST]; h.s.savedShorts = [SHORT]; h.s.savedIdeas = { ideas: [IDEA], unavailable: 0 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_content" });
    expect(body()).not.toContain("Solar for farms");
    expect(body()).not.toContain("Energy");
  });
  it("Saved Ideas shows ONLY ideas - never posts, photos, videos or SeedShorts", async () => {
    h.s.savedPosts = [POST]; h.s.savedShorts = [SHORT]; h.s.savedIdeas = { ideas: [IDEA], unavailable: 0 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    expect(body()).toContain("Solar for farms");
    expect(body()).toContain("1 idea");
    expect(all('[data-testid="post"]').length).toBe(0);
    expect(body()).not.toContain("My saved short");
  });
  it("switching between the two tabs swaps the content completely", async () => {
    h.s.savedPosts = [POST]; h.s.savedShorts = [SHORT]; h.s.savedIdeas = { ideas: [IDEA], unavailable: 0 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_content" });
    await click(tab("Saved Ideas"));
    expect(body()).toContain("Solar for farms");
    expect(body()).not.toContain("My saved short");
    await click(tab("Saved Content"));
    expect(body()).toContain("My saved short");
    expect(body()).not.toContain("Solar for farms");
  });
    it("Saved Ideas empty state, with a way into the Idea Hub", () => {
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    expect(body()).toContain("No saved ideas yet");
    expect(all("a").find((a) => a.textContent === "Explore Idea Hub")?.getAttribute("href")).toBe("/dashboard/ideas");
  });
  it("no fake counts or cards when empty", () => {
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    expect(body()).not.toMatch(/\d+ ideas?/);
    expect(all('[role="tabpanel"] li').length).toBe(0);
  });
  it("a saved idea opens that idea in the Idea Hub", () => {
    h.s.savedIdeas = { ideas: [IDEA], unavailable: 0 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    expect(label(`Open idea: ${IDEA.title}`)?.getAttribute("href")).toBe(`/dashboard/ideas?idea=${IDEA.id}`);
  });
      it("a saved idea can be removed from saved ideas", async () => {
    h.s.savedIdeas = { ideas: [IDEA], unavailable: 0 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    await click(label(`Remove ${IDEA.title} from saved ideas`));
    expect(h.unsaveIdea).toHaveBeenCalledWith(IDEA.id);
  });
  it("is honest about saved ideas that are no longer available (not silently dropped)", () => {
    h.s.savedIdeas = { ideas: [IDEA], unavailable: 2 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    expect(document.body.querySelector('[role="status"]')?.textContent).toContain("2 saved ideas are no longer available");
  });
  it("when ALL saved ideas are gone it says so instead of showing the 'no saved ideas yet' welcome", () => {
    h.s.savedIdeas = { ideas: [], unavailable: 1 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved_ideas" });
    expect(body()).toContain("No saved ideas available");
    expect(body()).toContain("1 saved idea is no longer available");
    expect(body()).not.toContain("No saved ideas yet");
  });
  it("a visitor can never see either saved tab, or the saved items", () => {
    h.s.savedPosts = [POST]; h.s.savedShorts = [SHORT]; h.s.savedIdeas = { ideas: [IDEA], unavailable: 0 };
    for (const t of ["saved_content", "saved_ideas", "saved"]) {
      document.body.innerHTML = "";
      mount({ entry: `/dashboard/profile/@adityapandey?tab=${t}` });
      expect(tab("Saved Content")).toBeUndefined();
      expect(tab("Saved Ideas")).toBeUndefined();
      expect(body()).not.toContain("My saved short");
      expect(body()).not.toContain("Solar for farms");
    }
  });
  it("Liked and Commented stay separate from both saved tabs", async () => {
    h.s.liked = [{ id: "l1", target_type: "post", target_id: "x", created_at: "2026-10-01T00:00:00Z", content: { caption: "A liked caption" } }];
    h.s.savedShorts = [SHORT];
    mount({ owner: true, entry: "/dashboard/profile?tab=liked" });
    expect(body()).toContain("A liked caption");
    expect(body()).not.toContain("My saved short");
    await click(tab("Saved"));
    expect(body()).not.toContain("A liked caption");
  });
});

describe("About: Skills, Talent profile and Achievements (Phase 3)", () => {
  const openAbout = () => click(all('[role="tab"]').find((t) => t.textContent === "About"));
  const ACH = (over = {}) => ({ id: "a1", user_id: "alice-id", title: "Won the national hackathon", description: "1st of 400 teams", achieved_on: "2026-03-15", url: "https://example.com/win", created_at: "2026-03-16T00:00:00Z", ...over });
  const TAL = { id: "t1", title: "Full-stack builder", skills: ["React", "Supabase"], experience_years: 3, availability: "available", bio: "I build things" };

  it("the tab list is exactly as decided: no separate Skills or Achievements tabs", () => {
    mount({ owner: true });
    expect(all('[role="tab"]').map((t) => t.textContent)).toEqual(["Posts", "Reposts", "SeedShorts", "About", "Liked", "Commented", "Saved"]);
  });
  it("a visitor sees the person's skills, achievements and Talent profile on About", async () => {
    h.s.achievements = [ACH()]; h.s.talent = TAL;
    mount({ profileOver: { skills: ["Python", "React"] } });
    await openAbout();
    expect(body()).toContain("Skills & Expertise");
    expect(body()).toContain("Python");
    expect(body()).toContain("Won the national hackathon");
    expect(body()).toContain("March 2026");
    expect(body()).toContain("Full-stack builder");
    expect(btn("View Talent profile")?.getAttribute("href")).toBe("/dashboard/talent/t1");
  });
  it("a visitor gets NO edit, add or delete controls", async () => {
    h.s.achievements = [ACH()]; h.s.talent = TAL;
    mount({ profileOver: { skills: ["Python"] } });
    await openAbout();
    const labels = all("button, a").map((e) => `${e.textContent} ${e.getAttribute("aria-label") ?? ""}`).join("|");
    expect(labels).not.toMatch(/Edit skills|Add achievement|Edit Won|Delete Won|Create Talent profile/);
    expect(btn("Add")).toBeUndefined();
  });
  it("a visitor does not see empty section headings for a person who has none of these", async () => {
    mount({ profileOver: { skills: [], interests: [] } });
    await openAbout();
    expect(body()).not.toMatch(/Skills & Expertise|Achievements|Talent profile/);
  });
  it("a visitor to a person with NO details at all sees the friendly empty state, not a blank page", async () => {
    mount({ profileOver: { bio: null, education: null, branch: null, college: null, location: null, created_at: null, website: null, portfolio_url: null, github_url: null, linkedin_url: null, twitter_url: null, interests: [], skills: [] } });
    await openAbout();
    expect(body()).toContain("Nothing here yet");
  });
  it("a visitor to someone with only skills sees them (the page is not 'empty')", async () => {
    mount({ profileOver: { bio: null, education: null, branch: null, college: null, location: null, created_at: null, website: null, portfolio_url: null, github_url: null, linkedin_url: null, twitter_url: null, interests: [], skills: ["Rust"] } });
    await openAbout();
    expect(body()).toContain("Rust");
    expect(body()).not.toContain("Nothing here yet");
  });
  it("the Talent card never shows salary or resume details", async () => {
    h.s.talent = { ...TAL, expected_salary_min: 90000, resume_url: "https://private/resume.pdf" } as typeof TAL;
    mount();
    await openAbout();
    expect(body()).not.toMatch(/salary|resume|90000|private/i);
  });
  it("the OWNER sees prompts to add skills, a Talent profile and achievements when they have none", async () => {
    mount({ owner: true, profileOver: { skills: [] } });
    await openAbout();
    expect(btn("Add skills")).toBeTruthy();
    expect(btn("Create Talent profile")?.getAttribute("href")).toBe("/dashboard/talents");
    expect(btn("Add achievement")).toBeTruthy();
  });
  it("the OWNER who already has a Talent profile gets a link to it", async () => {
    h.s.talent = TAL;
    mount({ owner: true });
    await openAbout();
    expect(btn("Open my Talent profile")?.getAttribute("href")).toBe("/dashboard/talent/t1");
  });
  it("the OWNER sees edit and delete controls on their achievements", async () => {
    h.s.achievements = [ACH({ user_id: "me-id" })];
    mount({ owner: true });
    await openAbout();
    expect(all('button[aria-label="Edit Won the national hackathon"]').length).toBe(1);
    expect(all('button[aria-label="Delete Won the national hackathon"]').length).toBe(1);
  });
  it("an achievement link is shown only if it is a real web link", async () => {
    h.s.achievements = [ACH({ url: "javascript:alert(1)" }), ACH({ id: "a2", title: "Second", url: "github.com/me/proof" })];
    mount();
    await openAbout();
    const hrefs = all('[role="tabpanel"] a').map((a) => a.getAttribute("href")).filter((h2) => h2 && !h2.startsWith("/"));
    expect(hrefs).toEqual(["https://github.com/me/proof"]);
  });
});

describe("the TALENT button (owner only)", () => {
  it("is on the OWNER's profile and opens the Talents page to create one when there is none", async () => {
    mount({ owner: true });
    const b = all('button[aria-label="Create my Talent profile"]')[0];
    expect(b?.textContent).toContain("Talent");
    await click(b);
    expect(body()).toContain("elsewhere"); // navigated away from the profile
  });
  it("opens the person's own Talent profile when they have one", async () => {
    h.s.talent = { id: "t9", title: "x", skills: [], experience_years: null, availability: null, bio: null };
    mount({ owner: true });
    await click(all('button[aria-label="Open my Talent profile"]')[0]);
    expect(body()).toContain("elsewhere");
  });
  it("is NOT shown on someone else's profile", () => {
    h.s.talent = { id: "t9", title: "x", skills: [], experience_years: null, availability: null, bio: null };
    mount();
    expect(all('button[aria-label*="Talent profile"]')).toEqual([]);
  });
});

describe("Phase 5: the tab bar works from the keyboard and is wired for screen readers", () => {
  const tabs = () => all('#profile-tabs [role="tab"]'); // the profile's own tab bar (the Saved sub-sections are a second, nested one)
  const selected = () => tabs().filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.id.replace("profile-tab-", ""));
  const focused = () => document.activeElement?.id?.replace("profile-tab-", "");
  const press = async (key: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  const startOn = async (id: string) => { await act(async () => { document.getElementById(`profile-tab-${id}`)!.focus(); }); };
  const scrollCalls = () => vi.mocked(Element.prototype.scrollIntoView).mock.calls.map((c) => JSON.stringify(c[0]));

  it("only the current tab is a Tab stop (7 tabs, 1 stop)", () => {
    mount({ owner: true });
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1]);
  });
  it("the Tab stop follows the current tab", async () => {
    mount({ owner: true });
    await click(tabs().find((t) => t.textContent === "About"));
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, -1, -1, 0, -1, -1, -1]);
  });
  it("arriving from an address like ?tab=about makes About the one Tab stop", () => {
    mount({ owner: true, entry: "/dashboard/profile?tab=about" });
    expect(selected()).toEqual(["about"]);
    expect(tabs().find((t) => t.tabIndex === 0)?.id).toBe("profile-tab-about");
  });
  it("every tab points at the panel and the panel is named by the current tab", () => {
    mount({ owner: true });
    const panel = document.getElementById("profile-tabpanel")!;
    expect(panel.getAttribute("role")).toBe("tabpanel");
    expect(tabs().every((t) => t.getAttribute("aria-controls") === "profile-tabpanel")).toBe(true);
    expect(panel.getAttribute("aria-labelledby")).toBe("profile-tab-posts");
    expect(new Set(tabs().map((t) => t.id)).size).toBe(7);
  });
  it("the panel's name follows the selection", async () => {
    mount({ owner: true });
    await click(tabs().find((t) => t.textContent === "SeedShorts"));
    expect(document.getElementById("profile-tabpanel")!.getAttribute("aria-labelledby")).toBe("profile-tab-shorts");
  });
  it("ArrowRight / ArrowLeft move the selection AND the focus", async () => {
    mount({ owner: true });
    await startOn("posts");
    await press("ArrowRight"); expect(selected()).toEqual(["reposts"]); expect(focused()).toBe("reposts");
    await press("ArrowRight"); expect(selected()).toEqual(["shorts"]); expect(focused()).toBe("shorts");
    await press("ArrowLeft"); expect(selected()).toEqual(["reposts"]); expect(focused()).toBe("reposts");
  });
  it("Home and End jump to the first and last tab", async () => {
    mount({ owner: true });
    await startOn("posts");
    await press("End"); expect(selected()).toEqual(["saved"]); expect(focused()).toBe("saved");
    await press("Home"); expect(selected()).toEqual(["posts"]); expect(focused()).toBe("posts");
  });
  it("the arrows wrap around at both ends", async () => {
    mount({ owner: true });
    await startOn("posts");
    await press("ArrowLeft"); expect(selected()).toEqual(["saved"]);
    await press("ArrowRight"); expect(selected()).toEqual(["posts"]);
  });
  it("other keys do nothing", async () => {
    mount({ owner: true });
    await startOn("posts");
    for (const k of ["a", "ArrowDown", "ArrowUp", "Enter", "Tab", " ", "PageDown", "Shift"]) await press(k);
    expect(selected()).toEqual(["posts"]);
  });
  it("a visitor has 4 tabs and the keyboard works across just those", async () => {
    mount();
    expect(tabs().map((t) => t.id)).toEqual(["profile-tab-posts", "profile-tab-reposts", "profile-tab-shorts", "profile-tab-about"]);
    await startOn("posts");
    await press("End"); expect(selected()).toEqual(["about"]);
    await press("ArrowRight"); expect(selected()).toEqual(["posts"]);
  });
  it("moving with the keyboard never jumps the page; clicking a tab still scrolls to the tab bar", async () => {
    mount({ owner: true });
    await startOn("posts");
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await press("ArrowRight"); await press("ArrowRight");
    expect(scrollCalls().some((c) => c.includes('"start"'))).toBe(false);
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await click(tabs().find((t) => t.textContent === "Posts"));
    expect(scrollCalls().some((c) => c.includes('"smooth"') && c.includes('"start"'))).toBe(true);
  });
  it("the current tab is kept in view in the sideways-scrolling bar", async () => {
    mount({ owner: true });
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    await click(tabs().find((t) => t.textContent === "Saved"));
    expect(scrollCalls().some((c) => c.includes('"inline":"nearest"'))).toBe(true);
  });
});

describe("Phase 5: stat buttons are named by what is on screen", () => {
  it("Posts and Connections have no separate aria-label (the visible '134 Posts' IS the name)", () => {
    mount({ owner: true });
    const stats = all("button").filter((b) => /^\d.*(Posts|Connections)$/.test(b.textContent?.trim() ?? ""));
    expect(stats.length).toBe(2);
    for (const b of stats) expect(b.getAttribute("aria-label")).toBeNull();
    expect(stats.map((b) => b.textContent?.replace(/\s+/g, " "))).toEqual(["134Posts", "172Connections"]);
  });
});

describe("Phase 5: small screens", () => {
  it("the post composer is one single-line input; its three icon shortcuts only show from tablet size up", () => {
    mount({ owner: true });
    const input = all("button").find((b) => b.textContent?.includes("Share your ideas, progress"))!;
    expect(input.className).toContain("truncate");
    expect(input.className).toContain("min-w-0");
    for (const name of ["Write a post", "Post a photo", "Post a video"]) {
      const b = all(`button[aria-label="${name}"]`)[0];
      expect(b.className, name).toContain("hidden");
      expect(b.className, name).toContain("sm:inline-flex");
      expect(b.className, name).toContain("shrink-0");
    }
  });
  it("a very long name, headline or college wraps instead of being cut off", () => {
    mount({ owner: true, profileOver: { full_name: "X".repeat(120), headline: "H".repeat(120), college: "C".repeat(120) } });
    const h1 = document.body.querySelector("h1")!;
    expect(h1.querySelector("span")!.className).toContain("[overflow-wrap:anywhere]");
    expect(h1.querySelector("span")!.className).toContain("min-w-0");
    const wrapping = all("p, span").filter((e) => e.className.includes("[overflow-wrap:anywhere]"));
    const texts = wrapping.map((e) => e.textContent ?? "");
    expect(texts.some((t) => t.includes("H".repeat(120)))).toBe(true);
    expect(texts.some((t) => t.includes("C".repeat(120)))).toBe(true);
  });
});

const PEOPLE = [
  { id: "m1", full_name: "Rohan Gupta", username: "rohan", avatar_url: null, headline: "Backend engineer" },
  { id: "m2", full_name: "Sara Khan", username: "sara", avatar_url: null, headline: null },
  { id: "m3", full_name: "Dev Patel", username: null, avatar_url: null, headline: "Founder" },
];

describe("Mutual connections in the profile header", () => {
  const header = () => document.body.querySelector("header") as HTMLElement;
  const indicator = () => all("button").find((b) => /mutual connection/.test(b.textContent ?? ""));
  const SENTENCE = "Rohan Gupta, Sara Khan and 26 other mutual connections";

  it("a visitor sees 'Rohan, Sara and 26 other mutual connections' under the Connections count", () => {
    h.s.mutual = { total: 28, people: PEOPLE };
    mount();
    expect(header().textContent).toContain(SENTENCE);
    const text = header().textContent!;
    expect(text.indexOf("Connections")).toBeLessThan(text.indexOf(SENTENCE));
  });
  it("it is a button that opens the full list", async () => {
    h.s.mutual = { total: 28, people: PEOPLE }; h.s.mutualList = { total: 28, people: PEOPLE };
    mount();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    await click(indicator());
    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Mutual connections");
    expect(dialog.textContent).toContain("28 people you and");
    expect(dialog.textContent).toContain("@rohan");
    expect(dialog.textContent).toContain("Founder");
  });
  it("each person in the list links to their real profile", async () => {
    h.s.mutual = { total: 3, people: PEOPLE }; h.s.mutualList = { total: 3, people: PEOPLE };
    mount();
    await click(indicator());
    const hrefs = Array.from(document.body.querySelectorAll('[role="dialog"] a')).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/dashboard/profile/@rohan", "/dashboard/profile/@sara", "/dashboard/user/m3"]);
  });
  it("there is nothing when there are no mutual connections", () => {
    h.s.mutual = { total: 0, people: [] };
    mount();
    expect(indicator()).toBeUndefined();
    expect(header().textContent).not.toMatch(/mutual/i);
    expect(header().querySelectorAll('button[aria-haspopup="dialog"]').length).toBe(0); // not even an empty button
  });
  it("there is nothing while it is still loading or if it failed (no data)", () => {
    h.s.mutual = null;
    mount();
    expect(indicator()).toBeUndefined();
  });
  it("the OWNER never sees it, and it is not even requested", () => {
    h.s.mutual = { total: 28, people: PEOPLE };
    mount({ owner: true });
    expect(indicator()).toBeUndefined();
    expect(h.s.mutualArgs.length).toBe(0); // the owner's header does not ask for mutual connections at all
  });
  it("for a private profile you cannot see, it is not requested (the database would return nothing anyway)", () => {
    h.s.mutual = { total: 28, people: PEOPLE };
    mount({ profileOver: { can_view_content: false } });
    expect(h.s.mutualArgs.at(-1)![1]).toBe(false);
  });
  it("the existing actions are untouched: Share and More are still there", () => {
    h.s.mutual = { total: 28, people: PEOPLE };
    mount();
    expect(btn("Share")).toBeTruthy();
    expect(all('button[aria-label="More actions"]').length).toBeGreaterThan(0);
  });
  it("it asks about THIS profile (not someone else's)", () => {
    h.s.mutual = { total: 1, people: PEOPLE.slice(0, 1) };
    mount();
    expect(h.s.mutualArgs.at(-1)![0]).toBe("alice-id");
  });
});

describe("Profile strength: the header toggle (owner only)", () => {
  const toggles = () => all('button[aria-label$="profile strength"]');
  const panel = () => document.body.querySelector("#profile-strength-panel") as HTMLElement | null;
  const KEY = "contriver:profile-strength-open:me-id";
  const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const half = { avatar_url: "u", headline: "h", bio: null, education: null, college: null, branch: null, location: null, skills: [], website: null, github_url: null, linkedin_url: null, portfolio_url: null, twitter_url: null };

  it("the owner has a compact icon button; its name says what it does, and it reports its state", () => {
    mount({ owner: true, profileOver: half });
    const b = toggles()[0];
    expect(b.getAttribute("aria-label")).toBe("Show profile strength");
    expect(b.getAttribute("title")).toBe("Show profile strength");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-controls")).toBe("profile-strength-panel");
    expect(b.querySelector("svg")).toBeTruthy();
    expect(b.textContent?.trim()).toBe(""); // icon only: compact
  });
  it("a VISITOR has no toggle and never sees the private checklist", async () => {
    mount({ profileOver: half });
    expect(toggles()).toEqual([]);
    expect(body()).not.toContain("Profile strength");
    window.localStorage.setItem(KEY, "1"); // even a stray 'open' preference on this device
    document.body.innerHTML = ""; mount({ profileOver: half });
    expect(panel()).toBeNull();
    expect(body()).not.toContain("Profile strength");
  });
  it("CLOSED to start with: no panel, no empty column", () => {
    mount({ owner: true, profileOver: half });
    expect(panel()).toBeNull();
    expect(body()).not.toContain("Next steps");
  });
  it("click: the panel OPENS, and the button says it can now hide it", async () => {
    mount({ owner: true, profileOver: half });
    await click(toggles()[0]);
    expect(panel()).toBeTruthy();
    expect(panel()!.textContent).toContain("Profile strength");
    expect(toggles()[0].getAttribute("aria-label")).toBe("Hide profile strength");
    expect(toggles()[0].getAttribute("aria-expanded")).toBe("true");
  });
  it("click the SAME icon again: the panel CLOSES", async () => {
    mount({ owner: true, profileOver: half });
    await click(toggles()[0]); expect(panel()).toBeTruthy();
    await click(toggles()[0]); expect(panel()).toBeNull();
    expect(toggles()[0].getAttribute("aria-expanded")).toBe("false");
    expect(toggles()[0].getAttribute("aria-label")).toBe("Show profile strength");
  });
  it("opening and closing again and again keeps working", async () => {
    mount({ owner: true, profileOver: half });
    for (let i = 0; i < 4; i++) { await click(toggles()[0]); expect(panel(), `open #${i}`).toBeTruthy(); await click(toggles()[0]); expect(panel(), `closed #${i}`).toBeNull(); }
  });
  it("the page has both a desktop and a phone copy of the buttons; they agree, and there is only ever ONE panel", async () => {
    mount({ owner: true, profileOver: half });
    expect(toggles().length).toBe(2);
    await click(toggles()[1]);
    expect(toggles().every((t) => t.getAttribute("aria-expanded") === "true")).toBe(true);
    expect(document.body.querySelectorAll("#profile-strength-panel").length).toBe(1);
    expect(all("h2").filter((x) => x.textContent === "Profile strength").length).toBe(1);
  });
  it("it REMEMBERS across a refresh: open stays open, closed stays closed", async () => {
    mount({ owner: true, profileOver: half });
    await click(toggles()[0]);
    expect(window.localStorage.getItem(KEY)).toBe("1");
    document.body.innerHTML = ""; mount({ owner: true, profileOver: half }); // "refresh"
    expect(panel()).toBeTruthy();
    await click(toggles()[0]);
    expect(window.localStorage.getItem(KEY)).toBe("0");
    document.body.innerHTML = ""; mount({ owner: true, profileOver: half });
    expect(panel()).toBeNull();
  });
  it("it shows the REAL calculation: the percentage, the status and each step's value (nothing hard-coded)", async () => {
    mount({ owner: true, profileOver: half }); // photo 15 + headline 15 + 172 connections 5 = 35
    await click(toggles()[0]);
    const bar = panel()!.querySelector('[role="progressbar"]')!;
    expect(bar.getAttribute("aria-valuenow")).toBe("35");
    expect(panel()!.textContent).toContain("35% complete");
    expect(panel()!.textContent).toContain("Getting started");
    const steps = Array.from(panel()!.querySelectorAll("li")).map((l) => l.textContent);
    expect(steps).toEqual(["Write a short bio +15%", "Add at least 3 skills +15%", "Add your education +10%"]);
  });
  it("a different profile gives a different result", async () => {
    mount({ owner: true, profileOver: { ...half, avatar_url: null, headline: null } }); // only the connections count: 5
    await click(toggles()[0]);
    expect(panel()!.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("5");
    expect(Array.from(panel()!.querySelectorAll("li")).map((l) => l.textContent)).toEqual(["Add a profile photo +15%", "Add a headline +15%", "Write a short bio +15%"]);
  });
  it("it updates when the profile changes: add a headline, the score and steps move on", async () => {
    mount({ owner: true, profileOver: { ...half, headline: null } });
    await click(toggles()[0]);
    expect(panel()!.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("20");
    expect(btn("Add a headline +15%")).toBeTruthy();
    h.s.data.profile = { ...(h.s.data.profile as Record<string, unknown>), headline: "Builder" } as typeof h.s.data.profile; // the owner saves a headline
    await click(all('[role="tab"]').find((t) => t.textContent === "About")); // any re-render
    expect(panel()!.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("35");
    expect(btn("Add a headline +15%")).toBeUndefined();
  });
  it("it moves with skills, bio and photo too", async () => {
    mount({ owner: true, profileOver: { ...half, avatar_url: null, bio: "b", skills: ["a", "b", "c"] } }); // headline 15 + bio 15 + skills 15 + connections 5 = 50
    await click(toggles()[0]);
    expect(panel()!.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("50");
    h.s.data.profile = { ...(h.s.data.profile as Record<string, unknown>), skills: ["a"], avatar_url: "https://x/y.png", bio: null } as typeof h.s.data.profile;
    await click(all('[role="tab"]').find((t) => t.textContent === "About"));
    expect(panel()!.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("35"); // photo + headline + connections
  });
  it("a COMPLETE profile opens to a clear 'complete' message, not a blank panel", async () => {
    h.s.achievements = [{ id: "a", user_id: "me-id", title: "t", description: null, achieved_on: null, url: null, created_at: "2026-01-01T00:00:00Z" }];
    mount({ owner: true, profileOver: { avatar_url: "u", headline: "h", bio: "b", education: "e", location: "l", skills: ["a", "b", "c"], website: "https://x" } });
    await click(toggles()[0]);
    expect(panel()!.textContent).toContain("100% complete");
    expect(panel()!.textContent).toContain("Your profile is complete");
    expect(panel()!.querySelector("ul")).toBeNull();
  });
  it("a step takes the owner to the matching field: 'Add a headline' opens Edit on the Headline box", async () => {
    mount({ owner: true, profileOver: { ...half, headline: null } });
    await click(toggles()[0]);
    await click(btn("Add a headline +15%"));
    await sleep(60);
    expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();
    expect(document.activeElement?.id).toBe("ep-headline");
  });
  it("...'Write a short bio' goes to the About box, 'Add your education' to Education", async () => {
    mount({ owner: true, profileOver: { ...half, bio: null } });
    await click(toggles()[0]);
    await click(btn("Write a short bio +15%"));
    await sleep(60);
    expect(document.activeElement?.id).toBe("ep-bio");
  });
  it("...'Add at least 3 skills' goes to the Skills section on the About tab", async () => {
    mount({ owner: true, profileOver: { ...half, bio: "b" } });
    await click(toggles()[0]);
    await click(btn("Add at least 3 skills +15%"));
    await sleep(300);
    expect(all('[role="tab"][aria-selected="true"]').map((t) => t.textContent)).toEqual(["About"]);
    expect(document.getElementById("profile-skills")).toBeTruthy();
    expect(document.getElementById("profile-skills")!.contains(document.activeElement)).toBe(true);
  });
  it("...'Add a profile photo' opens the photo dialog", async () => {
    mount({ owner: true, profileOver: { ...half, avatar_url: null } });
    await click(toggles()[0]);
    await click(btn("Add a profile photo +15%"));
    expect(document.body.querySelector('[role="dialog"]')!.textContent).toMatch(/photo/i);
  });
  it("on a small screen the panel comes right after the header and before the tabs (the header layout is not disturbed)", async () => {
    mount({ owner: true, profileOver: half });
    await click(toggles()[0]);
    const grid = panel()!.parentElement!;
    const order = Array.from(grid.children).map((c) => (c.tagName === "ASIDE" ? "panel" : c.getAttribute("role") === "tablist" ? "tabs" : c.querySelector("header") ? "header" : c.getAttribute("role") === "tabpanel" ? "content" : "other"));
    expect(order.slice(0, 4)).toEqual(["header", "panel", "tabs", "content"]);
    expect(panel()!.className).toContain("xl:col-start-2"); // from xl it sits in the right-hand column, as before
  });
  it("no profile-views, follower or project card anywhere, with the panel open", async () => {
    mount({ owner: true, profileOver: half });
    await click(toggles()[0]);
    expect(body()).not.toMatch(/profile views?|who viewed|followers?|following|projects?/i);
  });
});

describe("the Saved section: Saved Content, Saved Ideas, Saved Hackathons", () => {
  const sub = (name: string) => all('#saved-panel, [role="tablist"][aria-label="Saved sections"] [role="tab"]').find((x) => x.textContent === name);
  const HACK = { id: "h1", title: "Smart India Hackathon", organizer: "MoE", image_url: null, registration_deadline: "2999-01-05T00:00:00Z", registration_url: "https://devfolio.co/sih/apply", external_url: "https://devfolio.co/sih", source_slug: "devfolio" };
  const LEARN = { id: "c1", title: "Intro to SQL", type: "article", thumbnail_path: null, savedAt: "2026-10-01T00:00:00Z" };

  it("Saved is one tab with three clearly named sub-sections", () => {
    mount({ owner: true, entry: "/dashboard/profile?tab=saved" });
    const subs = all('[role="tablist"][aria-label="Saved sections"] [role="tab"]').map((x) => x.textContent);
    expect(subs).toEqual(["Saved Content", "Saved Ideas", "Saved Hackathons"]);
    expect(body()).toContain("Only you can see this");
  });
  it("Saved Hackathons lists the real record, opens its page, and links out to the organizer", () => {
    h.s.savedHackathons = [HACK];
    mount({ owner: true, entry: "/dashboard/profile?tab=saved&sub=hackathons" });
    expect(body()).toContain("Smart India Hackathon");
    expect(body()).toContain("by MoE");
    expect(label("Open hackathon: Smart India Hackathon")?.getAttribute("href")).toBe("/dashboard/hackathon/h1");
    expect(body()).toContain("Devfolio");
  });
  it("a saved hackathon can be removed", async () => {
    h.s.savedHackathons = [HACK];
    mount({ owner: true, entry: "/dashboard/profile?tab=saved&sub=hackathons" });
    await click(label("Remove Smart India Hackathon from saved hackathons"));
    expect(h.unsaveHackathon).toHaveBeenCalledWith({ id: "h1", save: false });
  });
  it("Saved Hackathons empty state links to HackRadar", () => {
    mount({ owner: true, entry: "/dashboard/profile?tab=saved&sub=hackathons" });
    expect(body()).toContain("No saved hackathons yet");
    expect(all("a").find((a) => a.textContent === "Open HackRadar")?.getAttribute("href")).toBe("/dashboard/hackathons");
  });
  it("Saved Content also shows saved learning materials, each opening the real item", async () => {
    h.s.savedLearning = { items: [LEARN], unavailable: 0 };
    mount({ owner: true, entry: "/dashboard/profile?tab=saved" });
    expect(body()).toContain("Learning materials (1)");
    expect(label("Open Article: Intro to SQL")?.getAttribute("href")).toBe("/dashboard/learning/c/c1");
    await click(label("Remove Intro to SQL from saved"));
    expect(h.unsaveLearning).toHaveBeenCalledWith("c1");
  });
  it("the sub-sections switch without leaving the profile", async () => {
    h.s.savedIdeas = { ideas: [{ id: "11111111-1111-4111-8111-111111111111", title: "Solar for farms", description: "d", domain: "Energy", ownerName: "Rita Rao", savedAt: "2026-10-01T00:00:00Z" }], unavailable: 0 };
    h.s.savedHackathons = [HACK];
    mount({ owner: true, entry: "/dashboard/profile?tab=saved" });
    await click(sub("Saved Ideas"));
    expect(body()).toContain("Solar for farms");
    expect(body()).toContain("by Rita Rao"); // a reference to someone else's idea: shown with its owner, never as yours
    await click(sub("Saved Hackathons"));
    expect(body()).toContain("Smart India Hackathon");
    expect(body()).not.toContain("Solar for farms");
  });
  it("a visitor never gets the Saved section, even by address", () => {
    mount({ entry: "/dashboard/profile/@adityapandey?tab=saved&sub=hackathons" });
    expect(tabNames()).toEqual(["Posts", "Reposts", "SeedShorts", "About"]);
    expect(document.body.querySelector('[aria-label="Saved sections"]')).toBeNull();
  });
});
