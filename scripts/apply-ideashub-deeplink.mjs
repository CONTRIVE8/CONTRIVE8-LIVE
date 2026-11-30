// Adds the Saved-Ideas deep link to the Idea Hub (two lines). Safe to run more than once.
//   node scripts/apply-ideashub-deeplink.mjs
// It only INSERTS two lines and refuses to touch the file if it can't find where they belong.
import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2] ?? "src/pages/dashboard/IdeasHub.tsx";
let src;
try { src = readFileSync(file, "utf8"); } catch { console.error(`Can't read ${file}. Run this from the project root.`); process.exit(1); }

if (src.includes("useIdeaDeepLink")) { console.log("Already applied - nothing to do."); process.exit(0); }

const eol = src.includes("\r\n") ? "\r\n" : "\n";
const importAnchor = /^import \{ ShareDialog \} from "@\/components\/social\/ShareDialog";[^\n]*$/m;
const stateAnchor = /^([ \t]*)const \[selectedIdea, setSelectedIdea\] = useState<any>\(null\);[^\n]*$/m;

if (!importAnchor.test(src) || !stateAnchor.test(src)) {
  console.error("Couldn't find the two places to edit in " + file + ". Nothing was changed.");
  console.error('Add this import:   import { useIdeaDeepLink } from "@/hooks/useIdeaDeepLink";');
  console.error("and, right after the `const [selectedIdea, setSelectedIdea] = useState<any>(null);` line:");
  console.error("                   useIdeaDeepLink((idea) => setSelectedIdea(idea));");
  process.exit(1);
}

// Insert a new line after a matched line, keeping that file's own line endings
// (a matched line on a Windows file ends in \r, which belongs after the NEW line).
const insertAfter = (text, anchor, makeLine) =>
  text.replace(anchor, (match, indent = "") => {
    const cr = match.endsWith("\r") ? "\r" : "";
    return match.slice(0, match.length - cr.length) + eol + makeLine(indent) + cr;
  });
src = insertAfter(src, importAnchor, () => 'import { useIdeaDeepLink } from "@/hooks/useIdeaDeepLink";');
src = insertAfter(src, stateAnchor, (indent) => `${indent}useIdeaDeepLink((idea) => setSelectedIdea(idea));`);
writeFileSync(file, src);
console.log("Done: the Idea Hub now opens /dashboard/ideas?idea=<id>.");
