import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getMuted, playWithPreferredSound, resetSoundForTests, setMuted } from "./videoSound";

const video = (plays: Array<"ok" | "refuse">) => {
  const v = document.createElement("video");
  let i = 0;
  v.play = () => { const r = plays[Math.min(i++, plays.length - 1)]; return r === "ok" ? Promise.resolve() : Promise.reject(new DOMException("blocked", "NotAllowedError")); };
  return v;
};
beforeEach(resetSoundForTests);
afterEach(resetSoundForTests);

describe("video sound", () => {
  it("starts with the sound ON", () => { expect(getMuted()).toBe(false); });

  it("plays with sound when the browser allows it", async () => {
    const v = video(["ok"]);
    expect(await playWithPreferredSound(v)).toBe(true);
    expect(v.muted).toBe(false); expect(getMuted()).toBe(false);
  });

  it("when the browser refuses sound it plays silently instead of staying black, and shows the muted state", async () => {
    const v = video(["refuse", "ok"]);
    expect(await playWithPreferredSound(v)).toBe(true);
    expect(v.muted).toBe(true); expect(getMuted()).toBe(true);
  });

  it("then switches the sound on at the person's first tap", async () => {
    const v = video(["refuse", "ok"]);
    await playWithPreferredSound(v);
    document.dispatchEvent(new Event("pointerdown"));
    expect(getMuted()).toBe(false);
  });

  it("but never overrides a mute the person chose themselves", async () => {
    const v = video(["refuse", "ok"]);
    await playWithPreferredSound(v);
    setMuted(true, true);
    document.dispatchEvent(new Event("pointerdown"));
    expect(getMuted()).toBe(true);
  });

  it("a choice carries over to the next video", async () => {
    setMuted(true, true);
    const v = video(["ok"]);
    await playWithPreferredSound(v);
    expect(v.muted).toBe(true);
  });

  it("reports false when the video cannot play at all", async () => {
    expect(await playWithPreferredSound(video(["refuse", "refuse"]))).toBe(false);
  });
});
