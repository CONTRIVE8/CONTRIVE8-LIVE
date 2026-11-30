/** Presentation helpers for mentor Stories & Experiences (no network, no React, so they can be unit-tested). */
export type StoryType = "success" | "failure" | "insight" | "learning" | "advice";

export const STORY_TYPES: { value: StoryType; label: string; hint: string }[] = [
  { value: "success", label: "Success story", hint: "Something that worked, and why" },
  { value: "failure", label: "Lesson from failure", hint: "What went wrong and what you would do differently" },
  { value: "insight", label: "Insight", hint: "Something you noticed that others can use" },
  { value: "learning", label: "Learning", hint: "A skill or idea you picked up the hard way" },
  { value: "advice", label: "Advice", hint: "Direct guidance for people earlier in the journey" },
];

export function storyTypeLabel(t: string): string {
  return STORY_TYPES.find((s) => s.value === t)?.label ?? "Story";
}

export const STORY_TITLE_MIN = 5;
export const STORY_TITLE_MAX = 140;
export const STORY_BODY_MIN = 50;
export const STORY_BODY_MAX = 8000;

/** What is wrong with a story before it is sent, or null. The database applies its own limits as well. */
export function validateStory(s: { title: string; content: string }): string | null {
  const t = s.title.trim(); const c = s.content.trim();
  if (t.length < STORY_TITLE_MIN) return `Give the story a title of at least ${STORY_TITLE_MIN} characters.`;
  if (t.length > STORY_TITLE_MAX) return `Keep the title under ${STORY_TITLE_MAX} characters.`;
  if (c.length < STORY_BODY_MIN) return `Tell a little more: at least ${STORY_BODY_MIN} characters.`;
  if (c.length > STORY_BODY_MAX) return `Keep the story under ${STORY_BODY_MAX} characters.`;
  return null;
}

export function readingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

export function excerpt(text: string, max = 180): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return flat.slice(0, max).replace(/\s+\S*$/, "") + "…";
}

/** Escapes characters that mean something to a PostgREST `ilike` / `or` filter so a search box can't change the query. */
export function safeSearchTerm(q: string): string {
  return q.trim().replace(/[%_,()*\\]/g, " ").replace(/\s+/g, " ").slice(0, 80);
}

export function storyPath(id: string): string { return `/dashboard/mentors/stories/${id}`; }

// =====================================================================================================
// Stories & Experiences platform: categories, drafts vs publishing, article body, video embeds
// =====================================================================================================
export type StoryStatus = "draft" | "published" | "archived";

/** The 12 starting categories (the database table is the source of truth and an admin can add more; this is the offline fallback). */
export const STORY_CATEGORIES: { slug: string; label: string }[] = [
  { slug: "startup-journey", label: "Startup Journey" }, { slug: "entrepreneurship", label: "Entrepreneurship" }, { slug: "career-guidance", label: "Career Guidance" },
  { slug: "technology-development", label: "Technology & Development" }, { slug: "product-building", label: "Product Building" },
  { slug: "leadership-management", label: "Leadership & Management" }, { slug: "funding-investment", label: "Funding & Investment" },
  { slug: "personal-experiences", label: "Personal Experiences" }, { slug: "lessons-from-failure", label: "Lessons from Failure" },
  { slug: "industry-insights", label: "Industry Insights" }, { slug: "innovation-research", label: "Innovation & Research" }, { slug: "other", label: "Other" },
];
export const categoryLabel = (slug: string | null | undefined) => STORY_CATEGORIES.find((c) => c.slug === slug)?.label ?? "Story";

export const STORY_LONG_MAX = 60000;
export const STORY_SUBTITLE_MAX = 240;
export const MAX_TAGS = 8;
export const MAX_REFS = 10;

export interface StoryDraftInput { title: string; subtitle?: string; content: string; category: string; tags?: string[]; refs?: { title: string; url: string }[]; cover_url?: string | null }

