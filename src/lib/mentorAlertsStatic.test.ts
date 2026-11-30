/** Guards that the persistent-status and request-alert rules cannot quietly regress. */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { notificationDestination } from "@/lib/notificationRules";

const root = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const sql = read("supabase/migrations/20261119100000_mentor_availability_and_request_alerts.sql");

describe("persistent availability (frontend)", () => {
  it("no settings save sends the status: it only changes through the explicit status function", () => {
    expect(read("src/pages/dashboard/MentorAvailability.tsx")).not.toMatch(/availability: s\.availability/);
    expect(read("src/pages/dashboard/MentorCalendar.tsx")).not.toMatch(/availability: s\.availability/);
  });
  it("no Busy option remains in the UI", () => {
    for (const f of ["src/pages/dashboard/MentorAvailability.tsx", "src/pages/dashboard/MentorCalendar.tsx", "src/components/mentor/AvailabilityStatusCard.tsx"]) expect(read(f)).not.toMatch(/Busy \(still bookable\)/);
  });
  it("the status card is on the profile editor, the calendar and the mentor dashboard", () => {
    for (const f of ["src/pages/dashboard/MentorAvailability.tsx", "src/pages/dashboard/MentorCalendar.tsx", "src/pages/dashboard/MentorDashboard.tsx"]) expect(read(f)).toContain("<AvailabilityStatusCard");
  });
  it("the success message is the one specified", () => {
    expect(read("src/hooks/useMentorPlatform.ts")).toContain("Your availability status has been updated successfully.");
  });
  it("only the explicit mentor action calls the status function: nothing else can set it (no date, login, timer or effect)", () => {
    const hits: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) && /mentor_set_availability_status/.test(read(p)) && !/hooks\/useMentorPlatform\.ts$/.test(p)) hits.push(p); } };
    walk("src");
    expect(hits).toEqual([]);
  });
});

describe("persistent availability (database)", () => {
  it("has no scheduler: no cron, no pg_cron, no date-derived status", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/cron\.schedule|pg_cron|current_date|current_timestamp/i);
  });
  it("closes the direct column write and keeps one explicit function", () => {
    expect(sql).toMatch(/REVOKE UPDATE \(availability\) ON public\.mentors FROM authenticated/);
    expect(sql).toMatch(/FUNCTION public\.mentor_set_availability_status/);
  });
  it("never touches Pitch Studio, CIOS or AI control", () => {
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    expect(code).not.toMatch(/pitch|cios|ai_control|rate_limit/i);
  });
  it("does not disable row-level security or delete notifications", () => {
    expect(sql).not.toMatch(/DISABLE ROW LEVEL SECURITY/i);
    expect(sql).not.toMatch(/DELETE FROM public\.notifications/i);
  });
});

describe("request alerts", () => {
  it("is idempotent per request and created by the database, not the browser", () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_uidx/);
    expect(sql).toMatch(/ON CONFLICT \(user_id, dedupe_key\)/);
    expect(sql).toMatch(/AFTER INSERT ON public\.mentor_sessions/);
  });
  it("a notification's payload cannot be edited by its recipient", () => {
    expect(sql).toMatch(/NEW\.data IS DISTINCT FROM OLD\.data/);
  });
  it("a notification links to Mentees Requests with the request highlighted", () => {
    expect(notificationDestination({ type: "mentor_session_request_received", target_type: "mentor_request", target_id: "11111111-1111-4111-8111-111111111111", actor_id: null })).toEqual({ href: "/dashboard/mentor/requests?request=11111111-1111-4111-8111-111111111111" });
    expect(notificationDestination({ type: "mentor_session_request_received", target_type: "mentor_request", target_id: null, actor_id: null })).toEqual({ href: "/dashboard/mentor/requests" });
  });
  it("the sidebar badge reads the database count and the layout mounts the listener for mentors", () => {
    expect(read("src/components/dashboard/DashboardSidebar.tsx")).toMatch(/useMentorRequestBadge\(role === "mentor"\)/);
    expect(read("src/components/dashboard/DashboardLayout.tsx")).toMatch(/role === "mentor" && <MentorRequestAlerts/);
  });
  it("the requests page marks alerts read on open and highlights a linked request", () => {
    const p = read("src/pages/dashboard/MentorRequests.tsx");
    expect(p).toMatch(/markSeen\(null\)/);
    expect(p).toMatch(/id=\{`request-\$\{s\.id\}`\}/);
  });
});
