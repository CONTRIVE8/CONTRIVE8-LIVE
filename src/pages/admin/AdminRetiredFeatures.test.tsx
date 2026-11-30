/* eslint-disable @typescript-eslint/no-explicit-any */
/** Jobs, Startups and Investor matching are gone from the admin: navigation, routes, Overview, Analytics, Match Engine. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  overview: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  analytics: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  funnel: { data: undefined as any, isLoading: false, isFetching: false, error: null as any, refetch: vi.fn() },
  activity: { data: { rows: [], total: 0 }, isLoading: false, error: null as any, refetch: vi.fn() },
  ai: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn() },
  save: { mutate: vi.fn(), isPending: false },
  invoke: vi.fn(),
  analyticsArgs: [] as any[],
  funnelArgs: [] as any[],
  tables: [] as string[],
  inFilters: [] as any[],
}));

vi.mock("@/hooks/useAdmin", () => ({
  useOverview: () => h.overview,
  useAnalytics: (...a: any[]) => { h.analyticsArgs.push(a); return h.analytics; },
  useFunnel: (...a: any[]) => { h.funnelArgs.push(a); return h.funnel; },
  useActivity: () => h.activity,
  useAdminAiSettings: () => h.ai,
  useUpdateAiSettings: () => h.save,
  usePersonNames: () => ({ data: new Map() }),
  usePendingCounts: () => ({ data: { mentor_applications: 2, reports: 1, feedback: 0, hackathons: 0 } }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string): any => {
    const c: any = { select: () => c, order: () => c, limit: () => Promise.resolve({ data: [], error: null }), in: (col: string, vals: string[]) => { h.inFilters.push({ table, col, vals }); return c; }, then: (r: any) => r({ count: 0, data: [], error: null }) };
    h.tables.push(table);
    return c;
  };
  return { supabase: { from: chain, functions: { invoke: (...a: any[]) => h.invoke(...a) } } };
});
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { full_name: "Ada Admin", avatar_url: null }, signOut: vi.fn() }) }));
vi.mock("@/components/admin/WeightSliders", () => ({ WeightSliders: ({ weights }: any) => <div data-testid="weights">{Object.keys(weights).join(",")}</div> }));
vi.mock("@/components/ui/slider", () => ({ Slider: (p: any) => <input aria-label={p["aria-label"]} type="range" value={p.value[0]} onChange={(e) => p.onValueChange([Number(e.target.value)])} /> }));
vi.mock("recharts", () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  const Line = ({ dataKey, name }: any) => <i data-testid="series" data-key={dataKey}>{name}</i>;
  const Nothing = () => null;
  return { ResponsiveContainer: Pass, LineChart: Pass, AreaChart: Pass, PieChart: Pass, BarChart: Pass, Pie: Pass, Line, Area: Line, Bar: Line, Cell: Nothing, CartesianGrid: Nothing, XAxis: Nothing, YAxis: Nothing, Tooltip: Nothing, Legend: Nothing };
});

import { buildAdminNav, AdminSidebar } from "@/components/admin/AdminSidebar";
import { SidebarProvider } from "@/components/ui/sidebar";
import AdminOverview from "./AdminOverview";
import AdminAnalytics from "./AdminAnalytics";

const RETIRED = /startup|job|investor|funding|growth|funded/i;
const wrap = (ui: any) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  h.analyticsArgs.length = 0; h.funnelArgs.length = 0; h.tables.length = 0; h.inFilters.length = 0; h.invoke.mockReset(); h.save.mutate.mockReset();
  h.overview.data = { generated_at: "2026-10-24T10:00:00Z", total_users: 120, new_users_7d: 9, verified_mentors: 14, pending_mentor_applications: 3, pending_reports: 2, published_learning: 31, open_hackathons: 5, suspended_accounts: 1 };
  h.analytics.data = {
    from: "2026-10-01", to: "2026-10-02", generated_at: "x", points: [{ day: "2026-10-01", users: 2, ideas: 1 }, { day: "2026-10-02", users: 1, ideas: 0 }],
    totals_in_range: { users: 3, ideas: 1 }, totals_all_time: { users: 120, ideas: 40 }, earliest_record: { users: "2026-01-01T00:00:00Z", ideas: "2026-01-02T00:00:00Z" }, users_by_role: { student: 100, mentor: 14 },
  };
  h.funnel.data = { from: null, to: null, generated_at: "x", stages: [
    { key: "members", label: "Members joined", count: 120, rule: "Every account created in the range" }, { key: "authors", label: "Members who shared an idea", count: 30, rule: "r" },
    { key: "ideas", label: "Ideas created", count: 40, rule: "r" }, { key: "published", label: "Ideas published", count: 35, rule: "r" }, { key: "voted", label: "Ideas with votes", count: 20, rule: "r" }],
    rates: { published_of_ideas: 0.875, voted_of_ideas: 0.5 } };
  h.ai.data = { id: "1", validation_weights: {}, modules_enabled: {}, match_weights: { mentor: { skill: 50, domain: 30, experience: 20 }, investor: { industry: 50, stage: 30, funding: 20 }, idea: { similarity_threshold: 75 } }, updated_at: null, updated_by: null };
});
afterEach(cleanup);

describe("admin navigation", () => {
  const titles = () => buildAdminNav({ mentor_applications: 1, reports: 1 }).flatMap((g) => g.items.map((i) => i.title));
  it("no longer offers Startups, Jobs, User Dashboard or Notifications", () => {
    const t = titles();
    for (const gone of ["Startups", "Jobs", "User Dashboard", "Notifications"]) expect(t).not.toContain(gone);
    expect(buildAdminNav().flatMap((g) => g.items.map((i) => i.url))).not.toEqual(expect.arrayContaining(["/admin/startups"]));
  });
  it("keeps every other admin screen, with Overview first", () => {
    const t = titles();
    expect(t[0]).toBe("Overview");
    for (const keep of ["User Management", "Mentor Approvals", "Feedback Center", "Talents", "Hackathons", "HackRadar Ingestion", "Learning", "Fraud & Quality", "Activity Log",
      "Analytics", "AI Control", "Match Engine", "Broadcast", "Settings"]) expect(t).toContain(keep);
  });
  it("the rendered sidebar has no link back to the user dashboard or notifications, but keeps the account block and logout", () => {
    const { container } = wrap(<SidebarProvider><AdminSidebar /></SidebarProvider>);
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).not.toContain("/dashboard");
    expect(hrefs).not.toContain("/dashboard/notifications");
    expect(hrefs.filter((x) => x === "/admin")).toHaveLength(1);
    expect(screen.getByText("Ada Admin")).toBeTruthy();
    expect(container.textContent).not.toMatch(/Startups|Jobs|User Dashboard/);
  });
});

describe("deprecated routes", () => {
  const app = readFileSync("src/App.tsx", "utf8");
  it("the old management pages are deleted and not imported", () => {
    expect(existsSync("src/pages/admin/StartupManagement.tsx")).toBe(false);
    expect(existsSync("src/pages/admin/JobManagement.tsx")).toBe(false);
    expect(app).not.toMatch(/StartupManagement|JobManagement/);
  });
  it("opening /admin/startups or /admin/jobs just redirects to the Overview", () => {
    const adminBlock = app.slice(app.indexOf('path="/admin"'));
    expect(adminBlock).toMatch(/path="startups" element=\{<Navigate to="\/admin" replace \/>\}/);
    expect(adminBlock).toMatch(/path="jobs" element=\{<Navigate to="\/admin" replace \/>\}/);
  });
});

describe("Overview", () => {
  it("shows exactly the supported numbers, from the database values", () => {
    wrap(<AdminOverview />);
    for (const label of ["Total users", "Joined in the last 7 days", "Verified mentors", "Suspended accounts", "Open hackathons", "Published learning", "Mentor applications waiting", "Reports waiting for review"]) expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByText("120")).toBeTruthy();
    expect(screen.getByText("14")).toBeTruthy();
    expect(screen.getByText("31")).toBeTruthy();
  });
  it("has no startup or job tile and no stray empty cards", () => {
    const { container } = wrap(<AdminOverview />);
    expect(container.textContent).not.toMatch(RETIRED);
    const tiles = container.querySelectorAll('section[aria-label="Platform totals"] > *');
    expect(tiles).toHaveLength(6);
  });
});

describe("Platform Analytics", () => {
  it("shows New users and New ideas only", () => {
    const { container } = wrap(<AdminAnalytics />);
    expect(screen.getByText("New users")).toBeTruthy();
    expect(screen.getByText("New ideas")).toBeTruthy();
    expect(container.textContent).not.toMatch(RETIRED);
    expect(screen.getAllByTestId("series").map((e) => e.getAttribute("data-key")).sort()).toEqual(["ideas", "users"]);
  });
  it("has working Last 7 / 30 / 90 day shortcuts that ask for exactly that range", () => {
    wrap(<AdminAnalytics />);
    const today = new Date(); const day = (n: number) => { const d = new Date(today); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    for (const n of [7, 90, 30]) {
      fireEvent.click(screen.getByRole("button", { name: `Last ${n} days` }));
      const last = h.analyticsArgs[h.analyticsArgs.length - 1];
      const span = Math.round((new Date(last[1]).getTime() - new Date(last[0]).getTime()) / 86400000) + 1;
      expect(span).toBe(n);
      expect(day(0).slice(0, 4)).toBe(last[1].slice(0, 4));
    }
  });
  it("shows the empty state (not a flat zero chart) when nothing was created", () => {
    h.analytics.data = { ...h.analytics.data, totals_in_range: { users: 0, ideas: 0 } };
    wrap(<AdminAnalytics />);
    expect(screen.getByText("Nothing was created in this range")).toBeTruthy();
  });
});

describe("Match Engine", () => {
  // The screen itself is exercised in MatchEngineControl.test.tsx; here we only guard that the retired investor kind stays gone.
  const page = readFileSync("src/pages/admin/MatchEngineControl.tsx", "utf8");
  it("offers mentor and idea matching only", () => {
    expect(page).not.toMatch(/investor/i);
    expect(page).toMatch(/Mentor matching/); expect(page).toMatch(/Idea matching/);
  });
  it("only reads stored mentor / idea matches, so old investor rows never show", () => {
    expect(page).toMatch(/\.in\("target_type", \["mentor", "idea"\]\)/);
  });
  it("publishes mentor and idea settings only (no investor weights are ever sent)", () => {
    expect(readFileSync("src/lib/adminApi.ts", "utf8")).toMatch(/MatchConfig \{ mentor: Record<MentorCriterion, number>; idea: \{ similarity_threshold: number \} \}/);
  });
});

describe("source audit", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  it("the admin API client and hooks have no startup / job calls left", () => {
    const api = read("src/lib/adminApi.ts") + read("src/hooks/useAdmin.ts");
    expect(api).not.toMatch(/admin_set_startup|admin_set_job|admin_delete_job|setStartup|setJobActive|deleteJob|useDeleteJob|useSetStartup|useSetJob/);
  });
  it("the match-engine function no longer computes investor matches", () => {
    const fn = read("supabase/functions/match-engine/index.ts");
    expect(fn).not.toMatch(/from\("investors"\)|upsertMatch\([^)]*"investor"/);
    expect(fn).toMatch(/Unsupported match type/);
  });
});
