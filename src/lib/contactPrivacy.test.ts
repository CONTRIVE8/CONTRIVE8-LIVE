/**
 * REPOSITORY-WIDE GUARD for Phase 1b: nothing in the app may read, search by, write or log another
 * person's email or phone. These tests read the SOURCE, so a future change that reintroduces such a
 * path fails here before it ships. (The database tests prove the data itself is protected; this proves
 * the code doesn't go looking for it in the wrong place.)
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Windows reports `src\\a\\b.ts`; compare everything as `src/a/b.ts`. */
export const toPosix = (p: string) => p.replace(/\\/g, "/");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(toPosix(p));
  }
  return out;
}
const isTest = (p: string) => /\.test\.(ts|tsx)$/.test(p) || p.includes("/test/");
const SOURCE = walk("src").filter((p) => !isTest(p) && !p.endsWith("integrations/supabase/types.ts") && !p.includes("data/mockData"));
/** Files on Windows may use CRLF line endings; read them as plain LF text. */
const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const WORD = /\b(email|phone)\b/i;

// The ONLY places allowed to ask the database for contact details, and what they may query.
const CONTACT_READERS: Record<string, string> = {
  "src/contexts/AuthContext.tsx": "your OWN contact row (the database returns only yours)",
  "src/lib/adminContacts.ts": "admin-only lookup (the database returns rows only to admins)",
};
const ADMIN_LOOKUP_USERS = ["src/components/admin/UserProfileDrawer.tsx"];

/** every `.from("table").select("...")` in a file: [table, select string] */
function selects(src: string): [string, string][] {
  const re = /\.from\(\s*["'](\w+)["']\s*\)\s*\.select\(\s*(["'`])([\s\S]*?)\2/g;
  return [...src.matchAll(re)].map((m) => [m[1], m[3]]);
}

describe("no code asks for contact details from the wrong place", () => {
  it("scans a meaningful amount of source (so these tests can't pass by scanning nothing)", () => {
    expect(SOURCE.length).toBeGreaterThan(150);
    const total = SOURCE.flatMap((p) => selects(read(p))).length;
    expect(total).toBeGreaterThan(80);
  });

  it("no query selects email or phone from anywhere except the protected profile_private table", () => {
    const offenders: string[] = [];
    for (const p of SOURCE) {
      for (const [table, cols] of selects(read(p))) {
        if (WORD.test(cols) && table !== "profile_private") offenders.push(`${p}: from("${table}").select("${cols.trim().slice(0, 70)}")`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("every query that DOES read contact details is in an approved file, on profile_private", () => {
    const readers = new Set<string>();
    for (const p of SOURCE) {
      for (const [table, cols] of selects(read(p))) {
        if (table === "profile_private" && WORD.test(cols)) readers.add(p);
      }
    }
    expect([...readers].sort()).toEqual(Object.keys(CONTACT_READERS).sort());
  });

  it("nobody FILTERS or SEARCHES by email or phone (that would let anyone probe for addresses)", () => {
    const offenders: string[] = [];
    const re = /\.(or|eq|neq|ilike|like|in|match|filter)\(\s*[`"'][^`"']*\b(email|phone)\b/g;
    for (const p of SOURCE) for (const m of read(p).matchAll(re)) offenders.push(`${p}: ${m[0]}`);
    expect(offenders).toEqual([]);
  });

  it("search code never mentions email or phone (comments aside)", () => {
    const code = read("src/hooks/useSearch.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    expect(code).not.toMatch(WORD);
  });

  it("nothing writes email or phone onto the public profiles table", () => {
    const offenders: string[] = [];
    const re = /\.from\(\s*["']profiles["']\s*\)\s*\.(update|insert|upsert)\(\s*\{[^}]*\b(email|phone)\b/g;
    for (const p of SOURCE) for (const m of read(p).matchAll(re)) offenders.push(p);
    expect(offenders).toEqual([]);
  });

  it("no code logs contact details", () => {
    const offenders: string[] = [];
    for (const p of SOURCE) {
      read(p).split("\n").forEach((line, i) => {
        if (/console\.(log|info|debug|warn|error)\(/.test(line) && WORD.test(line)) offenders.push(`${p}:${i + 1}: ${line.trim().slice(0, 90)}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it("other people's profile data comes back without contact fields (no hook still declares an email field)", () => {
    for (const p of ["src/hooks/useConnections.ts", "src/hooks/useMentors.ts", "src/hooks/useTalents.ts", "src/hooks/useSearch.ts", "src/hooks/useNetwork.ts"]) {
      expect(read(p), p).not.toMatch(/^\s+email\??:\s*string/m);
    }
  });
});

describe("the admin contact lookup stays on admin screens", () => {
  it("is imported only by the approved admin files", () => {
    const users = SOURCE.filter((p) => /from\s+["']@\/lib\/adminContacts["']/.test(read(p))).sort();
    expect(users).toEqual([...ADMIN_LOOKUP_USERS].sort());
  });
  it("those files are all admin screens/hooks", () => {
    for (const p of ADMIN_LOOKUP_USERS) expect(p).toMatch(/admin/i);
  });
});

describe("how your own contact details are handled", () => {
  const auth = read("src/contexts/AuthContext.tsx");
  it("your own email and phone are read from the protected table", () => {
    expect(auth).toMatch(/from\("profile_private"\)\.select\("email, phone"\)/);
  });
  it("phone is saved to the protected table, never to profiles", () => {
    // saved by the set_my_phone() function: a direct upsert is refused by the database (it also writes the id column)
    expect(auth).toMatch(/rpc\("set_my_phone"/);
    expect(auth).not.toMatch(/from\("profile_private"\)\.upsert/);
    expect(auth).toMatch(/delete publicUpdates\.phone/);
    expect(auth).toMatch(/delete publicUpdates\.email/);
  });
});

describe("the generated database types match the protected design", () => {
  const types = read("src/integrations/supabase/types.ts");
  const profilesRow = types.slice(types.indexOf("      profiles: {"), types.indexOf("      profiles: {") + 3000).split("Insert:")[0];
  it("profiles no longer has an email or phone column (if this fails, regenerate the Supabase types after running the migration)", () => {
    expect(profilesRow).not.toMatch(/^\s+(email|phone)\??:/m);
  });
  it("profile_private exists and holds the contact details", () => {
    const priv = types.slice(types.indexOf("      profile_private: {"), types.indexOf("      profile_private: {") + 900);
    expect(priv).toContain("Row:");
    const row = priv.split("Row:")[1].split("Insert:")[0];
    for (const col of ["id", "email", "phone"]) expect(row, col).toMatch(new RegExp(`\\b${col}\\b`));
  });
  // NOTE: Supabase's type generator lists every column in Insert/Update and cannot show column-level
  // permissions, so "email can't be written" is NOT checked here. That rule is enforced by the database
  // (no write privilege on the column + a trigger) and proven by the database test suite and
  // scripts/verify-contact-privacy.mjs against the live API.
});

describe("test helpers", () => {
  it("treats Windows paths and POSIX paths the same", () => {
    expect(toPosix("src\\contexts\\AuthContext.tsx")).toBe("src/contexts/AuthContext.tsx");
    expect(toPosix("src/lib/adminContacts.ts")).toBe("src/lib/adminContacts.ts");
  });
});
