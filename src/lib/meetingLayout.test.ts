import { describe, expect, it } from "vitest";
import { NEXT_CORNER, REACTIONS, cornerClass, decodeReaction, encodeReaction, floatingIds, mainFocus, nearestCorner, remoteState, type Corner, type FocusTile } from "./meetingLayout";

const t = (id: string, o: Partial<FocusTile> = {}): FocusTile => ({ id, isLocal: false, sharingScreen: false, speaking: false, ...o });
const me = t("me", { isLocal: true });

describe("who fills the screen", () => {
  it("one-to-one: the other person, never yourself", () => { expect(mainFocus([me, t("a")], null)).toBe("a"); });
  it("alone: nobody is main (a waiting state), you are only a small tile", () => { expect(mainFocus([me], null)).toBeNull(); });
  it("a shared screen takes over", () => { expect(mainFocus([me, t("a"), t("b", { sharingScreen: true })], null)).toBe("b"); });
  it("with several people, whoever LiveKit reports as speaking, never yourself", () => {
    expect(mainFocus([t("me", { isLocal: true, speaking: true }), t("a"), t("b", { speaking: true })], null)).toBe("b");
    expect(mainFocus([t("me", { isLocal: true, speaking: true }), t("a"), t("b")], null)).toBe("a");
  });
  it("a chosen person stays main, even yourself (swap), until they leave", () => {
    expect(mainFocus([me, t("a")], "me")).toBe("me");
    expect(mainFocus([me, t("a")], "gone")).toBe("a");
  });
});

describe("floating tiles", () => {
  it("the self view floats while the other person is main", () => { expect(floatingIds([me, t("a")], "a", false)).toEqual(["me"]); });
  it("swapped: the other person becomes the small tile", () => { expect(floatingIds([me, t("a")], "me", false)).toEqual(["a"]); });
  it("alone: the self view is the only floating tile", () => { expect(floatingIds([me], null, false)).toEqual(["me"]); });
  it("hiding the self view removes only yours", () => { expect(floatingIds([me, t("a"), t("b")], "a", true)).toEqual(["b"]); });
});

describe("self-view corner", () => {
  it("snaps to the nearest corner", () => {
    expect(nearestCorner(900, 500, 1000, 600)).toBe("br"); expect(nearestCorner(100, 500, 1000, 600)).toBe("bl");
    expect(nearestCorner(900, 100, 1000, 600)).toBe("tr"); expect(nearestCorner(100, 100, 1000, 600)).toBe("tl");
  });
  it("the next-corner button visits all four corners and comes back", () => {
    let c: Corner = "br"; const seen: Corner[] = []; for (let i = 0; i < 4; i++) { c = NEXT_CORNER[c]; seen.push(c); }
    expect(new Set(seen).size).toBe(4); expect(c).toBe("br");
  });
  it("with a strip of other people along the top, the top corners sit below it", () => { expect(cornerClass("tr", true)).toMatch(/top-28/); expect(cornerClass("tr")).toMatch(/top-3/); });
  it("your own shared screen is not made the main view (it would show itself)", () => { expect(mainFocus([t("me", { isLocal: true, sharingScreen: true }), t("a")], null)).toBe("a"); });
  it("bottom corners clear the toolbar, top corners do not need to", () => {
    expect(cornerClass("br")).toMatch(/bottom-24/); expect(cornerClass("bl")).toMatch(/bottom-24/); expect(cornerClass("tr")).toMatch(/top-3/);
  });
});

describe("reactions", () => {
  it("round-trips every allowed emoji", () => { for (const r of REACTIONS) expect(decodeReaction(encodeReaction(r))).toBe(r); });
  it("ignores anything that is not on the list, is malformed or is oversized", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(decodeReaction(enc('{"r":"💩"}'))).toBeNull(); expect(decodeReaction(enc("nope"))).toBeNull(); expect(decodeReaction(enc('{"r":"<script>"}'))).toBeNull();
    expect(decodeReaction(enc(JSON.stringify({ r: "👍", pad: "x".repeat(100) })))).toBeNull();
  });
});

describe("what the main area says", () => {
  const base = { present: true, everPresent: true, cameraOn: true, sharing: false, linkLost: false };
  it("waiting before anyone arrived; left after somebody went", () => {
    expect(remoteState({ ...base, present: false, everPresent: false })).toBe("waiting");
    expect(remoteState({ ...base, present: false })).toBe("left");
  });
  it("live, camera off, reconnecting only when LiveKit reports the link lost", () => {
    expect(remoteState(base)).toBe("live"); expect(remoteState({ ...base, cameraOn: false })).toBe("camera_off");
    expect(remoteState({ ...base, cameraOn: false, sharing: true })).toBe("live"); expect(remoteState({ ...base, linkLost: true })).toBe("reconnecting");
  });
});
