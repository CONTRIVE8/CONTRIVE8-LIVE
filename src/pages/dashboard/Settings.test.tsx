/** Settings: every switch saves for real, the delete flow needs DELETE, and nothing is a fake "Saved!" any more. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { render, screen, cleanup, waitFor } from "@/test/dom";
import { DEFAULT_APPEARANCE, DEFAULT_NOTIFICATION_PREFS, DEFAULT_PRIVACY } from "@/lib/settingsRules";

const h = vi.hoisted(() => ({
  saveN: vi.fn(), saveP: vi.fn(), saveA: vi.fn(), deleteAccount: vi.fn(), changePassword: vi.fn(), changeEmail: vi.fn(), navigate: vi.fn(), toast: vi.fn(), updateProfile: vi.fn(),
  status: { email: "idle", password: "idle", remove: "idle" } as Record<string, string>,
  profileVisibility: "public",
}));
vi.mock("react-router-dom", async (orig) => ({ ...(await orig<typeof import("react-router-dom")>()), useNavigate: () => h.navigate }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "light", setTheme: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ profile: { profile_visibility: h.profileVisibility }, updateProfile: h.updateProfile, user: { id: "me" } }) }));
const settingsShape = (settings: object, save: unknown) => ({ settings, saved: true, save, saving: false, justSaved: false, isLoading: false, isError: false, retry: vi.fn() });
vi.mock("@/hooks/useSettings", () => ({
  useNotificationPrefs: () => settingsShape(DEFAULT_NOTIFICATION_PREFS, h.saveN),
  usePrivacySettings: () => settingsShape(DEFAULT_PRIVACY, h.saveP),
  useAppearanceSettings: () => settingsShape(DEFAULT_APPEARANCE, h.saveA),
}));
vi.mock("@/hooks/useAccount", () => ({
  useAccountActions: () => ({ status: h.status, needsPassword: true, currentEmail: "me@x.io", changeEmail: h.changeEmail, changePassword: h.changePassword, deleteAccount: h.deleteAccount }),
}));

import { NotificationsSection } from "@/components/settings/NotificationsSection";
import { PrivacySection } from "@/components/settings/PrivacySection";
import { AppearanceSection } from "@/components/settings/AppearanceSection";
import { AccountSection } from "@/components/settings/AccountSection";

const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const typeInto = (el: HTMLInputElement, v: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const body = () => document.body.textContent ?? "";

beforeEach(() => { vi.clearAllMocks(); h.status = { email: "idle", password: "idle", remove: "idle" }; h.profileVisibility = "public"; h.deleteAccount.mockResolvedValue({ ok: true, message: "" }); h.updateProfile.mockResolvedValue({ error: null }); });
afterEach(cleanup);

describe("notification preferences", () => {
  it("shows the five groups the product asked for", () => {
    render(<NotificationsSection />);
    for (const t of ["Connections", "Social", "Messages", "SeedShorts", "Innovation"]) expect(body()).toContain(t);
    for (const t of ["Connection requests", "Likes", "Reposts", "Mentions", "New messages", "HackRadar"]) expect(body()).toContain(t);
  });
  it("flipping a switch saves THAT preference", async () => {
    render(<NotificationsSection />);
    await click(screen.getByLabelText(/^Likes/));
    expect(h.saveN).toHaveBeenCalledWith({ post_likes: false });
  });
});
describe("privacy", () => {
  it("'Allow reposts' saves", async () => {
    render(<PrivacySection />);
    await click(screen.getByLabelText(/Allow reposts/));
    expect(h.saveP).toHaveBeenCalledWith({ allow_reposts: false });
  });
  it("each activity switch saves its own setting", async () => {
    render(<PrivacySection />);
    await click(screen.getByLabelText(/Show my connections/));
    await click(screen.getByLabelText(/Show mutual connections/));
    await click(screen.getByLabelText(/Show online status/));
    expect(h.saveP.mock.calls.map((c) => c[0])).toEqual([{ show_connections: false }, { show_mutual_connections: false }, { show_online_status: false }]);
  });
  it("lists the three profile-visibility wordings and the current choice", () => {
    h.profileVisibility = "only_me";
    render(<PrivacySection />);
    expect(screen.getByLabelText(/See my profile/).textContent).toContain("Only me");
    for (const t of ["Send me connection requests", "Message me", "Default post visibility"]) expect(body()).toContain(t);
  });
});
describe("appearance", () => {
  it("picking an accent saves it, and so do density and animations", async () => {
    render(<AppearanceSection />);
    await click(screen.getByRole("radio", { name: "Moss" }));
    await click(screen.getByRole("radio", { name: /compact/i }));
    await click(screen.getByLabelText(/Animations/));
    expect(h.saveA.mock.calls.map((c) => c[0])).toEqual([{ accent: "emerald" }, { density: "compact" }, { animations: false }]);
  });
  it("choosing a theme saves it", async () => {
    render(<AppearanceSection />);
    await click(screen.getByRole("radio", { name: /Dark/ }));
    expect(h.saveA).toHaveBeenCalledWith({ theme: "dark" });
  });
});
describe("account", () => {
  const wrap = () => render(<MemoryRouter><AccountSection /></MemoryRouter>);
  it("change password sends what was typed to the real action and shows the answer", async () => {
    wrap();
    h.changePassword.mockResolvedValue({ ok: false, message: "Your current password is incorrect." });
    const q = (id: string) => document.getElementById(id) as HTMLInputElement;
    await typeInto(q("pw-current"), "old-pass1"); await typeInto(q("pw-new"), "new-pass-12"); await typeInto(q("pw-confirm"), "new-pass-12");
    await click(screen.getByRole("button", { name: /Update password/ }));
    expect(h.changePassword).toHaveBeenCalledWith({ current: "old-pass1", next: "new-pass-12", confirm: "new-pass-12" });
    await waitFor(() => expect(body()).toContain("Your current password is incorrect."));
  });
  it("change email sends the new address (and the password) to the real action", async () => {
    wrap();
    h.changeEmail.mockResolvedValue({ ok: true, message: "Check your inbox." });
    const q = (id: string) => document.getElementById(id) as HTMLInputElement;
    await typeInto(q("email-new"), "new@x.io"); await typeInto(q("email-confirm"), "new@x.io"); await typeInto(q("email-password"), "pw-secret");
    await click(screen.getByRole("button", { name: /Change email/ }));
    expect(h.changeEmail).toHaveBeenCalledWith({ newEmail: "new@x.io", confirmEmail: "new@x.io", password: "pw-secret" });
    await waitFor(() => expect(body()).toContain("Check your inbox."));
  });
  it("Delete account: the confirm button stays off until DELETE is typed, then deletes and leaves", async () => {
    wrap();
    await click(screen.getByRole("button", { name: /^Delete account$/ }));
    const confirm = () => screen.getByRole("button", { name: /Delete my account/ }) as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    await typeInto(screen.getByLabelText(/to confirm/) as HTMLInputElement, "delete");
    expect(confirm().disabled).toBe(true);
    await typeInto(screen.getByLabelText(/to confirm/) as HTMLInputElement, "DELETE");
    expect(confirm().disabled).toBe(false);
    await click(confirm());
    expect(h.deleteAccount).toHaveBeenCalledWith("DELETE");
    await waitFor(() => expect(h.navigate).toHaveBeenCalledWith("/", { replace: true }));
  });
  it("if deleting fails, the reason is shown and nobody is sent away", async () => {
    h.deleteAccount.mockResolvedValue({ ok: false, message: "We couldn't delete your account. Please try again." });
    wrap();
    await click(screen.getByRole("button", { name: /^Delete account$/ }));
    await typeInto(screen.getByLabelText(/to confirm/) as HTMLInputElement, "DELETE");
    await click(screen.getByRole("button", { name: /Delete my account/ }));
    await waitFor(() => expect(body()).toContain("We couldn't delete your account"));
    expect(h.navigate).not.toHaveBeenCalled();
  });
});
