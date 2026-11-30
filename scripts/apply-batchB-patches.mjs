// Applies the three small edits Batch B makes to files that are too big/personal to overwrite.
// Safe to run more than once. Run from the project root:  node scripts/apply-batchB-patches.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";

let failed = false;
function patch(file, steps) {
  if (!existsSync(file)) { console.log(`SKIP  ${file} (not found)`); failed = true; return; }
  let s = readFileSync(file, "utf8"); let changed = false;
  for (const { done, find, replace, label } of steps) {
    if (s.includes(done)) { console.log(`ok    ${file}: ${label} (already applied)`); continue; }
    if (!s.includes(find)) { console.log(`FAIL  ${file}: ${label} - expected text not found, apply by hand (see docs/SETTINGS_AND_PRIVACY.md)`); failed = true; continue; }
    s = s.replace(find, replace); changed = true; console.log(`DONE  ${file}: ${label}`);
  }
  if (changed) writeFileSync(file, s);
}

patch("src/pages/dashboard/Messages.tsx", [
  { label: "import errorMessage", done: 'import { errorMessage } from "@/lib/errors";', find: 'import { useToast } from "@/hooks/use-toast";', replace: 'import { useToast } from "@/hooks/use-toast";\nimport { errorMessage } from "@/lib/errors";' },
  { label: "real error text when a send fails", done: 'description: errorMessage(error, "Check your connection and try again."),\n      });\n    } finally {',
    find: 'description: error instanceof Error ? error.message : "Check your connection and try again.",', replace: 'description: errorMessage(error, "Check your connection and try again."),' },
  { label: "tell the person when a chat can't be started", done: 'title: "Couldn\'t start the chat"',
    find: '      console.error("Failed to create conversation:", error);\n    }', replace: '      console.error("Failed to create conversation:", error);\n      // e.g. "This person is not accepting messages from you" (their privacy setting), or a network problem\n      toast({ variant: "destructive", title: "Couldn\'t start the chat", description: errorMessage(error, "Check your connection and try again.") });\n    }' },
]);

patch("src/components/dashboard/DashboardLayout.tsx", [
  { label: "import AppearanceSync", done: 'import { AppearanceSync }', find: 'import { DashboardHeader } from "./DashboardHeader";', replace: 'import { DashboardHeader } from "./DashboardHeader";\nimport { AppearanceSync } from "@/components/settings/AppearanceSync";' },
  { label: "mount AppearanceSync", done: "<AppearanceSync />", find: '    <SidebarProvider>\n      <div className="min-h-screen', replace: '    <SidebarProvider>\n      <AppearanceSync />\n      <div className="min-h-screen' },
]);

// config.toml is append-only (its first line is not a safe anchor), handled separately:
if (existsSync("supabase/config.toml")) {
  const c = readFileSync("supabase/config.toml", "utf8");
  if (!c.includes("[functions.delete-account]")) { writeFileSync("supabase/config.toml", c.replace(/\s*$/, "\n") + "\n[functions.delete-account]\nverify_jwt = false\n"); console.log("DONE  supabase/config.toml: registered delete-account"); }
}
process.exit(failed ? 1 : 0);
