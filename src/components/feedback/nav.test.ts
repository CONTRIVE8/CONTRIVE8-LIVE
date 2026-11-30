import { describe, expect, it } from "vitest";
import { buildAdminNav } from "@/components/admin/AdminSidebar";

describe("admin navigation", () => {
  const items = (c?: { mentor_applications: number; reports: number; feedback?: number }) => buildAdminNav(c).flatMap((g) => g.items);
  it("has a Feedback Center entry that opens the landing page", () => {
    expect(items().find((i) => i.title === "Feedback Center")?.url).toBe("/admin/feedback");
  });
  it("shows the number of new feedback items as a badge, from real counts", () => {
    expect(items({ mentor_applications: 0, reports: 0, feedback: 7 }).find((i) => i.title === "Feedback Center")?.badge).toBe(7);
    expect(items().find((i) => i.title === "Feedback Center")?.badge).toBe(0);
  });
});
