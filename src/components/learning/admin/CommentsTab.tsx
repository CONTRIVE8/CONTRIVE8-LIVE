import { useState } from "react";
import { Link } from "react-router-dom";
import { formatDistanceToNow } from "date-fns";
import { Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAdminComments, type AdminComment } from "@/hooks/useLearning";
import { EmptyBlock, ErrorBlock, LoadingBlock, PersonCell } from "./adminShared";
import { itemPath } from "./adminUtils";

export function CommentsTab() {
  const { data, isLoading, isError, error, refetch, remove } = useAdminComments();
  const [target, setTarget] = useState<AdminComment | null>(null);
  const rows = data ?? [];
  const ago = (d: string) => formatDistanceToNow(new Date(d), { addSuffix: true });
  const itemLink = (c: AdminComment) => c.item
    ? <Link to={itemPath(c.item.id)} className="hover:underline break-words">{c.item.title}</Link>
    : <span className="text-muted-foreground">Removed item</span>;
  const del = (c: AdminComment) => (
    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setTarget(c)} aria-label="Delete comment">
      <Trash2 className="h-4 w-4 mr-1" aria-hidden />Delete
    </Button>
  );

  return (
    <>
      {isLoading ? <LoadingBlock label="Loading comments" />
        : isError ? <ErrorBlock error={error} onRetry={() => refetch()} />
        : rows.length === 0 ? <EmptyBlock>No comments on learning content yet.</EmptyBlock>
        : (
          <>
            <div className="hidden md:block rounded-md border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Author</TableHead><TableHead>Comment</TableHead><TableHead>Item</TableHead><TableHead>Date</TableHead><TableHead className="w-24"><span className="sr-only">Actions</span></TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {rows.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="max-w-[180px]"><PersonCell person={c.author} /></TableCell>
                      <TableCell className="max-w-[320px]"><p className="line-clamp-3 break-words text-sm">{c.content}</p></TableCell>
                      <TableCell className="max-w-[200px] text-sm">{itemLink(c)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground whitespace-nowrap">{ago(c.created_at)}</TableCell>
                      <TableCell>{del(c)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <ul className="md:hidden space-y-3">
              {rows.map((c) => (
                <li key={c.id}><Card><CardContent className="p-4 space-y-2">
                  <PersonCell person={c.author} />
                  <p className="text-sm break-words">{c.content}</p>
                  <p className="text-xs text-muted-foreground">On {itemLink(c)} · {ago(c.created_at)}</p>
                  {del(c)}
                </CardContent></Card></li>
              ))}
            </ul>
          </>
        )}
      <AlertDialog open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this comment?</AlertDialogTitle>
            <AlertDialogDescription className="break-words">"{target?.content.slice(0, 160)}" will be permanently removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (target) remove.mutate(target.id); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
