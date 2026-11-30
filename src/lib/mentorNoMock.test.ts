import { readFileSync, readdirSync } from "node:fs";

// every file under a folder, including sub-folders (the meeting room lives in components/mentor/meeting)
const filesUnder = (dir: string): string[] => readdirSync(join(__dirname, "..", "..", dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const MENTOR_FILES = [
  "src/pages/dashboard/MentorDashboard.tsx", "src/pages/dashboard/MentorRequests.tsx",
  "src/pages/dashboard/MentorSessions.tsx", "src/pages/dashboard/MentorFeedback.tsx",
  "src/pages/dashboard/MentorAvailability.tsx", "src/pages/dashboard/MentorCalendar.tsx", "src/pages/dashboard/MentorProfile.tsx",
  ...readdirSync(join(root, "src/pages/mentors")).map((f) => `src/pages/mentors/${f}`), "src/hooks/useStories.ts", "src/lib/stories.ts",
  "src/pages/dashboard/SessionPage.tsx", "src/pages/admin/MentorApprovals.tsx", "src/pages/admin/MentorApplicationReview.tsx",
  "src/hooks/useAdminMentorApplications.ts", "src/hooks/useMentorApplicationDocs.ts", "src/lib/mentorApplication.ts",
  "src/hooks/useMentors.ts", "src/hooks/useMentorPlatform.ts", "src/hooks/useAdminData.ts",
  ...filesUnder("src/components/mentor"),
];

describe("the mentor feature has no mock data in production flows", () => {
  it.each(MENTOR_FILES)("%s does not import mock data or use demo ids", (file) => {
    const src = read(file);
    expect(src, file).not.toMatch(/from\s+["']@\/data\/mockData["']/);
    expect(src, file).not.toMatch(/\bmock[A-Z]\w*/);
    expect(src, file).not.toMatch(/["']demo_/);
    expect(src, file).not.toMatch(/isDemoId/);
  });

  it("the mock file no longer contains mentor or admin placeholder data", () => {
    const src = read("src/data/mockData.ts");
    for (const name of ["mockMentors", "mockMentees", "mockMentorStats", "mockMentorRequests", "mockMentorSessions", "mockMentorImpact", "mockMentorResources", "mockMentorApplications", "mockAdminUsers"]) {
      expect(src, name).not.toContain(name);
    }
  });
});

describe("approval goes through the single database transaction", () => {
  it("the admin hook calls admin_review_mentor_application and does not write the mentor tables itself", () => {
    const src = read("src/hooks/useAdminData.ts");
    expect(src).toContain("admin_review_mentor_application");
    expect(src).not.toMatch(/from\("mentors"\)\s*\.\s*insert/);
    expect(src).not.toMatch(/from\("mentor_applications"\)\s*\.\s*update/);
    expect(src).not.toMatch(/is_mentor:\s*true/);
  });
  it("declining requires a reason in the review screen, and the hook refuses an empty one too", () => {
    expect(read("src/pages/admin/MentorApplicationReview.tsx")).toMatch(/needsText && !text\.trim\(\)/);
    expect(read("src/hooks/useAdminMentorApplications.ts")).toMatch(/Please give the applicant a reason/);
  });
  it("every decision on the review page is a database function; the page never writes the mentor tables itself", () => {
    const src = read("src/hooks/useAdminMentorApplications.ts");
    for (const fn of ["admin_review_mentor_application", "admin_suspend_mentor", "admin_reinstate_mentor", "admin_list_mentor_applications", "admin_get_mentor_application"]) expect(src).toContain(fn);
    for (const f of ["src/hooks/useAdminMentorApplications.ts", "src/pages/admin/MentorApplicationReview.tsx", "src/pages/admin/MentorApprovals.tsx", "src/hooks/useMentors.ts"]) {
      const code = read(f);
      expect(code, f).not.toMatch(/from\("mentors"\)\s*\.\s*(insert|update|upsert|delete)/);
      expect(code, f).not.toMatch(/from\("mentor_applications"\)\s*\.\s*(update|upsert|delete)/);
      expect(code, f).not.toMatch(/from\("user_roles"\)/);
      expect(code, f).not.toMatch(/is_mentor:\s*true/);
    }
  });
  it("the applicant submits through submit_mentor_application and never inserts a status itself", () => {
    const src = read("src/hooks/useMentors.ts");
    expect(src).toContain("submit_mentor_application");
    expect(src).not.toMatch(/from\("mentor_applications"\)\s*\.\s*insert/);
  });
});

describe("secrets and trust", () => {
  it("no service-role key or LiveKit secret appears in browser code", () => {
    const files = [...MENTOR_FILES, "src/lib/mentorPlatform.ts"];
    for (const f of files) {
      const src = read(f);
      expect(src, f).not.toMatch(/SERVICE_ROLE|service_role|apiSecret|import\.meta\.env\.\w*(SECRET|SERVICE)/);
    }
  });
  it("the meeting function never uses a service-role key and reads credentials only from the environment", () => {
    const fn = read("supabase/functions/mentor-meeting/index.ts");
    expect(fn).not.toMatch(/SERVICE_ROLE/);
    expect(fn).toContain('Deno.env.get("LIVEKIT_API_SECRET")');
    expect(fn).not.toMatch(/user_id\s*:\s*body\.user_id[^)]*identity/); // identity always comes from the database answer
    expect(fn).toMatch(/identity: data\.identity/);
  });
  it("the not-configured answer is given before the database is touched", () => {
    const fn = read("supabase/functions/mentor-meeting/index.ts");
    expect(fn.indexOf("not_configured")).toBeGreaterThan(-1);
    expect(fn.indexOf("not_configured")).toBeLessThan(fn.indexOf('rpc("mentor_meeting_join"'));
  });
});
