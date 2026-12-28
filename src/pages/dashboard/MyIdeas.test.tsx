/** My Ideas: real progress/health from the database, always-visible actions, a delete confirmation that says what will be lost, and all list states. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";

const h = vi.hoisted(() => ({
  ws: { workspaces: [], isLoading: false, isError: false, error: null as Error, refetch: vi.fn(),
    createWorkspace: { mutateAsync: vi.fn(), isPending: false }, deleteWorkspace: { mutate: vi.fn(), isPending: false },
    setArchived: { mutate: vi.fn(), isPending: false }, leaveWorkspace: { mutate: vi.fn(), isPending: false },
    loadDeletionSummary: vi.fn() },
  inv: { invitations: [], isLoading: false, isError: false, refetch: vi.fn(), respond: { mutate: vi.fn(), isPending: false } },
  share: vi.fn(),
}));
vi.mock("@/hooks/useWorkspaceTeam", () => ({ useMyInvitations: () => h.inv, notifyMyOverdueTasks: vi.fn() }));
vi.mock("@/hooks/useWorkspaceRealtime", () => ({ useWorkspaceListRealtime: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/hooks/useIdeaWorkspace", () => ({
  useIdeaWorkspaces: () => h.ws,
  useWorkspaceDetail: () => ({ details: {}, share: { mutateAsync: h.share, isPending: false } }),
}));
vi.mock("@/hooks/useIdeasHub", () => ({ useIdeaById: () => ({ data: null }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import MyIdeas from "./MyIdeas";
import { WorkspaceOverview } from "@/components/workspace/WorkspaceOverview";
import { WorkspaceRoadmap } from "@/components/workspace/WorkspaceRoadmap";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const ws = (o: Record<string, unknown> = {}) => ({
  id: "w1", user_id: "me", my_role: "admin", is_owner: true, member_count: 1, owner_id: "me", archived_at: null, idea_name: "Smart lockers", one_liner: "Open with your phone", domain: "EdTech", stage: "validation", progress_percent: 46, health_score: 82,
  source_idea_id: null, published_idea_id: null, progress_breakdown: null, created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-20T00:00:00Z", ...o,
});
const summary = (o: Record<string, unknown> = {}) => ({ name: "Smart lockers", tasks: 3, documents: 1, notes: 2, pitch_decks: 0, pitch_shares: 0, feedback: 0, validations: 1, ai_chats_kept: 0, published_idea: null, storage_prefix: "me/w1", ...o });

function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}</div>; }
const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const mount = (url = "/dashboard/my-ideas") => render(
  <QueryClientProvider client={qc()}>
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/dashboard/my-ideas" element={<MyIdeas />} /><Route path="*" element={null} /></Routes>
      <Where />
    </MemoryRouter>
  </QueryClientProvider>,
);

beforeEach(() => {
  Object.assign(h.ws, { workspaces: [ws()], isLoading: false, isError: false, error: null });
  Object.assign(h.inv, { invitations: [], isLoading: false, isError: false }); h.inv.respond.mutate.mockReset();
  h.ws.setArchived.mutate.mockReset(); h.ws.leaveWorkspace.mutate.mockReset();
  h.ws.refetch.mockReset(); h.ws.deleteWorkspace.mutate.mockReset(); h.ws.loadDeletionSummary.mockReset(); h.share.mockReset();
  h.ws.loadDeletionSummary.mockResolvedValue(summary());
});
afterEach(cleanup);

describe("My Ideas list", () => {
  it("shows the stored progress and health, not a placeholder", () => {
    mount();
    expect(screen.getByText("46%")).toBeTruthy();
    expect(screen.getByText("82 - On track")).toBeTruthy();
    expect(screen.getByText("Validation")).toBeTruthy();
  });
  it("health with nothing to judge reads 'Not enough activity yet', never 0", () => {
    h.ws.workspaces = [ws({ health_score: null, progress_percent: 0 })];
    mount();
    expect(screen.getByText("Not enough activity yet")).toBeTruthy();
    expect(screen.queryByText(/Health: 0/)).toBeNull();
  });
  it("marks workspaces started from the Hub and shared to it", () => {
    h.ws.workspaces = [ws({ source_idea_id: "s1", published_idea_id: "p1" })];
    mount();
    expect(screen.getByText("From Ideas Hub")).toBeTruthy();
    expect(screen.getByText("Shared")).toBeTruthy();
    expect(screen.getByRole("link", { name: /View on Hub/ }).getAttribute("href")).toBe("/dashboard/ideas/p1");
    expect(screen.queryByRole("button", { name: /Share to Ideas Hub/ })).toBeNull();
  });
  it("Open, Share and Delete are plain visible buttons - nothing is hidden behind hover", () => {
    mount();
    const card = screen.getByTestId("workspace-card");
    for (const name of [/^Open/, /Share to Ideas Hub/, /^Delete Smart lockers$/]) {
      const b = within(card).getByRole("button", { name }) as HTMLButtonElement;
      expect(b.className).not.toMatch(/opacity-0|group-hover|invisible/);
    }
    fireEvent.click(within(card).getByRole("button", { name: /^Open/ }));
    expect(screen.getByTestId("where").textContent).toBe("/dashboard/workspace/w1");
  });
  it("loading shows placeholders", () => {
    Object.assign(h.ws, { workspaces: [], isLoading: true });
    mount();
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
  it("a load error says so and Try again retries", () => {
    Object.assign(h.ws, { workspaces: [], isError: true, error: new Error("Failed to fetch") });
    mount();
    expect(screen.getByRole("alert").textContent).toMatch(/offline/);
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(h.ws.refetch).toHaveBeenCalled();
  });
  it("the empty state offers both ways to start", () => {
    h.ws.workspaces = [];
    mount();
    expect(screen.getByText("No workspaces yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Create First Idea/ })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Browse Ideas Hub" })).toHaveLength(2);   // header + empty state
  });
});

describe("deleting a workspace", () => {
  it("asks first, warns about tasks/documents/notes, and deletes nothing yet", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/tasks, uploaded documents and notes/)).toBeTruthy();
    expect(within(dialog).getByText(/cannot be undone/)).toBeTruthy();
    expect(h.ws.deleteWorkspace.mutate).not.toHaveBeenCalled();
    // the real counts from the database
    expect(await within(dialog).findByText("3 tasks")).toBeTruthy();
    expect(within(dialog).getByText("1 uploaded document")).toBeTruthy();
    expect(within(dialog).getByText("2 notes")).toBeTruthy();
  });
  it("Cancel keeps everything", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(h.ws.deleteWorkspace.mutate).not.toHaveBeenCalled();
  });
  it("confirming deletes exactly that workspace", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByText("3 tasks");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete workspace" }));
    expect(h.ws.deleteWorkspace.mutate).toHaveBeenCalledWith({ id: "w1", confirmName: undefined }, expect.anything());
  });
  it("says that a shared Hub idea and AI chats stay", async () => {
    h.ws.loadDeletionSummary.mockResolvedValue(summary({ published_idea: { id: "p1", title: "Lockers", is_published: true }, ai_chats_kept: 2 }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByText(/stays on Ideas Hub/)).toBeTruthy();
    expect(within(dialog).getByText(/2 AI chats will be kept/)).toBeTruthy();
  });
  it("an empty workspace says there is nothing to lose", async () => {
    h.ws.loadDeletionSummary.mockResolvedValue(summary({ tasks: 0, documents: 0, notes: 0, validations: 0 }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    expect(await screen.findByText(/workspace is empty/)).toBeTruthy();
  });
  it("if the contents can't be checked, delete is disabled and Retry is offered", async () => {
    h.ws.loadDeletionSummary.mockRejectedValue(new Error("Failed to fetch"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByRole("button", { name: /Retry/ });
    expect((within(dialog).getByRole("button", { name: "Delete workspace" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("sharing to Ideas Hub", () => {
  const open = async () => { mount(); fireEvent.click(screen.getByRole("button", { name: /Share to Ideas Hub/ })); return screen.findByRole("dialog"); };
  it("shows an editable preview first and says what stays private", async () => {
    const d = await open();
    expect((within(d).getByLabelText("Title *") as HTMLInputElement).value).toBe("Smart lockers");
    expect(within(d).getByText(/Stays private:/)).toBeTruthy();
    expect(h.share).not.toHaveBeenCalled();
  });
  it("publishing needs an explicit confirmation", async () => {
    const d = await open();
    fireEvent.change(within(d).getByLabelText("Description *"), { target: { value: "Lockers that open with your phone for students" } });
    fireEvent.click(within(d).getByRole("button", { name: "Publish to Ideas Hub" }));
    expect((await within(d).findByRole("alert")).textContent).toMatch(/confirm/);
    expect(h.share).not.toHaveBeenCalled();
  });
  it("confirmed publish sends the edited preview with publish=true, then links to the Hub idea", async () => {
    h.share.mockResolvedValue({ idea_id: "newidea", is_published: true });
    const d = await open();
    fireEvent.change(within(d).getByLabelText("Description *"), { target: { value: "Lockers that open with your phone for students" } });
    fireEvent.click(within(d).getByLabelText(/I understand this idea will be public/));
    fireEvent.click(within(d).getByRole("button", { name: "Publish to Ideas Hub" }));
    await waitFor(() => expect(h.share).toHaveBeenCalledTimes(1));
    expect(h.share.mock.calls[0][0]).toMatchObject({ title: "Smart lockers", domain: "EdTech", publish: true, description: "Lockers that open with your phone for students" });
    expect(await screen.findByText(/live on Ideas Hub/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "View in Ideas Hub" }).getAttribute("href")).toBe("/dashboard/ideas/newidea");
  });
  it("'Save as a draft' needs no public confirmation and publishes nothing", async () => {
    h.share.mockResolvedValue({ idea_id: "d1", is_published: false });
    const d = await open();
    fireEvent.change(within(d).getByLabelText("Description *"), { target: { value: "Lockers that open with your phone for students" } });
    fireEvent.click(within(d).getByLabelText(/Save as a draft/));
    fireEvent.click(within(d).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(h.share).toHaveBeenCalledTimes(1));
    expect(h.share.mock.calls[0][0].publish).toBe(false);
    expect(await screen.findByText(/only you can see it/)).toBeTruthy();
  });
  it("only the preview fields are sent - never tasks, notes or documents", async () => {
    h.share.mockResolvedValue({ idea_id: "x", is_published: false });
    const d = await open();
    fireEvent.change(within(d).getByLabelText("Description *"), { target: { value: "Lockers that open with your phone for students" } });
    fireEvent.click(within(d).getByLabelText(/Save as a draft/));
    fireEvent.click(within(d).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(h.share).toHaveBeenCalled());
    expect(Object.keys(h.share.mock.calls[0][0]).sort()).toEqual(["description", "domain", "problem_statement", "publish", "solution", "target_market", "title"]);
  });
  it("a refused share (e.g. duplicate title) shows the database's message and can be corrected", async () => {
    h.share.mockRejectedValue({ message: "You already have an idea with this title" });
    const d = await open();
    fireEvent.change(within(d).getByLabelText("Description *"), { target: { value: "Lockers that open with your phone for students" } });
    fireEvent.click(within(d).getByLabelText(/Save as a draft/));
    fireEvent.click(within(d).getByRole("button", { name: "Save draft" }));
    expect((await within(d).findByRole("alert")).textContent).toBe("You already have an idea with this title");
  });
});

describe("workspace progress screens", () => {
  const breakdown = {
    details: { earned: 8, max: 25, filled: 5, total: 16 }, validation: { earned: 14, max: 20, score: 70 },
    tasks: { earned: 8, max: 25, done: 1, total: 3, open: 2, overdue: 0 },
    roadmap: { earned: 10, max: 30, milestones: [{ id: "idea", label: "", done: true }, { id: "audience", label: "", done: true }, { id: "validated", label: "", done: false }] },
    health_parts: { momentum: 40, tasks: 30, validation: 21, days_since_activity: 1 }, stage_reason: "Validated and strategy started",
  };
  it("the overview explains the percentage part by part", () => {
    render(<WorkspaceOverview workspace={ws({ progress_percent: 40, progress_breakdown: breakdown }) as React.ComponentProps<typeof WorkspaceOverview>["workspace"]} tasks={[{ status: "done" }, { status: "todo" }, { status: "todo" }]} validations={[{ overall_score: 70 }]} />);
    expect(screen.getByText("40% complete")).toBeTruthy();
    expect(screen.getAllByText("8/25")).toHaveLength(2);       // details 8/25 and tasks 8/25
    expect(screen.getByText("14/20")).toBeTruthy();
    expect(screen.getByText("10/30")).toBeTruthy();
    expect(screen.getByText("Latest validation score 70/100")).toBeTruthy();
    expect(screen.getByText("1 of 3 tasks done")).toBeTruthy();
    expect(screen.getByText("Validated and strategy started")).toBeTruthy();
    expect(screen.getByText("1/3")).toBeTruthy();
  });
  it("an empty workspace shows 0% and a blank health instead of invented numbers", () => {
    render(<WorkspaceOverview workspace={ws({ progress_percent: 0, health_score: null, stage: "idea", progress_breakdown: null }) as React.ComponentProps<typeof WorkspaceOverview>["workspace"]} tasks={[]} validations={[]} />);
    expect(screen.getByText("0% complete")).toBeTruthy();
    expect(screen.getByTestId("health-value").textContent).toBe("-");
    expect(screen.getByText(/Health - Not enough activity yet/)).toBeTruthy();
  });
  it("the roadmap marks only the milestones the database says are reached", () => {
    render(<WorkspaceRoadmap breakdown={breakdown as React.ComponentProps<typeof WorkspaceRoadmap>["breakdown"]} />);
    expect(screen.getByText("2 of 6 reached")).toBeTruthy();
    expect(screen.getAllByText("Done")).toHaveLength(2);
  });
  it("the roadmap with no data yet reaches nothing (no hard-coded 'false' pretending to be real)", () => {
    render(<WorkspaceRoadmap breakdown={null} />);
    expect(screen.queryByText("Done")).toBeNull();
  });
});

describe("small screens", () => {
  it("cards are one column on a phone, and the action row wraps instead of overflowing", () => {
    mount();
    const card = screen.getByTestId("workspace-card");
    expect(card.closest(".grid")?.className).toMatch(/sm:grid-cols-2/);
    const actions = within(card).getByRole("button", { name: /^Open/ }).parentElement!;
    expect(actions.className).toMatch(/flex-wrap/);
  });
});


describe("team workspaces on the dashboard", () => {
  const shared = (o: Record<string, unknown> = {}) => ws({ id: "s1", idea_name: "Campus app", my_role: "editor", is_owner: false, owner_id: "u2", owner_name: "Riya", member_count: 3, ...o });
  it("splits workspaces into My Workspaces, Shared With Me and Archived, with counts", () => {
    h.ws.workspaces = [ws(), shared(), ws({ id: "a1", idea_name: "Old idea", archived_at: "2026-10-01T00:00:00Z" })];
    mount();
    expect(screen.getByText("Smart lockers")).toBeTruthy();
    expect(screen.queryByText("Campus app")).toBeNull();
    expect(screen.queryByText("Old idea")).toBeNull();
    expect(screen.getByTestId("count-shared").textContent).toBe("1");
    expect(screen.getByTestId("count-archived").textContent).toBe("1");
  });
  it("the Shared With Me tab shows my role, the owner and the member count - and no delete button", () => {
    h.ws.workspaces = [shared()];
    mount("/dashboard/my-ideas?tab=shared");
    const card = screen.getByTestId("workspace-card");
    expect(within(card).getByTestId("role-badge").textContent).toBe("Editor");
    expect(within(card).getByText("3 members")).toBeTruthy();
    expect(within(card).getByText(/Owned by Riya/)).toBeTruthy();
    expect(within(card).queryByRole("button", { name: /^Delete/ })).toBeNull();
    expect(within(card).queryByRole("button", { name: /Share to Ideas Hub/ })).toBeNull();
  });
  it("a member can leave a shared workspace after confirming", async () => {
    h.ws.workspaces = [shared()];
    mount("/dashboard/my-ideas?tab=shared");
    fireEvent.click(screen.getByRole("button", { name: /Leave/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(h.ws.leaveWorkspace.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Leave" }));
    expect(h.ws.leaveWorkspace.mutate).toHaveBeenCalledWith("s1");
  });
  it("archived workspaces can be restored by an admin", () => {
    h.ws.workspaces = [ws({ archived_at: "2026-10-01T00:00:00Z" })];
    mount("/dashboard/my-ideas?tab=archived");
    fireEvent.click(screen.getByRole("button", { name: /Restore/ }));
    expect(h.ws.setArchived.mutate).toHaveBeenCalledWith({ id: "w1", archived: false });
  });
  it("only an admin sees Archive, and it asks first", async () => {
    h.ws.workspaces = [shared({ my_role: "admin" })];
    mount("/dashboard/my-ideas?tab=shared");
    fireEvent.click(screen.getByRole("button", { name: /^Archive$/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(h.ws.setArchived.mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    expect(h.ws.setArchived.mutate).toHaveBeenCalledWith({ id: "s1", archived: true });
  });
  it("viewers and editors get no Archive button", () => {
    h.ws.workspaces = [shared({ my_role: "viewer" })];
    mount("/dashboard/my-ideas?tab=shared");
    expect(screen.queryByRole("button", { name: /^Archive$/ })).toBeNull();
  });
  it("pending invitations can be accepted or declined, and are counted on the tab", () => {
    h.inv.invitations = [{ id: "i1", workspace_id: "w9", workspace_name: "Green energy", one_liner: "Solar", domain: "CleanTech", role: "editor", invited_by: "u2", invited_by_name: "Riya", created_at: "2026-10-20T00:00:00Z", member_count: 2 }];
    mount("/dashboard/my-ideas?tab=invitations");
    expect(screen.getByTestId("count-invitations").textContent).toBe("1");
    const card = screen.getByTestId("invitation-card");
    expect(within(card).getByText("Green energy")).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: /Accept/ }));
    expect(h.inv.respond.mutate).toHaveBeenCalledWith({ id: "i1", accept: true, name: "Green energy" });
    fireEvent.click(within(card).getByRole("button", { name: /Decline/ }));
    expect(h.inv.respond.mutate).toHaveBeenLastCalledWith({ id: "i1", accept: false, name: "Green energy" });
  });
  it("no invitations says so", () => {
    mount("/dashboard/my-ideas?tab=invitations");
    expect(screen.getByText("No pending invitations")).toBeTruthy();
  });
  it("create sends the description, domain and the invitees with their role, once, with a stable request id", async () => {
    h.ws.createWorkspace.mutateAsync.mockResolvedValue({ id: "new1", created: true, invites: [] });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /New Idea/ }));
    const d = await screen.findByRole("dialog");
    fireEvent.change(within(d).getByLabelText(/Idea Name/), { target: { value: "Team idea" } });
    fireEvent.change(within(d).getByLabelText(/Invite teammates/), { target: { value: "@riya, sam@example.com" } });
    fireEvent.click(within(d).getByRole("button", { name: /Create Workspace/ }));
    await waitFor(() => expect(h.ws.createWorkspace.mutateAsync).toHaveBeenCalledTimes(1));
    const arg = h.ws.createWorkspace.mutateAsync.mock.calls[0][0];
    expect(arg).toMatchObject({ idea_name: "Team idea", domain: "General" });
    expect(arg.invites.map((i) => i.identifier)).toEqual(["riya", "sam@example.com"]);
    expect(arg.invites.every((i) => i.role === "editor")).toBe(true);
    expect(typeof arg.request_id).toBe("string");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/dashboard/workspace/new1"));
  });
  it("a refused create keeps the dialog open and shows why", async () => {
    h.ws.createWorkspace.mutateAsync.mockRejectedValue(new Error("Failed to fetch"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: /New Idea/ }));
    const d = await screen.findByRole("dialog");
    fireEvent.change(within(d).getByLabelText(/Idea Name/), { target: { value: "X" } });
    fireEvent.click(within(d).getByRole("button", { name: /Create Workspace/ }));
    expect((await within(d).findByRole("alert")).textContent).toMatch(/./);
    expect(screen.getByTestId("where").textContent).toBe("/dashboard/my-ideas");
  });
  it("deleting a workspace with a team needs the typed name", async () => {
    h.ws.loadDeletionSummary.mockResolvedValue(summary({ members: 3, private_notes_of_others: 2 }));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Delete Smart lockers" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByText(/3 people work here/);
    const del = within(dialog).getByRole("button", { name: "Delete workspace" }) as HTMLButtonElement;
    expect(del.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), { target: { value: "Smart lockers" } });
    expect(del.disabled).toBe(false);
    fireEvent.click(del);
    expect(h.ws.deleteWorkspace.mutate).toHaveBeenCalledWith({ id: "w1", confirmName: "Smart lockers" }, expect.anything());
  });
});
