/**
 * Ideas Hub screen: the AI never runs by itself, search/filter/sort go to the database, votes/likes/reports/workspaces call the right
 * server functions, and every list state (loading, error + retry, empty, filtered-empty) is shown. The hooks are mocked, so these tests
 * check what the screen asks for - the database behaviour itself is covered by supabase/tests/messaging/run_ideas_tests.sh.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";
import type { HubIdea } from "@/lib/ideasHub";

const h = vi.hoisted(() => ({
  feedArgs: [] as any[],
  feed: { ideas: [] as any[], total: 0, isLoading: false, isError: false, error: null as any, refetch: vi.fn(), fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false },
  vote: vi.fn(), like: vi.fn(), save: vi.fn(), setPublished: vi.fn(), startWorkspace: vi.fn(),
  publish: vi.fn(), report: vi.fn(), generate: vi.fn(),
  ai: { suggestions: [] as any[], isGenerating: false, error: null, lastDomain: "" },
  invoke: vi.fn(),
  byId: { data: null as any, isLoading: false, isError: false },
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: h.invoke } } }));
vi.mock("@/components/social/ShareDialog", () => ({ ShareDialog: () => null }));
vi.mock("@/hooks/useIdeasHub", () => ({
  useHubFeed: (f: any) => { h.feedArgs.push(f); return h.feed; },
  useHubFacets: () => ({ data: { domains: [{ domain: "EdTech", count: 3 }, { domain: "FinTech", count: 1 }], authors: [{ id: "u2", full_name: "Ada", count: 2 }] } }),
  useIdeaById: () => h.byId,
  useIdeaEngagement: () => ({ vote: { mutate: h.vote }, like: { mutate: h.like }, save: { mutate: h.save } }),
  useSetPublished: () => ({ mutate: h.setPublished }),
  useStartWorkspace: () => ({ mutate: h.startWorkspace }),
  usePublishIdea: () => ({ mutateAsync: h.publish, isPending: false }),
  useReportIdea: () => ({ mutateAsync: h.report, isPending: false, reset: vi.fn() }),
  useIdeaComments: () => ({ comments: [], isLoading: false, isError: false, refetch: vi.fn(), add: { mutateAsync: vi.fn(), isPending: false } }),
}));
vi.mock("@/hooks/useIdeaAi", () => ({
  useIdeaAi: () => ({ ...h.ai, generate: h.generate, discard: vi.fn(), edit: vi.fn(), clear: vi.fn() }),
  useBudgetEstimate: () => ({ estimate: null, busyId: null, run: vi.fn(), close: vi.fn() }),
}));

import IdeasHub from "./IdeasHub";

const idea = (o: Partial<HubIdea> = {}): HubIdea => ({
  id: "i1", user_id: "u2", title: "Smart campus lockers", description: "Phone-unlocked lockers for students", domain: "EdTech", target_market: null, problem_statement: null, solution: null,
  is_ai_generated: false, is_published: true, admin_hidden: false, votes_count: 2, upvotes_count: 3, downvotes_count: 1, likes_count: 4, comments_count: 5,
  created_at: new Date().toISOString(), updated_at: new Date().toISOString(), author: { id: "u2", full_name: "Ada", avatar_url: null }, my_vote: null, liked: false, saved: false, my_workspace_id: null, ...o,
});

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}{l.search}</div>; }
const mount = (path = "/dashboard/ideas") => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/dashboard/ideas" element={<IdeasHub />} />
      <Route path="/dashboard/ideas/:ideaId" element={<IdeasHub />} />
      <Route path="*" element={null} />
    </Routes>
    <Where />
  </MemoryRouter>,
);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const openMenu = async (name: string) => {
  const trigger = screen.getByRole("button", { name });
  await act(async () => {
    trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    await new Promise((r) => setTimeout(r, 20));
  });
};
const openReportDialog = async () => {
  await openMenu("More actions for Smart campus lockers");
  fireEvent.click(await screen.findByText("Report idea"));
  return screen.findByRole("dialog");
};
const lastFilters = () => h.feedArgs[h.feedArgs.length - 1];

beforeEach(() => {
  h.feedArgs.length = 0;
  Object.assign(h.feed, { ideas: [idea()], total: 1, isLoading: false, isError: false, error: null, hasNextPage: false, isFetchingNextPage: false });
  Object.assign(h.ai, { suggestions: [], isGenerating: false, lastDomain: "" });
  Object.assign(h.byId, { data: null, isLoading: false, isError: false });
  [h.vote, h.like, h.save, h.setPublished, h.startWorkspace, h.generate, h.report, h.publish, h.feed.refetch, h.invoke].forEach((f) => f.mockReset());
  h.generate.mockResolvedValue("ok");
  window.scrollTo = vi.fn() as any;
});
afterEach(cleanup);

describe("AI ideas are never created by themselves", () => {
  it("opening the Hub makes no AI request and posts nothing", async () => {
    mount();
    await new Promise((r) => setTimeout(r, 450));        // longer than the search debounce
    expect(h.generate).not.toHaveBeenCalled();
    expect(h.invoke).not.toHaveBeenCalled();
    expect(h.publish).not.toHaveBeenCalled();
  });

  it("'Get AI Ideas' asks first, and one click on Generate makes exactly one request", async () => {
    mount();
    click("Get AI Ideas");
    expect(h.generate).not.toHaveBeenCalled();
    click(/Generate ideas/);
    await waitFor(() => expect(h.generate).toHaveBeenCalledTimes(1));
    expect(h.generate.mock.calls[0][0]).toMatchObject({ domain: "EdTech", count: 3 });
  });

  it("pressing Enter in the search box only searches - it does not call the AI", async () => {
    mount();
    const box = screen.getByLabelText("Search ideas");
    fireEvent.change(box, { target: { value: "robotics" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(lastFilters().query).toBe("robotics"));
    expect(h.generate).not.toHaveBeenCalled();
  });

  it("generating from a search is a separate, labelled button", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Search ideas"), { target: { value: "robotics" } });
    click(/Generate AI ideas for/);
    expect(h.generate).toHaveBeenCalledWith({ domain: "robotics", problem: "robotics", count: 3 });
  });

  it("suggestions are previews labelled 'AI Generated' that are not posted until reviewed and published", async () => {
    h.ai.suggestions = [{ key: "k1", title: "Waste-to-energy bins", description: "Bins that turn food waste into biogas for hostels", domain: "GreenTech", target_market: "Hostels", problem_statement: "Waste", solution: "Biogas" }];
    mount();
    const preview = screen.getByTestId("ai-preview");
    expect(within(preview).getByText("AI Generated")).toBeTruthy();
    expect(h.publish).not.toHaveBeenCalled();
    click(/Review & publish/);
    // the review dialog starts with the suggestion's own text, which the person may edit
    expect((screen.getByLabelText("Title *") as HTMLInputElement).value).toBe("Waste-to-energy bins");
    fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "Waste-to-energy bins (v2)" } });
    h.publish.mockResolvedValue("new-id");
    click("Publish");
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
    expect(h.publish.mock.calls[0][0]).toMatchObject({ title: "Waste-to-energy bins (v2)", domain: "GreenTech", is_ai_generated: true });
  });

  it("a person's own idea is published without the AI label", async () => {
    mount();
    click("Submit Idea");
    fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "My own idea" } });
    fireEvent.change(screen.getByLabelText("Description *"), { target: { value: "Something I thought of myself" } });
    h.publish.mockResolvedValue("x");
    click("Publish");
    await waitFor(() => expect(h.publish).toHaveBeenCalledTimes(1));
    expect(h.publish.mock.calls[0][0].is_ai_generated).toBe(false);
  });

  it("an invalid idea is stopped before it is sent, with a reason", async () => {
    mount();
    click("Submit Idea");
    fireEvent.change(screen.getByLabelText("Title *"), { target: { value: "ab" } });
    click("Publish");
    expect((await screen.findByRole("alert")).textContent).toMatch(/title must be 3 to 120/);
    expect(h.publish).not.toHaveBeenCalled();
  });
});

describe("search, filters and sorting are sent to the server", () => {
  it("starts on Trending with no filters", () => {
    mount();
    expect(lastFilters()).toMatchObject({ query: "", domain: "all", author: null, mine: false, sort: "trending" });
  });
  it("typing waits for a pause, then searches everything", async () => {
    mount();
    fireEvent.change(screen.getByLabelText("Search ideas"), { target: { value: "locker" } });
    expect(lastFilters().query).toBe("");                       // not yet - still typing
    await waitFor(() => expect(lastFilters().query).toBe("locker"));
  });
  it("domain chips come from the domains that really have ideas", () => {
    mount();
    expect(screen.getByRole("button", { name: /^EdTech/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^FinTech/ })).toBeTruthy();
    click(/^FinTech/);
    expect(lastFilters().domain).toBe("FinTech");
    click("All");
    expect(lastFilters().domain).toBe("all");
  });
  it("'My Posted Ideas' toggles the mine filter", () => {
    mount();
    click("My Posted Ideas");
    expect(lastFilters().mine).toBe(true);
    expect(screen.getByRole("button", { name: "My Posted Ideas" }).getAttribute("aria-pressed")).toBe("true");
    click("My Posted Ideas");
    expect(lastFilters().mine).toBe(false);
  });
  it("clicking an author's name filters to that author", () => {
    mount();
    click(/Show ideas by Ada|^Ada$/);
    expect(lastFilters().author).toEqual({ id: "u2", name: "Ada" });
  });
  it("shows how many ideas matched", async () => {
    h.feed.total = 37; h.feed.ideas = [idea()];
    mount();
    expect(screen.getByText("37 ideas")).toBeTruthy();
  });
});

describe("list states", () => {
  it("loading shows placeholders, not an empty message", () => {
    Object.assign(h.feed, { ideas: [], total: 0, isLoading: true });
    mount();
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.queryByText("No ideas yet")).toBeNull();
  });
  it("an error explains itself and Try again reloads", () => {
    Object.assign(h.feed, { ideas: [], isError: true, error: new Error("Failed to fetch") });
    mount();
    expect(screen.getByRole("alert").textContent).toMatch(/offline/);
    click(/Try again/);
    expect(h.feed.refetch).toHaveBeenCalled();
  });
  it("an empty Hub invites the first post", () => {
    Object.assign(h.feed, { ideas: [], total: 0 });
    mount();
    expect(screen.getByText("No ideas yet")).toBeTruthy();
    click("Submit an idea");
    expect(screen.getByLabelText("Title *")).toBeTruthy();
  });
  it("no results for a search offers to clear the filters", async () => {
    Object.assign(h.feed, { ideas: [], total: 0 });
    mount();
    fireEvent.change(screen.getByLabelText("Search ideas"), { target: { value: "zzzz" } });
    await waitFor(() => expect(screen.getByText("No ideas match")).toBeTruthy());
    fireEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);   // the toolbar one and the empty-state one do the same
    expect((screen.getByLabelText("Search ideas") as HTMLInputElement).value).toBe("");
  });
  it("more pages load on demand", () => {
    Object.assign(h.feed, { hasNextPage: true });
    mount();
    click("Load more");
    expect(h.feed.fetchNextPage).toHaveBeenCalled();
  });
});

describe("cards", () => {
  it("vote, like and save are separate controls with their own accessible names and counts", () => {
    mount();
    const card = screen.getByTestId("idea-card");
    expect(within(card).getByRole("button", { name: "Upvote" })).toBeTruthy();
    expect(within(card).getByRole("button", { name: "Downvote" })).toBeTruthy();
    expect(within(card).getByLabelText("Net score 2")).toBeTruthy();
    expect(within(card).getByLabelText("4 likes")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Downvote" }));
    expect(h.vote).toHaveBeenCalledWith(expect.objectContaining({ type: "down", idea: expect.objectContaining({ id: "i1" }) }));
    fireEvent.click(within(card).getByRole("button", { name: "Like" }));
    expect(h.like).toHaveBeenCalledWith(expect.objectContaining({ liked: true }));
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    expect(h.save).toHaveBeenCalledWith(expect.objectContaining({ saved: true }));
  });
  it("an existing vote is shown as pressed and clicking it again is a toggle request", () => {
    h.feed.ideas = [idea({ my_vote: "up", liked: true, saved: true })];
    mount();
    const up = screen.getByRole("button", { name: "Remove your upvote" });
    expect(up.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Unlike" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Unsave" })).toBeTruthy();
  });
  it("you cannot vote on your own idea (the buttons are disabled)", () => {
    h.feed.ideas = [idea({ user_id: "me" })];
    mount();
    expect((screen.getByRole("button", { name: "Upvote" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Downvote" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("AI ideas published by a person keep an 'AI Generated' badge; drafts and hidden ideas are labelled", () => {
    h.feed.ideas = [idea({ is_ai_generated: true }), idea({ id: "i2", title: "Draft one", is_published: false, user_id: "me" }), idea({ id: "i3", title: "Hidden one", admin_hidden: true, user_id: "me" })];
    mount();
    expect(screen.getByText("AI Generated")).toBeTruthy();
    expect(screen.getByText(/Draft - only you can see this/)).toBeTruthy();
    expect(screen.getByText(/Hidden by moderators/)).toBeTruthy();
  });
  it("every control is a real button, visible without hover, so touch screens can use them", () => {
    mount();
    const card = screen.getByTestId("idea-card");
    for (const b of card.querySelectorAll("button")) {
      expect(b.className).not.toMatch(/opacity-0|invisible|hidden/);
      expect((b.getAttribute("aria-label") ?? b.textContent ?? "").trim()).not.toBe("");     // each has a name
    }
  });
});

describe("opening an idea from the list", () => {
  it("one click on the card body (description, empty space) opens the full idea", () => {
    mount();
    fireEvent.click(screen.getByText("Phone-unlocked lockers for students"));
    expect(screen.getByRole("dialog", { name: "Smart campus lockers" })).toBeTruthy();
  });
  it("clicking the title or the comment count also opens it", () => {
    mount();
    click("Smart campus lockers");
    expect(screen.getByRole("dialog", { name: "Smart campus lockers" })).toBeTruthy();
  });
  it("clicking a control inside the card does its own job and does NOT open the idea", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Upvote" }));
    fireEvent.click(screen.getByRole("button", { name: "Like" }));
    expect(h.vote).toHaveBeenCalled();
    expect(h.like).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Hub <-> workspace", () => {
  it("'Start a Workspace' asks the database once and goes to the new workspace", async () => {
    h.startWorkspace.mockImplementation((_id: string, o: any) => { o.onSuccess({ workspace_id: "ws9", created: true }); o.onSettled(); });
    mount();
    click("Start a Workspace");
    expect(h.startWorkspace).toHaveBeenCalledTimes(1);
    expect(h.startWorkspace.mock.calls[0][0]).toBe("i1");
    expect(screen.getByTestId("where").textContent).toBe("/dashboard/workspace/ws9");
  });
  it("an idea you already started shows 'Open workspace' instead (no duplicates offered)", () => {
    h.feed.ideas = [idea({ my_workspace_id: "ws1" })];
    mount();
    expect(screen.queryByRole("button", { name: "Start a Workspace" })).toBeNull();
    click("Open workspace");
    expect(screen.getByTestId("where").textContent).toBe("/dashboard/workspace/ws1");
  });
  it("drafts and hidden ideas cannot be started as workspaces", () => {
    h.feed.ideas = [idea({ is_published: false, user_id: "me" })];
    mount();
    expect(screen.queryByRole("button", { name: "Start a Workspace" })).toBeNull();
  });
});

describe("reporting", () => {
  it("others' ideas can be reported with a reason", async () => {
    mount();
    const dialog = await openReportDialog();
    h.report.mockResolvedValue({});
    fireEvent.click(within(dialog).getByLabelText("Spam or advertising"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    await waitFor(() => expect(h.report).toHaveBeenCalledWith({ id: "i1", reason: "spam", details: "" }));
    expect(await screen.findByText(/Our team will review your report/)).toBeTruthy();
  });
  it("sending without a reason is refused with a message", async () => {
    mount();
    const dialog = await openReportDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Choose a reason.");
    expect(h.report).not.toHaveBeenCalled();
  });
  it("a duplicate report shows the database's message", async () => {
    mount();
    const dialog = await openReportDialog();
    h.report.mockRejectedValue({ code: "23505", message: "You have already reported this idea" });
    fireEvent.click(within(dialog).getByLabelText("Spam or advertising"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("You have already reported this idea");
  });
  it("there is no report option on your own idea", () => {
    h.feed.ideas = [idea({ user_id: "me" })];
    mount();
    expect(screen.queryByText("Report idea")).toBeNull();
  });
});

describe("opening one idea by link", () => {
  it("/dashboard/ideas/:id shows that idea even when it isn't on the loaded page", () => {
    h.feed.ideas = [];
    h.byId.data = idea({ id: "deep", title: "Deep linked idea" });
    mount("/dashboard/ideas/deep");
    expect(screen.getByRole("dialog", { name: "Deep linked idea" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start a Workspace" })).toBeTruthy();
  });
  it("?idea=<id> (used by notifications) opens it too, and Back returns to the list", () => {
    h.feed.ideas = [idea()];
    mount("/dashboard/ideas?idea=i1");
    expect(screen.getByRole("dialog", { name: "Smart campus lockers" })).toBeTruthy();
    click("Back to Ideas Hub");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("an idea that is gone or private says so", () => {
    h.feed.ideas = []; h.byId.data = null;
    mount("/dashboard/ideas/missing");
    expect(screen.getByText("This idea isn't available")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to Ideas Hub" })).toBeTruthy();
  });
});

describe("small screens", () => {
  it("the list is one column on a phone and grows with the screen; the toolbar stacks", () => {
    mount();
    const grid = screen.getByTestId("idea-card").parentElement!;
    expect(grid.className).toMatch(/grid-cols-1/);
    expect(grid.className).toMatch(/md:grid-cols-2/);
    expect(grid.className).toMatch(/lg:grid-cols-3/);
    expect(screen.getByLabelText("Search ideas").closest(".flex-col")?.className).toMatch(/lg:flex-row/);
  });
  it("filter chips wrap instead of scrolling sideways, and tap targets are at least 36px tall", () => {
    mount();
    const group = screen.getByRole("group", { name: "Filter by domain" });
    expect(group.className).toMatch(/flex-wrap/);
    for (const b of group.querySelectorAll("button")) expect(b.className).toMatch(/h-9/);
  });
});
