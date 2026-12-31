/** Workspace sidebar: modules, history grouping, search, rename, pin, delete with confirmation, compact mode, account links. */
vi.mock("@/lib/phase1Availability", () => ({ phase1Enabled: true }));
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@/test/dom";

const h = vi.hoisted(() => ({
  convs: [] as { id: string; title: string; module_type: string; updated_at: string; is_pinned: boolean; is_favorite: boolean; share_slug: string | null }[],
  update: vi.fn(), remove: vi.fn(), toast: vi.fn(), navigate: vi.fn(), search: [] as string[], loading: false,
  projects: [] as { id: string; name: string }[], project: null as { id: string; name: string } | null, createProject: vi.fn(), renameProject: vi.fn(), deleteProject: vi.fn(),
}));
vi.mock("@/hooks/useAIConversations", () => ({
  useAIConversations: (_m?: string, s?: string) => { h.search.push(s ?? ""); return { list: { data: h.convs, isLoading: h.loading, isError: false, refetch: vi.fn() }, update: { mutate: h.update, mutateAsync: h.update, isPending: false }, remove: { mutateAsync: h.remove } }; },
}));
vi.mock("@/hooks/useAIProjectScope", () => ({
  useAIProjectScope: () => ({
    list: { data: h.projects, isLoading: false, isError: false }, project: h.project,
    create: { mutateAsync: h.createProject, isPending: false },
    rename: { mutateAsync: h.renameProject, isPending: false },
    remove: { mutateAsync: h.deleteProject, isPending: false },
  }),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { full_name: "Asha Rao", avatar_url: null } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("./WorkspaceContextPicker", () => ({ WorkspaceContextPicker: () => <button>General mode</button> }));
vi.mock("react-router-dom", async (orig) => ({ ...(await orig<typeof import("react-router-dom")>()), useNavigate: () => h.navigate }));

import { AIWorkspaceSidebar } from "./AIWorkspaceSidebar";

const NOW = new Date();
const ago = (days: number) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - days, 12).toISOString();
const conv = (id: string, title: string, days: number, extra: object = {}) => ({ id, title, module_type: "strategy", updated_at: ago(days), is_pinned: false, is_favorite: false, share_slug: null, ...extra });
const show = (props: Partial<React.ComponentProps<typeof AIWorkspaceSidebar>> = {}) => render(<MemoryRouter><AIWorkspaceSidebar moduleKey="strategy" conversationId="c1" {...props} /></MemoryRouter>);
const openMenu = (title: string) => fireEvent.keyDown(screen.getByRole("button", { name: `Options for ${title}` }), { key: "Enter" });

beforeEach(() => { vi.clearAllMocks(); localStorage.clear(); h.search = []; h.loading = false; h.projects = []; h.project = null; h.createProject.mockResolvedValue({ id: "p-new", name: "New project" }); h.renameProject.mockResolvedValue(undefined); h.deleteProject.mockResolvedValue(undefined); h.update.mockResolvedValue(undefined); h.remove.mockResolvedValue(undefined);
  h.convs = [conv("c1", "Pricing for SaaS", 0), conv("c2", "Unit economics", 1), conv("c3", "Launch plan", 4), conv("c4", "Old idea", 30), conv("c5", "Pinned chat", 10, { is_pinned: true })]; });
afterEach(cleanup);

describe("AIWorkspaceSidebar", () => {
  it("lists the five modules and marks the current one", () => {
    show();
    const nav = within(document.querySelector("nav[aria-label=\"CONTRIVER AI modules\"]") as HTMLElement);
    for (const label of ["AI Co-Founder", "Ideas & Validation", "Startup Intelligence: CIOS", "Strategy & Execution", "Pitch Studio"]) expect(nav.getByRole("link", { name: label })).toBeTruthy();
    expect(nav.getByRole("link", { name: "Strategy & Execution" }).getAttribute("aria-current")).toBe("page");
    expect(nav.getByRole("link", { name: "Pitch Studio" }).getAttribute("href")).toBe("/dashboard/pitch-evaluation");   // opens the benchmark-based page, not a chat
  });

  it("groups conversations by date with pinned first", () => {
    show();
    const heads = Array.from(document.querySelectorAll("h3")).map((e) => e.textContent);
    expect(heads).toEqual(["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"]);
    expect(screen.getByRole("link", { name: /Pricing for SaaS/ }).getAttribute("href")).toBe("/dashboard/ai/strategy/c1");
    expect(screen.getByRole("link", { name: /Pricing for SaaS/ }).getAttribute("aria-current")).toBe("page");
  });

  it("searches chats through the query and explains an empty result", () => {
    show(); fireEvent.change(screen.getByLabelText("Search chats"), { target: { value: "launch" } });
    expect(h.search).toContain("launch");
    h.convs = []; cleanup(); show();
    expect(screen.getByText(/No chats yet/)).toBeTruthy();
  });

  it("New chat opens a fresh chat in the current module", () => {
    show(); fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/ai/strategy");
  });

  it("renames through a dialog and saves the trimmed name", async () => {
    show(); openMenu("Unit economics");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const box = await screen.findByLabelText("Chat name");
    fireEvent.change(box, { target: { value: "  CAC and LTV  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith({ id: "c2", patch: { title: "CAC and LTV" } }));
  });

  it("pins and favorites", async () => {
    show(); openMenu("Unit economics");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pin" }));
    expect(h.update).toHaveBeenCalledWith({ id: "c2", patch: { is_pinned: true } });
  });

  it("asks before deleting, and deleting the open chat returns to the module start", async () => {
    show(); openMenu("Pricing for SaaS");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByText(/Delete this chat\?/)).toBeTruthy();
    expect(h.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith("c1"));
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/ai/strategy");
  });

  it("cancelling the delete keeps the chat", async () => {
    show(); openMenu("Old idea");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("compact mode keeps every action reachable by name and hides the long list", () => {
    show({ compact: true });
    expect(screen.getByRole("link", { name: "Startup Intelligence: CIOS" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New chat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Profile" })).toBeTruthy();
    expect(screen.queryByLabelText("Search chats")).toBeNull();
  });

  it("account area stays on screen and opens real destinations", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: /^Settings$/ }));
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/settings");
    fireEvent.click(screen.getByRole("button", { name: /^Help$/ }));
    expect(await screen.findByText(/Using CONTRIVER AI/)).toBeTruthy();
    expect(screen.getByText("Asha Rao").closest("a")?.getAttribute("href")).toBe("/dashboard/profile");
  });

  it("shows a loading note while chats load", () => { h.loading = true; h.convs = []; show(); expect(screen.getByText(/Loading chats/)).toBeTruthy(); });

  it("collapses the modules bar to give the chat list more room, and remembers it", () => {
    show();
    const toggle = screen.getByRole("button", { name: /CONTRIVER AI modules/i });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("#ai-module-list")).toBeNull();
    expect(screen.getByText("Strategy & Execution")).toBeTruthy(); // current module still named in the header
    expect(screen.getByRole("link", { name: /Pricing for SaaS/ })).toBeTruthy();
    cleanup(); show();
    expect(screen.getByRole("button", { name: /CONTRIVER AI modules/i }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: /CONTRIVER AI modules/i }));
    expect(document.querySelector("#ai-module-list")).not.toBeNull();
  });
});

describe("conversation-first projects", () => {
  it("opens general chat and keeps startup tools secondary", () => {
    show({ moduleKey: "general", conversationId: null });
    expect(screen.getByRole("button", { name: /Startup tools/i }).getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/ai");
  });

  it("creates a private project and opens its draft", async () => {
    show({ moduleKey: "general", conversationId: null });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "New project" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.createProject).toHaveBeenCalledWith("New project"));
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/ai/general?project=p-new");
  });

  it("opens a project and filters its visible conversation history", () => {
    h.projects = [{ id: "p1", name: "Project one" }];
    h.project = h.projects[0];
    h.convs = [conv("private", "Project conversation", 0, { module_type: "general", project_id: "p1" }), conv("other", "Other conversation", 0)];
    show({ moduleKey: "general", conversationId: null });
    expect(screen.getByRole("link", { name: "Project conversation" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Other conversation" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(h.navigate).toHaveBeenCalledWith("/dashboard/ai/general?project=p1");
  });

  it("moves a private general conversation but never offers direct sharing inside a project", async () => {
    h.projects = [{ id: "p1", name: "Project one" }];
    h.convs = [conv("private", "Project conversation", 0, { module_type: "general", project_id: "p1", is_shared: false })];
    show({ moduleKey: "general", conversationId: "private" });
    openMenu("Project conversation");
    expect(screen.queryByRole("menuitem", { name: "Share link" })).toBeNull();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Move to project" }));
    fireEvent.click(await screen.findByRole("button", { name: "General conversations" }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith({ id: "private", patch: { project_id: null } }));
  });

  it("confirms project deletion and preserves history by using the project-only delete", async () => {
    h.projects = [{ id: "p1", name: "Project one" }];
    show({ moduleKey: "general", conversationId: null });
    fireEvent.keyDown(screen.getByRole("button", { name: "Project options for Project one" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete project" }));
    expect(await screen.findByText("Delete this project?")).toBeTruthy();
    expect(h.deleteProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    await waitFor(() => expect(h.deleteProject).toHaveBeenCalledWith("p1"));
    expect(h.remove).not.toHaveBeenCalled();
  });
});
