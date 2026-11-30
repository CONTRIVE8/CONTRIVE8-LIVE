/* eslint-disable @typescript-eslint/no-explicit-any */
/** Choosing "Mentor" during onboarding opens the application form. It never lands on a student dashboard as if registration were done, and never claims mentor access. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({ updateRole: vi.fn(), toast: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ updateRole: h.updateRole, profile: { full_name: "Sam Student" } }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("framer-motion", () => ({ motion: new Proxy({}, { get: (_t, tag: string) => ({ children, ...p }: any) => { const { initial, animate, transition, ...rest } = p; const T = tag as any; return <T {...rest}>{children}</T>; } }) }));

import Onboarding from "./Onboarding";
function Where() { const l = useLocation(); return <div data-testid="where">{l.pathname}</div>; }
const go = (title: string) => {
  render(<MemoryRouter initialEntries={["/onboarding"]}><Routes><Route path="/onboarding" element={<Onboarding />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter>);
  fireEvent.click(screen.getByText(title).closest("button")!);
  fireEvent.click(screen.getByRole("button", { name: /^Continue to/ }));
};

beforeEach(() => { h.updateRole.mockReset(); h.toast.mockReset(); h.updateRole.mockResolvedValue({ error: null }); });
afterEach(cleanup);

describe("onboarding role choice", () => {
  it("Mentor goes to the mentor application form, not Find Mentor and not the student dashboard", async () => {
    go("Mentor");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/dashboard/mentors/apply"));
    expect(h.updateRole).toHaveBeenCalledWith("mentor");   // the context stores the everyday role; the server never grants mentor from this
  });
  it("the button says where Mentor leads", () => {
    render(<MemoryRouter><Onboarding /></MemoryRouter>);
    fireEvent.click(screen.getByText("Mentor").closest("button")!);
    expect(screen.getByRole("button", { name: "Continue to mentor application" })).toBeTruthy();
  });
  it("Student / Innovator still goes to the dashboard", async () => {
    go("Student / Innovator");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/dashboard"));
  });
  it("a failed role save stays on the page with an error", async () => {
    h.updateRole.mockResolvedValue({ error: new Error("x") });
    go("Mentor");
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" })));
    expect(screen.queryByTestId("where")).toBeNull();
  });
});
