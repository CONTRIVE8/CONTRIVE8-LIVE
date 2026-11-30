/** The "Complete Your Profile" form: validation beside each field, skills tags, honest progress, one safe submit. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRoot, Root } from "react-dom/client";
import { act } from "react";
import "@/test/renderHook";

const OWN = "https://abc.supabase.co/storage/v1/object/public/avatars/u1/avatar-1.jpg";
const h = vi.hoisted(() => ({
  profile: {} as Record<string, unknown>, updateProfile: vi.fn(), refreshAuth: vi.fn(), signOut: vi.fn(), toast: vi.fn(), free: true,
}));
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ profile: h.profile, updateProfile: h.updateProfile, refreshAuth: h.refreshAuth, signOut: h.signOut, checkUsernameAvailable: async () => h.free }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: h.toast }) }));
vi.mock("@/lib/imageProbe", () => ({ probeImage: () => Promise.resolve("ok") }));
vi.mock("@/components/profile/ImageUploadDialog", () => ({ ImageUploadDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog">PHOTO-DIALOG</div> : null) }));

import CompleteProfile from "./CompleteProfile";

let root: Root; let host: HTMLElement;
const text = () => host.textContent?.replace(/\s+/g, " ").trim() ?? "";
const sleep = (ms = 400) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const $ = (id: string) => host.querySelector(`#${id}`) as HTMLInputElement;
const msg = (id: string) => host.querySelector(`#${id}-msg`)?.textContent ?? "";
const button = (name: RegExp | string) => [...host.querySelectorAll("button")].find((b) => (typeof name === "string" ? (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name : name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""))) as HTMLButtonElement | undefined;
const submitBtn = () => button(/Complete Profile|Saving/)!;
const type = async (el: HTMLInputElement, v: string) => { await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const blur = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); el.dispatchEvent(new FocusEvent("blur")); }); };
const enter = async (el: HTMLElement) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
const render = async (profile: Record<string, unknown>) => { h.profile = profile; await act(async () => { root.render(<CompleteProfile />); }); await sleep(20); };
const percent = () => host.querySelector('[data-testid="completion-percent"]')!.textContent;
const skillTags = () => [...host.querySelectorAll('ul[aria-label="Your skills"] li')].map((l) => l.textContent?.trim());
const addSkill = async (v: string) => { await type($("cp-skill"), v); await enter($("cp-skill")); };

beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); h.updateProfile.mockReset().mockResolvedValue({ error: null }); h.refreshAuth.mockReset().mockResolvedValue(undefined); h.toast.mockReset(); h.free = true; });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const NEW_USER = { full_name: "", username: "", headline: null, avatar_url: null, skills: [] };
const READY = { full_name: "", username: "", headline: null, avatar_url: OWN, skills: [] };
async function fillValid() {
  await type($("cp-full-name"), "Aditya Pandey");
  await type($("cp-username"), "aditya_p"); await sleep();
  await type($("cp-headline"), "Computer Science Student | Aspiring Entrepreneur");
  await addSkill("React, Python, Figma");
}

describe("what the form shows", () => {
  it("keeps the title, intro and CTA, has no Skip, and marks required fields", async () => {
    await render(NEW_USER);
    expect(text()).toContain("Complete Your Profile");
    expect(text()).toContain("Complete your basic profile to start connecting, sharing ideas, and building with the CONTRIVE8 community.");
    expect(text()).not.toMatch(/skip/i);
    expect(host.querySelectorAll("label .text-destructive").length).toBeGreaterThanOrEqual(4);
    expect($("cp-headline").placeholder).toBe("Computer Science Student | Aspiring Entrepreneur");
  });
  it("every field has an accessible label", async () => {
    await render(NEW_USER);
    for (const id of ["cp-full-name", "cp-username", "cp-headline", "cp-skill"]) expect(host.querySelector(`label[for="${id}"]`), id).toBeTruthy();
  });
  it("a new user starts at 0% with the button disabled and says what is missing", async () => {
    await render(NEW_USER);
    expect(percent()).toBe("0%");
    expect(submitBtn().disabled).toBe(true);
    expect(text()).toMatch(/Still needed: full name, username, headline, profile photo, skills/);
  });
});

describe("full name", () => {
  it.each([["", /Enter your full name/], ["   ", /Enter your full name/], ["12345", /./], ["...", /./], ["R2D2", /./]])("%j is refused beside the field", async (v, re) => {
    await render(NEW_USER);
    await type($("cp-full-name"), v); await blur($("cp-full-name"));
    expect(msg("cp-full-name")).toMatch(re);
    expect($("cp-full-name").getAttribute("aria-invalid")).toBe("true");
  });
  it.each(["आदित्य पांडे", "José Álvarez", "Anne-Marie O'Neil", "李 雷"])("%s is accepted", async (v) => {
    await render(NEW_USER);
    await type($("cp-full-name"), v); await blur($("cp-full-name"));
    expect($("cp-full-name").getAttribute("aria-invalid")).toBe("false");
  });
  it("shows no error before the person has touched the field", async () => {
    await render(NEW_USER);
    expect($("cp-full-name").getAttribute("aria-invalid")).toBe("false");
  });
});

describe("username", () => {
  it("rejects a malformed username with the rules", async () => {
    await render(NEW_USER);
    await type($("cp-username"), "a b!"); await sleep(10);
    expect(msg("cp-username")).toMatch(/3–30 lowercase letters/);
  });
  it("says so when the username is unavailable, and keeps the button off", async () => {
    h.free = false;
    await render(READY);
    await type($("cp-username"), "taken_one"); await sleep();
    expect(msg("cp-username")).toMatch(/unavailable/i);
    expect(submitBtn().disabled).toBe(true);
  });
  it("shows Available for a free one", async () => {
    await render(NEW_USER);
    await type($("cp-username"), "free_one"); await sleep();
    expect(msg("cp-username")).toBe("Available");
  });
});

describe("headline", () => {
  it.each(["", "   ", "12345", "!!!", "ab"])("%j is refused", async (v) => {
    await render(NEW_USER);
    await type($("cp-headline"), v); await blur($("cp-headline"));
    expect($("cp-headline").getAttribute("aria-invalid")).toBe("true");
    expect(msg("cp-headline").length).toBeGreaterThan(0);
  });
  it("a real role is accepted", async () => {
    await render(NEW_USER);
    await type($("cp-headline"), "Mechanical Engineering Student"); await blur($("cp-headline"));
    expect($("cp-headline").getAttribute("aria-invalid")).toBe("false");
  });
});

describe("skills", () => {
  it("shows the live counter and removable tags", async () => {
    await render(NEW_USER);
    expect(host.querySelector('[data-testid="skills-counter"]')!.textContent).toMatch(/0 of 3 skills added/);
    await addSkill("React"); await addSkill("Python");
    expect(skillTags()).toEqual(["React", "Python"]);
    expect(host.querySelector('[data-testid="skills-counter"]')!.textContent).toMatch(/2 of 3 skills added/);
    await act(async () => button("Remove React")!.click());
    expect(skillTags()).toEqual(["Python"]);
  });
  it("accepts several comma-separated skills at once", async () => {
    await render(NEW_USER);
    await addSkill("React, Python ,  Public   Speaking");
    expect(skillTags()).toEqual(["React", "Python", "Public Speaking"]);
  });
  it("typing a comma adds what came before it", async () => {
    await render(NEW_USER);
    await type($("cp-skill"), "React,");
    expect(skillTags()).toEqual(["React"]);
    expect($("cp-skill").value).toBe("");
  });
  it.each(["free", "living", "finding", "123", "!!!", "x"])("%j is refused and nothing is added", async (v) => {
    await render(NEW_USER);
    await addSkill(v);
    expect(skillTags()).toEqual([]);
    expect(msg("cp-skill").length).toBeGreaterThan(0);
  });
  it("refuses duplicates whatever the capitalisation or spacing", async () => {
    await render(NEW_USER);
    await addSkill("React");
    for (const d of ["react", "REACT", "  React  "]) { await addSkill(d); expect(skillTags()).toEqual(["React"]); expect(msg("cp-skill")).toMatch(/already/i); }
  });
  it("accepts a legitimate skill that is in no suggestion list", async () => {
    await render(NEW_USER);
    await addSkill("Quantum Error Correction");
    expect(skillTags()).toEqual(["Quantum Error Correction"]);
  });
  it("suggests skills from the maintained list while typing, and picking one adds it", async () => {
    await render(NEW_USER);
    await type($("cp-skill"), "pyth");
    const opt = [...host.querySelectorAll('[role="option"] button')].find((b) => b.textContent === "Python") as HTMLButtonElement;
    expect(opt).toBeTruthy();
    await act(async () => opt.click());
    expect(skillTags()).toEqual(["Python"]);
  });
  it("two skills do not satisfy the form", async () => {
    await render(READY);
    await type($("cp-full-name"), "Aditya Pandey"); await type($("cp-username"), "aditya_p"); await sleep();
    await type($("cp-headline"), "Computer Science Student"); await addSkill("React, Python");
    expect(submitBtn().disabled).toBe(true);
  });
});

describe("photo", () => {
  it("is required: without a saved photo the button stays disabled", async () => {
    await render(NEW_USER);
    await fillValid();
    expect(submitBtn().disabled).toBe(true);
    expect(text()).toMatch(/Still needed: profile photo/);
  });
  it("opens the photo editor dialog", async () => {
    await render(NEW_USER);
    await act(async () => button(/Add photo/)!.click());
    expect(host.textContent).toContain("PHOTO-DIALOG");
  });
});

describe("progress reflects SAVED data only", () => {
  it("typing does not move the bar", async () => {
    await render(NEW_USER);
    await fillValid();
    expect(percent()).toBe("0%");
  });
  it("20% per saved requirement: 2 -> 40%, 3 -> 60%, 5 -> 100%", async () => {
    await render({ full_name: "Ada Lovelace", username: "ada_l", headline: null, avatar_url: null, skills: [] });
    expect(percent()).toBe("40%");
    await render({ full_name: "Ada Lovelace", username: "ada_l", headline: "Data Science Student", avatar_url: null, skills: [] });
    expect(percent()).toBe("60%");
    await render({ full_name: "Ada Lovelace", username: "ada_l", headline: "Data Science Student", avatar_url: OWN, skills: ["React", "Python", "Figma"] });
    expect(percent()).toBe("100%");
  });
  it("junk already stored does not count", async () => {
    await render({ full_name: "12345", username: "ada_l", headline: "123", avatar_url: null, skills: ["free", "123", "!!"] });
    expect(percent()).toBe("20%");
  });
});

describe("submitting", () => {
  it("saves tidied values in ONE request, re-reads the profile, and confirms", async () => {
    await render(READY);
    await type($("cp-full-name"), "  Aditya    Pandey ");
    await type($("cp-username"), "Aditya_P"); await sleep();
    await type($("cp-headline"), "  Computer Science Student | Aspiring Entrepreneur ");
    await addSkill("React,  Python, figma");
    expect(submitBtn().disabled).toBe(false);
    await act(async () => submitBtn().click());
    expect(h.updateProfile).toHaveBeenCalledTimes(1);
    expect(h.updateProfile).toHaveBeenCalledWith({ full_name: "Aditya Pandey", username: "aditya_p", headline: "Computer Science Student | Aspiring Entrepreneur", skills: ["React", "Python", "figma"] });
    expect(h.refreshAuth).toHaveBeenCalledTimes(1);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Profile complete" }));
  });
  it("sends no photo, user id or privilege fields (the photo has its own upload)", async () => {
    await render(READY); await fillValid();
    await act(async () => submitBtn().click());
    expect(Object.keys(h.updateProfile.mock.calls[0][0]).sort()).toEqual(["full_name", "headline", "skills", "username"]);
  });
  it("a double-click saves once", async () => {
    let release: (v: unknown) => void = () => undefined;
    h.updateProfile.mockReturnValue(new Promise((r) => { release = r; }));
    await render(READY); await fillValid();
    await act(async () => { submitBtn().click(); submitBtn().click(); });
    expect(h.updateProfile).toHaveBeenCalledTimes(1);
    expect(submitBtn().disabled).toBe(true);
    expect(text()).toContain("Saving");
    await act(async () => release({ error: null }));
  });
  it("a refusal about the headline appears beside the headline and does not mark anything complete", async () => {
    h.updateProfile.mockResolvedValue({ error: Object.assign(new Error('Enter a real headline or role, for example "Computer Science Student"'), { code: "22023" }) });
    await render(READY); await fillValid();
    await act(async () => submitBtn().click());
    expect(msg("cp-headline")).toMatch(/real headline/);
    expect(h.refreshAuth).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  });
  it("a taken username (23505) is shown beside the username", async () => {
    h.updateProfile.mockResolvedValue({ error: Object.assign(new Error('duplicate key value violates unique constraint "profiles_username_lower_unique"'), { code: "23505" }) });
    await render(READY); await fillValid();
    await act(async () => submitBtn().click());
    expect(msg("cp-username")).toMatch(/already taken/i);
    expect(submitBtn().disabled).toBe(true);
  });
  it("an unexpected failure shows a form-level message and lets the person try again", async () => {
    h.updateProfile.mockResolvedValueOnce({ error: new Error("network down") });
    await render(READY); await fillValid();
    await act(async () => submitBtn().click());
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("network down");
    expect(submitBtn().disabled).toBe(false);
    await act(async () => submitBtn().click());
    expect(h.updateProfile).toHaveBeenCalledTimes(2);
    expect(h.refreshAuth).toHaveBeenCalledTimes(1);
  });
  it("a skill typed but not added is checked on submit", async () => {
    await render(READY);
    await type($("cp-full-name"), "Aditya Pandey"); await type($("cp-username"), "aditya_p"); await sleep();
    await type($("cp-headline"), "Computer Science Student"); await addSkill("React, Python");
    await type($("cp-skill"), "Figma");
    expect(submitBtn().disabled).toBe(true);   // two added skills so far; the draft is not counted until added
    await blur($("cp-skill"));                 // leaving the box adds it
    expect(skillTags()).toEqual(["React", "Python", "Figma"]);
    expect(submitBtn().disabled).toBe(false);
  });
});
