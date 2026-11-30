import { appBaseUrl } from "@/lib/appUrl";

/** Everything the Learning screens share that does not need the network: labels, formatting, rules. Pure, so it is easy to test. */

export type LearningType = "video" | "short_video" | "pdf" | "image" | "article" | "quiz" | "test" | "assignment" | "project" | "link" | "course" | "path";
export type LearningStatus = "draft" | "published" | "unpublished" | "archived" | "deleted";
export type Difficulty = "beginner" | "intermediate" | "advanced";

export const LEARNING_TYPES: { value: LearningType; label: string; plural: string; blurb: string }[] = [
  { value: "video", label: "Video", plural: "Videos", blurb: "A lesson recording, up to 50 MB" },
  { value: "short_video", label: "Short video", plural: "Short videos", blurb: "A quick tip or explainer" },
  { value: "pdf", label: "PDF", plural: "PDFs", blurb: "Notes, a guide or a template" },
  { value: "image", label: "Image / infographic", plural: "Images", blurb: "A diagram, cheat sheet or infographic" },
  { value: "article", label: "Article", plural: "Articles", blurb: "Written lesson, formatted with Markdown" },
  { value: "quiz", label: "Quiz", plural: "Quizzes", blurb: "Quick check, graded instantly" },
  { value: "test", label: "Test", plural: "Tests", blurb: "Timed, with a certificate when passed" },
  { value: "assignment", label: "Assignment", plural: "Assignments", blurb: "Learners submit work for feedback" },
  { value: "project", label: "Project", plural: "Projects", blurb: "A guided build with a submission" },
  { value: "link", label: "External link", plural: "Links", blurb: "A great resource elsewhere" },
  { value: "course", label: "Course", plural: "Courses", blurb: "Lessons, quizzes and projects in order" },
  { value: "path", label: "Learning path", plural: "Paths", blurb: "A sequence of courses and lessons" },
];

export const typeLabel = (t: string) => LEARNING_TYPES.find((x) => x.value === t)?.label ?? t;
export const typePlural = (t: string) => LEARNING_TYPES.find((x) => x.value === t)?.plural ?? t;

export const FILTER_TYPES: { label: string; types: LearningType[] }[] = [
  { label: "Courses", types: ["course"] },
  { label: "Videos", types: ["video", "short_video"] },
  { label: "Resources", types: ["pdf", "article", "image", "link"] },
  { label: "Tests & quizzes", types: ["quiz", "test", "assignment", "project"] },
  { label: "Paths", types: ["path"] },
];

export const isVideoType = (t: string) => t === "video" || t === "short_video";
export const isContainerType = (t: string) => t === "course" || t === "path";
export const isQuizType = (t: string) => t === "quiz" || t === "test";
export const isSubmissionType = (t: string) => t === "project" || t === "assignment";
export const needsFile = (t: string) => ["video", "short_video", "pdf", "image"].includes(t);

export const ACCEPT_BY_TYPE: Record<string, string> = {
  video: "video/mp4,video/webm,video/quicktime",
  short_video: "video/mp4,video/webm,video/quicktime",
  pdf: "application/pdf",
  image: "image/jpeg,image/png,image/webp,image/gif",
};
/** The free Supabase plan allows 50 MB per file; the bucket is set to the same number. */
export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
export const MAX_THUMB_BYTES = 5 * 1024 * 1024;

export const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: "beginner", label: "Beginner" }, { value: "intermediate", label: "Intermediate" }, { value: "advanced", label: "Advanced" },
];
export const difficultyLabel = (d?: string | null) => DIFFICULTIES.find((x) => x.value === d)?.label ?? "";

export const STATUS_LABEL: Record<string, string> = {
  draft: "Draft", published: "Published", unpublished: "Unpublished", archived: "Archived", deleted: "Removed (rejected)",
};

export function formatDuration(minutes?: number | null): string {
  if (!minutes || minutes <= 0) return "";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60); const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** 1:05:09 / 4:07 */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/** Words / 200 per minute, rounded up, at least 1. */
export function readingMinutes(text?: string | null): number {
  const words = (text ?? "").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}

