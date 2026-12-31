import { describe, expect, it } from "vitest";
import { canMoveToProject, conversationPath, draftChatPath } from "./aiProjects";

describe("Private AI project navigation and capabilities", () => {
  const chat = { module_type: "general" as const, workspace_id: null, is_shared: false, share_slug: null };
  it("preserves general use and only chooses a project on a new general conversation", () => {
    expect(draftChatPath()).toBe("/dashboard/ai");
    expect(draftChatPath("p1")).toBe("/dashboard/ai/general?project=p1");
    expect(conversationPath({ id: "abc", module_type: "general" })).toBe("/dashboard/ai/general/abc");
    expect(conversationPath({ id: "old", module_type: "market" })).toBe("/dashboard/ai/market/old");
  });
  it("does not move shared, legacy, or startup-associated conversations into private projects", () => {
    expect(canMoveToProject(chat)).toBe(true);
    expect(canMoveToProject({ ...chat, is_shared: true })).toBe(false);
    expect(canMoveToProject({ ...chat, share_slug: "old-share" })).toBe(false);
    expect(canMoveToProject({ ...chat, workspace_id: "startup" })).toBe(false);
    expect(canMoveToProject({ ...chat, module_type: "market" })).toBe(false);
  });
});
