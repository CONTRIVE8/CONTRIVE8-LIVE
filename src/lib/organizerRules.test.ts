import { describe, expect, it } from "vitest";
import { canSubmit, moneyAmount, inReview, ORG_TYPES, profileProblems, profileSaveProblems, profileState, REVIEW_SECTIONS, sectionLabel, STATUS_META, answerProblem, applicationsCsv, bannerPath, canDelete, canEdit, completeness, csvCell, documentPath, draftProblems, emptyDraft, filterApplications, fileProblem, fromRow, questionId, registrationState, toRow, type ApplicationRow, type SubmissionDraft } from "./organizerRules";

const NOW = new Date("2026-10-21T10:00:00Z");
const good = (o: Partial<SubmissionDraft> = {}): SubmissionDraft => ({ ...emptyDraft(), title: "CodeStorm 2026", category: "AI / ML", judging_criteria: "Innovation, impact and execution quality.", online_instructions: "Join on Discord after registering.", description: "x".repeat(60), start_date: "2026-11-10T09:00", end_date: "2026-11-12T18:00", registration_deadline: "2026-11-05T18:00", themes: ["AI"], tagline: "Build for campus life", banner_path: "u/b.png", eligibility: ["Students"], rules: "All code must be written during the event.", contact_email: "club@example.com", prizes: [{ title: "Winner" }], ...o });

describe("draftProblems", () => {
  it("accepts a complete platform-hosted event", () => expect(draftProblems(good(), NOW)).toEqual([]));
  it("lists what is missing from an empty draft", () => { const p = draftProblems(emptyDraft(), NOW); expect(p.length).toBeGreaterThanOrEqual(5); expect(p[0]).toMatch(/title/); });
  it("rejects an end before the start, an end in the past, and a deadline after the end", () => {
    expect(draftProblems(good({ end_date: "2026-11-09T09:00" }), NOW).join()).toMatch(/end date must be after/);
    expect(draftProblems(good({ start_date: "2026-09-01T09:00", end_date: "2026-09-02T09:00" }), NOW).join()).toMatch(/already in the past/);
    expect(draftProblems(good({ registration_deadline: "2026-11-20T09:00" }), NOW).join()).toMatch(/on or before the end/);
  });
  it("needs a venue or city unless the event is online", () => {
    expect(draftProblems(good({ mode: "offline" }), NOW).join()).toMatch(/venue or city/);
    expect(draftProblems(good({ mode: "hybrid", city: "Lucknow" }), NOW)).toEqual([]);
  });
  it("external registration needs an http(s) link and no deadline", () => {
    expect(draftProblems(good({ registration_mode: "external", external_url: "javascript:alert(1)", registration_deadline: "" }), NOW).join()).toMatch(/starting with http/);
    expect(draftProblems(good({ registration_mode: "external", external_url: "https://example.com/r", registration_deadline: "" }), NOW)).toEqual([]);
  });
  it("checks team sizes, capacity, email and questions", () => {
    expect(draftProblems(good({ team_size_min: 3, team_size_max: 2 }), NOW).join()).toMatch(/largest team/);
    expect(draftProblems(good({ allows_solo: true, team_size_min: 2, team_size_max: 4 }), NOW).join()).toMatch(/Solo entries/);
    expect(draftProblems(good({ max_participants: "0" }), NOW).join()).toMatch(/Capacity/);
    expect(draftProblems(good({ max_participants: "2.5" }), NOW).join()).toMatch(/Capacity/);
    expect(draftProblems(good({ contact_email: "nope" }), NOW).join()).toMatch(/email/);
    expect(draftProblems(good({ custom_questions: [{ id: "a", label: "Pick", type: "choice", required: true, options: ["only"] }] }), NOW).join()).toMatch(/at least 2 choices/);
  });
});

describe("required hackathon details", () => {
  it.each([
    ["tagline", { tagline: "short" }, /tagline/], ["banner", { banner_path: null }, /banner/], ["audience", { eligibility: [] }, /open to/], ["rules", { rules: "too short" }, /rules/],
    ["contact email", { contact_email: "" }, /contact email/], ["prizes", { prizes: [], prize_pool_text: "" }, /prizes/],
  ])("refuses a draft with no %s", (_n, patch, re) => expect(draftProblems(good(patch as Partial<SubmissionDraft>), NOW).join()).toMatch(re as RegExp));
  it("a prize pool headline instead of itemised prizes needs prize terms saying how it is awarded", () => expect(draftProblems(good({ prizes: [], prize_pool_text: "₹1,00,000", prize_terms: "Split among the top five teams." }), NOW)).toEqual([]));
});

