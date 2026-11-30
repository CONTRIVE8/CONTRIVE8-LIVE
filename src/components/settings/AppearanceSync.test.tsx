import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@/test/dom";
import { AppearanceSync } from "./AppearanceSync";

const h = vi.hoisted(() => ({
  user: null as null | { id: string }, theme: "dark", setTheme: vi.fn(), save: vi.fn(),
  st: { settings: { theme: "dark", accent: "violet", density: "comfortable", animations: true }, saved: false, isLoading: false, isError: false },
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: h.theme, setTheme: h.setTheme }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock("@/hooks/useSettings", () => ({ useAppearanceSettings: () => ({ ...h.st, save: h.save }) }));
vi.mock("@/lib/appearance", () => ({ applyAppearance: vi.fn(), cacheAppearance: vi.fn() }));

beforeEach(() => { vi.clearAllMocks(); h.user = null; h.theme = "dark"; h.st = { settings: { theme: "dark", accent: "violet", density: "comfortable", animations: true }, saved: false, isLoading: false, isError: false }; });

describe("AppearanceSync", () => {
  it("does nothing for a guest (the browser keeps the choice)", () => { render(<AppearanceSync />); expect(h.save).not.toHaveBeenCalled(); expect(h.setTheme).not.toHaveBeenCalled(); });
  it("a signed-in person with nothing saved gets dark saved once", () => {
    h.user = { id: "u1" }; const { rerender } = render(<AppearanceSync />); rerender(<AppearanceSync />);
    expect(h.save).toHaveBeenCalledTimes(1); expect(h.save).toHaveBeenCalledWith({ theme: "dark" });
  });
  it("a guest's light choice is kept when they sign up (saved as light, not reset)", () => {
    h.user = { id: "u1" }; h.theme = "light"; render(<AppearanceSync />); expect(h.save).toHaveBeenCalledWith({ theme: "light" });
  });
  it("a saved light theme is applied after sign-in on a dark device", () => {
    h.user = { id: "u1" }; h.st = { ...h.st, saved: true, settings: { ...h.st.settings, theme: "light" } }; render(<AppearanceSync />);
    expect(h.setTheme).toHaveBeenCalledWith("light"); expect(h.save).not.toHaveBeenCalled();
  });
  it("after it is applied, a toggle is saved", () => {
    h.user = { id: "u1" }; h.theme = "light"; h.st = { ...h.st, saved: true, settings: { ...h.st.settings, theme: "light" } };
    const { rerender } = render(<AppearanceSync />);        // in step: just marks the person as synced
    expect(h.save).not.toHaveBeenCalled();
    h.theme = "dark"; rerender(<AppearanceSync />);          // the person toggled to dark
    expect(h.save).toHaveBeenCalledWith({ theme: "dark" });
  });
  it("does not write while the saved settings are still loading", () => {
    h.user = { id: "u1" }; h.st = { ...h.st, isLoading: true }; render(<AppearanceSync />); expect(h.save).not.toHaveBeenCalled();
  });
});
