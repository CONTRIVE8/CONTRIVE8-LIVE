import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allErrors, applicationError, clearDraft, documentPath, documentProblem, draftFromApplication, emptyDraft, firstInvalidStep, loadDraft,
  prefillFromProfile, saveDraft, toPayload, validateStep, type ApplicationDraft,
} from "./mentorApplication";

const valid = (o: Partial<ApplicationDraft> = {}): ApplicationDraft => ({
  ...emptyDraft(),
  full_name: "Sam Applicant", headline: "Staff engineer at Acme", linkedin_url: "https://linkedin.com/in/sam",
  years_experience: "9", bio: "I have built distributed systems for nine years.", expertise_areas: ["System Design"],
  experience: [{ company: "Acme", role: "Staff Engineer", start: "2021", end: "", description: "" }],
  education: [{ institution: "IIT Kanpur", degree: "B.Tech", field: "CSE", year: "2016" }],
  formats: ["online"], languages: ["English"], motivation: "I want to help students avoid early mistakes.", declaration: true, ...o,
});

describe("validation mirrors the database rules, step by step", () => {
  it("a complete application has no errors in any step", () => {
    expect(allErrors(valid())).toEqual({});
    expect(firstInvalidStep(valid())).toBe(-1);
  });
  it("step 1: name, headline and a https LinkedIn link are required; a bad email or link is named", () => {
    const e = validateStep(valid({ full_name: "", headline: "", linkedin_url: "linkedin.com/in/x", professional_email: "nope", links: [{ label: "x", url: "ftp://x" }] }), 0);
    expect(Object.keys(e).sort()).toEqual(["full_name", "headline", "linkedin_url", "links.0", "professional_email"]);
    expect(validateStep(valid({ linkedin_url: "" }), 0).linkedin_url).toMatch(/LinkedIn/);
  });
  it("step 2: whole-number years, a long enough summary, expertise, and at least one experience and one education entry", () => {
    expect(validateStep(valid({ years_experience: "9.5" }), 1).years_experience).toBeTruthy();
    expect(validateStep(valid({ years_experience: "61" }), 1).years_experience).toBeTruthy();
    expect(validateStep(valid({ years_experience: "" }), 1).years_experience).toBeTruthy();
    expect(validateStep(valid({ years_experience: "0" }), 1).years_experience).toBeUndefined();
    expect(validateStep(valid({ bio: "short" }), 1).bio).toBeTruthy();
    expect(validateStep(valid({ expertise_areas: [] }), 1).expertise_areas).toBeTruthy();
    const e = validateStep(valid({ experience: [{ company: "", role: "", start: "", end: "", description: "" }], education: [{ institution: "", degree: "", field: "", year: "" }] }), 1);
    expect(e.experience).toBeTruthy(); expect(e.education).toBeTruthy();
    expect(validateStep(valid({ experience: [{ company: "Acme", role: "", start: "", end: "", description: "" }] }), 1)["experience.0"]).toMatch(/company and a role/);
  });
  it("step 3: a format, a language and a real motivation", () => {
    const e = validateStep(valid({ formats: [], languages: [], motivation: "x" }), 2);
    expect(Object.keys(e).sort()).toEqual(["formats", "languages", "motivation"]);
  });
  it("the declaration is required to submit", () => {
    expect(validateStep(valid({ declaration: false }), 4).declaration).toBeTruthy();
    expect(firstInvalidStep(valid({ declaration: false }))).toBe(4);
  });
  it("submit sends the person to the FIRST step that needs fixing", () => {
    expect(firstInvalidStep(valid({ bio: "x", full_name: "" }))).toBe(0);
    expect(firstInvalidStep(valid({ bio: "x" }))).toBe(1);
  });
});

describe("toPayload", () => {
  it("trims, drops blank entries, de-duplicates and converts years to a number", () => {
    const p = toPayload(valid({
      full_name: "  Sam  ", years_experience: " 9 ", skills: ["Go", "go", " "], links: [{ label: "", url: "" }, { label: "GH", url: " https://github.com/sam " }],
      experience: [{ company: " Acme ", role: "SE", start: "", end: "", description: "" }, { company: "", role: "", start: "", end: "", description: "" }],
      certifications: [{ name: "", issuer: "", year: "" }],
    }));
    expect(p.full_name).toBe("Sam"); expect(p.years_experience).toBe(9);
    expect(p.skills).toEqual(["Go"]);
    expect(p.links).toEqual([{ label: "GH", url: "https://github.com/sam" }]);
    expect(p.experience).toEqual([{ company: "Acme", role: "SE", start: "", end: "", description: "" }]);
    expect(p.certifications).toEqual([]);
    expect(p.declaration).toBe(true);
  });
  it("never sends a status, reviewer or role: the payload only carries applicant-owned fields", () => {
    const keys = Object.keys(toPayload(valid()));
    for (const forbidden of ["status", "user_id", "reviewed_by", "reviewed_at", "admin_feedback", "role", "is_verified"]) expect(keys).not.toContain(forbidden);
  });
});

