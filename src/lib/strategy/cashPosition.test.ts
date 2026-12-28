import { expect, it } from "vitest";
import { cashPosition } from "./finance";
it("requires positive burn for runway and leaves missing or invalid values unscored", () => {
  expect(cashPosition(300, 25, 100)).toEqual({ burn: 75, runway: 4 });
  expect(cashPosition(0, 1, 2).runway).toBe(0);
  expect(cashPosition(100, 3, 3).runway).toBeNull();
  expect(cashPosition(100, 4, 3)).toEqual({ burn: -1, runway: null });
  expect(cashPosition(undefined, 0, 3)).toEqual({ burn: 3, runway: null });
  expect(cashPosition(100, -1, 3).burn).toBeNull();
  expect(cashPosition(100, 0, Number.MIN_VALUE).runway).toBeNull();
});
