// One command to re-run the regression checks on YOUR copy of the project:
//
//   node scripts/verify-all.mjs                 everything below
//   node scripts/verify-all.mjs --skip-live     don't contact Supabase (offline)
//   node scripts/verify-all.mjs --skip-build    skip the (slowest) production build
//   node scripts/verify-all.mjs --only tests    run just the steps whose name contains "tests"
//
// It never needs an account or a password. The live step only uses your PUBLIC key, exactly like a stranger would.
// Exit code 0 = everything passed, 1 = something failed (the last lines of its output are printed).
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const only = args.includes("--only") ? (args[args.indexOf("--only") + 1] || "").toLowerCase() : "";
const win = process.platform === "win32";
const tsconfig = process.env.VERIFY_ALL_TSCONFIG || "tsconfig.app.json"; // (only overridden to test the failure path)

const lastMatch = (text, re) => { const m = text.match(re); return m ? m : null; };
const STEPS = [
  { name: "TypeScript", cmd: "npx", args: ["tsc", "--noEmit", "-p", tsconfig],
    detail: (out, ok) => (ok ? "0 errors" : `${(out.match(/error TS/g) || []).length || "some"} error(s)`) },
  { name: "Frontend tests", cmd: "npx", args: ["vitest", "run"],
    detail: (out) => { const t = lastMatch(out, /Tests\s+(?:(\d+) failed \| )?(\d+) passed/); const f = lastMatch(out, /Test Files\s+(?:(\d+) failed \| )?(\d+) passed/); return t ? `${t[2]} passed${t[1] ? `, ${t[1]} FAILED` : ""} in ${f ? f[2] : "?"} files` : "no result found"; } },
  { name: "Production build", cmd: "npx", args: ["vite", "build"], skip: flag("skip-build"),
    detail: (out) => { const m = lastMatch(out, /built in ([\d.]+m?s)/); return m ? `built in ${m[1]}` : "see output"; } },
  { name: "Live privacy check", cmd: "node", args: ["scripts/verify-contact-privacy.mjs"], skip: flag("skip-live"),
    detail: (out) => { const l = out.trim().split("\n").filter(Boolean); return (l.find((x) => /ALL CHECKS PASSED|CHECK\(S\) FAILED/.test(x)) || l.at(-1) || "").trim().slice(0, 90); } },
];

const rows = [];
for (const s of STEPS) {
  if (s.skip || (only && !s.name.toLowerCase().includes(only))) { rows.push({ name: s.name, status: "SKIP", detail: s.skip ? "skipped by flag" : "not selected", secs: 0 }); continue; }
  process.stdout.write(`running ${s.name} ... `);
  const t0 = Date.now();
  const r = spawnSync(s.cmd, s.args, { encoding: "utf8", shell: win, maxBuffer: 200 * 1024 * 1024, env: { ...process.env, CI: "1", FORCE_COLOR: "0" } });
  const out = `${r.stdout || ""}\n${r.stderr || ""}`.replace(/\x1b\[[0-9;]*m/g, ""); // some tools colour their output even when told not to
  const ok = r.status === 0;
  const secs = Math.round((Date.now() - t0) / 1000);
  console.log(ok ? "ok" : "FAILED");
  rows.push({ name: s.name, status: ok ? "PASS" : "FAIL", detail: s.detail(out, ok), secs, out });
}

const pad = (s, n) => String(s).padEnd(n);
console.log(`\n${pad("STEP", 22)}${pad("RESULT", 8)}${pad("TIME", 7)}DETAIL`);
for (const r of rows) console.log(`${pad(r.name, 22)}${pad(r.status, 8)}${pad(r.secs ? r.secs + "s" : "-", 7)}${r.detail}`);

const failed = rows.filter((r) => r.status === "FAIL");
for (const r of failed) { console.log(`\n--- ${r.name}: last lines of its output ---`); console.log(r.out.trim().split("\n").slice(-14).join("\n")); }

console.log("\nNot covered by this command (they need tools that are not part of the project):");
console.log("  - the database security suite (a real Postgres 16; 742 tests were run when the migrations were written)");
console.log("  - real-browser layout and accessibility checks, and signed-in verification of the live site (see docs/final-verification-report.md)");
console.log(failed.length === 0 ? "\nALL SELECTED CHECKS PASSED" : `\n${failed.length} CHECK(S) FAILED`);
process.exit(failed.length === 0 ? 0 : 1);
