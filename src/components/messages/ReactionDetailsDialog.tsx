import { profilePath } from "@/lib/profileRules";
import { Link } from "react-router-dom";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { MessageReaction } from "@/hooks/useMessages";

interface ReactionDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reactions: MessageReaction[];
  currentUserId?: string;
  onRemoveOwn: (emoji: string) => void;
}

export function ReactionDetailsDialog({
  open,
  onOpenChange,
  reactions,
  currentUserId,
  onRemoveOwn,
}: ReactionDetailsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Reactions</DialogTitle>
        </DialogHeader>
        <ScrollArea className="max-h-72">
          {reactions.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-6">No reactions</p>
          ) : (
            <div className="space-y-1">
              {reactions.map((r) => {
                const isMine = r.user_id === currentUserId;
                return (
                  <div key={r.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50">
                    <Link to={profilePath({ id: r.user_id, username: r.user?.username })} onClick={() => onOpenChange(false)}>
                      <Avatar className="h-9 w-9">
                        <AvatarImage src={r.user?.avatar_url || undefined} />
                        <AvatarFallback>{(r.user?.full_name || "U")[0].toUpperCase()}</AvatarFallback>
                      </Avatar>
                    </Link>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium truncate">
                        {isMine ? "You" : r.user?.full_name || "User"}
                      </p>
                      {isMine ? (
                        <button
                          type="button"
                          onClick={() => onRemoveOwn(r.emoji)}
                          className="text-xs text-muted-foreground hover:text-foreground underline"
                        >
                          Tap to remove
                        </button>
                      ) : (
                        r.user?.username && (
                          <p className="text-xs text-muted-foreground truncate">@{r.user.username}</p>
                        )
                      )}
                    </div>
                    <span className="text-xl" aria-label={`Reacted with ${r.emoji}`}>{r.emoji}</span>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
