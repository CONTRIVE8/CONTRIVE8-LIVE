import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useModerate, type ModerateAction } from "@/hooks/useLearning";

export const MIN_REASON = 5;
export const MIN_CHANGES_REASON = 10;
const MAX_REASON = 1000;

type Copy = { title: string; verb: string; consequence: string; destructive?: boolean; reason: "required" | "optional" | "none"; min?: number; label?: string; placeholder?: string };
const COPY: Record<ModerateAction, Copy> = {
  request_changes: { title: "Request changes to", verb: "Request changes", reason: "required", min: MIN_CHANGES_REASON, label: "What needs to be corrected",
    placeholder: "Say exactly what to fix, e.g. \"Step 3 gives the wrong command; please correct it\"",
    consequence: "The content stays published while the mentor fixes it. The mentor is notified, sees your explanation, and can tell you when it is done." },
  hide: { title: "Temporarily hide", verb: "Hide", destructive: true, reason: "required", min: MIN_REASON, label: "Reason for the mentor",
    consequence: "It disappears from Learning right away (a safety measure). The mentor is notified and sees your reason. They cannot republish it; you can restore it." },
  reject: { title: "Reject", verb: "Reject", destructive: true, reason: "required", min: MIN_REASON, label: "Reason for the mentor",
    consequence: "It is no longer public and the mentor can't edit or republish it. The mentor is notified and sees your reason. The content and this decision are kept in the history; you can restore it later." },
  restore: { title: "Restore", verb: "Restore", reason: "optional", label: "Note (optional)", consequence: "The restriction is lifted. Hidden content that was published comes back; rejected content returns as unpublished so the mentor can fix and republish it. The mentor is notified." },
  resolve: { title: "Close the case for", verb: "Close case", reason: "optional", label: "Note (optional)", consequence: "You accept the requested changes. The mentor is notified and open reports on this content are resolved." },
  dismiss_report: { title: "Dismiss the report on", verb: "Dismiss report", reason: "optional", label: "Internal note (optional)", placeholder: "Why no action is needed. Only admins see this.",
    consequence: "The content stays published. The decision is recorded. The mentor is not told." },
  archive: { title: "Archive", verb: "Archive", reason: "none", consequence: "It is hidden from learners but kept. The mentor is not notified." },
  feature: { title: "Feature", verb: "Feature", reason: "none", consequence: "It is highlighted for learners on the Learning home page." },
  unfeature: { title: "Unfeature", verb: "Unfeature", reason: "none", consequence: "It is no longer highlighted on the Learning home page." },
  pin: { title: "Pin", verb: "Pin", reason: "none", consequence: "It stays at the top of lists it appears in." },
  unpin: { title: "Unpin", verb: "Unpin", reason: "none", consequence: "It goes back to its normal place in lists." },
};

export interface ModerationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: { id: string; title: string } | null;
  action: ModerateAction;
  defaultReason?: string;
  /** The report this decision answers (required to dismiss one). */
  reportId?: string | null;
  /** Called after the action succeeded. */
  onDone?: () => void;
}

export function ModerationDialog({ open, onOpenChange, item, action, defaultReason = "", reportId = null, onDone }: ModerationDialogProps) {
  const [reason, setReason] = useState(defaultReason);
  const moderate = useModerate();
  const copy = COPY[action];
  const needsReason = copy.reason === "required";
  const showReason = copy.reason !== "none";
  const min = copy.min ?? 0;

  useEffect(() => { if (open) setReason(defaultReason); }, [open, defaultReason, action, item?.id]);

  const trimmed = reason.trim();
  const tooShort = needsReason && trimmed.length < min;

  const submit = () => {
    if (!item || tooShort || moderate.isPending) return;
    moderate.mutate(
      { id: item.id, action, reason: trimmed || undefined, report: reportId },
      { onSuccess: () => { onOpenChange(false); onDone?.(); } },
    );
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!moderate.isPending) onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title} this item?</DialogTitle>
          <DialogDescription className="break-words">
            <span className="font-medium text-foreground">{item?.title ?? "This item"}</span>
            <span className="block mt-1">{copy.consequence}</span>
          </DialogDescription>
        </DialogHeader>
        {showReason && (
          <div className="space-y-2">
            <Label htmlFor="moderation-reason">{copy.label ?? "Reason"}</Label>
            <Textarea
              id="moderation-reason" value={reason} maxLength={MAX_REASON} rows={4}
              onChange={(e) => setReason(e.target.value)}
              placeholder={copy.placeholder ?? "Say what needs to change, in plain words"}
              aria-describedby="moderation-reason-help" aria-invalid={tooShort && trimmed.length > 0}
            />
            <p id="moderation-reason-help" className="text-xs text-muted-foreground">
              {needsReason ? `Required, at least ${min} characters. ` : ""}{trimmed.length}/{MAX_REASON}
            </p>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={moderate.isPending}>Cancel</Button>
          <Button variant={copy.destructive ? "destructive" : "default"} onClick={submit} disabled={tooShort || moderate.isPending}>
            {moderate.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />}
            {copy.verb}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
