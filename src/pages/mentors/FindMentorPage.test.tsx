import { describe, expect, it, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen } from "@/test/dom";

const h = vi.hoisted(() => ({ role: "student", app: null as null | { status: string } }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ role: h.role }) }));
vi.mock("@/hooks/useMentors", () => ({ useMentors: () => ({ myApplication: h.app, applicationLoading: false }) }));
vi.mock("@/components/mentor/MentorDirectory", () => ({ MentorDirectory: () => <div data-testid="directory" /> }));
import FindMentorPage from "./FindMentorPage";

const show = () => render(<MemoryRouter><FindMentorPage /></MemoryRouter>);
afterEach(cleanup);

describe("Find Mentor page", () => {
  it("has no Become a mentor banner for someone who has not applied, and goes straight to the directory", () => {
    h.role = "student"; h.app = null;
    show();
    expect(screen.queryByText(/Experienced in your field/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Become a mentor" })).toBeNull();
    expect(screen.getByTestId("directory")).toBeTruthy();
  });
  it("still shows where an existing application stands", () => {
    h.role = "student"; h.app = { status: "pending" };
    show();
    expect(screen.getByText(/waiting for review/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "View status" }).getAttribute("href")).toBe("/dashboard/mentors/apply");
  });
  it("nothing extra for approved mentors", () => {
    h.role = "mentor"; h.app = null;
    show();
    expect(screen.queryByText(/application/)).toBeNull();
  });
});
