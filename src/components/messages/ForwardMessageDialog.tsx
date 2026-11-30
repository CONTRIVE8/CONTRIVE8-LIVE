import { useState, useMemo } from "react";
import { Check, Loader2, Search, Users } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Conversation, useForwardMessage } from "@/hooks/useMessages";

interface ForwardMessageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: { content: string; sender_id: string; senderName?: string | null } | null;
  conversations: Conversation[];
  currentUserId?: string;
}

export function ForwardMessageDialog({
  open,
  onOpenChange,
  message,
  conversations,
  currentUserId,
}: ForwardMessageDialogProps) {
  const { toast } = useToast();
  const forward = useForwardMessage();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  const nameOf = (c: Conversation) => {
    if (c.is_group) return c.name || "Group";
    const other = c.participants.filter((p) => p.id !== currentUserId);
    return other[0]?.full_name || "User";
  };

  // Only conversations the user has accepted are eligible destinations.
  const eligible = useMemo(
    () =>
      conversations
        .filter((c) => c.is_accepted)
        .filter((c) => nameOf(c).toLowerCase().includes(search.toLowerCase())),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversations, search, currentUserId],
  );

  const reset = () => {
    setSearch("");
    setSelected([]);
  };

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleForward = async () => {
    if (!message || selected.length === 0) return;
    try {
      await forward.mutateAsync({
        content: message.content,
        originalSenderId: message.sender_id,
        conversationIds: selected,
      });
      // Only confirm once the database operation has actually succeeded.
      toast({ title: `Forwarded to ${selected.length} conversation${selected.length > 1 ? "s" : ""}` });
      reset();
      onOpenChange(false);
    } catch (e) {
      toast({
        variant: "destructive",
        title: "Couldn't forward message",
        description: e instanceof Error ? e.message : "Please try again.",
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
        </DialogHeader>

        {message && (
          <div className="rounded-lg bg-muted px-3 py-2 text-sm border-l-2 border-primary">
            <p className="text-xs text-muted-foreground mb-0.5">
              {message.senderName ? `From ${message.senderName}` : "Message"}
            </p>
            <p className="line-clamp-3 break-words">{message.content}</p>
          </div>
        )}

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search conversations..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            aria-label="Search conversations"
          />
        </div>

        <ScrollArea className="max-h-64">
          {eligible.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-6">No conversations found</p>
          ) : (
            <div className="space-y-1">
              {eligible.map((c) => {
                const isSelected = selected.includes(c.id);
                const other = c.participants.find((p) => p.id !== currentUserId);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggle(c.id)}
                    aria-pressed={isSelected}
                    className={cn(
                      "w-full flex items-center gap-3 p-2 rounded-lg text-left transition-colors hover:bg-muted/50",
                      isSelected && "bg-primary/10",
                    )}
                  >
                    <Avatar className="h-9 w-9">
                      <AvatarImage src={(c.is_group ? c.avatar_url : other?.avatar_url) || undefined} />
                      <AvatarFallback className="bg-primary/10 text-primary">
                        {c.is_group ? <Users className="h-4 w-4" /> : nameOf(c)[0]?.toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <span className="flex-1 text-sm font-medium truncate">{nameOf(c)}</span>
                    {isSelected && <Check className="h-4 w-4 text-primary" />}
                  </button>
                );
              })}
            </div>
          )}
        </ScrollArea>

        <Button
          onClick={handleForward}
          disabled={selected.length === 0 || forward.isPending}
          className="w-full"
        >
          {forward.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Forward{selected.length > 0 ? ` to ${selected.length}` : ""}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
