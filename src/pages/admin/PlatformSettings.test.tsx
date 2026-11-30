/* eslint-disable @typescript-eslint/no-explicit-any */
/** Platform settings: email category switches, master-switch dependency, save payload, delivery status panel. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@/test/dom";

const h = vi.hoisted(() => ({
  settings: { data: undefined as any, isLoading: false, error: null as any, refetch: vi.fn(), isFetching: false },
  overview: { data: undefined as any, isLoading: false, error: null as any },
  mutate: vi.fn(),
}));
vi.mock("@/hooks/useAdmin", () => ({
  usePlatformSettings: () => h.settings,
  useUpdatePlatformSettings: () => ({ mutate: h.mutate, isPending: false }),
  useEmailOverview: () => h.overview,
}));

import PlatformSettings from "./PlatformSettings";

const base = (o: any = {}) => ({ version: 3, registration_enabled: true, email_notifications_enabled: true, email_general_enabled: true, email_mentor_enabled: true, email_learning_enabled: true,
  mentor_applications_enabled: true, public_api_enabled: true, maintenance_mode: false, maintenance_message: null, updated_at: null, updated_by: null, ...o });
const mount = () => render(<MemoryRouter><PlatformSettings /></MemoryRouter>);
const sw = (name: string) => screen.getByRole("switch", { name }) as HTMLElement;
beforeEach(() => {
  h.mutate.mockReset(); h.settings.data = base(); h.settings.error = null; h.settings.isLoading = false;
  h.overview.data = { waiting: 4, last_7_days: { sent: 9, failed: 1 }, last_claim_at: null, last_failure_at: null, last_error: null }; h.overview.isLoading = false; h.overview.error = null;
});
afterEach(cleanup);

describe("PlatformSettings — email", () => {
  it("shows the master switch and the three categories, and explains that marketing mail does not exist", () => {
    mount();
    for (const n of ["All email (master switch)", "General platform email", "Mentor booking and session email", "Learning email"]) expect(sw(n)).toBeTruthy();
    expect(screen.getByText(/Marketing and promotional email is not supported/)).toBeTruthy();
    expect(screen.getByText(/In-app notifications are never affected/)).toBeTruthy();
  });
  it("with the master switch off, categories show as effectively off and say why", () => {
    h.settings.data = base({ email_notifications_enabled: false });
    mount();
    expect(sw("General platform email").getAttribute("data-effective")).toBe("off");
    expect(screen.getAllByText(/Off because the master switch above is off/).length).toBe(3);
  });
  it("turning one category off sends only that change, with the version, after review", async () => {
    mount();
    fireEvent.click(sw("Learning email"));
    expect(screen.getByText("Unsaved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Review and save" }));
    expect(screen.getByText(/Learning email/, { selector: "li" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(h.mutate).toHaveBeenCalled());
    expect(h.mutate.mock.calls[0][0]).toMatchObject({ changes: { email_learning_enabled: false }, version: 3 });
    expect(Object.keys(h.mutate.mock.calls[0][0].changes)).toEqual(["email_learning_enabled"]);
  });
  it("nothing can be saved until something changed; Discard drops the draft", () => {
    mount();
    expect((screen.getByRole("button", { name: "Review and save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(sw("General platform email"));
    expect((screen.getByRole("button", { name: "Review and save" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect((screen.getByRole("button", { name: "Review and save" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("delivery panel is honest when no provider is connected", () => {
    mount();
    const p = screen.getByLabelText("Email delivery status");
    expect(p.textContent).toMatch(/4\s*waiting in the queue/);
    expect(p.textContent).toMatch(/9 sent, 1 failed/);
    expect(p.textContent).toMatch(/No email provider is connected yet/);
  });
  it("delivery panel says when the sender is running", () => {
    h.overview.data = { ...h.overview.data, last_claim_at: "2026-10-25T09:00:00Z" };
    mount();
    expect(screen.getByLabelText("Email delivery status").textContent).toMatch(/sender last checked/);
  });
  it("a load failure shows an error, not the switches", () => {
    h.settings.data = undefined; h.settings.error = new Error("not an admin");
    mount();
    expect(screen.getByText(/not an admin/)).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Learning email" })).toBeNull();
  });
  it("enabling maintenance warns that everyone except admins is locked out of writes before saving", () => {
    mount();
    fireEvent.click(sw("Maintenance mode"));
    fireEvent.click(screen.getByRole("button", { name: "Review and save" }));
    expect(screen.getByText(/will be shown the maintenance page/)).toBeTruthy();
  });
});
