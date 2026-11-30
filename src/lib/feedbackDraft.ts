/** An unsent feedback form survives a trip to My Feedback and back. Kept only in this browser tab (sessionStorage), per dashboard, and wiped on sign-out. */
import type { FeedbackAudience } from "@/lib/platformFeedback";

export interface FeedbackDraft {
  rating: number; category: string; type: string; title: string; message: string; improvement: string; goal: string; ctx: Record<string, string | undefined>;
}
const key = (a: FeedbackAudience) => `contrive8:feedback-draft:${a}`;
const EMPTY = (d: FeedbackDraft) => !d.rating && !d.category && !d.type && !d.title.trim() && !d.message.trim() && !d.improvement.trim() && !d.goal.trim() && Object.values(d.ctx).every((v) => !v);

export function loadDraft(a: FeedbackAudience): FeedbackDraft | null {
  try {
    const raw = sessionStorage.getItem(key(a));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<FeedbackDraft>;
    if (typeof d !== "object" || !d) return null;
    return {
      rating: Number(d.rating) || 0, category: String(d.category ?? ""), type: String(d.type ?? ""), title: String(d.title ?? ""), message: String(d.message ?? ""),
      improvement: String(d.improvement ?? ""), goal: String(d.goal ?? ""), ctx: d.ctx && typeof d.ctx === "object" ? (d.ctx as FeedbackDraft["ctx"]) : {},
    };
  } catch { return null; }
}
export function saveDraft(a: FeedbackAudience, d: FeedbackDraft) {
  try { if (EMPTY(d)) sessionStorage.removeItem(key(a)); else sessionStorage.setItem(key(a), JSON.stringify(d)); } catch { /* storage unavailable: the form still works */ }
}
export function clearDraft(a: FeedbackAudience) { try { sessionStorage.removeItem(key(a)); } catch { /* nothing to clear */ } }
export function clearAllDrafts() { clearDraft("student"); clearDraft("mentor"); }
