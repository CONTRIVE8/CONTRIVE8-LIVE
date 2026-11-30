import { describe, it, expect } from "vitest";
import { COMPLETION_LABELS, COMPLETION_ORDER, POINTS_EACH, REQUIRED_SKILLS, computeProfileCompletion, distinctSkillCount, isMeaningfulHeadline, isMeaningfulName, isOwnUpload, isValidPhotoUrl, isValidUsername, type CompletionInput } from "./profileCompletion";
import { probeImage, resetProbes } from "./imageProbe";
import { vi, beforeEach, afterEach } from "vitest";

const OWN = "https://abc.supabase.co/storage/v1/object/public/avatars/11111111-1111-1111-1111-111111111111/avatar-1730000000000.png";
const FULL: CompletionInput = { full_name: "Aditya Pandey", username: "algo", headline: "Founder @ CONTRIVE8", avatar_url: OWN, skills: ["React", "Python", "Data Science"] };

describe("the five requirements (and nothing else)", () => {
  it("are exactly: full name, @username, headline, photo, skills; each worth 20%", () => {
    expect(COMPLETION_ORDER).toEqual(["full_name", "username", "headline", "photo", "skills"]);
    expect(POINTS_EACH * COMPLETION_ORDER.length).toBe(100);
    expect(Object.values(COMPLETION_LABELS)).toEqual(["Full Name", "@Username", "Headline / Role", "Profile Photo", "Skills"]);
  });
  it("a profile with all five is complete: 100%", () => {
    const c = computeProfileCompletion(FULL);
    expect(c.complete).toBe(true); expect(c.percent).toBe(100); expect(c.missing).toEqual([]); expect(c.doneCount).toBe(5);
  });
  it("nothing at all is 0%, and missing items come out in the checklist order", () => {
    for (const empty of [null, undefined, {}]) { const c = computeProfileCompletion(empty); expect(c.percent).toBe(0); expect(c.complete).toBe(false); expect(c.missing).toEqual(["full_name", "username", "headline", "photo", "skills"]); }
  });
  it("each requirement adds exactly 20%", () => {
    const one: [string, CompletionInput][] = [["name", { full_name: "Ada Lovelace" }], ["username", { username: "ada_l" }], ["headline", { headline: "Data Science Student" }], ["photo", { avatar_url: OWN }], ["skills", { skills: ["React", "Python", "Figma"] }]];
    for (const [n, p] of one) expect(computeProfileCompletion(p).percent, n).toBe(20);
  });
  it("removing any ONE requirement from a complete profile makes it incomplete (80%)", () => {
    const without: [string, Partial<CompletionInput>][] = [["name", { full_name: "" }], ["username", { username: null }], ["headline", { headline: " " }], ["photo", { avatar_url: null }], ["skills", { skills: ["React", "Python"] }]];
    for (const [n, patch] of without) { const c = computeProfileCompletion({ ...FULL, ...patch }); expect(c.complete, n).toBe(false); expect(c.percent, n).toBe(80); expect(c.missing, n).toHaveLength(1); }
  });
  it("optional things never count and never block: bio, education, location, links, interests and more are ignored", () => {
    const extras = { bio: "long bio", education: "B.Tech", college: "SRMCEM", branch: "CS", location: "Lucknow", website: "https://x.io", github_url: "https://github.com/x", linkedin_url: "https://linkedin.com/in/x", interests: ["AI"], tech_stack: ["ts"], portfolio_url: "https://p.io" };
    expect(computeProfileCompletion({ ...FULL, ...extras } as CompletionInput).percent).toBe(100);
    expect(computeProfileCompletion({ ...extras } as CompletionInput).percent).toBe(0); // all the optional things and none of the required ones
    expect(computeProfileCompletion(FULL).complete).toBe(true); // a complete profile with NONE of the optional fields
  });
  it("every item carries a label, a status, a hint and an action, for the checklist", () => {
    for (const i of computeProfileCompletion({}).items) { expect(i.label.length).toBeGreaterThan(3); expect(i.detail.length).toBeGreaterThan(3); expect(i.hint.length).toBeGreaterThan(8); expect(["Add", "Complete"]).toContain(i.action); }
  });
  it("status text reads the way the screen needs it", () => {
    const get = (p: CompletionInput, k: string) => computeProfileCompletion(p).items.find((i) => i.key === k)!;
    expect(get(FULL, "username").detail).toBe("@algo");
    expect(get({ skills: ["React", "Python"] }, "skills").detail).toBe("2 / 3 added");
    expect(get({ skills: ["React", "Python", "Figma", "Docker"] }, "skills").detail).toBe("4 added");
    expect(get(FULL, "photo").detail).toBe("Photo added");
    expect(get({}, "photo").hint).toBe("Add a real photo of yourself");
  });
});

