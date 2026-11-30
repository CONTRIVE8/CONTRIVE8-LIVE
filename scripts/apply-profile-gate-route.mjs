// Adds the /complete-profile route to src/App.tsx and keeps query strings through sign-in in src/pages/Auth.tsx.
// Safe to run twice. (Done by script so your own edits to those two files are never overwritten.)
import { readFileSync, writeFileSync } from "node:fs";
function patch(file, edits) {
  let s = readFileSync(file, "utf8"), changed = false;
  for (const [done, find, replace, label] of edits) {
    if (s.includes(done)) { console.log(`ok   ${file}: ${label} (already done)`); continue; }
    if (!s.includes(find)) { console.error(`FAIL ${file}: could not find the place for "${label}"`); process.exitCode = 1; continue; }
    s = s.replace(find, replace); changed = true; console.log(`done ${file}: ${label}`);
  }
  if (changed) writeFileSync(file, s);
}
patch("src/App.tsx", [
  ['import CompleteProfile', 'import Onboarding from "./pages/Onboarding";', 'import Onboarding from "./pages/Onboarding";\nimport CompleteProfile from "./pages/CompleteProfile";', "import the screen"],
  ['path="/complete-profile"', '<Route path="/onboarding" element={<Onboarding />} />', '<Route path="/onboarding" element={<Onboarding />} />\n              <Route path="/complete-profile" element={<CompleteProfile />} />', "register the route inside <ProtectedRoute/>"],
]);
patch("src/pages/Auth.tsx", [
  ['const fromLoc =', 'const from = (location.state as any)?.from?.pathname;',
   'const fromLoc = (location.state as any)?.from;\n  const from: string | undefined = fromLoc?.pathname ? `${fromLoc.pathname}${fromLoc.search ?? ""}${fromLoc.hash ?? ""}` : undefined;', "keep ?query and #hash through sign-in"],
]);
