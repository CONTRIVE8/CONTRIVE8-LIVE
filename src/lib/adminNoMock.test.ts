import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dirs = ["src/pages/admin", "src/components/admin"];
const files = dirs.flatMap((d) => readdirSync(d).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).map((f) => join(d, f)));
files.push("src/hooks/useAdmin.ts", "src/hooks/useAdminData.ts", "src/lib/adminApi.ts");
const read = (p: string) => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("admin dashboard has no mock data and no unsafe browser writes", () => {
  it("never imports mock data or demo ids", () => {
    for (const p of files) expect(read(p), p).not.toMatch(/mockData|isDemoId|demo-/);
  });
  it("never writes protected tables straight from the browser", () => {
    const re = /\.from\(\s*["'](user_roles|content_reports|ai_settings|broadcast_messages|platform_settings|admin_audit_log)["']\s*\)\s*\.(insert|update|upsert|delete)/;
    for (const p of files) expect(read(p), p).not.toMatch(re);
  });
  it("never touches a service-role key", () => {
    for (const p of files) expect(read(p), p).not.toMatch(/service_role|SERVICE_ROLE/);
  });
  it("sign-up page offers no admin signup", () => {
    const auth = read("src/pages/Auth.tsx");
    expect(auth).not.toMatch(/assign_admin_role|admin signup|adminCode/i);
  });
  it("self-chosen roles go through set_my_base_role and never mentor/admin", () => {
    const ctx = read("src/contexts/AuthContext.tsx");
    expect(ctx).toContain("set_my_base_role");
    expect(ctx).not.toMatch(/from\(\s*["']user_roles["']\s*\)\s*\.(insert|update|upsert|delete)/);
  });
  it("maintenance gate wraps the routes", () => {
    expect(read("src/App.tsx")).toMatch(/<MaintenanceGate>[\s\S]*<Routes>[\s\S]*<\/MaintenanceGate>/);
  });
});
