import type { ContentDraft, LearningDetail, QuestionRow } from "@/hooks/useLearning";
import { EMPTY_DRAFT } from "@/hooks/useLearning";
import { MAX_THUMB_BYTES, type LearningType } from "@/lib/learning";

/** Pure helpers for the Learning Studio: no network, easy to test. */

export const STUDIO_ROOT = "/dashboard/learning/studio";
export const studioEditPath = (id: string, tab?: string) => `${STUDIO_ROOT}/${id}${tab ? `?tab=${tab}` : ""}`;

/** The fields a mentor may send on save. Never type, counters, status or moderation. */
export function editablePatch(d: ContentDraft): Partial<ContentDraft> {
  const patch: Partial<ContentDraft> = { ...d };
  delete patch.type;
  return {
    ...patch,
    title: d.title.trim(),
    description: d.description.trim(),
    external_url: d.external_url?.trim() || null,
    transcript: d.transcript?.trim() || null,
    body: d.body?.trim() ? d.body : null,
    data: cleanData(d.data),
  };
}

/** Drops blank text fields and resources without a valid http(s) link, so `data` stays tidy. */
export function cleanData(data: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (k === "resources") continue;
    if (typeof v === "string") { if (v.trim()) out[k] = v; } else if (v != null) out[k] = v;
  }
  const res = dataResources(data).filter((r) => isHttpUrl(r.url)).map((r) => ({ title: r.title.trim() || r.url.trim(), url: r.url.trim() }));
  if (res.length) out.resources = res;
  return out;
}

/** The draft the wizard edits, built from a row the server returned. */
export function draftFromDetail(d: LearningDetail): ContentDraft {
  const base = EMPTY_DRAFT(d.type as LearningType);
  return {
    ...base,
    title: d.title ?? "", description: d.description ?? "", category_id: d.category_id ?? null,
    topics: d.topics ?? [], skills: d.skills ?? [], difficulty: d.difficulty ?? null, duration_minutes: d.duration_minutes ?? null,
    visibility: d.visibility === "unlisted" ? "unlisted" : "public", allow_comments: d.allow_comments, allow_download: d.allow_download,
    thumbnail_path: d.thumbnail_path ?? null, media_path: d.media_path ?? null, captions_path: d.captions_path ?? null,
    transcript: d.transcript ?? null, page_count: d.page_count ?? null, external_url: d.external_url ?? null, body: d.body ?? null,
    data: d.data ?? {}, time_limit_minutes: d.time_limit_minutes ?? null, passing_percent: d.passing_percent ?? 60, max_attempts: d.max_attempts ?? null,
  };
}

export const isHttpUrl = (s: string): boolean => /^https?:\/\/\S+$/i.test(s.trim());

export const canDownload = (type: string) => type === "pdf" || type === "video" || type === "short_video" || type === "image";

/** Reads a string field from the free-form `data` object. */
export const dataString = (data: Record<string, unknown> | null | undefined, key: string): string => {
  const v = data?.[key];
  return typeof v === "string" ? v : "";
};

export interface ResourceLink { title: string; url: string }
export function dataResources(data: Record<string, unknown> | null | undefined): ResourceLink[] {
  const v = data?.resources;
  if (!Array.isArray(v)) return [];
  return v.flatMap((r) => {
    if (r && typeof r === "object") {
      const o = r as Record<string, unknown>;
      return [{ title: typeof o.title === "string" ? o.title : "", url: typeof o.url === "string" ? o.url : "" }];
    }
    return [];
  });
}

/** Parses "12" into a whole number in range, or null when blank/invalid. */
export function parseWhole(v: string, min: number, max: number): number | null {
  if (!v.trim()) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// ------------------------------------------------------------------------------------------------ questions
export const OPTION_IDS = ["a", "b", "c", "d", "e", "f", "g", "h"];
export const MAX_OPTIONS = OPTION_IDS.length;
export const TRUE_FALSE_OPTIONS = [{ id: "true", text: "True" }, { id: "false", text: "False" }];

export const QUESTION_KINDS: { value: QuestionRow["kind"]; label: string }[] = [
  { value: "single", label: "Single choice" },
  { value: "multiple", label: "Multiple choice" },
  { value: "true_false", label: "True / false" },
  { value: "short", label: "Short answer" },
];

export function nextOptionId(existing: { id: string }[]): string | null {
  const used = new Set(existing.map((o) => o.id));
  return OPTION_IDS.find((id) => !used.has(id)) ?? null;
}

export function blankQuestion(kind: QuestionRow["kind"] = "single"): QuestionRow {
  return {
    kind, prompt: "", section: null, points: 1, explanation: "", accepted: [],
    options: kind === "true_false" ? TRUE_FALSE_OPTIONS : kind === "short" ? [] : [{ id: "a", text: "" }, { id: "b", text: "" }],
    correct: kind === "multiple" ? [] : null,
  };
}

/** Returns a sentence describing what is wrong, or null when the question can be saved. */
export function validateQuestion(q: QuestionRow): string | null {
  if (!q.prompt.trim()) return "Write the question.";
  if (!Number.isInteger(q.points) || q.points < 1 || q.points > 100) return "Points must be a whole number from 1 to 100.";
  if (q.kind === "short") {
    return q.accepted.some((a) => a.trim()) ? null : "Add at least one accepted answer.";
  }
  if (q.kind === "true_false") {
    return q.correct === "true" || q.correct === "false" ? null : "Choose whether the statement is true or false.";
  }
  const filled = q.options.filter((o) => o.text.trim());
  if (q.options.length < 2 || filled.length < q.options.length) return q.options.length < 2 ? "Add at least two options." : "Every option needs some text.";
  const ids = new Set(q.options.map((o) => o.id));
  if (q.kind === "single") return typeof q.correct === "string" && ids.has(q.correct) ? null : "Choose the correct option.";
  const c = Array.isArray(q.correct) ? (q.correct as unknown[]) : [];
  return c.length > 0 && c.every((x) => typeof x === "string" && ids.has(x)) ? null : "Tick at least one correct option.";
}

/** The question exactly as it should be stored (trimmed texts, no empty accepted answers). */
export function cleanQuestion(q: QuestionRow): QuestionRow {
  return {
    ...q,
    prompt: q.prompt.trim(),
    section: q.section?.trim() || null,
    options: q.kind === "short" ? [] : q.options.map((o) => ({ id: o.id, text: o.text.trim() })),
    accepted: q.kind === "short" ? Array.from(new Set(q.accepted.map((a) => a.trim()).filter(Boolean))) : [],
    correct: q.kind === "short" ? null : q.correct,
    explanation: q.explanation.trim(),
  };
}

/** Human summary of a question's correct answer, for the list. */
export function describeCorrect(q: QuestionRow): string {
  if (q.kind === "short") return q.accepted.filter(Boolean).join(" / ");
  const text = (id: unknown) => q.options.find((o) => o.id === id)?.text ?? String(id);
  if (Array.isArray(q.correct)) return (q.correct as unknown[]).map(text).join(", ");
  return q.correct == null ? "" : text(q.correct);
}

// ------------------------------------------------------------------------------------------------ uploads
export const validateThumbnail = (f: { size: number; type: string }): string | null => {
  if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) return "Use a JPG, PNG or WebP image.";
  if (f.size > MAX_THUMB_BYTES) return "The thumbnail can be at most 5 MB.";
  return null;
};

export const validateCaptions = (f: File): string | null => {
  if (!f.name.toLowerCase().endsWith(".vtt")) return "Captions must be a .vtt file.";
  if (f.size > 2 * 1024 * 1024) return "The captions file can be at most 2 MB.";
  return null;
};