export const isHttps = (u: string) => /^https:\/\/[^\s<>"']+$/.test(u.trim()) && u.trim().length <= 1000;

/** Problems that stop a DRAFT being saved (kept small: a draft may be unfinished). */
export function validateDraft(s: StoryDraftInput): string | null {
  if (!s.title.trim()) return "Give your story a title before saving.";
  if (s.title.trim().length > STORY_TITLE_MAX) return `Keep the title under ${STORY_TITLE_MAX} characters.`;
  if ((s.subtitle ?? "").trim().length > STORY_SUBTITLE_MAX) return `Keep the subtitle under ${STORY_SUBTITLE_MAX} characters.`;
  if (s.content.length > STORY_LONG_MAX) return "This story is too long.";
  if (s.cover_url && !isHttps(s.cover_url)) return "The cover image must be a secure (https) link.";
  for (const r of s.refs ?? []) if (!isHttps(r.url)) return `The reference link “${r.url}” must start with https://`;
  if ((s.refs ?? []).length > MAX_REFS) return `Add at most ${MAX_REFS} references.`;
  return null;
}

/** Every problem that stops PUBLISHING, listed so the screen can show a checklist. Empty = ready. */
export function publishProblems(s: StoryDraftInput): string[] {
  const out: string[] = []; const d = validateDraft(s);
  if (d) out.push(d);
  if (s.title.trim().length > 0 && s.title.trim().length < STORY_TITLE_MIN) out.push(`Use a title of at least ${STORY_TITLE_MIN} characters.`);
  if (s.content.trim().length < STORY_BODY_MIN) out.push(`Write at least ${STORY_BODY_MIN} characters of story.`);
  if (!s.category) out.push("Choose a category.");
  if (!s.cover_url) out.push("Add a cover image so the story stands out in the feed.");
  return out;
}
/** A cover image is a recommendation in the editor's checklist but the database only requires the text. */
export const REQUIRED_TO_PUBLISH = (s: StoryDraftInput) => publishProblems(s).filter((p) => !p.startsWith("Add a cover"));

export function normaliseTags(raw: string): string[] {
  const seen = new Set<string>(); const out: string[] = [];
  for (const piece of raw.split(/[,\n]/)) {
    const t = piece.trim().replace(/^#+/, "").toLowerCase().replace(/[^\p{L}\p{N} _+#&.-]/gu, "").slice(0, 30).trim();
    if (t && !seen.has(t)) { seen.add(t); out.push(t); }
  }
  return out.slice(0, MAX_TAGS);
}

// ---- video embeds: only these providers, only through their own embed address ----------------------
export type VideoEmbed = { provider: "YouTube" | "Vimeo" | "Loom"; src: string };
export function parseVideoUrl(raw: string): VideoEmbed | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^www\./, "").replace(/^m\./, "");
  const id = (re: RegExp, s: string) => s.match(re)?.[1] ?? null;
  if (host === "youtu.be") { const v = id(/^\/([\w-]{6,15})/, u.pathname); return v ? { provider: "YouTube", src: `https://www.youtube-nocookie.com/embed/${v}` } : null; }
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    const v = u.searchParams.get("v") ?? id(/^\/(?:embed|shorts|live)\/([\w-]{6,15})/, u.pathname);
    return v && /^[\w-]{6,15}$/.test(v) ? { provider: "YouTube", src: `https://www.youtube-nocookie.com/embed/${v}` } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") { const v = id(/(?:^|\/)(\d{5,12})(?:$|\/)/, u.pathname); return v ? { provider: "Vimeo", src: `https://player.vimeo.com/video/${v}` } : null; }
  if (host === "loom.com") { const v = id(/^\/(?:share|embed)\/([a-f0-9]{16,40})/i, u.pathname); return v ? { provider: "Loom", src: `https://www.loom.com/embed/${v}` } : null; }
  return null;
}

export type BodySegment = { type: "md"; text: string } | { type: "video"; embed: VideoEmbed } | { type: "badvideo"; url: string };
/** Splits an article into markdown and video blocks. A video block is a line on its own:  ::video https://youtu.be/xxxxxxxxxxx */
export function splitBody(content: string): BodySegment[] {
  const segs: BodySegment[] = []; let buf: string[] = [];
  const flush = () => { const t = buf.join("\n"); if (t.trim()) segs.push({ type: "md", text: t }); buf = []; };
  let fence = false;
  for (const line of content.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && line.match(/^\s*::video\s+(\S+)\s*$/);
    if (m) { flush(); const e = parseVideoUrl(m[1]); segs.push(e ? { type: "video", embed: e } : { type: "badvideo", url: m[1] }); } else buf.push(line);
  }
  flush();
  return segs;
}

/** Plain text of an article (markdown stripped), for excerpts and reading time. */
export function plainText(md: string): string {
  return md.replace(/```[\s\S]*?```/g, " ").replace(/^\s*::video\s+\S+\s*$/gm, " ").replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~-]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Links in an article may only go to https or mailto addresses; anything else is shown as plain text. */
export const safeHref = (h: string | undefined) => (h && /^(https:\/\/|mailto:)/i.test(h) ? h : undefined);
