import { describe, it, expect } from "vitest";
import { WORKSPACE_MODULES, workspaceModuleOf, groupByDate, AI_MODULES, QUICK_ACTIONS, getModule } from "./aiModules";

describe("workspace modules", () => {
  it("shows the five modules and every stored chat type belongs to one", () => {
    expect(WORKSPACE_MODULES.map((m) => m.label)).toEqual(["AI Co-Founder", "Ideas & Validation", "Startup Intelligence: CIOS", "Strategy & Execution", "Pitch Studio"]);
    for (const m of AI_MODULES) expect(WORKSPACE_MODULES.some((w) => (w.keys as string[]).includes(m.key))).toBe(true);
  });
  it("Pitch Studio opens the benchmark page; other modules open a chat", () => {
    expect(WORKSPACE_MODULES.find((w) => w.id === "pitch")?.href).toBe("/dashboard/pitch-evaluation");
    expect(WORKSPACE_MODULES.filter((w) => w.href).map((w) => w.id)).toEqual(["pitch"]);
  });
  it("old Idea Explorer chats live under Ideas & Validation", () => {
    expect(workspaceModuleOf("explorer").id).toBe("ideas");
    expect(workspaceModuleOf("ideas").id).toBe("ideas");
    expect(workspaceModuleOf("market").id).toBe("cios");
    expect(workspaceModuleOf("whatever").id).toBe("cofounder");
  });
  it("every suggestion chip launches a guided task in a real module", () => {
    expect(QUICK_ACTIONS.map((q) => q.label)).toEqual(["Validate My Idea", "Analyze My Market", "Build My Strategy", "Evaluate My Pitch", "Discover Startup Ideas"]);
    for (const q of QUICK_ACTIONS) { expect(q.start).toBe(true); expect(getModule(q.module).key).toBe(q.module); }
  });
});

describe("groupByDate", () => {
  const now = new Date(2026, 9, 13, 15, 0, 0); // 13 Oct 2026, local
  const at = (d: number, h = 12) => new Date(2026, 9, d, h).toISOString();
  it("groups by calendar day in order and keeps pinned first", () => {
    const g = groupByDate([
      { id: 1, updated_at: at(13, 9) }, { id: 2, updated_at: at(12, 23) }, { id: 3, updated_at: at(8) }, { id: 4, updated_at: at(1) },
      { id: 5, updated_at: at(1), is_pinned: true }, { id: 6, updated_at: at(13, 14) },
    ], now);
    expect(g.map((x) => x.group)).toEqual(["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"]);
    expect(g.find((x) => x.group === "Today")!.items.map((i) => i.id)).toEqual([6, 1]);
  });
  it("omits empty groups", () => {
    expect(groupByDate([{ updated_at: at(13) }], now).map((x) => x.group)).toEqual(["Today"]);
    expect(groupByDate([], now)).toEqual([]);
  });
  it("7 days back is still 'previous 7 days', 8 days is older", () => {
    expect(groupByDate([{ updated_at: at(6, 0) }], now)[0].group).toBe("Previous 7 days");
    expect(groupByDate([{ updated_at: at(5, 0) }], now)[0].group).toBe("Older");
  });
});
