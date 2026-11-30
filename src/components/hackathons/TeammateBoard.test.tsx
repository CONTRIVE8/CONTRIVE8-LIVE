import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";
import { TeammateBoard } from "./TeammateBoard";

let auth: { user: { id: string } | null } = { user: null };
let result: { data?: unknown; isLoading: boolean; error: unknown; isFetching: boolean; refetch: () => void };
const seen: Array<Record<string, unknown>> = [];
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/useTeammateBoard", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useTeammateBoard")>("@/hooks/useTeammateBoard");
  return { ...actual, useTeammateList: (f: Record<string, unknown>) => { seen.push(f); return result; } };
});
vi.mock("./teammates/PostCard", () => ({ PostCard: ({ post }: { post: { id: string; headline: string } }) => <div data-testid="card">{post.headline}</div> }));
vi.mock("./teammates/MyPosts", () => ({ MyPosts: () => null }));
vi.mock("./teammates/Alerts", () => ({ Alerts: () => null }));
vi.mock("./teammates/PostFormDialog", () => ({ PostFormDialog: () => null }));

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, headline: `Post ${i}` }));
const page = (total: number, n = 12) => ({ data: { total, limit: 12, offset: 0, has_skills: true, signed_in: !!auth.user, items: items(n) }, isLoading: false, error: null, isFetching: false, refetch: vi.fn() });
const last = () => seen[seen.length - 1];
const show = (props = {}) => render(<MemoryRouter><TeammateBoard hackathonId={undefined} hackathons={[{ id: "h1", title: "HackNU" }]} {...props} /></MemoryRouter>);
beforeEach(() => { auth = { user: null }; seen.length = 0; result = page(2, 2); });
afterEach(cleanup);

describe("TeammateBoard", () => {
  it("shows the posts the database returned and the total", () => { show(); expect(screen.getAllByTestId("card").length).toBe(2); expect(screen.getByText("2 posts")).toBeTruthy(); });
  it("shows a loading state, an error with retry, and an honest empty state", () => {
    result = { isLoading: true, error: null, isFetching: true, refetch: vi.fn() }; show(); expect(screen.getByLabelText("Loading")).toBeTruthy(); cleanup();
    const refetch = vi.fn(); result = { isLoading: false, error: new Error("x"), isFetching: false, refetch }; show(); fireEvent.click(screen.getByRole("button", { name: "Try again" })); expect(refetch).toHaveBeenCalled(); cleanup();
    result = page(0, 0); show(); expect(screen.getByText(/Be the first to post/)).toBeTruthy();
  });
  it("sends the chosen filters to the database and resets to the first page", () => {
    result = page(30); show();
    fireEvent.click(screen.getByRole("button", { name: "Next" })); expect(last().page).toBe(1);
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "team" } }); expect(last()).toMatchObject({ kind: "team", page: 0 });
    fireEvent.change(screen.getByLabelText("Hackathon"), { target: { value: "h1" } }); expect(last()).toMatchObject({ hackathon: "h1", kind: "team", page: 0 });
  });
  it("keeps the filters while paging and shows 'No posts match' when filtered to nothing", () => {
    result = page(30); show(); fireEvent.change(screen.getByLabelText("Type"), { target: { value: "individual" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" })); expect(last()).toMatchObject({ kind: "individual", page: 1 }); cleanup();
    result = page(0, 0); show(); fireEvent.change(screen.getByLabelText("Type"), { target: { value: "team" } }); expect(screen.getByText("No posts match these filters.")).toBeTruthy();
  });
  it("debounces the search and splits skills before asking the database", async () => {
    show(); fireEvent.change(screen.getByLabelText("Search"), { target: { value: "design" } }); fireEvent.change(screen.getByLabelText(/Skills/), { target: { value: "React, Figma" } });
    await waitFor(() => expect(last()).toMatchObject({ search: "design", skills: ["React", "Figma"], page: 0 }));
  });
  it("pre-selects the hackathon from the registration shortcut", () => { show({ initialHackathon: "h1" }); expect(seen[0].hackathon).toBe("h1"); });
  it("only offers 'minimum match' and 'best match' to signed-in people, and fixes the hackathon on a hackathon page", () => {
    show(); expect(screen.queryByLabelText("Minimum match")).toBeNull(); expect(screen.queryByRole("option", { name: "Best match" })).toBeNull(); cleanup();
    auth = { user: { id: "u1" } }; show({ hackathonId: "h1" }); expect(screen.getByLabelText("Minimum match")).toBeTruthy(); expect(screen.queryByLabelText("Hackathon")).toBeNull(); expect(seen[seen.length - 1].hackathon).toBe("h1");
  });
});
