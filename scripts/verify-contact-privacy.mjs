// Checks your LIVE Supabase API the way an attacker with only the public key would.
//   node scripts/verify-contact-privacy.mjs
//
// The default run needs NO account and NO password: it only uses your PUBLIC key, exactly like a stranger on the
// internet would. It checks the logged-out side. Checking what a SIGNED-IN user can see is a separate, optional mode
// (see below) that is not part of the routine and is currently NOT performed - see docs/security-verification.md.
// Finds your project URL and PUBLIC key automatically (see findSettings below). Run it from the project root.
// It sends only READ requests, and it never prints any data values - only pass/fail and column names.
import { readFileSync, existsSync } from "node:fs";

// Where the URL and the PUBLIC (publishable/anon) key come from, in order:
//   1. command line:   --url https://xxxx.supabase.co --key <public key>
//   2. environment:    SUPABASE_TEST_URL / SUPABASE_TEST_KEY
//   3. Vite env files: .env, .env.local, .env.development(.local), .env.production(.local)
//   4. the app's own generated client file: src/integrations/supabase/client.ts (this is where YOUR project keeps them)
// Only the public key is ever used - never a service-role key. Values are never printed.
function readEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  const text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || raw.trim().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

function findSettings() {
  const tried = [];
  let url = arg("url") || process.env.SUPABASE_TEST_URL;
  let key = arg("key") || process.env.SUPABASE_TEST_KEY;
  let source = url && key ? "command line / environment" : "";

  if (!(url && key)) {
    for (const f of [".env", ".env.local", ".env.development", ".env.development.local", ".env.production", ".env.production.local"]) {
      tried.push(f);
      const e = readEnvFile(f);
      url ||= e.VITE_SUPABASE_URL || (e.VITE_SUPABASE_PROJECT_ID ? `https://${e.VITE_SUPABASE_PROJECT_ID}.supabase.co` : undefined);
      key ||= e.VITE_SUPABASE_PUBLISHABLE_KEY || e.VITE_SUPABASE_ANON_KEY;
      if (url && key) { source = f; break; }
    }
  }
  if (!(url && key)) {
    const clientFile = "src/integrations/supabase/client.ts";
    tried.push(clientFile);
    if (existsSync(clientFile)) {
      const text = readFileSync(clientFile, "utf8");
      url ||= text.match(/SUPABASE_URL\s*=\s*["']([^"']+)["']/)?.[1];
      key ||= text.match(/SUPABASE_(?:PUBLISHABLE|ANON)_KEY\s*=\s*["']([^"']+)["']/)?.[1];
      if (url && key) source = clientFile;
    }
  }
  return { url: (url || "").replace(/\/$/, ""), key: key || "", source, tried };
}

const { url: base, key, source, tried } = findSettings();
if (!base || !key) {
  console.error("Couldn't find your Supabase URL and public key.");
  console.error(`Looked in: ${tried.join(", ") || "(nothing)"} (run this from the project root, the folder with package.json).`);
  console.error("You can also pass them directly:  node scripts/verify-contact-privacy.mjs --url https://YOUR-PROJECT.supabase.co --key YOUR_PUBLIC_KEY");
  process.exit(2);
}
if (/service_role/i.test(key) || /"role"\s*:\s*"service_role"/.test(Buffer.from(key.split(".")[1] || "", "base64").toString("utf8"))) {
  console.error("That looks like a SERVICE-ROLE key. Never use one here - it bypasses all the protections being tested. Use the public (anon/publishable) key.");
  process.exit(2);
}
console.log(`Checking ${new URL(base).host} using the public key from ${source}.\n`);

let failed = 0;
let unsure = 0;
const pass = (m) => console.log(`PASS  ${m}`);
const inconclusive = (m) => { unsure++; console.log(`????  INCONCLUSIVE: ${m}`); };
const fail = (m) => { failed++; console.log(`FAIL  ${m}`); };

