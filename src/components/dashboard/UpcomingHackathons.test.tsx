import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "@/test/renderHook";

const h = vi.hoisted(() => ({ q: {} as Record<string, unknown> }));
vi.mock("@/hooks/useHackRadar", async (orig) => ({ ...(await orig<typeof import("@/hooks/useHackRadar")>()), useUpcomingHackathons: () => h.q }));

import { UpcomingHackathonsCard } from "./UpcomingHackathonsCard";
import { AIAssistantCard } from "./AIAssistantCard";
import { sortUpcoming } from "@/hooks/useHackRadar";

const row = (o: Record<string, unknown>) => ({ id: "1", title: "Smart India Hack", organizer: "MoE", start_date: "2030-01-10T00:00:00Z", end_date: "2030-01-12T00:00:00Z", registration_deadline: null,
  mode: "online", themes: ["AI"], tags: [], source_slug: "devfolio", external_url: "https://devfolio.co/x", registration_url: "https://devfolio.co/x/apply", is_verified: true, ...o });

function mount(ui: JSX.Element, path = "/") {
  const el = document.createElement("div"); document.body.appendChild(el);
  act(() => createRoot(el).render(<MemoryRouter initialEntries={[path]}><Routes><Route path="/" element={ui} /><Route path="/dashboard/ai/mentor" element={<div>AI PAGE</div>} /></Routes></MemoryRouter>));
  return el;
}
beforeEach(() => { document.body.innerHTML = ""; });

describe("Upcoming hackathons card", () => {
  it("shows real rows with source and a safe register link", () => {
    h.q = { isLoading: false, isError: false, data: [row({ registration_deadline: "2030-01-05T00:00:00Z" })], refetch: vi.fn() };
    const el = mount(<UpcomingHackathonsCard />);
    expect(el.textContent).toContain("Smart India Hack");
    expect(el.textContent).toContain("Register by Jan 5");
    expect(el.textContent).toContain("Source: Devfolio");
    const a = el.querySelector('a[href="https://devfolio.co/x/apply"]') as HTMLAnchorElement;
    expect(a.rel).toContain("noopener");
  });
  it("an error is NOT reported as 'no upcoming hackathons' and offers a retry", () => {
    const refetch = vi.fn();
    h.q = { isLoading: false, isError: true, data: undefined, refetch, isFetching: false };
    const el = mount(<UpcomingHackathonsCard />);
    expect(el.textContent).not.toContain("No upcoming");
    expect(el.textContent).toContain("couldn't load");
    act(() => { (Array.from(el.querySelectorAll("button")).find((b) => /try again/i.test(b.textContent || "")) as HTMLElement).click(); });
    expect(refetch).toHaveBeenCalled();
  });
  it("loading shows skeletons; empty links to HackRadar", () => {
    h.q = { isLoading: true, isError: false, data: undefined };
    expect(mount(<UpcomingHackathonsCard />).querySelector('[role="status"]')).toBeTruthy();
    document.body.innerHTML = "";
    h.q = { isLoading: false, isError: false, data: [] };
    const el = mount(<UpcomingHackathonsCard />);
    expect(el.textContent).toContain("No upcoming hackathons");
    expect(el.querySelector('a[href="/dashboard/hackathons"]')).toBeTruthy();
  });
  it("drops an unsafe register link instead of rendering it", () => {
    h.q = { isLoading: false, isError: false, data: [row({ registration_url: "javascript:alert(1)", external_url: null })], refetch: vi.fn() };
    expect(mount(<UpcomingHackathonsCard />).querySelector('a[href^="javascript"]')).toBeNull();
  });
});

describe("sortUpcoming", () => {
  it("orders by nearest open deadline, falling back to start date once a deadline has passed", () => {
    const now = Date.parse("2030-01-01T00:00:00Z");
    const out = sortUpcoming([
      row({ id: "late", registration_deadline: "2030-03-01T00:00:00Z", start_date: "2030-03-05T00:00:00Z" }),
      row({ id: "soon", registration_deadline: "2030-01-03T00:00:00Z", start_date: "2030-02-01T00:00:00Z" }),
      row({ id: "nodl", registration_deadline: null, start_date: "2030-02-10T00:00:00Z" }),
    ], now);
    expect(out.map((x) => x.id)).toEqual(["soon", "nodl", "late"]);
  });
});

describe("AI Startup Mentor card", () => {
  it("Start Conversation opens the existing CONTRIVER AI page", async () => {
    const el = mount(<AIAssistantCard />);
    await act(async () => { (Array.from(el.querySelectorAll("button")).find((b) => /start conversation/i.test(b.textContent || "")) as HTMLElement).click(); });
    expect(document.body.textContent).toContain("AI PAGE");
  });
});
