import { describe, expect, it } from "vitest";
import { applicationProblem, filterApplications, isInProgress, requesterOf, DOMAINS, EXPERIENCE, type ApplicationRow, type MentorSession } from "./mentorPlatform";

const app = (o: Partial<ApplicationRow> & { id: string }): ApplicationRow => ({
  user_id: "u" + o.id, expertise_areas: ["AI/ML"], years_experience: 5, linkedin_url: null, bio: "bio text", motivation: "why", status: "pending", admin_feedback: null,
  created_at: "2026-10-10T10:00:00Z", reviewed_at: null, profile: { full_name: "Priya Pro", username: "priya", avatar_url: null }, ...o,
});

describe("admin filtering of mentor applications", () => {
  const apps = [
    app({ id: "1" }),
    app({ id: "2", status: "approved", expertise_areas: ["Fundraising"], profile: { full_name: "Rory Raise", username: "rory", avatar_url: null }, created_at: "2026-09-01T10:00:00Z" }),
    app({ id: "3", status: "rejected", motivation: "I teach kubernetes", profile: { full_name: "Kai K", username: "kai", avatar_url: null }, created_at: "2026-10-20T23:00:00Z" }),
  ];
  const none = { q: "", status: "all", domain: "all", from: "", to: "" };
  const ids = (f: Partial<typeof none>) => filterApplications(apps, { ...none, ...f }).map((a) => a.id);
  it("filters by status", () => { expect(ids({ status: "pending" })).toEqual(["1"]); expect(ids({ status: "approved" })).toEqual(["2"]); expect(ids({})).toHaveLength(3); });
  it("filters by domain", () => expect(ids({ domain: "Fundraising" })).toEqual(["2"]));
  it("searches name, username and the applicant's words", () => { expect(ids({ q: "RORY" })).toEqual(["2"]); expect(ids({ q: "@kai".slice(1) })).toEqual(["3"]); expect(ids({ q: "kubernetes" })).toEqual(["3"]); expect(ids({ q: "nobody" })).toEqual([]); });
  it("filters by submission date, inclusive of both ends", () => {
    expect(ids({ from: "2026-10-01" })).toEqual(["1", "3"]);
    expect(ids({ to: "2026-09-30" })).toEqual(["2"]);
    expect(ids({ from: "2026-10-10", to: "2026-10-20" })).toEqual(["1", "3"]);
  });
  it("combines filters", () => expect(ids({ status: "pending", domain: "Fundraising" })).toEqual([]));
});

describe("mentor application form", () => {
  const ok = { bio: "b".repeat(25), motivation: "m".repeat(25), expertise: ["AI/ML"], years: "4", linkedin: "" };
  it("accepts a complete application", () => expect(applicationProblem(ok)).toBeNull());
  it("requires expertise, a real bio and motivation", () => {
    expect(applicationProblem({ ...ok, expertise: [] })).toMatch(/expertise/);
    expect(applicationProblem({ ...ok, bio: "short" })).toMatch(/background/);
    expect(applicationProblem({ ...ok, motivation: "short" })).toMatch(/why/);
  });
  it("checks years and the LinkedIn link", () => {
    expect(applicationProblem({ ...ok, years: "99" })).toMatch(/Years/);
    expect(applicationProblem({ ...ok, linkedin: "javascript:alert(1)" })).toMatch(/https/);
    expect(applicationProblem({ ...ok, linkedin: "https://linkedin.com/in/x" })).toBeNull();
  });
});

describe("sessions", () => {
  it("is 'in progress' only while live or while the join window is open on a confirmed session", () => {
    expect(isInProgress({ status: "live", can_join: true })).toBe(true);
    expect(isInProgress({ status: "confirmed", can_join: true })).toBe(true);
    expect(isInProgress({ status: "confirmed", can_join: false })).toBe(false);
    expect(isInProgress({ status: "requested", can_join: true })).toBe(false); // a request is never in progress
    expect(isInProgress({ status: "completed", can_join: false })).toBe(false);
  });
  it("finds the student among the participants", () => {
    const s = { participants: [{ id: "m", name: "Mentor", role: "host", status: "accepted", admitted: true }, { id: "s", name: "Student", role: "participant", status: "accepted", admitted: false }] } as unknown as MentorSession;
    expect(requesterOf(s)?.id).toBe("s");
    expect(requesterOf({ participants: [] } as unknown as MentorSession)).toBeNull();
  });
});

describe("discovery filter options", () => {
  it("starts with 'all' and lists real domains", () => { expect(DOMAINS[0]).toBe("all"); expect(DOMAINS).toContain("AI/ML"); });
  it("offers an experience step that means 'no filter' first", () => expect(EXPERIENCE[0]).toEqual({ value: "0", label: "Any experience" }));
});
