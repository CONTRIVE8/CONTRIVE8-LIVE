import { useState } from "react";
import { format } from "date-fns";
import { History, Loader2, RefreshCw, Search, Trash2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useClearExplorations, useDeleteExploration, useExplorationHistory, type Exploration } from "@/hooks/useIdeaExplorations";
import { analysisPreview } from "@/lib/ideaExplorer";

const when = (iso: string) => { const d = new Date(iso); return isNaN(+d) ? "" : format(d, "MMM d, yyyy · h:mm a"); };

export function ExplorerHistory({ onOpen, onGoExplore }: { onOpen: (e: Exploration) => void; onGoExplore: () => void }) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [toDelete, setToDelete] = useState<Exploration | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const q = useExplorationHistory(search);
  const del = useDeleteExploration();
  const clear = useClearExplorations();
  const items = q.data?.pages.flat() ?? [];

  const remove = async () => {
    if (!toDelete) return;
    try { await del.mutateAsync(toDelete.id); toast({ title: "Removed from history" }); }
    catch (e) { toast({ variant: "destructive", title: "Couldn't delete", description: (e as Error).message }); }
    setToDelete(null);
  };
  const clearAll = async () => {
    try { await clear.mutateAsync(); toast({ title: "History cleared" }); }
    catch (e) { toast({ variant: "destructive", title: "Couldn't clear history", description: (e as Error).message }); }
    setConfirmClear(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search your explored ideas…" aria-label="Search history" className="pl-9" />
        </div>
        {items.length > 0 && !search && (
          <Button variant="outline" size="sm" onClick={() => setConfirmClear(true)}><Trash2 className="mr-2 h-4 w-4" />Clear history</Button>
        )}
      </div>

      {q.isLoading ? (
        <div className="space-y-3" role="status" aria-label="Loading history">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 rounded-md" />)}</div>
      ) : q.isError ? (
        <div role="alert" className="rounded-md border border-border/50 py-10 text-center text-muted-foreground">
          <p className="text-sm">We couldn't load your history.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => q.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Try again</Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/60 py-12 text-center text-muted-foreground">
          <History className="mx-auto mb-2 h-8 w-8 opacity-50" />
          {search ? <p className="text-sm">No explored ideas match “{search}”.</p> : (
            <>
              <p className="text-sm">Your explored ideas will appear here. Start by exploring an idea.</p>
              <Button size="sm" className="mt-3" onClick={onGoExplore}>Explore an idea</Button>
            </>
          )}
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((e) => (
            <li key={e.id}>
              <Card className="border-border/50 bg-card/80">
                <CardContent className="space-y-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate font-semibold text-foreground">{e.title}</h3>
                      <p className="text-xs text-muted-foreground">{when(e.created_at)}</p>
                    </div>
                    {e.exploration_type && <Badge variant="secondary" className="shrink-0 text-[10px]">{e.exploration_type}</Badge>}
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">{e.original_input}</p>
                  {analysisPreview(e.analysis) && <p className="line-clamp-2 text-xs text-foreground/80">{analysisPreview(e.analysis)}</p>}
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" onClick={() => onOpen(e)}>View Analysis</Button>
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setToDelete(e)} aria-label={`Delete ${e.title} from history`}>
                      <Trash2 className="mr-2 h-4 w-4" />Delete from History
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {q.hasNextPage && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            {q.isFetchingNextPage ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading…</> : "Load older"}
          </Button>
        </div>
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this exploration?</AlertDialogTitle>
            <AlertDialogDescription>It is removed from your Idea Explorer history only. Your ideas, saved ideas and workspaces are not affected.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={remove}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all Idea Explorer history?</AlertDialogTitle>
            <AlertDialogDescription>Every stored exploration is removed. Your ideas, saved ideas and workspaces are not affected. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={clearAll}>Clear history</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
