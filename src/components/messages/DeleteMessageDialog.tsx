import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface DeleteMessageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Whether the current user sent this message. */
  isOwn: boolean;
  /** Own message AND still inside the unsend window. */
  canUnsend: boolean;
  pending: boolean;
  onDeleteForMe: () => void;
  onDeleteForEveryone: () => void;
}

export function DeleteMessageDialog({
  open,
  onOpenChange,
  isOwn,
  canUnsend,
  pending,
  onDeleteForMe,
  onDeleteForEveryone,
}: DeleteMessageDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete message?</DialogTitle>
          <DialogDescription>
            {canUnsend
              ? "Delete for everyone replaces it with “This message was deleted” for all participants."
              : isOwn
                ? "It's past the time limit for deleting this for everyone. You can still remove it from your own view."
                : "This removes the message from your view only. Other people will still see it."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {canUnsend && (
            <Button variant="destructive" onClick={onDeleteForEveryone} disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Delete for everyone
            </Button>
          )}
          <Button variant="outline" onClick={onDeleteForMe} disabled={pending}>
            Delete for me
          </Button>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
