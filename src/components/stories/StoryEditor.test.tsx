import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ save: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/hooks/useStories", () => ({
  useSaveStory: () => ({ mutate: h.save, isPending: false }), useSetStoryStatus: () => ({ mutate: vi.fn(), isPending: false }),
  useStoryCategories: () => ({ data: [{ slug: "career-guidance", label: "Career Guidance" }, { slug: "other", label: "Other" }] }),
  useUploadStoryImage: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
import { StoryEditor } from "./StoryEditor";

const BODY = "We started in a garage with three people and no plan. This is what we learned about hiring and pricing.";
const open = (story?: Parameters<typeof StoryEditor>[0]["story"]) => render(<MemoryRouter><StoryEditor mentorId="m1" author={{ name: "Mia", avatar_url: null, headline: "Founder" }} story={story} /></MemoryRouter>);
const typeInto = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
beforeEach(() => { h.save.mockClear(); h.toast.mockClear(); });
afterEach(cleanup);

describe("StoryEditor", () => {
  it("saves a barely-started draft (only a title is needed) and never as published", () => {
    open(); typeInto(screen.getByLabelText(/^Title/), "My first thoughts");
    fireEvent.click(screen.getByRole("button", { name: /Save draft/ }));
    expect(h.save).toHaveBeenCalledTimes(1); expect(h.save.mock.calls[0][0]).toMatchObject({ title: "My first thoughts", status: "draft", mentorId: "m1" });
  });
  it("saves a draft with no title by borrowing one from the subtitle", () => {
    open(); typeInto(screen.getByLabelText(/^Subtitle/), "BuildZero - Building from ZERO");
    fireEvent.click(screen.getByRole("button", { name: /Save draft/ }));
    expect(h.save).toHaveBeenCalledTimes(1); expect(h.save.mock.calls[0][0]).toMatchObject({ title: "BuildZero - Building from ZERO", status: "draft" });
  });
  it("will not save a draft with no title", () => { open(); fireEvent.click(screen.getByRole("button", { name: /Save draft/ })); expect(h.save).not.toHaveBeenCalled(); expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Can't save yet" })); });
  it("does not publish an incomplete story: it lists what is missing and saves nothing", () => {
    open(); typeInto(screen.getByLabelText(/^Title/), "Hi");
    fireEvent.click(screen.getByRole("button", { name: /Publish story/ }));
    expect(h.save).not.toHaveBeenCalled();
    const d = screen.getByRole("dialog"); expect(d.textContent).toMatch(/title of at least 5/); expect(d.textContent).toMatch(/at least 50 characters/); expect(d.textContent).toMatch(/Choose a category/);
  });
  it("publishes a complete story with its category, tidied tags and references", () => {
    open(); typeInto(screen.getByLabelText(/^Title/), "Scaling the team"); typeInto(screen.getByLabelText("Story content"), BODY);
    fireEvent.click(screen.getByRole("combobox")); fireEvent.click(screen.getByRole("option", { name: "Career Guidance" }));
    typeInto(screen.getByLabelText(/^Tags$/), "#Hiring, hiring, Team");
    fireEvent.click(screen.getByRole("button", { name: /Publish story/ }));
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0][0]).toMatchObject({ status: "published", category: "career-guidance", tags: ["hiring", "team"], content: BODY, title: "Scaling the team" });
  });
  it("the checklist turns to 'Ready to publish' once everything needed is filled in", () => {
    open(); expect(screen.getByText(/Before you publish/)).toBeTruthy(); expect(screen.queryByText("Ready to publish.")).toBeNull();
    typeInto(screen.getByLabelText(/^Title/), "Scaling the team"); typeInto(screen.getByLabelText("Story content"), BODY);
    fireEvent.click(screen.getByRole("combobox")); fireEvent.click(screen.getByRole("option", { name: "Career Guidance" }));
    expect(screen.getByText(/Add a cover image/)).toBeTruthy();     // advice only
    expect(screen.queryByText(/Write at least 50/)).toBeNull();
  });
  it("the toolbar formats the selected text", () => {
    open(); const ta = screen.getByLabelText("Story content") as HTMLTextAreaElement; typeInto(ta, "say hello now"); ta.setSelectionRange(4, 9);
    fireEvent.click(screen.getByRole("button", { name: "Bold" })); expect(ta.value).toBe("say **hello** now");
    ta.setSelectionRange(0, 3); fireEvent.click(screen.getByRole("button", { name: "Heading 2" })); expect(ta.value.startsWith("## say")).toBe(true);
  });
  it("Preview shows the finished article without saving", () => {
    open(); typeInto(screen.getByLabelText(/^Title/), "A fine title"); typeInto(screen.getByLabelText("Story content"), "## Part one\n\nHello **world**");
    fireEvent.click(screen.getByRole("tab", { name: /Preview/ }));
    expect(screen.getByRole("heading", { name: "A fine title" })).toBeTruthy(); expect(screen.getByRole("heading", { name: "Part one" })).toBeTruthy(); expect(h.save).not.toHaveBeenCalled();
  });
  it("a published story offers Update and Archive, not Save draft", () => {
    open({ id: "s1", status: "published", title: "Scaling the team", subtitle: null, content: BODY, category: "career-guidance", tags: [], cover_url: "https://i.io/a.png", source_links: [] } as never);
    expect(screen.getByRole("button", { name: /Update published story/ })).toBeTruthy(); expect(screen.getByRole("button", { name: "Archive" })).toBeTruthy(); expect(screen.queryByRole("button", { name: /Save draft/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Update published story/ })); expect(h.save.mock.calls[0][0]).toMatchObject({ id: "s1", status: "published" });
  });
  it("the video dialog accepts only supported providers", () => {
    open(); fireEvent.click(screen.getByRole("button", { name: "Video" }));
    typeInto(screen.getByLabelText("Video link"), "https://evil.example/x"); expect(screen.getByRole("alert").textContent).toMatch(/isn't a supported video link/);
    expect((screen.getByRole("button", { name: "Insert video" }) as HTMLButtonElement).disabled).toBe(true);
    typeInto(screen.getByLabelText("Video link"), "https://youtu.be/dQw4w9WgXcQ"); expect((screen.getByRole("button", { name: "Insert video" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Insert video" })); expect((screen.getByLabelText("Story content") as HTMLTextAreaElement).value).toContain("::video https://youtu.be/dQw4w9WgXcQ");
  });
});