async function get(path) {
  const res = await fetch(`${base}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  let body = null; try { body = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, body };
}
const looksLikeData = (r) => r.status === 200 && Array.isArray(r.body) && r.body.length > 0;

// 1-2. The old columns must be gone: asking for them has to be an error, never data.
for (const col of ["email", "phone"]) {
  const r = await get(`profiles?select=${col}&limit=1`);
  if (looksLikeData(r)) fail(`profiles.${col} is STILL readable by anyone with the public key`);
  else if (r.status === 200) pass(`profiles.${col}: no data returned (table empty or column gone)`);
  else pass(`profiles.${col} is refused (HTTP ${r.status}${r.body?.code ? ", " + r.body.code : ""})`);
}

// 3. Searching profiles by email must not work (it used to let anyone probe for addresses).
{
  const r = await get(`profiles?select=id&email=ilike.*a*&limit=1`);
  if (looksLikeData(r)) fail("profiles can still be searched by email");
  else pass(`searching profiles by email is refused (HTTP ${r.status})`);
}

// 4. 'select *' on profiles still works (it is the public profile) but must carry NO contact fields.
{
  const r = await get("profiles?select=*&limit=5");
  if (r.status !== 200 || !Array.isArray(r.body)) fail(`profiles is no longer readable at all (HTTP ${r.status}) - the public profile should still work`);
  else if (r.body.length === 0) inconclusive("a logged-out visitor sees no profile rows at all, so there was nothing to inspect (the columns not existing, above, is the real proof). Sign-in mode below checks this properly");
  else {
    const keys = new Set(r.body.flatMap((row) => Object.keys(row)));
    const leaked = ["email", "phone"].filter((k) => keys.has(k));
    if (leaked.length) fail(`profiles rows still contain: ${leaked.join(", ")}`);
    else pass(`public profiles are readable and contain no contact fields (${keys.size} columns)`);
  }
}

// 5. The protected table must refuse a logged-out visitor outright.
{
  const r = await get("profile_private?select=*&limit=1");
  if (r.status === 404 || ["42P01", "PGRST205"].includes(r.body?.code)) fail("profile_private doesn't exist yet - has the migration been run (and the API schema cache refreshed)?");
  else if (looksLikeData(r)) fail("profile_private is READABLE by a logged-out visitor");
  else if (r.status === 200) fail("profile_private answered a logged-out request with 200 (empty). It should be refused (401/403), which suggests the privileges were not tightened");
  else pass(`profile_private refuses a logged-out visitor (HTTP ${r.status}${r.body?.code ? ", " + r.body.code : ""})`);
}


// 6. (Phase 4) The retired follows table must refuse a logged-out visitor: the follow graph is no longer public.
{
  const r = await get("follows?select=*&limit=1");
  if (looksLikeData(r)) fail("the follows table is still READABLE by a logged-out visitor (who follows whom is public)");
  else if (r.status === 200) fail("follows answered a logged-out request with 200 (empty). It should be refused (401/403) - has the Phase 4 migration (retire_follows) been run?");
  else pass(`follows refuses a logged-out visitor (HTTP ${r.status}${r.body?.code ? ", " + r.body.code : ""})`);
}

// ---------------------------------------------------------------------------------------------
// Signed-in checks (OPTIONAL, only if you pass --email; nothing here runs by default):
//   node scripts/verify-contact-privacy.mjs --email someone@example.com
// No account is stored or required by this project. If you ever use this, a normal (non-admin) account gives the
// strongest result. The password is asked for with
// hidden input (or taken from VERIFY_PASSWORD) and is only sent to Supabase's sign-in endpoint.
// Read-only by default: nothing is written, and no email, phone or token is ever printed.
// Add --try-write for ONE extra check that attempts (and expects to be refused) a write to your own email column.
// ---------------------------------------------------------------------------------------------
async function askHidden(question) {
  if (process.env.VERIFY_PASSWORD) return process.env.VERIFY_PASSWORD;
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (str) => { if (str.includes(question)) process.stdout.write(str); else if (str.includes("\n") || str.includes("\r")) process.stdout.write("\n"); };
  return new Promise((resolve) => rl.question(question, (answer) => { rl.close(); resolve(answer); }));
}

const signInEmail = arg("email");
if (signInEmail) {
  console.log("\n--- signed-in checks ---");
  const password = await askHidden("Password for that test account (hidden): ");
  const login = await fetch(`${base}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: key, "content-type": "application/json" }, body: JSON.stringify({ email: signInEmail, password }),
  });
  const session = login.ok ? await login.json().catch(() => null) : null;
  if (!session?.access_token) { console.error(`Sign-in failed (HTTP ${login.status}). Check the email and password.`); process.exit(2); }
  const token = session.access_token; const me = session.user?.id;
  const getAs = async (path) => {
    const res = await fetch(`${base}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
    let body = null; try { body = await res.json(); } catch { /* not JSON */ }
    return { status: res.status, body };
  };

  // A. what this user can see of the contact table
  const own = await getAs("profile_private?select=id,email&limit=200");
  if (own.status !== 200 || !Array.isArray(own.body)) fail(`a signed-in user couldn't read their own contact record (HTTP ${own.status})`);
  else {
    const rows = own.body; const mine = rows.find((r) => r.id === me);
    if (!mine) fail("your account has no contact record (the migration should have created one for every profile)");
    else if (String(mine.email || "").toLowerCase() === String(signInEmail).toLowerCase()) pass("you can read your OWN contact record, and its email is your real sign-in email");
    else fail("your contact record's email does not match your sign-in email");
    if (rows.length > 1) {
      const role = await getAs(`user_roles?select=role&user_id=eq.${me}`);
      const isAdmin = Array.isArray(role.body) && role.body.some((r) => r.role === "admin");
      if (isAdmin) pass(`this account is an ADMIN, so seeing all ${rows.length} contact records is expected. Use a normal account for the strongest check`);
      else fail(`a NON-admin account can read ${rows.length} contact records. It should see only its own`);
    } else if (mine) pass("a normal user sees ONLY their own contact record, nobody else's");
  }

  // B. someone else's record, asked for by id
  const others = await getAs(`profiles?select=id&id=neq.${me}&limit=1`);
  const other = Array.isArray(others.body) ? others.body[0]?.id : null;
  if (!other) inconclusive("couldn't find another user's profile to test against");
  else {
    const r = await getAs(`profile_private?select=id&id=eq.${other}`);
    const admin = (await getAs(`user_roles?select=role&user_id=eq.${me}`)).body?.some?.((x) => x.role === "admin");
    if (Array.isArray(r.body) && r.body.length === 0) pass("asking for ANOTHER user's contact record by id returns nothing");
    else if (admin) pass("(admin account) another user's record is readable, which is expected for admins");
    else fail("another user's contact record is readable by a normal signed-in user");
  }

  // C. the public profile, as a signed-in user: now there are rows, so this is a real inspection
  const prof = await getAs("profiles?select=*&limit=50");
  if (prof.status !== 200 || !Array.isArray(prof.body) || prof.body.length === 0) inconclusive(`couldn't read any profile rows while signed in (HTTP ${prof.status})`);
  else {
    const keys = new Set(prof.body.flatMap((row) => Object.keys(row)));
    const leaked = ["email", "phone"].filter((k) => keys.has(k));
    if (leaked.length) fail(`profiles rows still contain: ${leaked.join(", ")}`);
    else pass(`across ${prof.body.length} profile rows, no row has an email or phone field`);
  }

  // D. the old search-by-email trick, as a signed-in user
  const probe = await getAs("profiles?select=id&email=ilike.*a*&limit=1");
  if (probe.status === 200 && Array.isArray(probe.body) && probe.body.length > 0) fail("profiles can still be searched by email");
  else pass(`searching profiles by email is refused (HTTP ${probe.status})`);

  // E. (opt-in) the one WRITE check: can you forge the email column on your OWN record?
  //    Only runs with --try-write. It sends a single request that SHOULD be refused.
  if (process.argv.includes("--try-write")) {
    console.log("\n(--try-write) Sending ONE write attempt: setting your own contact email to a fake value. It should be refused.");
    const emailOf = async () => (await getAs(`profile_private?select=email&id=eq.${me}`)).body?.[0]?.email;
    const before = await emailOf();
    const res = await fetch(`${base}/rest/v1/profile_private?id=eq.${me}`, {
      method: "PATCH",
      headers: { apikey: key, Authorization: `Bearer ${token}`, "content-type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ email: "write-probe@invalid.example" }),
    });
    if (res.status >= 400) pass(`writing to the email column is refused (HTTP ${res.status})`);
    else {
      const after = await emailOf();
      if (after !== before) fail("THE EMAIL WAS CHANGED by a client write. Your contact email now holds a fake value: tell me immediately (it can be restored from your sign-in email)");
      else fail("the write was ACCEPTED (the value was forced back by the safety trigger, so nothing changed), but the column should have refused it outright. The column privileges are wider than designed");
    }
  }
}

const note = unsure ? ` (${unsure} check${unsure > 1 ? "s were" : " was"} inconclusive - see above)` : "";
console.log(failed === 0 ? `\nALL CHECKS PASSED${note}: contact details are not reachable and the retired follow table is closed${signInEmail ? "" : " (public key only)"}.` : `\n${failed} CHECK(S) FAILED${note} - private data may still be exposed. Do not rely on this until it passes.`);
if (!signInEmail) console.log("Scope: logged-out access (public key only). Signed-in verification was NOT performed - it is still pending (see docs/security-verification.md).");
process.exit(failed === 0 ? 0 : 1);
