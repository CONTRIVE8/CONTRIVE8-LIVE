import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({
  invoke: vi.fn(), saved: [] as any[], saveFail: false,
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: any[]) => h.invoke(...a) } } }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/useIdeaWorkspace", () => ({ useIdeaWorkspaces: () => ({ createWorkspace: { mutateAsync: vi.fn() } }) }));
vi.mock("@/hooks/useIdeaExplorations", () => ({
  useExploration: () => ({ data: undefined, isLoading: false, isError: false }),
  useSaveExploration: () => ({ isPending: false, mutateAsync: async (v: any) => { if (h.saveFail) throw new Error("db down"); const r = { id: `e${h.saved.length + 1}`, created_at: "2030-01-01T00:00:00Z", ...v }; h.saved.unshift(r); return r; } }),
  useExplorationHistory: () => ({ isLoading: false, isError: false, hasNextPage: false, data: { pages: [h.saved] } }),
  useDeleteExploration: () => ({ mutateAsync: vi.fn() }),
  useClearExplorations: () => ({ mutateAsync: vi.fn() }),
}));

import IdeaExplorer from "./IdeaExplorer";

const GOOD = { problem_space: ["Housing is costly"], target_audiences: ["Students"], directions: [{ title: "Roommate match", description: "d" }] };

function mount() {
  const el = document.createElement("div"); document.body.appendChild(el);
  act(() => createRoot(el).render(<MemoryRouter><IdeaExplorer /></MemoryRouter>));
  return el;
}
const type = (el: HTMLElement, v: string) => {
  const ta = el.querySelector("textarea") as HTMLTextAreaElement;
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => { set.call(ta, v); ta.dispatchEvent(new Event("input", { bubbles: true })); });
};
const click = async (el: HTMLElement, re: RegExp) => { await act(async () => { (Array.from(el.querySelectorAll("button")).find((b) => re.test(b.textContent || "")) as HTMLElement).click(); }); };
const tab = async (el: HTMLElement, name: RegExp) => { const t = Array.from(el.querySelectorAll('[role="tab"]')).find((x) => name.test(x.textContent || "")) as HTMLElement; await act(async () => { t.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); t.click(); }); };

beforeEach(() => { document.body.innerHTML = ""; h.invoke.mockReset(); h.saved = []; h.saveFail = false; });

describe("Idea Explorer history", () => {
  it("a successful exploration is saved with its input, result and quick-question focus", async () => {
    h.invoke.mockResolvedValue({ data: GOOD, error: null });
    const el = mount(); type(el, "Housing app for students");
    await click(el, /who suffers most/i);
    await click(el, /explore idea/i);
    expect(h.saved).toHaveLength(1);
    expect(h.saved[0]).toMatchObject({ original_input: "Housing app for students", exploration_type: "Who suffers most?", analysis: GOOD });
    expect(h.saved[0].user_id).toBeUndefined(); // the owner is never sent by the client
    expect(el.textContent).toContain("Housing is costly");
    // a second exploration is a separate entry
    await click(el, /explore idea/i);
    expect(h.saved).toHaveLength(2);
  });
  it("failed or empty AI responses are not saved", async () => {
    h.invoke.mockResolvedValueOnce({ data: null, error: new Error("boom") });
    const el = mount(); type(el, "idea");
    await click(el, /explore idea/i);
    h.invoke.mockResolvedValueOnce({ data: { error: "Rate limit exceeded" }, error: null });
    await click(el, /explore idea/i);
    expect(h.saved).toHaveLength(0);
  });
  it("if saving fails the result stays visible with a retry", async () => {
    h.invoke.mockResolvedValue({ data: GOOD, error: null }); h.saveFail = true;
    const el = mount(); type(el, "idea");
    await click(el, /explore idea/i);
    expect(el.textContent).toContain("Housing is costly");
    expect(el.textContent).toContain("isn't saved to your history yet");
    h.saveFail = false;
    await click(el, /save to history/i);
    expect(h.saved).toHaveLength(1);
  });
  it("opening a history item restores input + stored analysis with NO new AI call", async () => {
    h.saved = [{ id: "e1", title: "Old idea", original_input: "Old idea text", analysis: { problem_space: ["Stored finding"] }, exploration_type: null, created_at: "2030-01-01T00:00:00Z" }];
    const el = mount();
    await tab(el, /history/i);
    expect(el.textContent).toContain("Old idea");
    await click(el, /view analysis/i);
    expect((el.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Old idea text");
    expect(el.textContent).toContain("Stored finding");
    expect(h.invoke).not.toHaveBeenCalled();
  });
});