describe("full name", () => {
  it.each(["Ada Lovelace", "Al", "आदित्य पांडे", "José Álvarez", "李 雷", "Anne-Marie O'Neil"])("accepts %s", (v) => expect(isMeaningfulName(v)).toBe(true));
  it.each([null, undefined, "", "   ", "A", "1", "12345", "...", "!!", "x".repeat(101), 42, {}])("rejects %s", (v) => expect(isMeaningfulName(v)).toBe(false));
  it("ignores surrounding spaces", () => expect(isMeaningfulName("  Ada  ")).toBe(true));
});

describe("username: exactly the existing rule", () => {
  it.each(["algo", "abc", "a.b", "user_1", "a1b2c3", "x".repeat(30), "aditya.pandey_8"])("accepts %s", (v) => expect(isValidUsername(v)).toBe(true));
  it.each([null, undefined, "", "ab", "Algo", "ALGO", "has space", "a-b", "_abc", "abc_", ".abc", "abc.", "x".repeat(31), "ünï", "a@b", 7])("rejects %s", (v) => expect(isValidUsername(v)).toBe(false));
});

describe("headline / role", () => {
  it.each(["Data Science Student", "Full Stack Developer", "Student Entrepreneur", "AI/ML Enthusiast", "Founder @ CONTRIVE8", "Dev", "छात्र उद्यमी"])("accepts %s", (v) => expect(isMeaningfulHeadline(v)).toBe(true));
  it.each([null, undefined, "", "  ", "ab", "..", "123456", "N/A", "none", "TEST", "asdf", "headline", "x".repeat(121), "!!!???"])("rejects %s", (v) => expect(isMeaningfulHeadline(v)).toBe(false));
});

describe("profile photo: a real photo, not a default, a placeholder or a broken address", () => {
  it.each([[OWN, "a photo uploaded through CONTRIVE8"], ["https://lh3.googleusercontent.com/a/ACg8ocJxyz=s96-c", "a sign-in provider's picture"], ["https://avatars.githubusercontent.com/u/12345?v=4", "a GitHub avatar"], ["https://cdn.example.com/people/ada.jpg", "a normal photo link"]])("accepts %s (%s)", (u) => expect(isValidPhotoUrl(u)).toBe(true));
  it.each([
    [null, "no photo"], [undefined, "undefined"], ["", "empty"], ["   ", "blank"], ["null", "the word null"], ["undefined", "the word undefined"],
    ["/placeholder.svg", "the app's placeholder"], ["https://x.example.com/placeholder.svg", "a placeholder file"], ["https://x.example.com/img/placeholder.png", "a placeholder PNG"],
    ["https://ui-avatars.com/api/?name=Ada+L", "a generated initials avatar"], ["https://api.dicebear.com/7.x/initials/svg?seed=ada", "a generated avatar"], ["https://robohash.org/ada", "a generated robot"], ["https://i.pravatar.cc/150?img=3", "a stock avatar"],
    ["https://x.example.com/default-avatar.png", "a default avatar"], ["https://x.example.com/images/default_user.png", "a default user"], ["https://x.example.com/blank-profile.png", "a blank profile"], ["https://x.example.com/no-avatar.png", "no avatar"], ["https://x.example.com/avatar-default.jpg", "avatar default"],
    ["https://www.gravatar.com/avatar/abc123?d=mp", "a Gravatar default silhouette"], ["https://www.gravatar.com/avatar/abc123?s=200&d=identicon", "a Gravatar identicon"], ["https://x.example.com/me.svg", "vector art"], ["https://x.example.com/me.svg?v=2", "vector art with a query"],
    ["http://x.example.com/me.png", "not https"], ["data:image/png;base64,AAAA", "an inline data image"], ["javascript:alert(1)", "a script"], ["not a url", "not an address"], ["https://localhost/me.png", "no real host"], ["https://x.example.com/" + "a".repeat(2100), "an absurdly long address"],
  ])("rejects %s (%s)", (u) => expect(isValidPhotoUrl(u as string | null)).toBe(false));
  it("an upload through CONTRIVE8 is recognised as such, a provider picture is not", () => { expect(isOwnUpload(OWN)).toBe(true); expect(isOwnUpload("https://lh3.googleusercontent.com/a/x")).toBe(false); expect(isOwnUpload(null)).toBe(false); });
  it("a photo that looks fine but does not load counts as NOT added", () => {
    const c = computeProfileCompletion(FULL, { photoBroken: true });
    expect(c.complete).toBe(false); expect(c.percent).toBe(80); expect(c.missing).toEqual(["photo"]);
    expect(c.items.find((i) => i.key === "photo")!.detail).toBe("We couldn't load your current photo");
  });
  it("a missing photo is just 'No photo yet' (not the broken-photo message)", () => expect(computeProfileCompletion({ ...FULL, avatar_url: null }, { photoBroken: true }).items.find((i) => i.key === "photo")!.detail).toBe("No photo yet"));
});

