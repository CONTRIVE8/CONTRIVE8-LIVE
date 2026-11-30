/**
 * Resume rules shared by the upload form and the tests. The SAME limits are enforced again by the database
 * (the private `talent-resumes` bucket only accepts application/pdf up to 10 MB, and its policies only allow
 * `{your user id}/resume.pdf`), so these checks are for fast, friendly feedback - not for security.
 */
export const RESUME_BUCKET = "talent-resumes";
export const RESUME_MAX_BYTES = 10 * 1024 * 1024;
export const RESUME_MIME = "application/pdf";

/** The one path a person's resume can live at. The user id comes from the signed-in session, never from the form. */
export const resumePath = (userId: string) => `${userId}/resume.pdf`;

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** Returns a plain-English problem, or null when the file is acceptable. */
export function validateResumeFile(file: { name: string; type: string; size: number } | null | undefined): string | null {
  if (!file) return "Choose a PDF file.";
  if (file.size <= 0) return "That file is empty.";
  const looksPdf = /\.pdf$/i.test(file.name);
  if (file.type !== RESUME_MIME || !looksPdf) return "Only PDF files can be uploaded as a resume.";
  if (file.size > RESUME_MAX_BYTES) return `That PDF is ${formatBytes(file.size)}. The limit is ${formatBytes(RESUME_MAX_BYTES)}.`;
  return null;
}

/** The first bytes of every PDF are "%PDF-". Catches a renamed .exe or image before it is uploaded. */
export async function looksLikePdf(file: Blob): Promise<boolean> {
  try {
    const head = file.slice(0, 5);
    const text = typeof head.text === "function"
      ? await head.text()
      : await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsText(head); });
    return text === "%PDF-";
  } catch {
    return true; // can't read it here: the bucket's own type and size limits still apply
  }
}

/** Friendly wording for upload / storage failures. */
export function describeResumeError(e: unknown): string {
  const msg = e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string" ? (e as { message: string }).message : typeof e === "string" ? e : "";
  if (/payload too large|exceeded the maximum|too large|413/i.test(msg)) return `That PDF is too large. The limit is ${formatBytes(RESUME_MAX_BYTES)}.`;
  if (/mime|not supported|invalid.*type|415/i.test(msg)) return "Only PDF files can be uploaded as a resume.";
  if (/row-level security|permission denied|not authorized|unauthorized|403/i.test(msg)) return "You don't have permission to do that.";
  if (/Failed to fetch|NetworkError|network request failed|fetch failed/i.test(msg)) return "Couldn't reach the server. Check your connection and try again.";
  if (/save your talent profile first/i.test(msg)) return "Save your Talent profile first, then add your resume.";
  return msg || "Something went wrong. Please try again.";
}