export function compactCount(n?: number | null): string {
  const v = n ?? 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (v >= 1_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(v);
}

/** Public address of one item: signed-out visitors can read public items there; signed-in people are sent into the app. */
export const learningUrl = (id: string) => `${appBaseUrl()}/learning/${id}`;
export const learningPath = (id: string) => `/dashboard/learning/c/${id}`;

/** Where an item's call-to-action points, from the learner's progress. */
export function ctaLabel(type: string, status?: string | null, percent?: number | null, position?: number | null): string {
  if (status === "completed") return isQuizType(type) ? "Review & retry" : "View again";
  const started = status === "in_progress" || (percent ?? 0) > 0;
  if (isVideoType(type) && (position ?? 0) > 5) return `Continue from ${formatClock(position ?? 0)}`;
  if (started) return "Continue";
  switch (type) {
    case "quiz": case "test": return "Start";
    case "project": case "assignment": return "Open brief";
    case "course": case "path": return "Start learning";
    case "link": return "Open resource";
    case "pdf": case "article": return "Read";
    default: return "Start";
  }
}

export function splitTags(input: string): string[] {
  return Array.from(new Set(input.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))).slice(0, 15);
}

/** A file's extension, lower case, no dot. */
export const fileExt = (name: string) => (name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6) || "bin";

export function validateMediaFile(type: string, file: { size: number; type: string }): string | null {
  const accept = ACCEPT_BY_TYPE[type];
  if (!accept) return "This kind of content doesn't take a file.";
  if (!accept.split(",").includes(file.type)) return `That file type isn't supported here (${file.type || "unknown"}).`;
  if (file.size > MAX_MEDIA_BYTES) return "Files can be at most 50 MB. Upload to a video host and add it as an external link, or compress the file.";
  return null;
}

/** The mentor's wizard: what must be filled in before "Publish" is allowed (the database checks it again). */
export function publishProblems(c: {
  type: string; title: string; media_path?: string | null; body?: string | null; external_url?: string | null;
  questionCount?: number; childCount?: number; data?: Record<string, unknown> | null;
}): string[] {
  const out: string[] = [];
  if ((c.title ?? "").trim().length < 3) out.push("Add a title");
  if (needsFile(c.type) && !c.media_path) out.push("Upload the file");
  if (c.type === "article" && (c.body ?? "").trim().length < 50) out.push("Write the article (a few sentences at least)");
  if (c.type === "link" && !c.external_url) out.push("Add the link");
  if (isQuizType(c.type) && !(c.questionCount && c.questionCount > 0)) out.push("Add at least one question with its correct answer");
  if (isContainerType(c.type) && !(c.childCount && c.childCount > 0)) out.push("Add at least one item");
  if (isSubmissionType(c.type) && (c.body ?? "").trim().length < 10 && !String(c.data?.objective ?? "").trim()) out.push("Describe the task");
  return out;
}

export function describeLearningError(message?: string): string {
  const m = (message ?? "").toLowerCase();
  if (!m) return "Something went wrong. Please try again.";
  if (m.includes("row-level security") || m.includes("permission denied")) return "You don't have permission to do that.";
  if (m.includes("failed to fetch") || m.includes("network")) return "Couldn't reach the server. Check your connection and try again.";
  // our own functions raise readable sentences; show them as written
  return message!.replace(/^error:\s*/i, "");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

/** A printable certificate (the browser's Print dialog can save it as a PDF). Everything is escaped. */
export function certificateHtml(c: { title: string; code: string; issued_at: string; score_percent?: number | null }, holder: string): string {
  const date = new Date(c.issued_at).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  return `<!doctype html><html><head><meta charset="utf-8"><title>Certificate - ${esc(c.title)}</title><style>
  @page{size:A4 landscape;margin:0}body{margin:0;font-family:Georgia,serif;color:#1a1a2e}
  .c{box-sizing:border-box;width:297mm;height:210mm;padding:18mm;border:10px double #1f5b45;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
  h1{font-size:44px;letter-spacing:4px;margin:0 0 8px;color:#1f5b45}h2{font-size:34px;margin:18px 0}p{font-size:18px;margin:6px 0}small{color:#555;font-size:13px;margin-top:28px}
  </style></head><body><div class="c"><h1>CERTIFICATE</h1><p>of completion, awarded to</p><h2>${esc(holder)}</h2><p>for successfully completing</p><h2>${esc(c.title)}</h2>
  ${c.score_percent != null ? `<p>Score: ${Math.round(Number(c.score_percent))}%</p>` : ""}<p>${esc(date)}</p><small>CONTRIVE8 Learning · Certificate ID ${esc(c.code)}</small></div>
  <script>window.onload=function(){window.print()}</script></body></html>`;
}