describe("organizer profile: saved as a draft, complete before an event is submitted", () => {
  const ok = { org_name: "Tech Club", org_type: "club", contact_name: "Orla", description: "We run student tech events across Lucknow.", website: "https://techclub.example", social_links: "", contact_email: "club@example.com", contact_phone: "+91 98765 43210", city: "Lucknow", previous_events: "" };
  const blank = { ...ok, org_name: "", org_type: "", contact_name: "", description: "", website: "", contact_email: "", contact_phone: "", city: "" };
  it("accepts a complete profile", () => expect(profileProblems(ok)).toEqual({}));
  it("a draft only needs a name and a type to be saved", () => { expect(Object.keys(profileSaveProblems(blank)).sort()).toEqual(["org_name", "org_type"]); expect(profileSaveProblems({ ...blank, org_name: "Club", org_type: "club" })).toEqual({}); });
  it("an empty profile is incomplete in many ways", () => expect(Object.keys(profileProblems(blank)).sort()).toEqual(["city", "contact_email", "contact_name", "description", "org_name", "org_type", "proof"]));
  it("checks formats even on a draft", () => {
    expect(profileSaveProblems({ ...ok, website: "techclub.example" }).website).toMatch(/http/); expect(profileSaveProblems({ ...ok, contact_email: "nope" }).contact_email).toBeTruthy();
    expect(profileSaveProblems({ ...ok, contact_phone: "abc" }).contact_phone).toBeTruthy(); expect(profileSaveProblems({ ...ok, contact_phone: "98765-43210" })).toEqual({});
    expect(profileSaveProblems({ ...ok, social_links: "javascript:alert(1)" }).social_links).toBeTruthy(); expect(profileSaveProblems({ ...ok, social_links: Array(7).fill("https://a.example").join("\n") }).social_links).toMatch(/at most 6/);
    expect(profileProblems({ ...ok, description: "too short" }).description).toBeTruthy();
  });
  it("what proof is asked for depends on the kind of organizer", () => {
    expect(profileProblems({ ...ok, org_type: "company", website: "" }).proof).toMatch(/website or upload/); expect(profileProblems({ ...ok, org_type: "company", website: "" }, true).proof).toBeUndefined();
    expect(profileProblems({ ...ok, org_type: "ngo", website: "" }).proof).toBeTruthy(); expect(profileProblems({ ...ok, org_type: "individual", website: "" }).proof).toMatch(/social page/);
    expect(profileProblems({ ...ok, org_type: "individual", website: "", social_links: "https://instagram.com/x" }).proof).toBeUndefined();
    expect(profileProblems({ ...ok, org_type: "community", website: "", previous_events: "Ran HackLKO 2025, 200 students" }).proof).toBeUndefined();
  });
  it("reports incomplete / complete / verified", () => { expect(profileState(blank, false)).toBe("incomplete"); expect(profileState(ok, false)).toBe("complete"); expect(profileState(blank, true)).toBe("verified"); });
  it("offers NGO and nonprofit organizer types", () => expect(ORG_TYPES.map((t) => t.key)).toEqual(expect.arrayContaining(["ngo", "nonprofit", "individual", "college"])));
});

