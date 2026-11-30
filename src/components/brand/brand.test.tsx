import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { cleanup, render, screen } from "@/test/dom";
import { AppLoader } from "@/components/brand/AppLoader";
import { BrandLockup, Contrive8Logo } from "@/components/brand/Contrive8Logo";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Contrive8Logo", () => {
  it("renders the flat SVG mark with a meaningful name", () => {
    render(<Contrive8Logo variant="hero" />);
    const svg = screen.getByTestId("brand-mark");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("CONTRIVE8 logo");
    expect(document.querySelector("img")).toBeNull();
  });
  it("is hidden from assistive tech when decorative", () => {
    render(<Contrive8Logo decorative />);
    const svg = screen.getByTestId("brand-mark");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("role")).toBeNull();
  });
  it("draws no glow, gradient or image", () => {
    render(<Contrive8Logo variant="compact" />);
    expect(screen.queryByTestId("logo-glow")).toBeNull();
    expect(document.querySelector("linearGradient, radialGradient, img")).toBeNull();
  });
  it("drops the brain folds at small sizes", () => {
    const { unmount } = render(<Contrive8Logo variant="full" />);
    const big = document.querySelectorAll("[data-fold]").length;
    unmount();
    render(<Contrive8Logo variant="compact" />);
    expect(big).toBeGreaterThan(0);
    expect(document.querySelectorAll("[data-fold]").length).toBe(0);
  });
  it("gives each instance its own clip and mask ids so two logos never clash", () => {
    render(<><Contrive8Logo /><Contrive8Logo /></>);
    const ids = Array.from(document.querySelectorAll("clipPath, mask")).map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("BrandLockup", () => {
  it("shows logo and name when expanded", () => {
    render(<BrandLockup subtitle="Admin" />);
    expect(screen.getByText("CONTRIVE8")).toBeTruthy();
    expect(screen.getByText("Admin")).toBeTruthy();
  });
  it("shows only the logo when collapsed, name kept for screen readers", () => {
    render(<BrandLockup collapsed />);
    const t = screen.getByText("CONTRIVE8");
    expect(t.className).toContain("sr-only");
    expect(screen.getByTestId("brand-lockup").className).toContain("justify-center");
  });
});

describe("AppLoader", () => {
  it("stays invisible briefly, then fades in, and offers a way out when it takes too long", () => {
    vi.useFakeTimers();
    render(<AppLoader delayMs={200} timeoutMs={1000} />);
    expect(screen.queryByTestId("app-loader-slow")).toBeNull();
    act(() => { vi.advanceTimersByTime(1100); });
    expect(screen.getByTestId("app-loader-slow")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
  });
});
