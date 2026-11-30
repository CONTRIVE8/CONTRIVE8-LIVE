import { describe, expect, it } from "vitest";
import { shuffled } from "./feedRules";

const items = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}` }));
const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

describe("Refresh shuffle", () => {
  it("keeps every item exactly once", () => {
    const out = shuffled(items, null, seeded(7));
    expect(out).toHaveLength(items.length);
    expect(new Set(out.map((x) => x.id)).size).toBe(items.length);
  });
  it("does not change the list it was given", () => {
    const copy = items.map((x) => x.id); shuffled(items, null, seeded(3));
    expect(items.map((x) => x.id)).toEqual(copy);
  });
  it("gives different orders for different draws", () => {
    const a = shuffled(items, null, seeded(1)).map((x) => x.id).join(); const b = shuffled(items, null, seeded(2)).map((x) => x.id).join();
    expect(a).not.toBe(b);
  });
  it("never puts the previously-first item first again", () => {
    for (let s = 1; s < 60; s++) expect(shuffled(items, "p0", seeded(s))[0].id).not.toBe("p0");
  });
  it("copes with one item and with none", () => {
    expect(shuffled([{ id: "a" }], "a")).toEqual([{ id: "a" }]);
    expect(shuffled([], "a")).toEqual([]);
  });
});
