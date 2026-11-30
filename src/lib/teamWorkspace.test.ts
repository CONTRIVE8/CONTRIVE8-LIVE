import { describe, expect, it } from "vitest";
import {
  activityView, asRole, canEditRole, confirmMatches, documentObjectPath, filterTasks, friendlyTeamError, groupAssignees, groupWorkspaces,
  initialsOf, isConflictError, isMyTask, isTaskOverdue, memberCountLabel, needsTypedConfirm, parseInvitees, saveLabel, sortTasks, syncLabel, taskCounts,
} from "./teamWorkspace";

const NOW = new Date("2026-10-23T12:00:00Z");
const t = (id: string, o: Record<string, unknown> = {}) => ({ id, status: "todo", due_date: null, user_id: "creator", created_at: "2026-10-01T00:00:00Z", ...o });

describe("roles", () => {
  it("unknown values collapse to the safest role", () => { expect(asRole("owner")).toBe("viewer"); expect(asRole(undefined)).toBe("viewer"); expect(asRole("editor")).toBe("editor"); });
  it("editors and admins edit, viewers never, nobody in an archived workspace", () => {
    expect(canEditRole("admin")).toBe(true); expect(canEditRole("editor")).toBe(true); expect(canEditRole("viewer")).toBe(false); expect(canEditRole(null)).toBe(false);
    expect(canEditRole("admin", true)).toBe(false); expect(canEditRole("editor", true)).toBe(false);
  });
});

describe("dashboard grouping", () => {
  const w = (id: string, o: Record<string, unknown> = {}) => ({ id, idea_name: id, one_liner: null, domain: "x", stage: "idea", progress_percent: 0, health_score: null, updated_at: "2026-10-01T00:00:00Z", ...o });
  it("owned -> My Workspaces; joined (even as admin) -> Shared With Me; archived -> Archived", () => {
    const g = groupWorkspaces([
      w("own", { is_owner: true, my_role: "admin" }), w("adm", { is_owner: false, my_role: "admin" }), w("edit", { is_owner: false, my_role: "editor" }),
      w("view", { is_owner: false, my_role: "viewer" }), w("old", { is_owner: true, my_role: "admin", archived_at: "2026-10-02T00:00:00Z" }),
    ]);
    expect(g.mine.map((x) => x.id)).toEqual(["own"]);
    expect(g.shared.map((x) => x.id).sort()).toEqual(["adm", "edit", "view"]);
    expect(g.archived.map((x) => x.id)).toEqual(["old"]);
  });
  it("newest activity first", () => {
    const g = groupWorkspaces([w("a", { is_owner: true, last_activity_at: "2026-10-05T00:00:00Z" }), w("b", { is_owner: true, last_activity_at: "2026-10-09T00:00:00Z" })]);
    expect(g.mine.map((x) => x.id)).toEqual(["b", "a"]);
  });
  it("member count reads naturally", () => { expect(memberCountLabel(undefined)).toBe("Just you"); expect(memberCountLabel(1)).toBe("Just you"); expect(memberCountLabel(4)).toBe("4 members"); });
});

describe("task filters", () => {
  const tasks = [
    t("a", { status: "todo", due_date: "2026-10-01T00:00:00Z" }), t("b", { status: "in_progress" }), t("c", { status: "done", due_date: "2026-09-01T00:00:00Z" }),
    t("d", { status: "todo", due_date: "2026-11-01T00:00:00Z", user_id: "me" }),
  ];
  const assignees = groupAssignees([{ task_id: "a", user_id: "me" }, { task_id: "b", user_id: "me" }, { task_id: "b", user_id: "x" }, { task_id: "c", user_id: "x" }]);
  it("overdue = open and past its deadline (a done task never is)", () => {
    expect(isTaskOverdue(tasks[0], NOW)).toBe(true); expect(isTaskOverdue(tasks[2], NOW)).toBe(false); expect(isTaskOverdue(tasks[3], NOW)).toBe(false); expect(isTaskOverdue(tasks[1], NOW)).toBe(false);
  });
  it("my tasks = assigned to me, or created by me when nobody is assigned", () => {
    expect(filterTasks(tasks, "mine", "me", assignees, NOW).map((x) => x.id)).toEqual(["a", "b", "d"]);
    expect(isMyTask(t("z"), undefined, "creator")).toBe(true);
    expect(isMyTask(t("z"), ["x"], "creator")).toBe(false);
    expect(isMyTask(t("z"), undefined, undefined)).toBe(false);
  });
  it("in progress / completed / overdue / all", () => {
    expect(filterTasks(tasks, "in_progress", "me", assignees, NOW).map((x) => x.id)).toEqual(["b"]);
    expect(filterTasks(tasks, "completed", "me", assignees, NOW).map((x) => x.id)).toEqual(["c"]);
    expect(filterTasks(tasks, "overdue", "me", assignees, NOW).map((x) => x.id)).toEqual(["a"]);
    expect(filterTasks(tasks, "all", "me", assignees, NOW)).toHaveLength(4);
  });
  it("counts match the filters", () => { expect(taskCounts(tasks, "me", assignees, NOW)).toEqual({ all: 4, mine: 3, in_progress: 1, completed: 1, overdue: 1 }); });
  it("sorting: overdue, in progress, the rest by deadline, finished last", () => {
    expect(sortTasks(tasks, NOW).map((x) => x.id)).toEqual(["a", "b", "d", "c"]);
  });
});

