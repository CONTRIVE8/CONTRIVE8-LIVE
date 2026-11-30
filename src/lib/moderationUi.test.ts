import { describe, expect, it } from "vitest";
import { actionExplain, actionsFor, isDestructive, minReason } from "./moderationUi";

describe("actionsFor", () => {
  it("visible item: hide / remove; reports add dismiss / resolve", () => {
    expect(actionsFor("none", 0)).toEqual(["hide", "remove"]);
    expect(actionsFor("none", 2)).toEqual(["hide", "remove", "dismiss", "resolve"]);
  });
  it("hidden item can be removed or restored", () => expect(actionsFor("hidden", 0)).toEqual(["remove", "restore"]));
  it("removed item can only be restored", () => expect(actionsFor("removed", 0)).toEqual(["restore"]));
});
describe("rules", () => {
  it("hide and remove need longer reasons and are destructive", () => {
    expect(minReason("hide")).toBe(5); expect(minReason("remove")).toBe(5); expect(minReason("restore")).toBe(3);
    expect(isDestructive("hide")).toBe(true); expect(isDestructive("restore")).toBe(false);
  });
  it("explanations name the content and never promise to tell the reporter", () => {
    expect(actionExplain("hide", "short")).toContain("seedshort");
    expect(actionExplain("dismiss", "post")).toMatch(/not shown to the reporter/);
  });
});
