/**
 * Chat attachments. Files are read in the browser and their TEXT is sent with the message — nothing is uploaded to storage.
 * Supported: plain-text formats (txt, md, csv, json, code…), PDF (text layer), DOCX. Images, scanned PDFs and slides are not read.
 * The text travels inside the saved message as <attachment> blocks so a reopened chat still has the file's content.
 */
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_CHARS_PER_FILE = 40_000;
export const MAX_CHARS_TOTAL = 60_000;
export const ACCEPT = ".txt,.md,.markdown,.csv,.tsv,.json,.xml,.html,.htm,.yaml,.yml,.log,.js,.ts,.tsx,.jsx,.py,.sql,.pdf,.docx";

export interface Attachment { id: string; name: string; size: number; text: string; truncated: boolean }

const TEXT_EXT = new Set(["txt", "md", "markdown", "csv", "tsv", "json", "xml", "html", "htm", "yaml", "yml", "log", "js", "ts", "tsx", "jsx", "py", "sql"]);
const ext = (name: string) => (name.split(".").pop() ?? "").toLowerCase();

export class AttachmentError extends Error {}

/** Reason a file can't be attached, or null when it can. Checked before any reading. */
export function rejectReason(file: { name: string; size: number }): string | null {
  const e = ext(file.name);
  if (file.size > MAX_FILE_BYTES) return `${file.name} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`;
  if (file.size === 0) return `${file.name} is empty.`;
  if (!TEXT_EXT.has(e) && e !== "pdf" && e !== "docx") return `${file.name}: only text, CSV, JSON, PDF and Word (.docx) files can be read for now.`;
  return null;
}

const plainText = (file: File): Promise<string> => typeof file.text === "function" ? file.text()
  : new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result ?? "")); r.onerror = () => rej(r.error); r.readAsText(file); });

async function pdfText(file: File): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+\n/g, "\n"));
    if (pages.join("\n\n").length > MAX_CHARS_PER_FILE * 1.2) break;
  }
  return pages.join("\n\n");
}

async function docxText(file: File): Promise<string> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return value;
}

/** Reads one file into text. Throws AttachmentError with a user-readable message. */
export async function readAttachment(file: File): Promise<Attachment> {
  const bad = rejectReason(file); if (bad) throw new AttachmentError(bad);
  const e = ext(file.name);
  let raw: string;
  try { raw = e === "pdf" ? await pdfText(file) : e === "docx" ? await docxText(file) : await plainText(file); }
  catch { throw new AttachmentError(`Couldn't read ${file.name}. It may be damaged or password-protected.`); }
  const text = raw.split(String.fromCharCode(0)).join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) throw new AttachmentError(`${file.name} has no readable text${e === "pdf" ? " (a scanned PDF is an image; paste the text instead)" : ""}.`);
  return { id: `${file.name}-${file.size}-${file.lastModified}`, name: file.name, size: file.size, text: text.slice(0, MAX_CHARS_PER_FILE), truncated: text.length > MAX_CHARS_PER_FILE };
}

const safeName = (n: string) => n.replace(/["<>\n\r]/g, "'").slice(0, 120);

/** Builds the message that is saved and sent: the user's words, then each file's text in an <attachment> block (total capped). */
export function packMessage(text: string, atts: Attachment[]): string {
  let budget = MAX_CHARS_TOTAL; const blocks: string[] = [];
  for (const a of atts) {
    const body = a.text.slice(0, Math.max(0, budget)); budget -= body.length;
    const cut = a.truncated || body.length < a.text.length;
    blocks.push(`<attachment name="${safeName(a.name)}" chars="${body.length}"${cut ? ' truncated="1"' : ""}>\n${body.replace(/<\/attachment/gi, "<\\/attachment")}\n</attachment>`);
  }
  return [text.trim() || (atts.length ? "Please review the attached file." : ""), ...blocks].join("\n\n");
}

const BLOCK = /<attachment name="([^"]*)" chars="(\d+)"( truncated="1")?>\n[\s\S]*?\n<\/attachment>/g;
export interface ShownAttachment { name: string; chars: number; truncated: boolean }

/** Splits a saved message back into the visible text and the list of files (file bodies are never displayed). */
export function unpackMessage(content: string): { text: string; files: ShownAttachment[] } {
  const files: ShownAttachment[] = [];
  const text = content.replace(BLOCK, (_m, name: string, chars: string, cut?: string) => { files.push({ name, chars: Number(chars), truncated: !!cut }); return ""; }).trim();
  return { text, files };
}

export const formatSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