describe("the completed hackathon form", () => {
  it.each([
    ["category", { category: "" }, /category/], ["timezone", { timezone: "" }, /timezone/], ["judging criteria", { judging_criteria: "short" }, /judged/],
    ["online instructions", { mode: "online", online_instructions: "" }, /take part online/],
  ])("refuses a draft with no %s", (_n, patch, re) => expect(draftProblems(good(patch as Partial<SubmissionDraft>), NOW).join()).toMatch(re as RegExp));
  it("an in-person event does not need online instructions", () => expect(draftProblems(good({ mode: "offline", city: "Lucknow", online_instructions: "" }), NOW)).toEqual([]));
  it("checks the registration window and results date against the event", () => {
    expect(draftProblems(good({ registration_start: "2026-11-06T09:00" }), NOW).join()).toMatch(/open before it closes/);
    expect(draftProblems(good({ registration_start: "2026-11-01T09:00" }), NOW)).toEqual([]);
    expect(draftProblems(good({ results_date: "2026-11-11T09:00" }), NOW).join()).toMatch(/before the event ends/);
    expect(draftProblems(good({ results_date: "2026-11-20T09:00" }), NOW)).toEqual([]);
  });
  it("only accepts http(s) links, and flags a bad one", () => {
    expect(draftProblems(good({ event_website: "javascript:alert(1)" }), NOW).join()).toMatch(/event website/); expect(draftProblems(good({ social_links: "https://x.com/a\nftp://b" }), NOW).join()).toMatch(/social link/);
    expect(draftProblems(good({ event_website: "https://hack.example" }), NOW)).toEqual([]);
  });
  it("catches prizes that add up to more than the stated pool, but not text it cannot compare", () => {
    expect(draftProblems(good({ prize_pool_text: "₹50,000", prizes: [{ title: "1st", amount: "₹40,000" }, { title: "2nd", amount: "₹20,000" }] }), NOW).join()).toMatch(/more than the stated prize pool/);
    expect(draftProblems(good({ prize_pool_text: "₹50,000", prizes: [{ title: "1st", amount: "₹30,000" }, { title: "2nd", amount: "₹20,000" }] }), NOW)).toEqual([]);
    expect(draftProblems(good({ prize_pool_text: "Over ₹1 lakh in prizes", prizes: [{ title: "1st", amount: "₹4,00,000" }] }), NOW)).toEqual([]);
    expect(moneyAmount("₹1,00,000")).toBe(100000); expect(moneyAmount("$500")).toBe(500); expect(moneyAmount("Worth ₹5")).toBeNull();
  });
  it("a stated pool with no itemised prizes needs prize terms", () => {
    expect(draftProblems(good({ prize_pool_text: "₹1,00,000", prizes: [] }), NOW).join()).toMatch(/prize terms/);
    expect(draftProblems(good({ prize_pool_text: "₹1,00,000", prizes: [], prize_terms: "Split among the top five teams." }), NOW)).toEqual([]);
  });
  it("internships and jobs have to be described", () => {
    expect(draftProblems(good({ benefits: ["jobs"] }), NOW).join()).toMatch(/internships or jobs/); expect(draftProblems(good({ benefits: ["certificates"] }), NOW)).toEqual([]);
    expect(draftProblems(good({ benefits: ["internships"], benefits_note: "Two paid internships from our sponsor" }), NOW)).toEqual([]);
  });
  it("round-trips every new field through the database row", () => {
    const d = good({ timezone: "UTC", country: "India", state: "UP", accessibility: "Ramp", code_of_conduct: "Be kind", participation_fee: "Free", benefits: ["mentorship"], social_links: "https://a.example\nhttps://b.example", registration_start: "2026-11-01T09:00" });
    const row = toRow(d); expect(row.social_links).toEqual(["https://a.example", "https://b.example"]); expect(row.benefits).toEqual(["mentorship"]);
    const back = fromRow(row as unknown as Record<string, unknown>); expect(back).toMatchObject({ timezone: "UTC", state: "UP", accessibility: "Ramp", registration_start: "2026-11-01T09:00", social_links: "https://a.example\nhttps://b.example" });
  });
  it("never sends status or review fields to the database", () => { const row = toRow(good()) as Record<string, unknown>; for (const k of ["status", "reviewer_id", "review_sections", "version", "reviewed_by", "published_hackathon_id", "owner_id"]) expect(k in row).toBe(false); });
});

