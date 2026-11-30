/**
 * The brand colour must stay readable (WCAG AA, 4.5:1) in BOTH themes. This reads the real colour values out of
 * src/index.css and does the maths, so a future tweak to a colour that breaks contrast fails here, naming the pair.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync("src/index.css", "utf8").replace(/\r\n/g, "\n");
function block(selector: string): string {
  const i = css.indexOf(selector + " {"); if (i < 0) throw new Error(`no ${selector} block`);
  return css.slice(i, css.indexOf("\n  }", i));
}
const token = (blk: string, name: string): [number, number, number] => {
  const m = blk.match(new RegExp(`--${name}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
  if (!m) throw new Error(`token --${name} not found`); return [Number(m[1]), Number(m[2]), Number(m[3])];
};
function rgb([h, s, l]: [number, number, number]): [number, number, number] {
  s /= 100; l /= 100; const a = s * Math.min(l, 1 - l); const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
const lum = (c: [number, number, number]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const ratio = (a: [number, number, number], b: [number, number, number]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const light = block(":root"), dark = block(".dark");
const px = (blk: string, n: string) => rgb(token(blk, n));

describe("brand colour contrast (needs 4.5:1)", () => {
  it("LIGHT: white text on the primary button", () => expect(ratio(px(light, "primary-foreground"), px(light, "primary"))).toBeGreaterThanOrEqual(4.5));
  it("LIGHT: primary-coloured text on the page background", () => expect(ratio(px(light, "primary"), px(light, "background"))).toBeGreaterThanOrEqual(4.5));
  it("LIGHT: primary-coloured text on a card", () => expect(ratio(px(light, "primary"), px(light, "card"))).toBeGreaterThanOrEqual(4.5));
  it("DARK: white text on the primary button", () => expect(ratio(px(dark, "primary-foreground"), px(dark, "primary"))).toBeGreaterThanOrEqual(4.5));
  it("DARK: primary-coloured TEXT (its own lighter shade) on the page background", () => expect(ratio(px(dark, "primary-text"), px(dark, "background"))).toBeGreaterThanOrEqual(4.5));
  it("DARK: primary-coloured TEXT on a card", () => expect(ratio(px(dark, "primary-text"), px(dark, "card"))).toBeGreaterThanOrEqual(4.5));
  it("DARK: text-primary actually uses that lighter shade (and its hover/group-hover forms)", () => {
    expect(css).toMatch(/\.dark \.text-primary,[\s\S]*?\{\s*color: hsl\(var\(--primary-text\)\);/);
    expect(css).toContain(".dark .hover\\:text-primary:hover");
    expect(css).toContain(".dark .group:hover .group-hover\\:text-primary");
  });
  // Secondary text (usernames, headlines, "+15%") is small, so it needs the full 4.5:1 on every surface it sits on.
  it("LIGHT: muted text on the page background, a card, and the pale tint of a translucent card", () => {
    const m = px(light, "muted-foreground");
    expect(ratio(m, px(light, "background"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(m, px(light, "card"))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(m, [246, 246, 249])).toBeGreaterThanOrEqual(4.5); // card at 60% over the page: what a real screen shows
    expect(ratio(m, px(light, "muted"))).toBeGreaterThanOrEqual(4.5);
  });
  it("DARK: muted text on the page background, a card and the muted surface", () => {
    const m = px(dark, "muted-foreground");
    for (const s of ["background", "card", "muted"]) expect(ratio(m, px(dark, s)), s).toBeGreaterThanOrEqual(4.5);
  });
  it("the maths is right (sanity: black on white is 21:1, and a known pair)", () => {
    expect(ratio([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 0);
    expect(ratio([255, 255, 255], rgb([239, 84, 67]))).toBeLessThan(4.5); // the OLD dark button colour, which is why it was changed
  });
});
