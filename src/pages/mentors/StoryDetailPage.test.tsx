import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { cleanup, fireEvent, render, screen, within } from "@/test/dom";
import type { StoryComment, StoryFull } from "@/hooks/useStories";

const story = (o: Partial<StoryFull> = {}): StoryFull => ({
  id: "s1", mentor_id: "m1", author_user_id: "au1", author: { name: "Mia Mentor", username: "mia", avatar_url: null, headline: "Founder", verified: true }, title: "What I learned", subtitle: "A subtitle", excerpt: "x",
  cover_url: null, category: "startup-journey", category_label: "Startup Journey", tags: ["hiring"], status: "published", moderation_status: "none", moderation_reason: null,
  published_at: "2026-10-01T10:00:00Z", created_at: "2026-10-01T10:00:00Z", updated_at: "2026-10-01T10:00:00Z", reading_minutes: 5, likes_count: 2, comments_count: 2, shares_count: 0, views_count: 7,
  is_liked: false, is_mine: false, content: "## Section\n\nBody text", content_format: "markdown", source_links: [{ title: "A source", url: "https://example.com/a" }, { title: "bad", url: "javascript:alert(1)" }], story_type: "insight", ...o,
});
const comment = (id: string, o: Partial<StoryComment> = {}): StoryComment => ({ id, user_id: "x" + id, parent_id: null, content: "Comment " + id, created_at: "2026-10-02T10:00:00Z", edited_at: null, is_mine: false, reply_count: 0, is_story_author: false, author: { name: "Reader " + id, username: null, avatar_url: null }, ...o });
const h = vi.hoisted(() => ({ story: null as unknown, comments: [] as unknown[], add: vi.fn(), edit: vi.fn(), del: vi.fn(), error: false, opened: vi.fn(), report: vi.fn() }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, role: "student" }) }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: () => <button>Connect</button> }));
vi.mock("@/hooks/useConnections", () => ({ useConnections: () => ({ connections: [] }) }));
vi.mock("@/hooks/useStories", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useStories")>()),
  useStory: () => ({ data: h.error ? undefined : h.story, isLoading: false, isError: h.error, error: h.error ? new Error("This story isn't available. It may have been unpublished or removed.") : null, refetch: vi.fn() }),
  useRecordOpen: (s: unknown) => h.opened(s), useRelatedStories: () => ({ data: [] }),
  useStoryComments: () => ({ items: h.comments, isLoading: false, isError: false, error: null, refetch: vi.fn(), hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), data: {} }),
  useStoryReplies: () => ({ data: [], isLoading: false, isError: false }),
  useAddStoryComment: () => ({ mutate: h.add, isPending: false }), useEditStoryComment: () => ({ mutate: h.edit, isPending: false }), useDeleteStoryComment: () => ({ mutate: h.del, isPending: false }),
  useToggleStoryLike: () => ({ mutate: vi.fn(), isPending: false }), useShareStory: () => ({ mutate: vi.fn() }), useReportContent: () => ({ mutate: h.report, isPending: false }),
}));
import StoryDetailPage from "./StoryDetailPage";

const open = () => render(<MemoryRouter initialEntries={["/dashboard/mentors/stories/s1"]}><Routes><Route path="/dashboard/mentors/stories/:id" element={<StoryDetailPage />} /></Routes></MemoryRouter>);
beforeEach(() => { h.story = story(); h.comments = [comment("1"), comment("2", { is_mine: true, reply_count: 1 })]; h.error = false; vi.clearAllMocks(); });
afterEach(cleanup);

