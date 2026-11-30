// Labels and rules for the Moderation screen (pure, so they can be unit tested).
import type { ModAction, ModContentType, ModState } from "./adminApi";

export const CONTENT_LABEL: Record<ModContentType, string> = { post: "Post", short: "SeedShort", comment: "Comment", idea: "Idea", story: "Story" };
export const STATE_LABEL: Record<ModState, string> = { none: "Visible", hidden: "Hidden", removed: "Removed" };
export const REASONS = ["spam", "harassment", "inappropriate", "misleading", "plagiarism", "other"] as const;

/** Which moderation actions make sense for an item in this state (the server enforces the same rules). */
export function actionsFor(state: ModState, openReports: number): ModAction[] {
  const out: ModAction[] = [];
  if (state === "none") out.push("hide", "remove");
  if (state === "hidden") out.push("remove", "restore");
  if (state === "removed") out.push("restore");
  if (openReports > 0) out.push("dismiss", "resolve");
  return out;
}
export const ACTION_LABEL: Record<ModAction, string> = { hide: "Hide", remove: "Remove", restore: "Restore", dismiss: "Dismiss reports", resolve: "Resolve reports" };
/** Hide / remove need a reason of 5+ characters; the others need 3+. */
export const minReason = (a: ModAction) => (a === "hide" || a === "remove" ? 5 : 3);
export const isDestructive = (a: ModAction) => a === "hide" || a === "remove";
export function actionExplain(a: ModAction, type: ModContentType): string {
  const what = CONTENT_LABEL[type].toLowerCase();
  switch (a) {
    case "hide": return `The ${what} disappears for everyone except admins and its owner. Reports about it are closed. The owner is told why.`;
    case "remove": return `The ${what} is taken down for everyone, including its owner. It is kept in the database so it can be restored, and the owner is told why.`;
    case "restore": return `The ${what} becomes visible again. Closed reports stay closed.`;
    case "dismiss": return `The reports are closed as not a problem. The ${what} stays visible. Your note is internal and is not shown to the reporter or the owner.`;
    case "resolve": return `The reports are closed as handled without changing the ${what}. Your note is internal.`;
  }
}
