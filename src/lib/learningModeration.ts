/** Report categories and moderation vocabulary for Learning content (mirrors the database rules in 20261104100000_learning_moderation.sql). */
export const REPORT_CATEGORIES = [
  { code: "inappropriate", label: "Inappropriate or offensive", hint: "Abusive, hateful, explicit or otherwise offensive material." },
  { code: "misleading", label: "Misleading or false information", hint: "Facts, claims or instructions that are wrong or deceptive." },
  { code: "spam", label: "Spam or promotional abuse", hint: "Advertising, repeated links or off-topic promotion." },
  { code: "copyright", label: "Copyright or intellectual property", hint: "Copied or used without the owner's permission." },
  { code: "harmful", label: "Harmful or unsafe", hint: "Could put someone at risk of harm." },
  { code: "other", label: "Other (explain below)", hint: "Anything else. Please describe the problem." },
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number]["code"];

export const MIN_OTHER_EXPLANATION = 10;
export const MAX_REPORT_DESCRIPTION = 1000;

export function reportCategoryLabel(code: string): string {
  const hit = REPORT_CATEGORIES.find((c) => c.code === code);
  return hit ? hit.label : code.replace(/_/g, " ");
}

/** Client-side check; the database repeats it. Returns an error message or null. */
export function validateReport(category: string, description: string): string | null {
  if (!REPORT_CATEGORIES.some((c) => c.code === category)) return "Choose what is wrong with this content";
  const d = description.trim();
  if (d.length > MAX_REPORT_DESCRIPTION) return `Please keep the explanation under ${MAX_REPORT_DESCRIPTION} characters`;
  if (category === "other" && d.length < MIN_OTHER_EXPLANATION) return "Please explain the problem (at least a few words)";
  return null;
}

export type ModerationStatus = "none" | "changes_requested" | "hidden" | "rejected";
export const MODERATION_LABEL: Record<string, string> = {
  none: "No restriction", changes_requested: "Changes requested", hidden: "Temporarily hidden", rejected: "Rejected",
};
export function moderationLabel(s: string | null | undefined): string { return MODERATION_LABEL[s ?? "none"] ?? String(s); }
export const isRestricted = (s: string | null | undefined) => !!s && s !== "none";

export const ACTION_LABEL: Record<string, string> = {
  request_changes: "Changes requested", hide: "Hidden", reject: "Rejected", restore: "Restored", resolve: "Case closed",
  dismiss_report: "Report dismissed", changes_completed: "Mentor marked changes done", archive: "Archived",
  feature: "Featured", unfeature: "Unfeatured", pin: "Pinned", unpin: "Unpinned", unpublish: "Hidden", remove: "Rejected",
};
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a.replace(/_/g, " ");