describe("review workflow rules", () => {
  it("nothing is editable while a submission is in review (waiting or picked up)", () => { for (const s of ["pending_review", "under_review"] as const) { expect(canEdit(s)).toBe(false); expect(canSubmit(s)).toBe(false); expect(inReview(s)).toBe(true); } });
  it("the owner can edit after changes, rejection, approval or suspension", () => { for (const s of ["draft", "changes_requested", "rejected", "approved", "unpublished"] as const) expect(canEdit(s)).toBe(true); });
  it("only a never-submitted draft can be deleted", () => { expect(canDelete("draft", false, 0)).toBe(true); expect(canDelete("draft", false, 2)).toBe(false); expect(canDelete("rejected", false, 1)).toBe(false); expect(canDelete("draft", true, 0)).toBe(false); });
  it("labels: suspended is the organizer's word for unpublished, under review is its own step", () => { expect(STATUS_META.unpublished.label).toBe("Suspended"); expect(STATUS_META.under_review.label).toBe("Under review"); });
  it("section keys and labels match what the database accepts", () => { expect(REVIEW_SECTIONS.map((x) => x.key).sort()).toEqual(["basics", "dates", "eligibility", "format", "media", "organizer", "prizes", "registration", "rules", "tracks"]); expect(sectionLabel("dates")).toBe("Dates"); expect(sectionLabel("zzz")).toBe("zzz"); });
});

describe("rows", () => {
  it("round-trips through the database shape and drops blank list rows", () => {
    const d = good({ prizes: [{ title: "Winner", amount: "₹1" }, { title: "  " }], faqs: [{ q: "Q", a: "A" }, { q: "", a: "" }], max_participants: "50", registration_deadline: "2026-11-05T18:00" });
    const row = toRow(d);
    expect(row.prizes).toHaveLength(1); expect(row.faqs).toHaveLength(1); expect(row.max_participants).toBe(50); expect(row.tagline).toBe("Build for campus life");
    expect(row.external_url).toBeNull();
    const back = fromRow({ ...row });
    expect(back.title).toBe(d.title); expect(back.max_participants).toBe("50"); expect(back.start_date).toBe(d.start_date); expect(back.registration_deadline).toBe(d.registration_deadline);
  });
  it("never sends status or review columns", () => { const k = Object.keys(toRow(good())); for (const bad of ["status", "owner_id", "reviewed_by", "review_note", "published_hackathon_id"]) expect(k).not.toContain(bad); });
  it("drops application questions for an externally registered event", () => expect(toRow(good({ registration_mode: "external", external_url: "https://x.io", custom_questions: [{ id: "a", label: "Q", type: "text", required: false }] })).custom_questions).toEqual([]));
});

describe("status rules", () => {
  it("lets the owner edit everything except a submission under review", () => { expect(canEdit("pending_review")).toBe(false); for (const s of ["draft", "changes_requested", "approved", "rejected", "unpublished"] as const) expect(canEdit(s)).toBe(true); });
  it("lets only unpublished drafts be deleted", () => { expect(canDelete("draft", false)).toBe(true); expect(canDelete("rejected", false)).toBe(false); expect(canDelete("approved", true)).toBe(false); expect(canDelete("draft", true)).toBe(false); expect(canDelete("pending_review", false)).toBe(false); });
  it("scores completeness", () => { expect(completeness(emptyDraft())).toBeLessThan(25); expect(completeness(good())).toBe(100); });
});

describe("uploads", () => {
  it("accepts only the right types and sizes", () => {
    expect(fileProblem({ type: "image/png", size: 100 }, "banner")).toBeNull(); expect(fileProblem({ type: "image/svg+xml", size: 100 }, "banner")).toMatch(/PNG/);
    expect(fileProblem({ type: "image/png", size: 6 * 1048576 }, "banner")).toMatch(/too large/); expect(fileProblem({ type: "application/pdf", size: 1 }, "document")).toBeNull();
    expect(fileProblem({ type: "application/zip", size: 1 }, "document")).toMatch(/PDF/); expect(fileProblem({ type: "application/pdf", size: 11 * 1048576 }, "document")).toMatch(/too large/);
  });
  it("writes only inside the person's own folder", () => { expect(bannerPath("U1", "image/jpeg", "abc")).toBe("U1/abc.jpg"); expect(documentPath("U1", "S1", "abc")).toBe("U1/S1/abc.pdf"); });
});

