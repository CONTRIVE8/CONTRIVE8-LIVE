import { profilePath } from "@/lib/profileRules";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Heart } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { supabase } from "@/integrations/supabase/client";

interface LikersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetId: string;
  targetType: "post" | "short" | "comment";
}

export function LikersDialog({ open, onOpenChange, targetId, targetType }: LikersDialogProps) {
  const { data: likers, isLoading } = useQuery({
    queryKey: ["likers", targetType, targetId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("likes")
        .select("user_id, created_at, profile:profiles!likes_user_id_fkey(id, full_name, username, avatar_url, headline)")
        .eq("target_id", targetId)
        .eq("target_type", targetType)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data;
    },
    enabled: open,
  });

  const getInitials = (name: string | null | undefined) => {
    if (!name) return "U";
    return name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Heart className="h-5 w-5 text-destructive fill-destructive" />
            Liked by
          </DialogTitle>
        </DialogHeader>
        <ScrollArea className="max-h-96">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : likers && likers.length > 0 ? (
            <div className="space-y-1">
              {likers.map((like) => (
                <Link
                  key={like.user_id}
                  to={profilePath({ id: like.user_id, username: like.profile?.username })}
                  className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/50 transition-colors"
                >
                  <Avatar className="h-10 w-10">
                    <AvatarImage src={like.profile?.avatar_url || undefined} />
                    <AvatarFallback>{getInitials(like.profile?.full_name)}</AvatarFallback>
                  </Avatar>
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm truncate">{like.profile?.full_name || "User"}</p>
                    {like.profile?.username ? (
                      <p className="text-xs text-muted-foreground truncate">@{like.profile.username}</p>
                    ) : like.profile?.headline ? (
                      <p className="text-xs text-muted-foreground truncate">{like.profile.headline}</p>
                    ) : null}
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <p className="text-center text-muted-foreground py-8">No likes yet</p>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
