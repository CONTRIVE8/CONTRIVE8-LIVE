import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import MyTeammatePosts from "./MyTeammatePosts";

vi.mock("@/hooks/useHackRadar", () => ({ useHackRadar: () => ({ listings: { data: [{ id: "h1", title: "HackNU" }] } }) }));
vi.mock("@/components/hackathons/TeammateBoard", () => ({ TeammatePostButton: () => <button>Find teammates</button> }));
vi.mock("@/components/hackathons/teammates/MyPosts", () => ({ MyPosts: () => <div>MY POSTS LIST</div> }));
vi.mock("@/components/hackathons/teammates/Alerts", () => ({ Alerts: () => <div>ALERTS LIST</div> }));
afterEach(cleanup);

describe("MyTeammatePosts page", () => {
  it("is its own page with a heading, the posts list, and a Back button that goes back", () => {
    render(<MemoryRouter initialEntries={["/dashboard/hackathons?tab=teams", "/dashboard/teammate-posts"]} initialIndex={1}>
      <Routes><Route path="/dashboard/teammate-posts" element={<MyTeammatePosts />} /><Route path="/dashboard/hackathons" element={<div>HACKRADAR PAGE</div>} /></Routes></MemoryRouter>);
    expect(screen.getByText("My teammate posts")).toBeTruthy(); expect(screen.getByText("MY POSTS LIST")).toBeTruthy();
    fireEvent.click(screen.getByTestId("back"));
    // MemoryRouter keeps no window.history index, so the page falls back to HackRadar's teams tab
    expect(screen.getByText("HACKRADAR PAGE")).toBeTruthy();
  });
});