describe("conflicts and errors", () => {
  it("recognises a lost race from the code or the message", () => {
    expect(isConflictError({ code: "40001", message: "x" })).toBe(true);
    expect(isConflictError(new Error("This was changed by someone else while you were editing."))).toBe(true);
    expect(isConflictError({ message: "Someone else saved this section first" })).toBe(true);
    expect(isConflictError(new Error("network"))).toBe(false);
  });
  it("turns database errors into sentences", () => {
    expect(friendlyTeamError({ code: "40001", message: "x" })).toMatch(/Someone else changed this/);
    expect(friendlyTeamError({ message: 'new row violates row-level security policy for table "idea_tasks"' })).toMatch(/permission/);
    expect(friendlyTeamError({ message: "That person already has a pending invitation", code: "23505" })).toBe("That person already has a pending invitation");
    expect(friendlyTeamError(null, "fallback")).toBe("fallback");
  });
  it("status labels", () => {
    expect(saveLabel("saving")).toBe("Saving…"); expect(saveLabel("saved")).toBe("All changes saved"); expect(saveLabel("error")).toBe("Couldn't save"); expect(saveLabel("idle")).toBe("");
    expect(syncLabel("live")).toBe("Live"); expect(syncLabel("offline")).toBe("Reconnecting…");
  });
});

describe("inviting", () => {
  it("splits on spaces, commas and semicolons, strips @, drops duplicates (any case)", () => {
    expect(parseInvitees("ann, @Bob  c@x.io;ANN\nbob", "viewer")).toEqual([
      { identifier: "ann", role: "viewer" }, { identifier: "Bob", role: "viewer" }, { identifier: "c@x.io", role: "viewer" },
    ]);
    expect(parseInvitees("  ,, ")).toEqual([]);
  });
});

describe("activity, documents, deletion", () => {
  it("every activity action has a readable label, unknown ones degrade gracefully", () => {
    expect(activityView("task_completed")).toEqual({ label: "completed a task", tone: "done" });
    expect(activityView("something_new")).toEqual({ label: "something new", tone: "info" });
  });
  it("document paths: stored path wins; legacy links are URL-decoded; garbage gives null", () => {
    expect(documentObjectPath({ storage_path: "u/w/a.pdf", file_url: "x" })).toBe("u/w/a.pdf");
    expect(documentObjectPath({ file_url: "https://x.supabase.co/storage/v1/object/public/idea-documents/u/w/my%20plan.pdf" })).toBe("u/w/my plan.pdf");
    expect(documentObjectPath({ file_url: "https://example.com/file.pdf" })).toBeNull();
    expect(documentObjectPath({ file_url: "" })).toBeNull();
  });
  it("typed confirmation must match the workspace name exactly (trimmed), and only team workspaces need it", () => {
    expect(confirmMatches(" Team Alpha ", "Team Alpha")).toBe(true); expect(confirmMatches("team alpha", "Team Alpha")).toBe(false); expect(confirmMatches("", "")).toBe(false);
    expect(needsTypedConfirm({ members: 3 })).toBe(true); expect(needsTypedConfirm({ members: 1 })).toBe(false); expect(needsTypedConfirm(undefined)).toBe(false);
  });
  it("initials", () => { expect(initialsOf({ full_name: "Ann Leader", username: "a" })).toBe("AL"); expect(initialsOf({ full_name: null, username: "bob" })).toBe("B"); expect(initialsOf(null)).toBe("M"); });
});