describe("registrationState", () => {
  const base = { ended: false, registrationOpen: true, deadline: "2026-11-05T18:00:00Z", capacity: 10, participants: 3, studentOnly: false, isStudent: false, teamMin: 1, allowsSolo: true, hasApplication: false, isOrganizer: false, now: NOW };
  it("opens when everything allows it", () => expect(registrationState(base)).toBe("open"));
  it("explains each way it can be closed, in priority order", () => {
    expect(registrationState({ ...base, isOrganizer: true, hasApplication: true })).toBe("organizer");
    expect(registrationState({ ...base, hasApplication: true, ended: true })).toBe("registered");
    expect(registrationState({ ...base, ended: true })).toBe("ended");
    expect(registrationState({ ...base, registrationOpen: false })).toBe("closed");
    expect(registrationState({ ...base, deadline: "2026-10-01T00:00:00Z" })).toBe("deadline");
    expect(registrationState({ ...base, participants: 10 })).toBe("full");
    expect(registrationState({ ...base, studentOnly: true })).toBe("student_only");
    expect(registrationState({ ...base, studentOnly: true, isStudent: true })).toBe("open");
    expect(registrationState({ ...base, capacity: null, participants: 9999 })).toBe("open");
  });
});

describe("answerProblem", () => {
  const qs = [{ id: "college", label: "College", type: "text" as const, required: true }, { id: "track", label: "Track", type: "choice" as const, required: false, options: ["AI", "Web"] }, { id: "repo", label: "Repo", type: "url" as const, required: false }];
  it("requires required answers", () => expect(answerProblem(qs, {})).toMatch(/College/));
  it("checks choices and links, allows optional blanks", () => {
    expect(answerProblem(qs, { college: "X" })).toBeNull(); expect(answerProblem(qs, { college: "X", track: "Games" })).toMatch(/choices/);
    expect(answerProblem(qs, { college: "X", repo: "ftp://x" })).toMatch(/link/); expect(answerProblem(qs, { college: "X", repo: "https://github.com/a/b" })).toBeNull();
    expect(answerProblem(qs, { college: "x".repeat(301) })).toMatch(/too long/);
  });
  it("makes ids from labels, unique among the others", () => { expect(questionId("College name!", [])).toBe("college_name"); expect(questionId("College name", ["college_name"])).toBe("college_name_2"); expect(questionId("???", [])).toBe("question"); });
});

describe("CSV export", () => {
  it("neutralises spreadsheet formulas and quotes", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe(`"'=HYPERLINK(""http://x"")"`); expect(csvCell("+1")).toBe(`"'+1"`); expect(csvCell("@a")).toBe(`"'@a"`); expect(csvCell("-1")).toBe(`"'-1"`);
    expect(csvCell("a,b\nc")).toBe(`"a,b c"`); expect(csvCell(null)).toBe(`""`); expect(csvCell(5)).toBe(`"5"`);
  });
  const row = (o: Partial<ApplicationRow> = {}): ApplicationRow => ({ id: "1", status: "shortlisted", created_at: "2026-10-20T10:00:00Z", reviewer_note: null, participants: 1, team_id: null, team_name: null, contact: "=cmd", answers: { college: "SRMCEM" },
    applicant: { id: "u", full_name: "Ann Lee", username: "ann", headline: null, college: "SRMCEM", avatar_url: null }, members: [], ...o });
  it("exports one line per application with the organizer's own questions as columns", () => {
    const csv = applicationsCsv([row(), row({ id: "2", team_id: "t", team_name: "Rockets", participants: 2, members: [{ id: "a", full_name: "A", username: "a", role: "owner" }, { id: "b", full_name: "B", username: "b", role: "member" }] })], [{ id: "college", label: "College", type: "text", required: true }]);
    const lines = csv.split("\r\n"); expect(lines).toHaveLength(3); expect(lines[0]).toContain('"College"'); expect(lines[1]).toContain('"Shortlisted"'); expect(lines[1]).toContain(`"'=cmd"`); expect(lines[2]).toContain('"Rockets"'); expect(lines[2]).toContain('"A; B"');
  });
  it("filters by status and search", () => {
    const rows = [row(), row({ id: "2", status: "rejected", applicant: { id: "v", full_name: "Bo", username: "bo", headline: null, college: "IIT", avatar_url: null } })];
    expect(filterApplications(rows, { status: "all", q: "" })).toHaveLength(2); expect(filterApplications(rows, { status: "rejected", q: "" })).toHaveLength(1); expect(filterApplications(rows, { status: "all", q: "iit" })[0].id).toBe("2"); expect(filterApplications(rows, { status: "all", q: "zzz" })).toHaveLength(0);
  });
});
