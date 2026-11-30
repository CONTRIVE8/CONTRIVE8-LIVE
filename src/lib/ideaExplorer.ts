/** Pure rules for Idea Explorer history (no network, no React) so they are unit-tested. */

export interface ExplorerAnalysis {
  problem_space?: unknown; target_audiences?: unknown; market_opportunities?: unknown;
  competitor_landscape?: unknown; business_possibilities?: unknown; directions?: unknown;
}
export interface Direction { title: string; description: string }
export interface SectionData { key: string; title: string; items: string[] }

export const EXPLORER_SECTIONS: Array<{ key: keyof ExplorerAnalysis; title: string }> = [
  { key: "problem_space", title: "Problem Space" },
  { key: "target_audiences", title: "Target Audience Options" },
  { key: "market_opportunities", title: "Market Opportunities" },
  { key: "competitor_landscape", title: "Competitor Landscape" },
  { key: "business_possibilities", title: "Business Possibilities" },
];

/** The quick questions shown under the input. Choosing one sets the exploration's focus. */
export const QUICK_QUESTIONS = ["Who suffers most?", "Why unsolved?", "What makes this 10x better?"] as const;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** Tolerant of legacy / partial rows: anything unreadable becomes an empty section instead of a crash. */
export function toSections(a: unknown): SectionData[] {
  const o = (a && typeof a === "object" ? a : {}) as Record<string, unknown>;
  return EXPLORER_SECTIONS.map((s) => ({ key: s.key, title: s.title, items: strings(o[s.key]) }));
}
export function toDirections(a: unknown): Direction[] {
  const d = (a && typeof a === "object" ? (a as Record<string, unknown>).directions : null);
  if (!Array.isArray(d)) return [];
  return d.filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({ title: typeof x.title === "string" ? x.title : "", description: typeof x.description === "string" ? x.description : "" }))
    .filter((x) => x.title || x.description);
}

/** A response only counts as a successful exploration (and is only saved) if it holds real content. */
export function isCompleteAnalysis(a: unknown): a is ExplorerAnalysis {
  if (!a || typeof a !== "object" || Array.isArray(a)) return false;
  return toSections(a).some((s) => s.items.length > 0);
}

/** Short title from the user's own words (no AI call): first sentence / line, trimmed to 80 characters. */
export function deriveTitle(input: string): string {
  const first = input.trim().split(/(?<=[.!?])\s|\n/)[0] || input.trim();
  const t = first.replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 77).trimEnd()}…` : t || "Untitled idea";
}

/** One-line preview of the stored analysis for the history card. */
export function analysisPreview(a: unknown): string {
  const first = toSections(a).find((s) => s.items.length > 0);
  if (!first) return "";
  const p = first.items[0];
  return `${first.title}: ${p.length > 140 ? `${p.slice(0, 137).trimEnd()}…` : p}`;
}

/** What the "focus" adds to the request. The stored original input stays exactly what the user typed. */
export function withFocus(idea: string, focus: string | null): string {
  return focus ? `${idea.trim()}\n\nFocus especially on answering: ${focus}` : idea.trim();
}
