/** The learner's report dialog: six categories, "other" needs an explanation, nothing is sent until valid. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, render, screen, fireEvent } from "@/test/dom";
import type { LearningDetail } from "@/hooks/useLearning";

const h = vi.hoisted(() => ({ report: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/components/connections/ConnectButton", () => ({ ConnectButton: () => null }));
vi.mock("@/components/learning/ShareLearningDialog", () => ({ ShareLearningDialog: () => null }));
vi.mock("@/hooks/useLearning", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useLearning")>()),
  useReportLearning: () => ({ mutate: (v: unknown) => h.report(v), isPending: false }),
  useToggleLearningLike: () => ({ mutate: vi.fn(), isPending: false }),
  useToggleSave: () => ({ mutate: vi.fn(), isPending: false }),
}));
import { ActionBar } from "./ActionBar";

const item = { id: "c1", title: "T", status: "published", is_owner: false, likes: 0, my: null, creator: null } as unknown as LearningDetail;
afterEach(() => { cleanup(); h.report.mockReset(); });

describe("report dialog", () => {
  it("offers the six categories and sends a plain category without an explanation", () => {
    render(<MemoryRouter><ActionBar item={item} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /Report/ }));
    for (const label of ["Inappropriate or offensive", "Misleading or false information", "Spam or promotional abuse", "Copyright or intellectual property", "Harmful or unsafe", "Other"]) {
      expect(document.body.textContent).toContain(label);
    }
    fireEvent.click(screen.getByLabelText(/Spam or promotional abuse/));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(h.report).toHaveBeenCalledWith({ reason: "spam", description: "" });
  });

  it("'Other' stays disabled until the problem is explained", () => {
    render(<MemoryRouter><ActionBar item={item} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: /Report/ }));
    fireEvent.click(screen.getByLabelText(/Other/));
    const send = screen.getByRole("button", { name: "Send report" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Explain the problem"), { target: { value: "The quiz answers are shown in the video" } });
    expect((screen.getByRole("button", { name: "Send report" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("owners and unpublished content have no report button", () => {
    render(<MemoryRouter><ActionBar item={{ ...item, is_owner: true } as LearningDetail} /></MemoryRouter>);
    expect(screen.queryByRole("button", { name: /Report/ })).toBeNull();
    cleanup();
    render(<MemoryRouter><ActionBar item={{ ...item, status: "draft" } as LearningDetail} /></MemoryRouter>);
    expect(screen.queryByRole("button", { name: /Report/ })).toBeNull();
  });
});
