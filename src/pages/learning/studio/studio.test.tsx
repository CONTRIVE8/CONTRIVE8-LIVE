/** Learning Studio: the pure rules (questions, saves) and the content list (guard, notices, row actions). */
import { act } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, fireEvent, within } from "@/test/dom";
import type { LearningCardData, QuestionRow } from "@/hooks/useLearning";

const h = vi.hoisted(() => ({
  creator: true,
  items: [] as unknown[],
  setStatus: vi.fn(async () => "published"),
  removeDraft: vi.fn(async () => undefined),
  duplicate: vi.fn(async () => "new-id"),
}));

vi.mock("@/hooks/useLearning", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useLearning")>()),
  useIsLearningCreator: () => h.creator,
  useLearningCreatorStatus: () => ({ isCreator: h.creator, isLoading: false }),
  useCreatorStats: () => ({
    isLoading: false, isError: false, refetch: vi.fn(),
    data: { totals: { drafts: 1, published: 2, unpublished: 1, archived: 0, views: 40, likes: 3, comments: 2, saves: 1, completions: 5 }, learners: 4, pending_reviews: 2, top: [] },
  }),
  useMyContent: () => ({ isLoading: false, isError: false, refetch: vi.fn(), data: h.items }),
  useContentMutations: () => ({
    setStatus: { mutateAsync: h.setStatus }, removeDraft: { mutateAsync: h.removeDraft }, duplicate: { mutateAsync: h.duplicate },
  }),
  thumbnailUrl: () => null,
}));
// Radix menus need real pointer events; plain elements let the item handlers be exercised directly.
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuItem: ({ children, onSelect, asChild }: { children: React.ReactNode; onSelect?: () => void; asChild?: boolean }) =>
    asChild ? <>{children}</> : <button type="button" onClick={() => onSelect?.()}>{children}</button>,
}));

import StudioHome from "./StudioHome";
import { cleanData, cleanQuestion, editablePatch, isHttpUrl, validateQuestion, blankQuestion } from "@/components/learning/studio/studioModel";
import { EMPTY_DRAFT } from "@/hooks/useLearning";

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

const card = (o: Partial<LearningCardData>): LearningCardData => ({
  id: "x", type: "video", title: "Untitled", description: "", thumbnail_path: null, duration_minutes: null, difficulty: null, skills: [], topics: [],
  status: "draft", page_count: null, category: null, creator: null, views: 0, likes: 0, comments: 0, saves: 0, completions: 0, published_at: null,
  is_featured: false, lesson_count: null, question_count: null, my: null, moderation_status: "none", updated_at: "2026-10-01T00:00:00Z", ...o,
});

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); h.creator = true; h.items = []; });

describe("question rules", () => {
  const q = (o: Partial<QuestionRow>): QuestionRow => ({ ...blankQuestion("single"), prompt: "Pick one", ...o });
  it("needs a prompt, two filled options and a correct answer (single)", () => {
    expect(validateQuestion(q({ prompt: "  " }))).toMatch(/Write the question/);
    expect(validateQuestion(q({ options: [{ id: "a", text: "x" }] }))).toMatch(/at least two/);
    expect(validateQuestion(q({ options: [{ id: "a", text: "x" }, { id: "b", text: "" }], correct: "a" }))).toMatch(/needs some text/);
    expect(validateQuestion(q({ options: [{ id: "a", text: "x" }, { id: "b", text: "y" }], correct: null }))).toMatch(/correct option/);
    expect(validateQuestion(q({ options: [{ id: "a", text: "x" }, { id: "b", text: "y" }], correct: "b" }))).toBeNull();
  });
  it("multiple needs at least one ticked answer that exists", () => {
    const base = q({ kind: "multiple", options: [{ id: "a", text: "x" }, { id: "b", text: "y" }] });
    expect(validateQuestion({ ...base, correct: [] })).toMatch(/Tick at least one/);
    expect(validateQuestion({ ...base, correct: ["z"] })).toMatch(/Tick at least one/);
    expect(validateQuestion({ ...base, correct: ["a", "b"] })).toBeNull();
  });
  it("true/false uses the fixed ids and short answers need an accepted answer", () => {
    expect(validateQuestion({ ...blankQuestion("true_false"), prompt: "p", correct: "true" })).toBeNull();
    expect(validateQuestion({ ...blankQuestion("true_false"), prompt: "p", correct: null })).toMatch(/true or false/);
    expect(validateQuestion({ ...blankQuestion("short"), prompt: "p", accepted: [" "] })).toMatch(/accepted answer/);
    const clean = cleanQuestion({ ...blankQuestion("short"), prompt: " p ", accepted: [" Yes ", "yes", ""] });
    expect(clean.accepted).toEqual(["Yes", "yes"]);
    expect(clean.options).toEqual([]);
    expect(clean.correct).toBeNull();
  });
});

describe("what a save sends", () => {
  it("never sends the type, and trims text", () => {
    const patch = editablePatch({ ...EMPTY_DRAFT("article"), title: "  Hello  ", body: "   " });
    expect("type" in patch).toBe(false);
    expect(patch.title).toBe("Hello");
    expect(patch.body).toBeNull();
    expect("status" in patch).toBe(false);
  });
  it("keeps only http(s) resources and drops blank text", () => {
    const data = cleanData({ problem: " ", objective: "Ship it", resources: [{ title: "", url: "https://a.dev" }, { title: "bad", url: "javascript:alert(1)" }] });
    expect(data).toEqual({ objective: "Ship it", resources: [{ title: "https://a.dev", url: "https://a.dev" }] });
    expect(isHttpUrl("ftp://x.y")).toBe(false);
    expect(isHttpUrl("https://x.y/z")).toBe(true);
  });
});