describe("prefill and re-apply", () => {
  it("prefills from the profile but never overwrites what was typed", () => {
    const d = prefillFromProfile({ ...emptyDraft(), headline: "My own headline" }, { full_name: "Sam P", headline: "Profile headline", location: "Lucknow", linkedin_url: "https://linkedin.com/in/sam", skills: ["Go"], github_url: "https://github.com/sam" });
    expect(d.full_name).toBe("Sam P"); expect(d.headline).toBe("My own headline"); expect(d.location).toBe("Lucknow");
    expect(d.skills).toEqual(["Go"]); expect(d.links).toEqual([{ label: "GitHub", url: "https://github.com/sam" }]);
    expect(prefillFromProfile(emptyDraft(), null)).toEqual(emptyDraft());
  });
  it("a declined application seeds the next one, but the declaration and documents are not carried over", () => {
    const d = draftFromApplication({ full_name: "Rae", years_experience: 4, expertise_areas: ["Fundraising"], experience: [{ company: "Zeta", role: "CEO" }], education: [], formats: ["online"], documents: [{ path: "x" }] });
    expect(d.full_name).toBe("Rae"); expect(d.years_experience).toBe("4"); expect(d.expertise_areas).toEqual(["Fundraising"]);
    expect(d.experience[0].company).toBe("Zeta"); expect(d.education).toHaveLength(1);   // an empty row to fill in
    expect(d.declaration).toBe(false); expect(d.documents).toEqual([]);
  });
});

describe("documents", () => {
  const f = (o: Partial<{ name: string; size: number; type: string }> = {}) => ({ name: "cv.pdf", size: 1000, type: "application/pdf", ...o });
  it("accepts the allowed types within the size and count limits", () => {
    expect(documentProblem(f(), 0)).toBeNull();
    expect(documentProblem(f({ type: "image/png" }), 5)).toBeNull();
  });
  it("refuses an empty file, a big file, a script, an executable and a seventh file", () => {
    expect(documentProblem(f({ size: 0 }), 0)).toMatch(/empty/);
    expect(documentProblem(f({ size: 10 * 1024 * 1024 + 1 }), 0)).toMatch(/10 MB/);
    expect(documentProblem(f({ name: "x.html", type: "text/html" }), 0)).toMatch(/only PDF/);
    expect(documentProblem(f({ name: "x.exe", type: "application/x-msdownload" }), 0)).toMatch(/only PDF/);
    expect(documentProblem(f(), 6)).toMatch(/at most 6/);
  });
  it("builds a safe path inside the person's own folder", () => {
    const p = documentPath("user-1", "../../My CV (final).pdf", "abc");
    expect(p.startsWith("user-1/abc-")).toBe(true);
    expect(p).not.toMatch(/\.\.\/|\s|[()]/);
    expect(p.split("/")).toHaveLength(2);
  });
});

describe("draft kept in the browser", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());
  it("round-trips, per person, and never restores the declaration", () => {
    expect(saveDraft("u1", valid({ bio: "kept text that is long enough" }), 2)).toBe(true);
    const back = loadDraft("u1");
    expect(back?.draft.bio).toBe("kept text that is long enough"); expect(back?.step).toBe(2); expect(back?.draft.declaration).toBe(false);
    expect(loadDraft("u2")).toBeNull();
    clearDraft("u1"); expect(loadDraft("u1")).toBeNull();
  });
  it("survives corrupt or old data and a browser with storage switched off", () => {
    window.localStorage.setItem("contrive8:mentor-apply-draft:u1", "{not json"); expect(loadDraft("u1")).toBeNull();
    window.localStorage.setItem("contrive8:mentor-apply-draft:u1", JSON.stringify({ draft: { bio: "old" }, step: 99 }));
    const old = loadDraft("u1"); expect(old?.draft.experience).toHaveLength(1); expect(old?.step).toBe(4);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(saveDraft("u1", valid(), 0)).toBe(false);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(loadDraft("u1")).toBeNull();
  });
});

describe("error messages", () => {
  it("explain an expired session, a network failure and a closed programme in plain words", () => {
    expect(applicationError({ message: "JWT expired" })).toMatch(/session expired/);
    expect(applicationError(new Error("Failed to fetch"))).toMatch(/nothing was submitted/);
    expect(applicationError({ message: "Mentor applications are closed right now" })).toMatch(/closed/);
    expect(applicationError({ message: "Please confirm the declaration before submitting" })).toBe("Please confirm the declaration before submitting");
    expect(applicationError(null)).toMatch(/not submitted/);
  });
});
