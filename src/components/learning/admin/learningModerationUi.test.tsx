/** Learning moderation screens: the report queue and the decision dialog (mandatory reasons, report linkage). */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, fireEvent, within } from "@/test/dom";

const h = vi.hoisted(() => ({
  reports: [] as unknown[],
  moderate: vi.fn(),
  isPending: false,
}));

vi.mock("@/hooks/useLearning", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useLearning")>()),
  useLearningReports: () => ({ isLoading: false, isError: false, error: null, refetch: vi.fn(), data: { counts: {}, total: h.reports.length, items: h.reports } }),
  useModerate: () => ({ mutate: (v: unknown, o?: { onSuccess?: () => void }) => { h.moderate(v); o?.onSuccess?.(); }, isPending: h.isPending }),
}));
vi.mock("@/components/profile/PersonLink", () => ({ PersonLink: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));

import { ReportsTab } from "./ReportsTab";
import { ModerationDialog } from "./ModerationDialog";

const person = (n: string) => ({ id: n, full_name: n, username: n, avatar_url: null });
const report = (o: Record<string, unknown> = {}) => ({
  id: "r1", reason: "misleading", description: "Step 3 is wrong", status: "pending", resolution: null, created_at: new Date().toISOString(), resolved_at: null,
  reporter: person("Riya"), other_reports: 2,
  content: { id: "c1", title: "Intro to SQL", type: "article", status: "published", moderation_status: "none", changes_completed_at: null, creator: person("Mentor Max") },
  ...o,
});

beforeEach(() => { h.reports = [report()]; h.moderate.mockReset(); h.isPending = false; });
afterEach(cleanup);

describe("ReportsTab", () => {
  const view = () => render(<MemoryRouter><ReportsTab /></MemoryRouter>);

  it("lists the report with category, explanation, reporter, mentor and other-report count", () => {
    view();
    const t = document.body.textContent ?? "";
    expect(t).toContain("Intro to SQL");
    expect(t).toContain("Misleading or false information");
    expect(t).toContain("Step 3 is wrong");
    expect(t).toContain("Riya");
    expect(t).toContain("Mentor Max");
    expect(t).toContain("+ 2 other reports");
    expect(screen.getByRole("link", { name: "Review content" }).getAttribute("href")).toBe("/admin/learning/review/c1");
  });

  it("dismissing needs no reason and sends the report id", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss report" }));
    expect(h.moderate).toHaveBeenCalledWith({ id: "c1", action: "dismiss_report", reason: undefined, report: "r1" });
  });

  it("requesting changes is blocked until an explanation is written", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    const dialog = screen.getByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Request changes" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("What needs to be corrected"), { target: { value: "too short" } });
    expect((within(dialog).getByRole("button", { name: "Request changes" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("What needs to be corrected"), { target: { value: "Step 3 uses the wrong command" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Request changes" }));
    expect(h.moderate).toHaveBeenCalledWith({ id: "c1", action: "request_changes", reason: "Step 3 uses the wrong command", report: "r1" });
  });

  it("rejecting needs a reason", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    const dialog = screen.getByRole("dialog");
    expect((within(dialog).getByRole("button", { name: "Reject" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText("Reason for the mentor"), { target: { value: "Plagiarised material" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(h.moderate).toHaveBeenCalledWith({ id: "c1", action: "reject", reason: "Plagiarised material", report: "r1" });
  });

  it("offers no decisions for a closed report, and none that contradict an existing restriction", () => {
    h.reports = [report({ status: "dismissed" }), report({ id: "r2", content: { ...(report().content as object), status: "unpublished", moderation_status: "hidden" } })];
    view();
    expect(screen.queryByRole("button", { name: "Request changes" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Dismiss" }).length).toBe(1);
  });

  it("shows the mentor's 'changes are done' marker", () => {
    h.reports = [report({ status: "reviewed", content: { ...(report().content as object), moderation_status: "changes_requested", changes_completed_at: new Date().toISOString() } })];
    view();
    expect(document.body.textContent).toContain("Mentor says changes are done");
    expect(screen.getByRole("button", { name: "Close case" })).toBeTruthy();
  });
});

describe("ModerationDialog", () => {
  it("restore needs no reason and says what happens", () => {
    render(<ModerationDialog open onOpenChange={() => {}} item={{ id: "c9", title: "Hidden thing" }} action="restore" />);
    expect(document.body.textContent).toContain("rejected content returns as unpublished");
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(h.moderate).toHaveBeenCalledWith({ id: "c9", action: "restore", reason: undefined, report: null });
  });
});
