/** The Resume (PDF) field of the Talent form: its states, and that it never offers a URL box. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ status: "idle", error: null as string | null, upload: vi.fn(), remove: vi.fn(), clearError: vi.fn() }));
vi.mock("@/hooks/useResume", () => ({ useResume: () => ({ status: h.status, error: h.error, upload: h.upload, remove: h.remove, clearError: h.clearError, busy: h.status !== "idle" }), openResume: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { ResumeField } from "./ResumeField";

const pdf = () => new File(["%PDF-1.7"], "cv.pdf", { type: "application/pdf" });
const choose = (file: File) => { const i = document.getElementById("resume-file") as HTMLInputElement; Object.defineProperty(i, "files", { value: [file], configurable: true }); act(() => { i.dispatchEvent(new Event("change", { bubbles: true })); }); };
const props = (over = {}) => ({ userId: "u1", hasProfile: true, current: null, staged: null, onStage: vi.fn(), ...over });

beforeEach(() => { vi.clearAllMocks(); h.status = "idle"; h.error = null; h.upload.mockResolvedValue(undefined); h.remove.mockResolvedValue(undefined); });
afterEach(cleanup);

describe("states", () => {
  it("no resume: says so and offers Upload Resume (no Remove)", () => {
    render(<ResumeField {...props()} />);
    expect(screen.getByText("No resume uploaded")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Upload Resume/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });
  it("uploaded: 'Resume uploaded' with View, Replace and Remove, and the file name and size", () => {
    render(<ResumeField {...props({ current: { name: "cv.pdf", size: 204800 } })} />);
    expect(screen.getByText("Resume uploaded")).toBeTruthy();
    expect(screen.getByText(/cv\.pdf · 200 KB/)).toBeTruthy();
    for (const n of [/View Resume/, /Replace/, /Remove/]) expect(screen.getByRole("button", { name: n })).toBeTruthy();
  });
  it("shows Uploading... / Replacing... / Removing... and locks the buttons meanwhile", () => {
    for (const [status, text] of [["uploading", "Uploading..."], ["replacing", "Replacing..."], ["removing", "Removing..."]] as const) {
      cleanup(); h.status = status;
      render(<ResumeField {...props({ current: status === "uploading" ? null : { name: "cv.pdf", size: 10 } })} />);
      expect(screen.getByText(text)).toBeTruthy();
      expect((screen.getByRole("button", { name: /Upload Resume|Replace/ }) as HTMLButtonElement).disabled).toBe(true);
    }
  });
  it("a failed upload shows the reason as an alert", () => {
    h.error = "That PDF is too large. The limit is 10.0 MB.";
    render(<ResumeField {...props()} />);
    expect(screen.getByRole("alert").textContent).toContain("too large");
  });
  it("there is no URL text box - only a file picker that accepts PDF", () => {
    const { container } = render(<ResumeField {...props()} />);
    expect(container.querySelector('input[type="url"], input[type="text"]')).toBeNull();
    expect((container.querySelector('input[type="file"]') as HTMLInputElement).accept).toMatch(/pdf/);
  });
});

describe("choosing a file", () => {
  it("uploads straight away when a Talent profile already exists", async () => {
    render(<ResumeField {...props()} />);
    choose(pdf());
    await waitFor(() => expect(h.upload).toHaveBeenCalledTimes(1));
    expect(h.upload.mock.calls[0][1]).toBe(false);           // first upload, not a replace
  });
  it("counts as a replace when a resume is already there", async () => {
    render(<ResumeField {...props({ current: { name: "old.pdf", size: 1 } })} />);
    choose(pdf());
    await waitFor(() => expect(h.upload).toHaveBeenCalled());
    expect(h.upload.mock.calls[0][1]).toBe(true);
  });
  it("rejects a non-PDF on the spot, without uploading", async () => {
    render(<ResumeField {...props()} />);
    choose(new File(["x"], "me.png", { type: "image/png" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Only PDF/);
    expect(h.upload).not.toHaveBeenCalled();
  });
  it("for a brand-new profile it holds the file and says when it will upload", () => {
    const onStage = vi.fn();
    render(<ResumeField {...props({ hasProfile: false, onStage })} />);
    choose(pdf());
    expect(onStage).toHaveBeenCalledWith(expect.any(File));
    expect(h.upload).not.toHaveBeenCalled();
    cleanup();
    render(<ResumeField {...props({ hasProfile: false, staged: pdf(), onStage })} />);
    expect(screen.getByText(/Uploads when you save your profile/)).toBeTruthy();
  });
  it("Remove on a stored resume calls remove; on a held file it just drops it", async () => {
    render(<ResumeField {...props({ current: { name: "cv.pdf", size: 1 } })} />);
    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));
    await waitFor(() => expect(h.remove).toHaveBeenCalled());
    cleanup();
    const onStage = vi.fn();
    render(<ResumeField {...props({ hasProfile: false, staged: pdf(), onStage })} />);
    fireEvent.click(screen.getByRole("button", { name: /Remove/ }));
    expect(onStage).toHaveBeenCalledWith(null);
    expect(h.remove).toHaveBeenCalledTimes(1);
  });
});
