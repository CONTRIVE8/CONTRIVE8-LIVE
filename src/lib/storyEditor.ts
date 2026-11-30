/** Pure text-editing helpers behind the story editor's toolbar (no React, so they can be tested). Each returns the new text and where the selection should be. */
export interface Edit { text: string; start: number; end: number }
export type Format = "h1" | "h2" | "h3" | "bold" | "italic" | "ul" | "ol" | "quote" | "code" | "divider";

const lineStart = (t: string, i: number) => t.lastIndexOf("\n", i - 1) + 1;
const lineEnd = (t: string, i: number) => { const n = t.indexOf("\n", i); return n === -1 ? t.length : n; };

function wrap(t: string, s: number, e: number, mark: string, placeholder: string): Edit {
  const sel = t.slice(s, e) || placeholder;
  // pressing Bold on text that is already bold takes the bold off
  if (t.slice(s - mark.length, s) === mark && t.slice(e, e + mark.length) === mark && s !== e) {
    return { text: t.slice(0, s - mark.length) + sel + t.slice(e + mark.length), start: s - mark.length, end: e - mark.length };
  }
  const text = t.slice(0, s) + mark + sel + mark + t.slice(e);
  return { text, start: s + mark.length, end: s + mark.length + sel.length };
}

/** Puts `prefix` at the start of every line touched by the selection (or removes it if all of them already have it). */
function prefixLines(t: string, s: number, e: number, prefix: (i: number) => string, test: RegExp): Edit {
  const a = lineStart(t, s); const b = lineEnd(t, e);
  const lines = t.slice(a, b).split("\n");
  const all = lines.every((l) => test.test(l));
  const out = lines.map((l, i) => (all ? l.replace(test, "") : prefix(i) + l.replace(/^(#{1,6}\s+|>\s?|[-*]\s+|\d+\.\s+)/, ""))).join("\n");
  return { text: t.slice(0, a) + out + t.slice(b), start: a, end: a + out.length };
}

export function applyFormat(t: string, s: number, e: number, f: Format): Edit {
  switch (f) {
    case "h1": return prefixLines(t, s, e, () => "# ", /^#\s+/);
    case "h2": return prefixLines(t, s, e, () => "## ", /^##\s+/);
    case "h3": return prefixLines(t, s, e, () => "### ", /^###\s+/);
    case "ul": return prefixLines(t, s, e, () => "- ", /^[-*]\s+/);
    case "ol": return prefixLines(t, s, e, (i) => `${i + 1}. `, /^\d+\.\s+/);
    case "quote": return prefixLines(t, s, e, () => "> ", /^>\s?/);
    case "bold": return wrap(t, s, e, "**", "bold text");
    case "italic": return wrap(t, s, e, "*", "italic text");
    case "code": {
      const sel = t.slice(s, e) || "code";
      const block = `\n\n\`\`\`\n${sel}\n\`\`\`\n\n`;
      return { text: t.slice(0, s) + block + t.slice(e), start: s + 6, end: s + 6 + sel.length };
    }
    case "divider": { const ins = "\n\n---\n\n"; return { text: t.slice(0, e) + ins + t.slice(e), start: e + ins.length, end: e + ins.length }; }
  }
}

/** Inserts a block (image, video) on its own lines at the cursor. */
export function insertBlock(t: string, s: number, e: number, block: string): Edit {
  const before = t.slice(0, s).replace(/\s+$/, ""); const after = t.slice(e).replace(/^\s+/, "");
  const lead = before ? "\n\n" : ""; const tail = after ? "\n\n" : "\n";
  const text = before + lead + block + tail + after;
  const pos = (before + lead + block + tail).length;
  return { text, start: pos, end: pos };
}

export function insertLink(t: string, s: number, e: number, url: string, label?: string): Edit {
  const text = (label || t.slice(s, e) || url).replace(/[[\]]/g, "");
  const md = `[${text}](${url})`;
  return { text: t.slice(0, s) + md + t.slice(e), start: s + md.length, end: s + md.length };
}

export const imageMarkdown = (url: string, caption: string) => `![${caption.replace(/[[\]\n]/g, " ").trim()}](${url})`;
export const videoMarkdown = (url: string) => `::video ${url.trim()}`;