describe("the article page", () => {
  it("shows the whole article with author, reading time, tags and safe references", () => {
    open();
    expect(screen.getByRole("heading", { name: "What I learned" })).toBeTruthy(); expect(screen.getByText("A subtitle")).toBeTruthy(); expect(screen.getByRole("heading", { name: "Section" })).toBeTruthy(); expect(screen.getByText("Body text")).toBeTruthy();
    expect(screen.getByText("5 min read")).toBeTruthy(); expect(screen.getByRole("link", { name: "#hiring" }).getAttribute("href")).toContain("tag=hiring");
    expect(screen.getByRole("link", { name: "A source" }).getAttribute("rel")).toContain("noopener"); expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
    expect(screen.getByRole("link", { name: /Mentor profile/ }).getAttribute("href")).toBe("/dashboard/mentor/m1");
  });
  it("counts the reading once the article is shown", () => { open(); expect(h.opened).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" })); });
  it("a reader can like, share, report and connect; the author gets Edit instead", () => {
    open(); expect(screen.getAllByRole("button", { name: /Like this story/ }).length).toBeGreaterThan(0); expect(screen.getByRole("button", { name: /Share this story/ })).toBeTruthy(); expect(screen.getByRole("button", { name: "Report this story" })).toBeTruthy(); expect(screen.getByText("Connect")).toBeTruthy(); expect(screen.queryByRole("link", { name: /Edit story/ })).toBeNull();
    cleanup(); h.story = story({ is_mine: true }); open(); expect(screen.getByRole("link", { name: /Edit story/ }).getAttribute("href")).toBe("/dashboard/mentor/stories/s1/edit"); expect(screen.queryByRole("button", { name: "Report this story" })).toBeNull(); expect(screen.getByText("7 readers")).toBeTruthy();
  });
  it("a draft says it is private and has no discussion or like buttons", () => {
    h.story = story({ status: "draft", is_mine: true }); open();
    expect(screen.getByText("This is a draft")).toBeTruthy(); expect(screen.queryByRole("heading", { name: /Discussion/ })).toBeNull(); expect(screen.queryByRole("button", { name: /Like this story/ })).toBeNull();
  });
  it("a story the moderators took down shows the author why, and nothing to interact with", () => {
    h.story = story({ is_mine: true, moderation_status: "hidden", moderation_reason: "Spam: promotes a product" }); open();
    expect(screen.getByText("The moderators took this story down")).toBeTruthy(); expect(screen.getByText(/Spam: promotes a product/)).toBeTruthy(); expect(screen.queryByRole("heading", { name: /Discussion/ })).toBeNull();
  });
  it("an unavailable story (draft of someone else, unpublished, removed) says so, and offers a way back", () => { h.error = true; open(); expect(screen.getByRole("alert").textContent).toMatch(/isn't available/); expect(screen.getByRole("button", { name: /Back to stories/ })).toBeTruthy(); });
});

describe("the discussion", () => {
  it("lists comments with the author and time; Edit and Delete only on your own, Report only on others'", () => {
    open(); const mine = screen.getByText("Comment 2").closest("li") as HTMLElement; const theirs = screen.getByText("Comment 1").closest("li") as HTMLElement;
    expect(within(mine).getByRole("button", { name: "Edit your comment" })).toBeTruthy(); expect(within(mine).getByRole("button", { name: "Delete your comment" })).toBeTruthy(); expect(within(mine).queryByRole("button", { name: "Report this comment" })).toBeNull();
    expect(within(theirs).queryByRole("button", { name: "Edit your comment" })).toBeNull(); expect(within(theirs).getByRole("button", { name: "Report this comment" })).toBeTruthy(); expect(within(mine).getByText(/View 1 reply/)).toBeTruthy();
  });
  it("posts a comment", () => {
    open(); fireEvent.change(screen.getByLabelText("Add a thoughtful comment"), { target: { value: "  Great read  " } }); fireEvent.click(screen.getByRole("button", { name: /Post comment/ }));
    expect(h.add).toHaveBeenCalledWith({ content: "  Great read  " });
  });
  it("replies to a comment under it", () => {
    open(); const row = screen.getByText("Comment 1").closest("li") as HTMLElement; fireEvent.click(within(row).getByRole("button", { name: "Reply" }));
    fireEvent.change(within(row).getByLabelText("Reply to Reader 1"), { target: { value: "Thanks!" } }); fireEvent.click(within(row).getAllByRole("button", { name: "Reply" }).find((b) => b.getAttribute("type") === "submit")!);
    expect(h.add.mock.calls[0][0]).toEqual({ content: "Thanks!", parentId: "1" });
  });
  it("edits your own comment", () => {
    open(); const row = screen.getByText("Comment 2").closest("li") as HTMLElement; fireEvent.click(within(row).getByRole("button", { name: "Edit your comment" }));
    fireEvent.change(row.querySelector("textarea") as HTMLTextAreaElement, { target: { value: "Edited" } }); fireEvent.click(within(row).getByRole("button", { name: /Save/ }));
    expect(h.edit.mock.calls[0][0]).toEqual({ id: "2", content: "Edited" });
  });
  it("deleting your comment asks first and mentions its replies", () => {
    open(); const row = screen.getByText("Comment 2").closest("li") as HTMLElement; fireEvent.click(within(row).getByRole("button", { name: "Delete your comment" }));
    expect(h.del).not.toHaveBeenCalled(); expect(row.textContent).toContain("with 1 reply"); fireEvent.click(within(row).getByRole("button", { name: "Delete" })); expect(h.del.mock.calls[0][0]).toEqual({ id: "2", replies: 1 });
  });
  it("reporting a story sends the chosen reason to the moderators", () => {
    open(); fireEvent.click(screen.getByRole("button", { name: "Report this story" })); fireEvent.click(screen.getByLabelText("Harassment or hate")); fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(h.report.mock.calls[0][0]).toMatchObject({ type: "story", id: "s1", reason: "Harassment or hate" });
  });
});
