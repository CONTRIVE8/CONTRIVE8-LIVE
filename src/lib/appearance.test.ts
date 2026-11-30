import { describe, it, expect, beforeEach } from "vitest";
import { applyAppearance, bootAppearance, cacheAppearance, readCachedAppearance } from "./appearance";

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-animations");
});

describe("applyAppearance", () => {
  it("a coloured accent sets the primary colour; the default violet removes the override", () => {
    const root = document.documentElement;
    applyAppearance({ theme: "light", accent: "emerald", density: "comfortable", animations: true });
    expect(root.style.getPropertyValue("--primary")).toBe("120 42% 30%");
    expect(root.style.getPropertyValue("--gradient-accent")).toContain("hsl(120");
    applyAppearance({ theme: "light", accent: "violet", density: "comfortable", animations: true });
    expect(root.style.getPropertyValue("--primary")).toBe("");
  });
  it("density and animations are exposed as attributes, with the CSS that acts on them installed once", () => {
    applyAppearance({ theme: "light", accent: "violet", density: "compact", animations: false });
    applyAppearance({ theme: "light", accent: "violet", density: "compact", animations: false });
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(document.documentElement.dataset.animations).toBe("off");
    const css = document.getElementById("contriver-appearance-style")!.textContent!;
    expect(css).toContain('[data-density="compact"]');
    expect(css).toContain('[data-animations="off"]');
    expect(document.querySelectorAll("#contriver-appearance-style")).toHaveLength(1);
  });
});
describe("startup", () => {
  it("applies what the device remembers before the database answers", () => {
    cacheAppearance({ theme: "dark", accent: "rose", density: "compact", animations: false });
    bootAppearance();
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("8 42% 30%");
    expect(document.documentElement.dataset.density).toBe("compact");
  });
  it("an empty or corrupt cache means defaults, never a crash", () => {
    localStorage.setItem("contriver-appearance", "{not json");
    expect(readCachedAppearance()).toEqual({ theme: "dark", accent: "violet", density: "comfortable", animations: true });
  });
});
