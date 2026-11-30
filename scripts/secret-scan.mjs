#!/usr/bin/env node
/**
 * Dependency-free secret scanner (works without installing anything; Gitleaks in CI is the stronger check).
 *   node scripts/secret-scan.mjs              scan the working tree
 *   node scripts/secret-scan.mjs --staged     scan only what is about to be committed (used by the pre-commit hook)
 *   node scripts/secret-scan.mjs --history    scan every commit in the Git history, including deleted files (needs a real clone)
 * Findings are printed REDACTED (first 4 characters only). Exit code 1 when something is found.
 */
import { execSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";

const RULES = [
  ["Supabase / JWT service key", /eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/g, (m) => !isPublicAnonJwt(m)],
  ["OpenAI-style key", /\bsk-[A-Za-z0-9_-]{20,}\b/g],
  ["Google / Gemini API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ["Stripe / Razorpay secret", /\b(sk_live_|rk_live_|rzp_live_)[A-Za-z0-9]{10,}\b/g],
  ["Resend / SendGrid key", /\b(re_[A-Za-z0-9]{20,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,})\b/g],
  ["Private key block", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g],
  ["Database URL with password", /\bpostgres(?:ql)?:\/\/[^\s:@/]+:[^\s@/]{4,}@[^\s/]+/g, (m) => !/(password|your|example|placeholder|\[|<|\*\*\*)/i.test(m)],
  ["SMTP / secret assignment", /\b(SMTP_PASS(?:WORD)?|SERVICE_ROLE_KEY|JWT_SECRET|SECRET_KEY|CLIENT_SECRET|API_SECRET|PRIVATE_KEY)\s*[=:]\s*["']?[A-Za-z0-9_\-/+=.]{16,}["']?/g, (m) => !/(your|example|placeholder|xxxx|changeme|process\.env|Deno\.env|import\.meta)/i.test(m)],
];
const SKIP_PATH = /(^|\/)(node_modules|dist|\.git)\/|package-lock\.json$|bun\.lockb?$|\.(png|jpe?g|webp|gif|ico|woff2?|pdf|mp4|zip)$|secret-scan\.mjs$|\.gitleaks\.toml$|src\/lib\/sentryScrub\.test\.ts$/;

function isPublicAnonJwt(token) {
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
    return p.role === "anon";          // the publishable key is meant to be in the browser bundle
  } catch { return false; }
}
const redact = (s) => `${s.slice(0, 4)}…[${s.length} chars]`;

function scanText(label, text, out) {
  if (text.length > 2_000_000) return;
  const lines = text.split("\n");
  for (const [name, re, keep] of RULES) {
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(lines[i]))) if (!keep || keep(m[0])) out.push(`${label}:${i + 1}  ${name}  ${redact(m[0])}`);
    }
  }
}
const sh = (c, maxBuffer = 1 << 28) => execSync(c, { encoding: "utf8", maxBuffer, stdio: ["ignore", "pipe", "ignore"] });
const arg = process.argv[2];
const findings = [];

if (arg === "--history") {
  let commits = 0;
  try { commits = Number(sh("git rev-list --all --count").trim()); } catch { /* not a repo */ }
  if (!commits) { console.log("HISTORY SCAN NOT POSSIBLE: no Git history here (not a clone, or zero commits). Nothing was scanned."); process.exit(2); }
  const log = sh("git log --all -p --no-color --format=commit:%H -U0");
  let commit = "", file = "";
  for (const line of log.split("\n")) {
    if (line.startsWith("commit:")) commit = line.slice(7, 14);
    else if (line.startsWith("+++ b/")) file = line.slice(6);
    else if (line.startsWith("+") && !SKIP_PATH.test(file)) scanText(`${commit} ${file}`, line.slice(1), findings);
  }
  console.log(`Scanned ${commits} commit(s).`);
} else {
  const files = (arg === "--staged" ? sh("git diff --cached --name-only --diff-filter=ACM") : existsSync(".git") ? sh("git ls-files && git ls-files --others --exclude-standard") : sh("find . -type f -not -path './node_modules/*'"))
    .split("\n").map((f) => f.trim().replace(/^\.\//, "")).filter((f) => f && !SKIP_PATH.test(f) && existsSync(f));
  for (const f of new Set(files)) { try { scanText(f, readFileSync(f, "utf8"), findings); } catch { /* binary */ } }
  if (arg !== "--staged") console.log(`Scanned ${new Set(files).size} file(s).`);
}
if (findings.length) { console.error(`\nPOSSIBLE SECRETS (${findings.length}) - values are redacted:\n` + findings.join("\n")); process.exit(1); }
console.log("No secrets found.");