describe("skills: at least 3", () => {
  it(`needs ${REQUIRED_SKILLS}`, () => { expect(REQUIRED_SKILLS).toBe(3); expect(computeProfileCompletion({ skills: ["React", "Python"] }).items[4].done).toBe(false); expect(computeProfileCompletion({ skills: ["React", "Python", "Data Science"] }).items[4].done).toBe(true); expect(computeProfileCompletion({ skills: ["React", "Python", "Figma", "Docker"] }).items[4].done).toBe(true); });
  it("counts DIFFERENT skills: duplicates in any capitalisation count once", () => { expect(distinctSkillCount(["React", "react", "REACT", "Python"])).toBe(2); expect(computeProfileCompletion({ skills: ["React", "react", "Python"] }).complete).toBe(false); });
  it("blanks, whitespace and non-text do not count", () => { expect(distinctSkillCount(["React", "", "  ", 5, null, "Python", "free", "123"])).toBe(2); expect(distinctSkillCount(null)).toBe(0); expect(distinctSkillCount("react")).toBe(0); expect(distinctSkillCount(undefined)).toBe(0); });
  it("reports the running count for 0, 1 and 2", () => { for (const [n, txt] of [[0, "0 / 3 added"], [1, "1 / 3 added"], [2, "2 / 3 added"]] as const) expect(computeProfileCompletion({ skills: ["React", "Python"].slice(0, n) }).items[4].detail).toBe(txt); });
});

describe("the broken-image probe", () => {
  beforeEach(() => { resetProbes(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  const fakeImage = (behaviour: "load" | "error" | "silent", w = 10) => class { onload: (() => void) | null = null; onerror: (() => void) | null = null; naturalWidth = w; set src(_v: string) { setTimeout(() => { if (behaviour === "load") this.onload?.(); if (behaviour === "error") this.onerror?.(); }, 0); } };
  it("an image that loads is ok", async () => { vi.stubGlobal("Image", fakeImage("load")); await expect(probeImage("https://x/a.png")).resolves.toBe("ok"); });
  it("an image the browser reports as an error is broken", async () => { vi.stubGlobal("Image", fakeImage("error")); await expect(probeImage("https://x/b.png")).resolves.toBe("broken"); });
  it("an image that 'loads' with no pixels is broken", async () => { vi.stubGlobal("Image", fakeImage("load", 0)); await expect(probeImage("https://x/c.png")).resolves.toBe("broken"); });
  it("a slow network is NOT treated as broken: after the timeout it is ok (and not remembered)", async () => {
    vi.useFakeTimers(); vi.stubGlobal("Image", fakeImage("silent"));
    const p = probeImage("https://x/slow.png", 500); await vi.advanceTimersByTimeAsync(600);
    await expect(p).resolves.toBe("ok");
    vi.stubGlobal("Image", fakeImage("error")); // asked again later, it is really looked at again
    const q = probeImage("https://x/slow.png", 500); await vi.advanceTimersByTimeAsync(10);
    await expect(q).resolves.toBe("broken");
  });
  it("remembers what it learned for the page session (so it asks the network once)", async () => {
    let made = 0; const Img = class { onload: (() => void) | null = null; onerror: (() => void) | null = null; naturalWidth = 5; constructor() { made++; } set src(_v: string) { setTimeout(() => this.onload?.(), 0); } };
    vi.stubGlobal("Image", Img);
    await probeImage("https://x/d.png"); await probeImage("https://x/d.png");
    expect(made).toBe(1);
  });
});
