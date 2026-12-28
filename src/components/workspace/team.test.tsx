/** Team workspace screens: roles decide what is shown, conflicts never overwrite silently, tasks filter and assign, realtime refreshes the right data. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@/test/dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({ search: { data: [] }, comments: { list: { data: [], isLoading: false, isError: false, refetch: vi.fn() }, add: { mutateAsync: vi.fn(), isPending: false }, remove: { mutate: vi.fn() } } }));
vi.mock("@/hooks/useWorkspaceTeam", () => ({ useInviteSearch: () => h.search, useTaskComments: () => h.comments }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { TeamMembers } from "./TeamMembers";
import { WorkspaceTasks } from "./WorkspaceTasks";
import { WorkspaceDetails } from "./WorkspaceDetails";
import { WorkspaceActivity } from "./WorkspaceActivity";
import { queryKeysForChange, WORKSPACE_TABLES } from "@/hooks/useWorkspaceRealtime";
import { notificationDestination } from "@/lib/notificationRules";

const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);
const q = <T,>(data: T) => ({ data, isLoading: false, isError: false, refetch: vi.fn() });
const mut = () => ({ mutate: vi.fn(), mutateAsync: vi.fn().mockResolvedValue({}), isPending: false });
const mem = (id: string, role: string, o: Record<string, unknown> = {}) => ({ user_id: id, full_name: `Person ${id}`, username: `p${id}`, avatar_url: null, role, is_owner: false, joined_at: "2026-10-01T00:00:00Z", added_by_name: null, open_tasks: 1, done_tasks: 2, last_active: null, ...o });
const members = [mem("me", "admin", { is_owner: true }), mem("u2", "editor"), mem("u3", "viewer")];
const workspace = { id: "w1", idea_name: "Smart lockers", settings: { editors_can_invite: false }, version: 1 };

function team(over: Record<string, unknown> = {}) {
  return { members: q(members), connections: q([]), inviteConnection: mut(), addMember: mut(), invitations: q([]), activity: q([]), invite: mut(), cancelInvitation: mut(), setRole: mut(), removeMember: mut(), transferOwnership: mut(), loadMoreActivity: vi.fn(), refresh: vi.fn(), ...over };
}
afterEach(cleanup);

describe("Team members", () => {
  const mount = (o: Record<string, unknown> = {}, t = team()) => wrap(<TeamMembers workspace={workspace as React.ComponentProps<typeof TeamMembers>["workspace"]} team={t as unknown as React.ComponentProps<typeof TeamMembers>["team"]} currentUserId="me" isAdmin isOwner archived={false} canInvite {...o} />);
  it("an admin sees everyone with roles, can change a role, but not the owner's", () => {
    const t = team();
    mount({}, t);
    expect(screen.getAllByTestId("member-row")).toHaveLength(3);
    expect(screen.getByLabelText("Role of Person u2")).toBeTruthy();
    expect(screen.queryByLabelText("Role of Person me")).toBeNull();       // the owner is protected
    expect(screen.getByText("Owner · Admin")).toBeTruthy();
  });
  it("an admin can remove a member only after confirming", async () => {
    const t = team();
    mount({}, t);
    fireEvent.click(screen.getByRole("button", { name: "Remove Person u3" }));
    const d = await screen.findByRole("alertdialog");
    expect(t.removeMember.mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(within(d).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(t.removeMember.mutateAsync).toHaveBeenCalledWith("u3"));
  });
  it("a non-admin gets no role selector, no remove buttons and no invitations list", () => {
    wrap(<TeamMembers workspace={workspace as React.ComponentProps<typeof TeamMembers>["workspace"]} team={team() as unknown as React.ComponentProps<typeof TeamMembers>["team"]} currentUserId="u2" isAdmin={false} isOwner={false} archived={false} canInvite={false} />);
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(screen.queryByLabelText(/^Role of/)).toBeNull();
    expect(screen.queryByText("Invitations")).toBeNull();
    expect(screen.queryByText("Invite teammates")).toBeNull();
    expect(screen.getByRole("button", { name: /Leave/ })).toBeTruthy();     // but they may leave
  });
  it("invites several people with the chosen role; a failure is shown per person and the text is kept", async () => {
    const t = team();
    t.invite.mutateAsync = vi.fn().mockImplementation(async (v) => { if (v.identifier === "bad") throw new Error("No such user"); return {}; });
    mount({}, t);
    fireEvent.change(screen.getByLabelText("Username or e-mail"), { target: { value: "riya, bad" } });
    fireEvent.click(screen.getByRole("button", { name: /^Invite$/ }));
    await waitFor(() => expect(t.invite.mutateAsync).toHaveBeenCalledTimes(2));
    expect(t.invite.mutateAsync).toHaveBeenCalledWith({ identifier: "riya", role: "editor" });
    expect((await screen.findByRole("alert")).textContent).toMatch(/bad.*No such user/);
    expect((screen.getByLabelText("Username or e-mail") as HTMLInputElement).value).toBe("bad");
  });
  it("shows pending invitations with a cancel button", () => {
    const t = team({ invitations: q([{ id: "i1", invitee_id: "x", full_name: "Xavier", username: "x", avatar_url: null, role: "viewer", status: "pending", created_at: "2026-10-20T00:00:00Z", responded_at: null, invited_by_name: "Me" }]) });
    mount({}, t);
    const row = screen.getByTestId("pending-invitation");
    fireEvent.click(within(row).getByRole("button", { name: /Cancel the invitation for Xavier/ }));
    expect(t.cancelInvitation.mutate).toHaveBeenCalledWith("i1");
  });
  const conns = [
    { id: "c1", full_name: "Cara Connect", username: "cara", avatar_url: null, headline: "Designer", invited: false },
    { id: "c2", full_name: "Dan Done", username: "dan", avatar_url: null, headline: null, invited: true },
  ];
  it("lists my connections; an admin can invite OR add one straight in, with the chosen role", () => {
    const t = team({ connections: q(conns) });
    mount({}, t);
    const rows = screen.getAllByTestId("connection-row");
    expect(rows).toHaveLength(2);
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Invite Cara Connect" }));
    expect(t.inviteConnection.mutate).toHaveBeenCalledWith({ userId: "c1", role: "editor" });
    fireEvent.click(within(rows[0]).getByRole("button", { name: "Add Cara Connect now" }));
    expect(t.addMember.mutate).toHaveBeenCalledWith({ userId: "c1", role: "editor" });
    expect(within(rows[1]).getByText("Invited")).toBeTruthy();                       // already invited: no second invitation
    expect(within(rows[1]).queryByRole("button")).toBeNull();
  });
  it("an editor allowed to invite sees the connections but cannot add people directly", () => {
    wrap(<TeamMembers workspace={workspace as React.ComponentProps<typeof TeamMembers>["workspace"]} team={team({ connections: q(conns) }) as unknown as React.ComponentProps<typeof TeamMembers>["team"]} currentUserId="u2" isAdmin={false} isOwner={false} archived={false} canInvite />);
    expect(screen.getByRole("button", { name: "Invite Cara Connect" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add Cara Connect now/ })).toBeNull();
  });
  it("a viewer / non-inviter gets no connections picker", () => {
    wrap(<TeamMembers workspace={workspace as React.ComponentProps<typeof TeamMembers>["workspace"]} team={team({ connections: q(conns) }) as unknown as React.ComponentProps<typeof TeamMembers>["team"]} currentUserId="u3" isAdmin={false} isOwner={false} archived={false} canInvite={false} />);
    expect(screen.queryByTestId("connections-card")).toBeNull();
  });
  it("searching narrows the connections; no connections points to My Network", () => {
    mount({}, team({ connections: q(conns) }));
    fireEvent.change(screen.getByLabelText("Search your connections"), { target: { value: "dan" } });
    expect(screen.getAllByTestId("connection-row")).toHaveLength(1);
    cleanup();
    mount({}, team({ connections: q([]) }));
    expect(screen.getByText(/Find people in My Network/)).toBeTruthy();
  });
  it("an archived workspace cannot take invitations", () => {
    mount({ archived: true });
    expect(screen.getByText(/Restore it to invite people/)).toBeTruthy();
  });
});

describe("Tasks", () => {
  const tasks = [
    { id: "t1", title: "Build prototype", status: "in_progress", priority: "high", due_date: null, user_id: "me", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", updated_by: "u2" },
    { id: "t2", title: "Pay vendor", status: "todo", priority: "low", due_date: "2020-01-01", user_id: "u2", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
    { id: "t3", title: "Write brief", status: "done", priority: "medium", due_date: null, user_id: "me", created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-03T00:00:00Z", completed_at: "2026-10-03T00:00:00Z", completed_by: "u2" },
  ];
  const assignees = { t1: ["u2"], t2: ["me", "u3"] };
  const props = (o: Record<string, unknown> = {}) => ({ workspaceId: "w1", tasks, members: members as React.ComponentProps<typeof WorkspaceTasks>["members"], assignees, currentUserId: "me", canEdit: true, createTask: mut(), updateTask: mut(), deleteTask: mut(), setTaskAssignees: mut(), ...o } as unknown as React.ComponentProps<typeof WorkspaceTasks>);
  const rows = () => screen.queryAllByTestId("task-row").map((r) => within(r).getByText(/Build prototype|Pay vendor|Write brief/).textContent);

  it("counts and filters: All, My Tasks, In Progress, Completed, Overdue", () => {
    wrap(<WorkspaceTasks {...props()} />);
    expect(["all", "mine", "in_progress", "completed", "overdue"].map((k) => screen.getByTestId(`task-count-${k}`).textContent)).toEqual(["3", "2", "1", "1", "1"]);
    fireEvent.click(screen.getByRole("tab", { name: /My Tasks/ })); expect(rows()).toEqual(["Pay vendor", "Write brief"]);
    fireEvent.click(screen.getByRole("tab", { name: /In Progress/ })); expect(rows()).toEqual(["Build prototype"]);
    fireEvent.click(screen.getByRole("tab", { name: /Completed/ })); expect(rows()).toEqual(["Write brief"]);
    fireEvent.click(screen.getByRole("tab", { name: /Overdue/ })); expect(rows()).toEqual(["Pay vendor"]);
    fireEvent.click(screen.getByRole("tab", { name: /All Tasks/ })); expect(rows()).toHaveLength(3);
  });
  it("shows who is responsible, who completed it, an Overdue badge and the latest update", () => {
    wrap(<WorkspaceTasks {...props()} />);
    const all = screen.getAllByTestId("task-row");
    expect(within(all.find((r) => r.textContent!.includes("Build prototype"))!).getByTestId("task-assignees").textContent).toMatch(/Person u2/);
    expect(within(all.find((r) => r.textContent!.includes("Pay vendor"))!).getByText("Overdue")).toBeTruthy();
    expect(all.find((r) => r.textContent!.includes("Write brief"))!.textContent).toMatch(/completed .* by Person u2/);
    expect(all.find((r) => r.textContent!.includes("Build prototype"))!.textContent).toMatch(/updated .* by Person u2/);
  });
  it("ticking the box completes the task through the shared update (not local state)", () => {
    const p = props();
    wrap(<WorkspaceTasks {...p} />);
    fireEvent.click(screen.getByLabelText("Complete Build prototype"));
    expect(p.updateTask.mutate).toHaveBeenCalledWith({ id: "t1", status: "done" });
  });
  it("adds a task with deadline, priority and several assignees and a request id that survives a retry", async () => {
    const p = props();
    p.createTask.mutateAsync = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    wrap(<WorkspaceTasks {...p} />);
    fireEvent.change(screen.getByLabelText("New task title"), { target: { value: "Design logo" } });
    fireEvent.change(screen.getByLabelText("Deadline"), { target: { value: "2030-01-01" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Assign people" })[0]);
    fireEvent.click(await screen.findByLabelText("Person u2"));
    fireEvent.click(screen.getByLabelText("Person u3"));
    fireEvent.click(screen.getByRole("button", { name: /Add task/ }));
    await waitFor(() => expect(p.createTask.mutateAsync).toHaveBeenCalledTimes(1));
    expect(vi.mocked(p.createTask.mutateAsync).mock.calls[0][0]).toMatchObject({ title: "Design logo", due_date: "2030-01-01", assignees: ["u2", "u3"] });
    expect((screen.getByLabelText("New task title") as HTMLInputElement).value).toBe("Design logo");     // kept after the failure
    fireEvent.click(screen.getByRole("button", { name: /Add task/ }));
    await waitFor(() => expect(p.createTask.mutateAsync).toHaveBeenCalledTimes(2));
    expect(vi.mocked(p.createTask.mutateAsync).mock.calls[1][0].request_id).toBe(vi.mocked(p.createTask.mutateAsync).mock.calls[0][0].request_id);
  });
  it("a viewer sees the tasks but has no way to add, change, assign or delete", () => {
    wrap(<WorkspaceTasks {...props({ canEdit: false })} />);
    expect(screen.queryByLabelText("New task title")).toBeNull();
    expect(screen.getByText(/can see the tasks but not change them/)).toBeTruthy();
    expect((screen.getByLabelText("Complete Build prototype") as HTMLButtonElement).disabled || screen.getByLabelText("Complete Build prototype").getAttribute("aria-disabled") === "true" || screen.getByLabelText("Complete Build prototype").hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign people" })).toBeNull();
  });
});

describe("Idea details - simultaneous edits", () => {
  const meta = (v: number) => ({ problem_solution: { version: v, updated_by: "u2", updated_at: "2026-10-20T00:00:00Z" } });
  const details = (text: string) => ({ problem_solution: { problem: text } });
  const names = (id: string) => (id === "u2" ? "Person u2" : null);
  const mk = (d: React.ComponentProps<typeof WorkspaceDetails>["details"], m: React.ComponentProps<typeof WorkspaceDetails>["detailMeta"], save = mut()) => (
    <QueryClientProvider client={new QueryClient()}><WorkspaceDetails details={d} detailMeta={m} saveDetail={save as unknown as React.ComponentProps<typeof WorkspaceDetails>["saveDetail"]} canEdit nameOf={names} /></QueryClientProvider>
  );
  it("a teammate's save appears by itself when I haven't typed anything", () => {
    const { rerender } = render(mk(details("old"), meta(1)));
    expect((screen.getByLabelText("Problem Statement") as HTMLTextAreaElement).value).toBe("old");
    rerender(mk(details("new from teammate"), meta(2)));
    expect((screen.getByLabelText("Problem Statement") as HTMLTextAreaElement).value).toBe("new from teammate");
    expect(screen.queryByTestId("conflict-banner")).toBeNull();
  });
  it("with my own unsaved typing a teammate's save raises a banner and overwrites nothing", () => {
    const { rerender } = render(mk(details("old"), meta(1)));
    fireEvent.change(screen.getByLabelText("Problem Statement"), { target: { value: "my edit" } });
    rerender(mk(details("their edit"), meta(2)));
    expect((screen.getByLabelText("Problem Statement") as HTMLTextAreaElement).value).toBe("my edit");
    expect(screen.getByTestId("conflict-banner").textContent).toMatch(/Person u2 saved this section/);
    expect((screen.getAllByRole("button", { name: /Save/ })[0] as HTMLButtonElement).disabled).toBe(true);     // plain Save is blocked
  });
  it("'Load their version' takes theirs; 'Overwrite with mine' saves against the NEW version", async () => {
    const save = mut();
    const { rerender } = render(mk(details("old"), meta(1), save));
    fireEvent.change(screen.getByLabelText("Problem Statement"), { target: { value: "my edit" } });
    rerender(mk(details("their edit"), meta(2), save));
    fireEvent.click(screen.getByRole("button", { name: "Overwrite with mine" }));
    await waitFor(() => expect(save.mutateAsync).toHaveBeenCalled());
    expect(save.mutateAsync.mock.calls[0][0]).toMatchObject({ section: "problem_solution", expectedVersion: 2 });
    cleanup();
    const r2 = render(mk(details("old"), meta(1)));
    fireEvent.change(screen.getByLabelText("Problem Statement"), { target: { value: "my edit" } });
    r2.rerender(mk(details("their edit"), meta(2)));
    fireEvent.click(screen.getByRole("button", { name: "Load their version" }));
    expect((screen.getByLabelText("Problem Statement") as HTMLTextAreaElement).value).toBe("their edit");
    expect(screen.queryByTestId("conflict-banner")).toBeNull();
  });
  it("a normal save carries the version it was loaded at", async () => {
    const save = mut();
    render(mk(details("old"), meta(3), save));
    fireEvent.change(screen.getByLabelText("Problem Statement"), { target: { value: "edit" } });
    fireEvent.click(screen.getAllByRole("button", { name: /Save/ })[0]);
    await waitFor(() => expect(save.mutateAsync).toHaveBeenCalled());
    expect(save.mutateAsync.mock.calls[0][0]).toMatchObject({ expectedVersion: 3, data: expect.objectContaining({ problem: "edit" }) });
  });
  it("viewers get read-only fields and no Save", () => {
    render(<QueryClientProvider client={new QueryClient()}><WorkspaceDetails details={details("x")} detailMeta={meta(1)} saveDetail={mut() as unknown as React.ComponentProps<typeof WorkspaceDetails>["saveDetail"]} canEdit={false} /></QueryClientProvider>);
    expect((screen.getByLabelText("Problem Statement") as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
  });
});

describe("Activity feed", () => {
  it("shows actor, action, item and time", () => {
    wrap(<WorkspaceActivity isLoading={false} isError={false} onRetry={() => {}} onLoadMore={async () => 0}
      entries={[{ id: "a1", action: "task_completed", entity_type: "task", entity_id: "t1", summary: "Build prototype", meta: {}, created_at: new Date().toISOString(), actor_id: "u2", actor_name: "Riya", actor_avatar: null }]} />);
    const e = screen.getByTestId("activity-entry");
    expect(e.textContent).toMatch(/Riya/);
    expect(e.textContent).toMatch(/Build prototype/);
    expect(e.querySelector("time")).toBeTruthy();
  });
  it("empty and error states", () => {
    const { rerender } = wrap(<WorkspaceActivity isLoading={false} isError={false} onRetry={() => {}} onLoadMore={async () => 0} entries={[]} />);
    expect(screen.getByText("Nothing has happened yet.")).toBeTruthy();
    rerender(<QueryClientProvider client={new QueryClient()}><MemoryRouter><WorkspaceActivity isLoading={false} isError onRetry={() => {}} onLoadMore={async () => 0} entries={[]} /></MemoryRouter></QueryClientProvider>);
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn't load/);
  });
});

describe("Realtime + notification routing", () => {
  it("every shared table refreshes something, and a task change refreshes tasks, progress and the feed", () => {
    for (const t of WORKSPACE_TABLES) expect(queryKeysForChange(t, "w1").length, t).toBeGreaterThan(0);
    const keys = queryKeysForChange("idea_tasks", "w1").map((k) => k[0]);
    expect(keys).toEqual(expect.arrayContaining(["workspace-tasks", "workspace-detail", "workspace-activity"]));
    expect(queryKeysForChange("workspace_members", "w1").map((k) => k[0])).toEqual(expect.arrayContaining(["workspace-members", "workspace-role", "idea-workspaces"]));
    expect(queryKeysForChange("unknown_table", "w1")).toEqual([]);
  });
  it("notifications lead to the right place", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const n = (target_type: string, target_id: string | null) => notificationDestination({ type: "x", target_type, target_id, actor_id: null });
    expect(n("workspace_invite", id)).toEqual({ href: "/dashboard/my-ideas?tab=invitations" });
    expect(n("workspace", id)).toEqual({ href: `/dashboard/workspace/${id}` });
    expect(n("workspace_tasks", id)).toEqual({ href: `/dashboard/workspace/${id}?tab=tasks` });
    expect(n("workspace_members", id)).toEqual({ href: `/dashboard/workspace/${id}?tab=team` });
    expect(n("workspace", null)).toEqual({ href: "/dashboard/my-ideas" });
  });
});
