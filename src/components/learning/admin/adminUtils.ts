import type { LearningCardData, ModerateAction } from "@/hooks/useLearning";

export const itemPath = (id: string) => `/dashboard/learning/c/${id}`;
/** The admin-only full view of an item (all content, attachments, quiz structure and answers). */
export const reviewPath = (id: string) => `/admin/learning/review/${id}`;
export const num = (n: number | null | undefined) => (n ?? 0).toLocaleString();

/** Which moderation actions make sense for an item in its current state (the database enforces the same rules). */
export function actionsFor(item: Pick<LearningCardData, "status" | "is_featured" | "is_pinned"> & { moderation_status?: string }): { action: ModerateAction; label: string }[] {
  const out: { action: ModerateAction; label: string }[] = [];
  const mod = item.moderation_status ?? "none";
  const rejected = mod === "rejected" || item.status === "deleted";
  if (rejected) return [{ action: "restore", label: "Restore (as unpublished)" }];
  if (mod === "hidden") return [{ action: "restore", label: "Restore" }, { action: "reject", label: "Reject" }];
  if (mod === "changes_requested") out.push({ action: "resolve", label: "Close case (changes accepted)" });
  else if (item.status === "published") out.push({ action: "request_changes", label: "Request changes" });
  if (item.status === "published" || item.status === "unpublished") out.push({ action: "hide", label: "Hide temporarily" });
  out.push({ action: "reject", label: "Reject" });
  if (item.status === "published") {
    out.push(item.is_featured ? { action: "unfeature", label: "Unfeature" } : { action: "feature", label: "Feature" });
    out.push(item.is_pinned ? { action: "unpin", label: "Unpin" } : { action: "pin", label: "Pin" });
  }
  if (item.status !== "archived") out.push({ action: "archive", label: "Archive" });
  return out;
}
export const isDestructive = (a: ModerateAction) => a === "reject" || a === "hide";