describe("StudioHome", () => {
  const view = () => render(<MemoryRouter><StudioHome /></MemoryRouter>);

  it("tells non-mentors that only approved mentors can publish", () => {
    h.creator = false;
    view();
    expect(screen.getByText("Only approved mentors can publish")).toBeTruthy();
    expect(screen.queryByText("My Learning Content")).toBeNull();
  });

  it("offers Create content and an empty state with a call to action", () => {
    view();
    const links = screen.getAllByRole("link", { name: /Create Learning Content/ });
    expect(links.length).toBeGreaterThanOrEqual(2);
    expect(links[0].getAttribute("href")).toBe("/dashboard/learning/studio/new");
    expect(screen.getByText("Share what you know")).toBeTruthy();
  });

  it("shows real overview counts and filters by search text", () => {
    h.items = [
      card({ id: "a", title: "Graph algorithms", status: "published" }), card({ id: "b", title: "Intro to SQL", status: "draft" }),
      card({ id: "c", title: "Pitch decks", status: "published", moderation_status: "changes_requested", moderation_reason: "Please add sources" }),
    ];
    view();
    const tile = (label: string) => within(screen.getByLabelText("Content overview")).getByText(label).parentElement?.textContent ?? "";
    expect(tile("Total content")).toContain("3");
    expect(tile("Published")).toContain("2");   // content with a changes request stays published
    expect(tile("Drafts")).toContain("1");
    expect(tile("Needs changes")).toContain("1");
    fireEvent.change(screen.getByLabelText("Search your content"), { target: { value: "sql" } });
    expect(screen.getAllByText("Intro to SQL").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("Graph algorithms");
    fireEvent.change(screen.getByLabelText("Search your content"), { target: { value: "nothing-matches" } });
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("shows items a moderator asked to change under Needs changes", () => {
    h.items = [card({ id: "a", title: "Graph algorithms", status: "published" }), card({ id: "c", title: "Pitch decks", status: "deleted", moderation_status: "rejected", moderation_reason: "Duplicate content" })];
    view();
    act(() => { screen.getByRole("tab", { name: /Needs changes/ }).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })); });
    expect(screen.getAllByText("Pitch decks").length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain("Graph algorithms");
  });

  it("shows a changes request with the reason and an Edit and finish link, content stays live", () => {
    h.items = [card({ id: "m1", title: "Flagged lesson", status: "published", moderation_status: "changes_requested", moderation_reason: "Contains copied material" })];
    view();
    const notices = screen.getAllByRole("alert");
    expect(notices.some((n) => n.textContent?.includes("Contains copied material") && n.textContent?.includes("asked for changes"))).toBe(true);
    const edit = screen.getAllByRole("link", { name: "Edit and finish" })[0];
    expect(edit.getAttribute("href")).toBe("/dashboard/learning/studio/m1?step=6");
  });

  it("a hidden item cannot be republished by the mentor; a rejected one is read only", () => {
    h.items = [
      card({ id: "h1", title: "Hidden lesson", status: "unpublished", moderation_status: "hidden", moderation_reason: "Unsafe steps" }),
      card({ id: "r1", title: "Rejected lesson", status: "deleted", moderation_status: "rejected", moderation_reason: "Not suitable" }),
    ];
    view();
    const text = document.body.textContent ?? "";
    expect(text).toContain("temporarily hid");
    expect(text).toContain("Unsafe steps");
    expect(text).toContain("rejected");
    expect(text).toContain("can't be edited or republished");
  });

  it("lets only drafts be deleted, and only after confirming", async () => {
    h.items = [card({ id: "d1", title: "My draft", status: "draft" }), card({ id: "p1", title: "Live lesson", status: "published" })];
    view();
    // two layouts render (table + cards), so each action appears twice per row; the draft row has the delete item, the published row does not
    expect(screen.getAllByText("Delete draft").length).toBe(2);
    fireEvent.click(screen.getAllByText("Delete draft")[0]);
    const dialog = screen.getByRole("alertdialog");
    expect(h.removeDraft).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));
    expect(h.removeDraft).toHaveBeenCalledWith("d1");
    await flush();
  });

  it("links project rows to their submissions", () => {
    h.items = [card({ id: "pr1", type: "project", title: "Build an API", status: "published" })];
    view();
    const link = screen.getAllByRole("link", { name: /Review submissions/ })[0];
    expect(link.getAttribute("href")).toBe("/dashboard/learning/studio/pr1?tab=submissions");
  });

  it("publishes and archives through setStatus", async () => {
    h.items = [card({ id: "d2", title: "Ready", status: "draft" })];
    view();
    fireEvent.click(screen.getAllByText("Publish")[0]);
    expect(h.setStatus).toHaveBeenCalledWith({ id: "d2", status: "published" });
    await flush();
    fireEvent.click(screen.getAllByText("Archive")[0]);
    expect(h.setStatus).toHaveBeenCalledWith({ id: "d2", status: "archived" });
    await flush();
  });
});
