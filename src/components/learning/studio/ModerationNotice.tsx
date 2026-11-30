import { Link } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { moderationLabel } from "@/lib/learningModeration";

export interface NoticeItem { id: string; status: string; moderation_status?: string | null; moderation_reason?: string | null; changes_completed_at?: string | null }

export const isRejected = (r: Pick<NoticeItem, "status" | "moderation_status">) => r.status === "deleted" || r.moderation_status === "rejected";
export const isHidden = (r: Pick<NoticeItem, "moderation_status">) => r.moderation_status === "hidden";
export const isModerated = (r: Pick<NoticeItem, "moderation_status">) => !!r.moderation_status && r.moderation_status !== "none";

const HEADLINE: Record<string, string> = {
  changes_requested: "A moderator asked for changes",
  hidden: "A moderator temporarily hid this",
  rejected: "A moderator rejected this",
};
const FOLLOWUP: Record<string, string> = {
  changes_requested: "It stays live while you fix it. Edit it, then tell the moderators you are done.",
  hidden: "Learners can't see it. You can edit it, but only a moderator can make it visible again.",
  rejected: "It is no longer public and can't be edited or republished.",
};

/** What a moderator decided and why, shown to the mentor wherever they manage the content. */
export function ModerationNotice({ item, editHref }: { item: NoticeItem; editHref?: string }) {
  const key = isRejected(item) ? "rejected" : item.moderation_status ?? "none";
  if (!HEADLINE[key]) return null;
  const warn = key === "changes_requested";
  return (
    <div role="alert" className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${warn ? "border-warning/40 bg-warning/10 text-warning " : "border-destructive/40 bg-destructive/10 text-destructive"}`}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="font-medium">{HEADLINE[key]}</p>
        <p className="break-words opacity-90">{item.moderation_reason?.trim() || "No reason was given."}</p>
        <p className="text-xs">{FOLLOWUP[key]}</p>
        {warn && item.changes_completed_at && <p className="text-xs font-medium">You marked the changes as done on {new Date(item.changes_completed_at).toLocaleDateString()}. Waiting for a moderator.</p>}
        {editHref && key !== "rejected" && (
          <Button asChild size="sm" variant="outline" className="h-8 bg-background"><Link to={editHref}>{warn ? "Edit and finish" : "Edit"}</Link></Button>
        )}
      </div>
    </div>
  );
}
export { moderationLabel };
