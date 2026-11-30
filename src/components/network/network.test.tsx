/** My Network: the request card, the header popover and the page. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import "@/test/renderHook";

(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const h = vi.hoisted(() => ({
  s: { requests: [] as unknown[], total: 0, isLoading: false, isError: false, busy: false },
  accept: vi.fn(), ignore: vi.fn(), refetch: vi.fn(),
}));
vi.mock("@/hooks/useNetwork", () => ({
  useIncomingRequests: () => ({ ...h.s, accept: h.accept, ignore: h.ignore, refetch: h.refetch }),
}));

import { NetworkPopover } from "./NetworkPopover";
import { ConnectionRequestCard } from "./ConnectionRequestCard";
import Network from "@/pages/dashboard/Network";

const request = (id: string, name: string | null, username: string | null, headline: string | null = null) =>
  ({ id, created_at: "2026-10-05T10:00:00Z", sender: { id: `${id}-user`, full_name: name, username, avatar_url: null, headline } });

let root: Root;
const Where = () => <output data-testid="where">{useLocation().pathname}</output>;
function mount(ui: React.ReactNode) {
  const el = document.createElement("div"); document.body.appendChild(el); root = createRoot(el);
  act(() => root.render(<MemoryRouter initialEntries={["/start"]}><Routes><Route path="/start" element={<>{ui}<Where /></>} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>));
}
const body = () => document.body.textContent ?? "";
const all = (sel: string) => Array.from(document.body.querySelectorAll(sel)) as HTMLElement[];
const label = (l: string) => document.body.querySelector(`[aria-label="${l}"]`) as HTMLElement | null;
const click = async (el: Element | null | undefined) => { expect(el, "element to click").toBeTruthy(); await act(async () => (el as HTMLElement).click()); };
const where = () => document.body.querySelector('[data-testid="where"]')?.textContent;

beforeEach(() => {
  vi.clearAllMocks(); document.body.innerHTML = "";
  Object.assign(h.s, { requests: [], total: 0, isLoading: false, isError: false, busy: false });
});

describe("a connection request card", () => {
  const r = request("r1", "Abhishek Kumar Yadav", "algoz", "Founder at AlgoZenith");
  it("shows photo area, name, @username and headline", () => {
    mount(<ConnectionRequestCard request={r} onAccept={vi.fn()} onIgnore={vi.fn()} />);
    expect(body()).toContain("Abhishek Kumar Yadav");
    expect(body()).toContain("@algoz");
    expect(body()).toContain("Founder at AlgoZenith");
  });
  it("the whole identity area is ONE link to the requester's profile - not a search page", () => {
    mount(<ConnectionRequestCard request={r} onAccept={vi.fn()} onIgnore={vi.fn()} />);
    const link = label("Open Abhishek Kumar Yadav's profile")!;
    expect(link.getAttribute("href")).toBe("/dashboard/profile/@algoz");
    expect(link.textContent).toContain("Abhishek Kumar Yadav");
    expect(link.textContent).toContain("@algoz");
    expect(link.querySelector("span, img")).toBeTruthy(); // the avatar sits inside the same link
  });
  it("a requester with no username still opens their profile (by id)", () => {
    mount(<ConnectionRequestCard request={request("r2", "No Handle", null)} onAccept={vi.fn()} onIgnore={vi.fn()} />);
    expect(label("Open No Handle's profile")!.getAttribute("href")).toBe("/dashboard/user/r2-user");
  });
  it("has Ignore and Accept, and each does only its own thing", async () => {
    const onAccept = vi.fn(), onIgnore = vi.fn();
    mount(<ConnectionRequestCard request={r} onAccept={onAccept} onIgnore={onIgnore} />);
    await click(label("Ignore connection request from Abhishek Kumar Yadav"));
    expect(onIgnore).toHaveBeenCalledTimes(1); expect(onAccept).not.toHaveBeenCalled();
    await click(label("Accept connection request from Abhishek Kumar Yadav"));
    expect(onAccept).toHaveBeenCalledTimes(1); expect(onIgnore).toHaveBeenCalledTimes(1);
  });
  it("Accept is the prominent button; Ignore is not styled as destructive", () => {
    mount(<ConnectionRequestCard request={r} onAccept={vi.fn()} onIgnore={vi.fn()} />);
    const accept = label("Accept connection request from Abhishek Kumar Yadav")!;
    const ignore = label("Ignore connection request from Abhishek Kumar Yadav")!;
    expect(accept.className).toContain("bg-primary");
    expect(ignore.className).not.toMatch(/destructive|bg-red/);
  });
  it("both buttons are disabled while an answer is being saved (no double answers)", () => {
    mount(<ConnectionRequestCard request={r} disabled onAccept={vi.fn()} onIgnore={vi.fn()} />);
    expect((label("Accept connection request from Abhishek Kumar Yadav") as HTMLButtonElement).disabled).toBe(true);
    expect((label("Ignore connection request from Abhishek Kumar Yadav") as HTMLButtonElement).disabled).toBe(true);
  });
  it("copes with a requester who has no name yet", () => {
    mount(<ConnectionRequestCard request={request("r3", null, null)} onAccept={vi.fn()} onIgnore={vi.fn()} />);
    expect(body()).toContain("CONTRIVE8 member");
  });
});

describe("the My Network icon and popover", () => {
  const trigger = () => document.body.querySelector('button[aria-label^="My Network"]') as HTMLButtonElement;
  it("shows a badge with the number of pending requests", () => {
    h.s.total = 2; h.s.requests = [request("a", "Ann", "ann"), request("b", "Ben", "ben")];
    mount(<NetworkPopover />);
    expect(trigger().getAttribute("aria-label")).toBe("My Network, 2 pending connection requests");
    expect(trigger().querySelector('[role="status"]')?.textContent).toBe("2");
  });
  it("no badge at all when there is nothing pending", () => {
    mount(<NetworkPopover />);
    expect(trigger().getAttribute("aria-label")).toBe("My Network");
    expect(trigger().querySelector('[role="status"]')).toBeNull();
  });
  it("caps the badge at 99+", () => {
    h.s.total = 140;
    mount(<NetworkPopover />);
    expect(trigger().querySelector('[role="status"]')?.textContent).toBe("99+");
  });
  it("singular wording for one request", () => {
    h.s.total = 1; h.s.requests = [request("a", "Ann", "ann")];
    mount(<NetworkPopover />);
    expect(trigger().getAttribute("aria-label")).toBe("My Network, 1 pending connection request");
  });
  it("opens to 'Connection Requests (N)' with the request cards", async () => {
    h.s.total = 2; h.s.requests = [request("a", "Ann", "ann"), request("b", "Ben", "ben")];
    mount(<NetworkPopover />);
    await click(trigger());
    expect(body()).toContain("Connection Requests (2)");
    expect(body()).toContain("Ann"); expect(body()).toContain("Ben");
  });
  it("empty: 'No new connection requests' with the invitation", async () => {
    mount(<NetworkPopover />);
    await click(trigger());
    expect(body()).toContain("No new connection requests");
    expect(body()).toContain("Explore CONTRIVE8 and connect with innovators, students, mentors and builders.");
  });
  it("Accept and Ignore act on the right request", async () => {
    h.s.total = 2; h.s.requests = [request("a", "Ann", "ann"), request("b", "Ben", "ben")];
    mount(<NetworkPopover />);
    await click(trigger());
    await click(label("Accept connection request from Ben"));
    expect(h.accept).toHaveBeenCalledWith("b");
    await click(label("Ignore connection request from Ann"));
    expect(h.ignore).toHaveBeenCalledWith("a");
  });
  it("clicking a requester opens their profile and closes the popover", async () => {
    h.s.total = 1; h.s.requests = [request("a", "Ann", "ann")];
    mount(<NetworkPopover />);
    await click(trigger());
    await click(label("Open Ann's profile"));
    expect(where()).toBe("/dashboard/profile/@ann");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });
  it("links to the full My Network page", async () => {
    h.s.total = 9; h.s.requests = [request("a", "Ann", "ann")];
    mount(<NetworkPopover />);
    await click(trigger());
    const link = all("a").find((a) => a.textContent === "See all 9 requests")!;
    expect(link.getAttribute("href")).toBe("/dashboard/network");
  });
  it("shows a retry when requests can't be loaded", async () => {
    h.s.isError = true;
    mount(<NetworkPopover />);
    await click(trigger());
    await click(all("button").find((b) => b.textContent === "Retry"));
    expect(h.refetch).toHaveBeenCalled();
  });
});

describe("the My Network page", () => {
  it("is titled My Network with 'Connection Requests (N)' and the cards", () => {
    h.s.total = 2; h.s.requests = [request("a", "Ann", "ann"), request("b", "Ben", "ben")];
    mount(<Network />);
    expect(body()).toContain("My Network");
    expect(body()).toContain("Connection Requests (2)");
    expect(all('a[aria-label^="Open"]').map((a) => a.getAttribute("href"))).toEqual(["/dashboard/profile/@ann", "/dashboard/profile/@ben"]);
  });
  it("empty state", () => {
    mount(<Network />);
    expect(body()).toContain("No new connection requests");
    expect(body()).toContain("Explore CONTRIVE8 and connect with innovators, students, mentors and builders.");
    expect(all("a").find((a) => a.textContent === "Find people")!.getAttribute("href")).toBe("/dashboard/search");
  });
  it("Accept / Ignore work from the page", async () => {
    h.s.total = 1; h.s.requests = [request("a", "Ann", "ann")];
    mount(<Network />);
    await click(label("Accept connection request from Ann")); expect(h.accept).toHaveBeenCalledWith("a");
    await click(label("Ignore connection request from Ann")); expect(h.ignore).toHaveBeenCalledWith("a");
  });
  it("loading shows skeletons, errors offer a retry", async () => {
    h.s.isLoading = true; mount(<Network />);
    expect(document.body.querySelector('[aria-busy="true"]')).not.toBeNull();
    document.body.innerHTML = ""; h.s.isLoading = false; h.s.isError = true; mount(<Network />);
    await click(all("button").find((b) => b.textContent === "Retry")); expect(h.refetch).toHaveBeenCalled();
  });
  it("says when more requests exist than are shown", () => {
    h.s.total = 80; h.s.requests = [request("a", "Ann", "ann")];
    mount(<Network />);
    expect(body()).toContain("Showing your 1 newest of 80 requests");
  });
  it("has no Follow button anywhere (CONTRIVE8 uses connections only)", () => {
    h.s.total = 1; h.s.requests = [request("a", "Ann", "ann")];
    mount(<Network />);
    expect(body()).not.toMatch(/\bfollow(ing|ers)?\b/i);
  });
});
