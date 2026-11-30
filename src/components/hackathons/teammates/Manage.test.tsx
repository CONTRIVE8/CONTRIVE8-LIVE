import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen } from "@/test/dom";
import { MyPosts } from "./MyPosts";
import { Alerts } from "./Alerts";
import { PostFormDialog } from "./PostFormDialog";

const m = () => ({ mutate: vi.fn(), mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false });
const act = { close: m(), reopen: m(), remove: m(), saveAlert: m(), deleteAlert: m(), create: m(), update: m(), linksVisibility: m() };
let myPosts: { data?: unknown[]; isLoading: boolean; error: unknown }; let alerts: { data?: unknown[]; isLoading: boolean; error: unknown };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, profile: { github_url: "https://github.com/me", portfolio_url: null } }) }));
vi.mock("@/hooks/useHackTeams", () => ({ useHackathonTeams: () => ({ myTeam: null }) }));
vi.mock("@/hooks/useNavigateToMessage", () => ({ useNavigateToMessage: () => ({ navigateToMessage: vi.fn() }) }));
vi.mock("@/hooks/useTeammateBoard", () => ({
  useTeammateActions: () => act, useMyTeammatePosts: () => myPosts, usePostResponses: () => ({ data: [], isLoading: false, error: null }),
  useTeammateAlerts: () => alerts, useLinkVisibility: () => ({ data: "signed_in" }),
}));
const HK = [{ id: "h1", title: "HackNU" }];
const post = (o = {}) => ({ id: "p1", hackathon_id: "h1", hackathon_title: "HackNU", headline: "Need a designer", message: null, skills: ["React"], roles: [], role_preference: null, availability: null, spots_needed: null, status: "open", closed_reason: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), team_id: null, github_url: null, portfolio_url: null, team: null, responses: 2, pending_applications: 0, recruiting: true, reopen_problem: null, ...o });
beforeEach(() => { Object.values(act).forEach((a) => { a.mutate.mockReset(); a.mutateAsync.mockReset(); a.mutateAsync.mockResolvedValue(undefined); }); myPosts = { data: [], isLoading: false, error: null }; alerts = { data: [], isLoading: false, error: null }; });
afterEach(cleanup);

describe("MyPosts", () => {
  it("shows empty, error and loading states", () => {
    render(<MemoryRouter><MyPosts hackathons={HK} /></MemoryRouter>); expect(screen.getByText(/not posted yet/)).toBeTruthy(); cleanup();
    myPosts = { isLoading: false, error: new Error("x") }; render(<MemoryRouter><MyPosts hackathons={HK} /></MemoryRouter>); expect(screen.getByRole("alert")).toBeTruthy(); cleanup();
    myPosts = { isLoading: true, error: null }; render(<MemoryRouter><MyPosts hackathons={HK} /></MemoryRouter>); expect(screen.getByLabelText("Loading")).toBeTruthy();
  });
  it("closes an open post and explains why a closed one closed; reopen is blocked with the server's reason", () => {
    myPosts = { data: [post(), post({ id: "p2", headline: "Old", status: "closed", closed_reason: "expired", reopen_problem: "The hackathon ended" })], isLoading: false, error: null };
    render(<MemoryRouter><MyPosts hackathons={HK} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Close post" })); expect(act.close.mutate).toHaveBeenCalledWith("p1");
    expect(screen.getByText("Expired after 60 days")).toBeTruthy(); expect(screen.getByText(/Can't reopen yet: The hackathon ended/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Reopen" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("opens a post to read every detail", () => {
    myPosts = { data: [post({ message: "Full details here", skills: ["React", "Go"], roles: ["Designer"], availability: "Weekends" })], isLoading: false, error: null };
    render(<MemoryRouter><MyPosts hackathons={HK} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Open post: Need a designer" }));
    const d = screen.getByTestId("my-post-detail");
    for (const t of ["Full details here", "Go", "Designer", "Weekends", "Open", "Responses"]) expect(d.textContent).toContain(t);
  });
  it("asks before deleting", () => {
    myPosts = { data: [post()], isLoading: false, error: null }; render(<MemoryRouter><MyPosts hackathons={HK} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Delete" })); expect(act.remove.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete post" })); expect(act.remove.mutate).toHaveBeenCalledWith("p1");
  });
});

describe("Alerts", () => {
  const al = { id: "a1", name: "React gigs", hackathon_id: null, skills: ["React"], roles: [], kind: "any", email: false, paused: false, created_at: new Date().toISOString() };
  it("pauses, resumes and deletes", () => {
    alerts = { data: [al, { ...al, id: "a2", name: "Paused one", paused: true }], isLoading: false, error: null }; render(<Alerts hackathons={HK} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause" })); expect(act.saveAlert.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "a1", paused: true }));
    fireEvent.click(screen.getByRole("button", { name: "Resume" })); expect(act.saveAlert.mutate).toHaveBeenCalledWith(expect.objectContaining({ id: "a2", paused: false }));
    fireEvent.click(screen.getByRole("button", { name: "Delete React gigs" })); expect(act.deleteAlert.mutate).toHaveBeenCalledWith("a1");
  });
  it("refuses an alert that would match every post, and saves a valid one with the email note shown honestly", async () => {
    render(<Alerts hackathons={HK} />); expect(screen.getByText("No alerts yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /New alert/ })); expect(screen.getByText(/not guaranteed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save alert" })); expect(screen.getByRole("alert").textContent).toMatch(/at least/); expect(act.saveAlert.mutateAsync).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Skills/), { target: { value: "React, react, Figma" } }); fireEvent.click(screen.getByRole("button", { name: "Save alert" }));
    expect(act.saveAlert.mutateAsync).toHaveBeenCalledWith({ id: null, name: "My alert", skills: ["React", "Figma"], roles: [], hackathon: null, kind: "any", email: false, paused: false });
  });
});

describe("PostFormDialog", () => {
  it("pre-fills the profile's GitHub link, validates before calling the database, then publishes the cleaned post", async () => {
    render(<PostFormDialog open onOpenChange={() => {}} hackathons={HK} defaultHackathonId="h1" />);
    expect((screen.getByLabelText("GitHub link") as HTMLInputElement).value).toBe("https://github.com/me");
    fireEvent.click(screen.getByRole("button", { name: "Publish post" })); expect(screen.getByRole("alert").textContent).toMatch(/headline/i); expect(act.create.mutateAsync).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Headline"), { target: { value: "Need a designer" } }); fireEvent.change(screen.getByLabelText(/Skills you need/), { target: { value: "React,  Figma, react" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish post" }));
    await Promise.resolve(); await Promise.resolve();
    expect(act.create.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ hackathon: "h1", headline: "Need a designer", skills: ["React", "Figma"], team: null, github: "https://github.com/me", spots: null }));
  });
});
