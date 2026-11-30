import { Link } from "react-router-dom";
import { Loader2, Repeat2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ConnectButton } from "@/components/connections/ConnectButton";
import { useAuth } from "@/contexts/AuthContext";
import { useReposters } from "@/hooks/useReposts";
import { profilePath } from "@/lib/profileRules";
import type { RepostKind } from "@/lib/repostRules";

/** "Reposts": the real people who reposted this, each linking to their profile, with their Connect state. */
export function RepostersDialog({ open, onOpenChange, kind, id }: { open: boolean; onOpenChange: (o: boolean) => void; kind: RepostKind; id: string }) {
  const { user } = useAuth();
  const q = useReposters(kind, id, open);
  const people = q.data ?? [];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Repeat2 className="h-5 w-5" />Reposts</DialogTitle>
          <DialogDescription className="sr-only">People who reposted this</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto">
          {q.isLoading ? (
            <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading" /></div>
          ) : q.isError ? (
            <p className="py-8 text-center text-sm text-destructive">Couldn't load the reposts. <button className="underline" onClick={() => q.refetch()}>Retry</button></p>
          ) : people.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No reposts yet.</p>
          ) : (
            <ul className="divide-y divide-border/50">
              {people.map((p) => {
                const href = p.user_id === user?.id ? "/dashboard/profile" : profilePath({ id: p.user_id, username: p.username });
                return (
                  <li key={p.user_id} className="flex items-center gap-3 py-3">
                    <Link to={href} onClick={() => onOpenChange(false)} aria-label={`Open ${p.full_name ?? "profile"}`}>
                      <Avatar className="h-10 w-10"><AvatarImage src={p.avatar_url || undefined} /><AvatarFallback>{(p.full_name || "U")[0].toUpperCase()}</AvatarFallback></Avatar>
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link to={href} onClick={() => onOpenChange(false)} className="block truncate font-medium hover:underline">{p.full_name || "Unknown user"}{p.user_id === user?.id && " (you)"}</Link>
                      {p.username && <p className="truncate text-xs text-muted-foreground">@{p.username}</p>}
                      {p.caption && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground/90">“{p.caption}”</p>}
                    </div>
                    <ConnectButton userId={p.user_id} size="sm" variant="outline" name={p.full_name} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
