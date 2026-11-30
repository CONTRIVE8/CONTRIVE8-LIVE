import { Loader2 } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PersonLink } from "@/components/profile/PersonLink";
import { useMutualList } from "@/hooks/useMutualConnections";

const initials = (name: string | null) => (name || "?").split(/\s+/).filter(Boolean).map((n) => n[0]).join("").toUpperCase().slice(0, 2) || "?";

/** The complete list of mutual connections, a page at a time. Each person opens their real profile. */
export function MutualConnectionsDialog({ open, onOpenChange, profileId, name }: { open: boolean; onOpenChange: (o: boolean) => void; profileId: string; name: string }) {
  const list = useMutualList(profileId, open);
  const people = list.data?.pages.flatMap((p) => p.people) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const remaining = Math.max(total - people.length, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Mutual connections</DialogTitle>
          <DialogDescription>
            {list.isLoading ? "Loading…" : list.isError ? "Couldn't load the list." : total > 0 ? `${total} ${total === 1 ? "person" : "people"} you and ${name} are both connected to` : `You and ${name} have no mutual connections right now.`}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto" aria-busy={list.isLoading || list.isFetchingNextPage}>
          {list.isLoading && (
            <ul className="space-y-3" aria-label="Loading mutual connections">{[0, 1, 2].map((i) => <li key={i} className="flex items-center gap-3"><Skeleton className="h-10 w-10 rounded-full" /><div className="space-y-1.5"><Skeleton className="h-3.5 w-32" /><Skeleton className="h-3 w-24" /></div></li>)}</ul>
          )}
          {list.isError && (
            <div role="alert" className="rounded-lg border border-border p-4 text-sm">
              <p>Something went wrong while loading mutual connections.</p>
              <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => void list.refetch()}>Try again</Button>
            </div>
          )}
          {!list.isLoading && !list.isError && people.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">No mutual connections. Connections can change; this list is always up to date when you open it.</p>
          )}
          {people.length > 0 && (
            <ul className="space-y-1">
              {people.map((p) => (
                <li key={p.id}>
                  <PersonLink person={{ id: p.id, username: p.username, full_name: p.full_name }} onNavigate={() => onOpenChange(false)}
                    className="flex min-h-14 items-center gap-3 rounded-lg p-2 transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <Avatar className="h-10 w-10 shrink-0"><AvatarImage src={p.avatar_url || undefined} alt="" /><AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary ">{initials(p.full_name)}</AvatarFallback></Avatar>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{p.full_name || "CONTRIVE8 member"}</span>
                      {p.username && <span className="block truncate text-xs text-muted-foreground">@{p.username}</span>}
                      {p.headline && <span className="block truncate text-xs text-muted-foreground">{p.headline}</span>}
                    </span>
                  </PersonLink>
                </li>
              ))}
            </ul>
          )}
          {list.hasNextPage && (
            <div className="pt-3 text-center">
              <Button type="button" variant="outline" size="sm" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
                {list.isFetchingNextPage ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading…</> : `Show more (${remaining} more)`}
              </Button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
