// Dark-by-default theme: the pre-paint script, the defaults, and old saved values.
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_APPEARANCE, normalizeAppearance } from "@/lib/settingsRules";

const script = readFileSync(resolve(__dirname, "../../public/theme-init.js"), "utf8");
const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const run = () => new Function(script)();
const root = document.documentElement;

beforeEach(() => { localStorage.clear(); root.className = ""; root.style.colorScheme = ""; });

describe("pre-paint theme script (no flash of light)", () => {
  it("a first-time visitor gets dark", () => { run(); expect(root.classList.contains("dark")).toBe(true); expect(root.classList.contains("light")).toBe(false); expect(root.style.colorScheme).toBe("dark"); });
  it("a saved light choice stays light", () => { localStorage.setItem("contrivers-theme", "light"); run(); expect(root.classList.contains("light")).toBe(true); expect(root.classList.contains("dark")).toBe(false); expect(localStorage.getItem("contrivers-theme")).toBe("light"); });
  it("a saved dark choice stays dark", () => { localStorage.setItem("contrivers-theme", "dark"); run(); expect(root.classList.contains("dark")).toBe(true); });
  it("an old 'system' value becomes dark and is rewritten (the device preference is never read)", () => { localStorage.setItem("contrivers-theme", "system"); run(); expect(root.classList.contains("dark")).toBe(true); expect(localStorage.getItem("contrivers-theme")).toBe("dark"); });
  it("the operating system preference is ignored", () => {
    const original = window.matchMedia; window.matchMedia = ((q: string) => ({ matches: /light/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
    run(); window.matchMedia = original; expect(root.classList.contains("dark")).toBe(true);
  });
  it("still dark when storage is blocked", () => {
    const spy = Object.getOwnPropertyDescriptor(window, "localStorage")!; Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); }, configurable: true });
    try { run(); expect(root.classList.contains("dark")).toBe(true); } finally { Object.defineProperty(window, "localStorage", spy); }
  });
  it("index.html loads the script first, in the head, and starts dark", () => {
    expect(html).toMatch(/<html[^>]*class="dark"/); expect(html.indexOf("/theme-init.js")).toBeGreaterThan(-1); expect(html.indexOf("/theme-init.js")).toBeLessThan(html.indexOf("/src/main.tsx"));
  });
});

describe("defaults", () => {
  it("the default appearance is dark", () => expect(DEFAULT_APPEARANCE.theme).toBe("dark"));
  it("nothing saved reads as dark", () => expect(normalizeAppearance(null).theme).toBe("dark"));
  it("an old saved 'system' reads as dark", () => expect(normalizeAppearance({ theme: "system" }).theme).toBe("dark"));
  it("an explicit light stays light", () => expect(normalizeAppearance({ theme: "light" }).theme).toBe("light"));
  it("the provider is dark by default, ignores the system, and keeps the same storage key", () => {
    const app = readFileSync(resolve(__dirname, "../App.tsx"), "utf8");
    expect(app).toContain('defaultTheme="dark"'); expect(app).toContain("enableSystem={false}"); expect(app).toContain('storageKey="contrivers-theme"');
  });
  it("the migration makes new settings rows dark", () => {
    const m = readFileSync(resolve(__dirname, "../../supabase/migrations/20261125100000_dark_theme_default.sql"), "utf8");
    expect(m).toContain("SET DEFAULT 'dark'");
  });
});
